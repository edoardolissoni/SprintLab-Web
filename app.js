'use strict';
{
const $ = s => document.querySelector(s), view = $('#view'), live = $('#live');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (v, d = 2) => v.toFixed(d).replace('.', ',');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- dati salvati (solo su questo telefono) ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const pref = { dist: 60, delay: 20, min: 3, max: 10, reps: 1, rec: 3, official: false, voice: true, kmh: true, ...load('sl.pref', {}) };
let runs = load('sl.runs', []);
const setPref = (k, v) => { pref[k] = v; save('sl.pref', pref); };
const saveRuns = () => save('sl.runs', runs);
const timeOf = r => r.official || r.T, toEnter = r => r.gunCode != null && !r.official; // toEnter: manca il numero letto al traguardo
const weak = r => !r.demo && (!r.hAcc || r.hAcc > 10 || r.fixes < 4); // GPS troppo debole per un tempo credibile
const best = (d, not) => runs.filter(r => r.d === d && !r.demo && (r.official || !weak(r)) && !r.falseStart && r.id !== not).sort((a, b) => timeOf(a) - timeOf(b))[0];
const calibration = () => { const k = runs.map(r => r.k).filter(Boolean).sort((a, b) => a - b); return k.length ? Math.min(1.07, Math.max(.93, k[k.length >> 1])) : 1; };

// ---------- sensori: tutti i tempi in secondi di performance.now() ----------
const S = { imu: [], gps: [], on: false, rot: null, acc: -1, err: '', watch: null, motion: false };
const now = () => performance.now() / 1000;
function onOri(e) {
  if (e.alpha == null) return;
  const r = Math.PI / 180, a = e.alpha * r, b = e.beta * r, c = e.gamma * r;
  const [ca, sa, cb, sb, cg, sg] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  // telefono -> riferimento con Z verticale (Rz(alpha) Rx(beta) Ry(gamma))
  S.rot = [ca * cg - sa * sb * sg, -cb * sa, ca * sg + cg * sa * sb, cg * sa + ca * sb * sg, ca * cb, sa * sg - ca * cg * sb, -cb * sg, sb, cb * cg];
}
function onMot(e) {
  const a = e.acceleration, w = e.rotationRate || {}; if (!a || a.x == null) return; S.motion = true;
  if (!S.on || !S.rot) return;
  const R = S.rot, n = performance.now(), ts = e.timeStamp > 0 && Math.abs(n - e.timeStamp) < 500 ? e.timeStamp : n;
  S.imu.push({ t: ts / 1000, ax: R[0] * a.x + R[1] * a.y + R[2] * a.z, ay: R[3] * a.x + R[4] * a.y + R[5] * a.z, az: R[6] * a.x + R[7] * a.y + R[8] * a.z, gx: w.beta || 0, gy: w.gamma || 0, gz: w.alpha || 0 });
}
function startGps() {
  if (S.watch !== null || !navigator.geolocation) return;
  S.watch = navigator.geolocation.watchPosition(p => {
    const c = p.coords; S.acc = c.accuracy; S.err = '';
    let t = (p.timestamp - Date.now() + performance.now()) / 1000; const n = now(); if (!(t > n - 10 && t <= n + .1)) t = n;
    const last = S.gps[S.gps.length - 1];
    if (S.on && !(last && t < last.t + .05)) S.gps.push({ t, lat: c.latitude, lon: c.longitude, speed: c.speed ?? -1, speedAcc: -1, course: c.heading == null || isNaN(c.heading) ? -1 : c.heading, hAcc: c.accuracy });
    if (tab === 'run') status();
  }, e => { S.err = e.code === 1 ? 'Posizione negata: attivala in Impostazioni › Privacy e sicurezza › Localizzazione › Siti web di Safari.' : 'GPS non disponibile, riprovo…'; if (tab === 'run') status(); },
  { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
}
async function askMotion() { // va chiamata dentro un tocco
  const ask = [window.DeviceMotionEvent, window.DeviceOrientationEvent].filter(E => E && E.requestPermission).map(E => E.requestPermission());
  const r = await Promise.all(ask).catch(() => ['denied']);
  removeEventListener('devicemotion', onMot); removeEventListener('deviceorientation', onOri);
  addEventListener('devicemotion', onMot); addEventListener('deviceorientation', onOri);
  return r.every(x => x === 'granted');
}

// ---------- audio ----------
let ctx, gunBuf, wake = null;
function audio() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {} // ignora l'interruttore silenzioso
  if (!ctx || ctx.state === 'closed') { ctx = new (window.AudioContext || window.webkitAudioContext)(); gunBuf = gun(); }
  return ctx.resume();
}
function gun() {
  const sr = ctx.sampleRate, n = Math.round(1.2 * sr), b = ctx.createBuffer(1, n, sr), o = b.getChannelData(0);
  const burst = t => t < 0 ? 0 : (Math.random() * 2 - 1) * (2.5 * Math.exp(-t / .018) + .8 * Math.exp(-t / .11)) + 1.4 * Math.sin(2 * Math.PI * (55 * t + 5.5 * (1 - Math.exp(-t / .05)))) * Math.exp(-t / .13);
  for (let i = 0; i < n; i++) { const t = i / sr; o[i] = .98 * Math.tanh(1.8 * (burst(t) + .22 * burst(t - .09) + .12 * burst(t - .19))) * Math.min(1, (1.2 - t) / .1); }
  return b;
}
const shots = new Set();
function fire(at) { const s = ctx.createBufferSource(); s.buffer = gunBuf; s.connect(ctx.destination); s.start(at); shots.add(s); s.onended = () => shots.delete(s); }
function beep() { const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime; o.frequency.value = 880; g.gain.setValueAtTime(.6, t); g.gain.setTargetAtTime(0, t + .1, .01); o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + .2); }
function say(text) { try { const u = new SpeechSynthesisUtterance(text); u.lang = 'it-IT'; u.volume = 1; speechSynthesis.speak(u); } catch {} }
async function keepAwake() { if (wake && !wake.released) return true; try { wake = await navigator.wakeLock.request('screen'); return true; } catch { return false; } }

// orologio audio rispetto a performance.now(): currentTime avanza a blocchi, tengo il massimo
async function audioOffset() { let m = -Infinity; for (let i = 0; i < 15; i++) { m = Math.max(m, ctx.currentTime - now()); await sleep(5); } return m; }

// ---------- telefono al traguardo: sincronizzazione con i lampi dello schermo ----------
let sync = null; // istante (performance) del primo lampo
let tick0 = [Date.now(), performance.now()];
function awakeCheck() { const a = [Date.now(), performance.now()], jump = Math.abs((a[0] - tick0[0]) - (a[1] - tick0[1])); tick0 = a; if (sync !== null && jump > 40) { sync = null; if (tab === 'run' && !busy()) go('run'); } }
setInterval(awakeCheck, 1000);
function askCode(code, mine) { // solo il telefono che ha visto i lampi conosce il codice
  return new Promise(done => {
    const el = document.createElement('div'); el.id = 'ask'; el.style.cssText = 'position:fixed;inset:0;z-index:20;background:var(--page);padding:calc(env(safe-area-inset-top) + 24px) 24px 24px;overflow:auto';
    el.innerHTML = '<h1>Che codice mostra l\'altro telefono?</h1><p class="sec">Se ha visto i lampi, mostra un codice di due cifre. Se non lo mostra, non è sincronizzato: riprova più vicino, con la luminosità al massimo.</p><div class="row" style="margin:16px 0"><input type="text" id="code" inputmode="numeric" maxlength="2" autocomplete="off" aria-label="Codice di due cifre"><button class="acc" id="codeok">Conferma</button></div><p id="codemsg" style="color:#ff8483;min-height:24px"></p><button id="codere">Ripeti i lampi</button> <button class="link" id="codeno">Annulla</button>';
    document.body.append(el); const end = r => { clearInterval(iv); el.remove(); done(r); }, iv = setInterval(() => mine !== token && end('no'), 200);
    const test = () => { if ($('#code').value.trim() === String(code)) end('ok'); else $('#codemsg').textContent = 'Codice sbagliato: i telefoni non sono sincronizzati.'; };
    $('#codeok').onclick = test; $('#code').onkeydown = e => { if (e.key === 'Enter') test(); }; $('#codere').onclick = () => end('again'); $('#codeno').onclick = () => end('no');
  });
}
async function flash() {
  if (busy()) return; const mine = ++token; phase = 'sync'; sync = null; await keepAwake();
  const code = 10 + Math.floor(Math.random() * 90), SEQ = Finish.seq(code); // il codice viaggia solo con i lampi
  const el = document.createElement('div'); el.style.cssText = 'position:fixed;inset:0;z-index:20;background:#000;color:#fff;display:flex;align-items:center;justify-content:center;text-align:center;font-size:24px;padding:24px'; document.body.append(el);
  const raf = () => new Promise(r => requestAnimationFrame(r)); let ok = true;
  for (let n = 5; n > 0 && ok; n--) { el.textContent = 'Luminosità al massimo. Tieni questo schermo a 10–20 cm dalla fotocamera al traguardo, fermo. ' + n; await sleep(1000); ok = mine === token; }
  el.textContent = ''; if (ok) await sleep(700);
  const t0 = now() + .1, d = []; let k = 0;
  while (ok && k < SEQ.length) { const t = await raf() / 1000; ok = mine === token; if (t >= t0 + SEQ[k]) { el.style.background = k % 2 ? '#000' : '#fff'; d.push(t - SEQ[k]); k++; } }
  const p0 = performance.now() - Date.now(); if (ok) await sleep(900); el.remove(); if (mine !== token) return;
  const answer = await askCode(code, mine); if (mine !== token) return;
  phase = 'idle'; if (answer === 'again') return flash();
  if (answer !== 'ok' || Math.abs(performance.now() - Date.now() - p0) > 40) return go('run');
  sync = d.reduce((a, b) => a + b) / d.length + .025; // + ritardo medio con cui lo schermo mostra il fotogramma
  tick0 = [Date.now(), performance.now()]; phase = 'idle'; go('run');
}

// ---------- sequenza ----------
let token = 0, phase = 'idle', stopAsked = false, lastId = null;
const busy = () => !['idle', 'done', 'error'].includes(phase);
function show(p, big, cap, hold = 'Tieni premuto 1,5 s per annullare') {
  phase = p; live.className = 'on ' + p; $('#big').textContent = big; $('#big').className = /^[\d:,]*$/.test(big) ? '' : 'word'; $('#cap').textContent = cap; $('#hold').textContent = hold; $('#hold').hidden = !hold;
}
function finish(msg) { // chiude la prova; msg = errore da mostrare
  token++; S.on = false; for (const s of shots) { try { s.stop(); } catch {} } shots.clear();
  try { speechSynthesis.cancel(); } catch {} if (sync === null) { wake?.release().catch(() => {}); wake = null; }
  phase = msg ? 'error' : 'idle';
  if (msg) show('error', '!', msg, 'Tieni premuto per chiudere'); else live.className = '';
}
class Stopped extends Error {}
async function start() {
  if (busy()) return;
  const mine = ++token; phase = 'starting'; stopAsked = false; lastId = null;
  const perm = askMotion(), aud = audio(); say(' '); // sbloccano sensori, audio e voce con questo tocco
  const okM = await perm; await aud; const awake = await keepAwake(); startGps();
  if (S.err && S.acc < 0 && sync === null) return finish(S.err); // con la fotocamera il GPS non è indispensabile
  S.imu = []; S.gps = []; S.on = true;
  const check = () => { if (mine !== token) throw new Stopped(); };
  const wait = async s => { const e = now() + s; while (now() < e) { check(); await sleep(Math.min(20, Math.max(1, (e - now()) * 1000))); } check(); };
  const countdown = async (secs, cap, name) => {
    const e = now() + secs; let last = -1;
    while (now() < e) { check(); const n = Math.ceil(e - now()); if (n !== last) { last = n; show(name, n >= 60 ? `${n / 60 | 0}:${String(n % 60).padStart(2, '0')}` : String(n), cap); if (n <= 3) beep(); if (name === 'recovery' && [60, 30, 10].includes(n) && n < secs) say(n + ' secondi'); const old = now() - 20; S.imu = S.imu.filter(q => q.t > old); S.gps = S.gps.filter(q => q.t > old); } await sleep(40); }
  };
  try {
    for (let rep = 1; rep <= pref.reps; rep++) {
      const many = pref.reps > 1 ? `Prova ${rep} di ${pref.reps}. ` : '';
      if (rep === 1) await countdown(pref.delay, many + (okM ? 'Telefono in tasca, vai alla partenza' : 'Sensori non consentiti: userò solo il GPS') + (awake ? '' : '. Attenzione: lo schermo potrebbe spegnersi, imposta Blocco automatico su Mai'), 'prep');
      else await countdown(Math.max(20, pref.rec * 60), many + 'Recupero', 'recovery');
      const [c1, c2] = pref.official ? ['Ai vostri posti', 'Pronti'] : ['Pronti', 'Partenza'];
      show('cmd', c1.toUpperCase(), 'Prendi posizione'); say(c1); await wait(4);
      show('set', c2.toUpperCase(), 'Fermo, aspetta lo sparo'); say(c2);
      const delta = .9 + pref.min + Math.random() * Math.max(0, pref.max - pref.min);
      if (ctx.state !== 'running') await ctx.resume();
      const lat = ctx.outputLatency || ctx.baseLatency || 0, off = await audioOffset(), at = ctx.currentTime + delta, gunT = at - off + lat; fire(at); awakeCheck(); const gunCode = sync === null ? null : +(gunT - sync).toFixed(3);
      await wait(gunT - now());
      const dist = pref.dist, date = Date.now(), limit = gunCode === null ? Math.max(20, dist / 2.5 + 10) : Math.max(15, dist / 4 + 6); let arrived = null; stopAsked = false;
      for (;;) {
        check(); const el = now() - gunT, g = S.gps.filter(p => p.t >= gunT && p.speed >= 0); let d = 0; for (let i = 1; i < g.length; i++) d += (g[i].speed + g[i - 1].speed) / 2 * (g[i].t - g[i - 1].t);
        show('running', num(el, 1), `${dist} m`, 'Tieni premuto 1,5 s per fermare');
        if (arrived === null && d >= dist * 1.02) arrived = el;
        if ((arrived !== null && el > arrived + 3) || stopAsked || el > limit) break; await sleep(60);
      }
      show('calc', '…', 'Analizzo la corsa', ''); await sleep(60); check();
      let run = result(S.imu, S.gps, gunT, dist, date); if (!run && gunCode !== null) run = { id: date + '-' + Math.random().toString(36).slice(2, 7), date, d: dist, T: null }; if (run && gunCode !== null) run.gunCode = gunCode;
      if (!run) return finish(S.gps.filter(p => p.t > gunT && p.speed >= 0).length < 3 ? 'Il GPS non ha dato abbastanza dati. Riprova all\'aperto, con il segnale verde.' : `La corsa risulta più corta di ${dist} m: non posso calcolare il tempo.`);
      const old = weak(run) ? null : best(dist), bad = weak(run); runs.unshift(run); lastId = run.id; const stored = saveRuns();
      if (gunCode !== null) { if (pref.voice) say('Corsa finita. Leggi il numero sul telefono al traguardo.'); show('result', 'FATTO', 'Leggi il numero sul telefono al traguardo e scrivilo nella corsa.' + (stored ? '' : ' Memoria piena: elimina qualche corsa.'), 'Tieni premuto per chiudere'); await wait(8); S.imu = []; S.gps = []; continue; }
      if (pref.voice && bad) say('Segnale GPS troppo debole. Il tempo non è affidabile.'); else if (pref.voice) say(`${run.falseStart ? 'Falsa partenza. ' : ''}${dist} metri in ${num(run.T)} secondi.${!run.falseStart && old && run.T < timeOf(old) ? ' Nuovo record personale!' : ''} Velocità massima ${num(run.vmax * 3.6, 1)} chilometri orari.`);
      show('result', num(run.T), `secondi, ${bad ? 'NON AFFIDABILE: GPS troppo debole' : '± ' + num(run.sd)}. Massima ${num(run.vmax * 3.6, 1)} km/h${stored ? '' : '. Memoria piena: elimina qualche corsa.'}`, 'Tieni premuto per chiudere'); await wait(8);
      S.imu = []; S.gps = [];
    }
    const id = lastId; finish(); go('detail', id);
  } catch (e) {
    if (e instanceof Stopped) return;
    console.error(e); finish('Qualcosa è andato storto: ' + e.message);
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && busy()) finish('Lo schermo si è spento o hai lasciato l\'app: la prova è stata annullata. Usa l\'Accesso guidato (vedi Impostazioni).');
});
{ // pulsante da tenere premuto: niente tocchi accidentali
  const h = $('#hold'); let t0 = 0, raf = 0;
  const act = () => { if (phase === 'running') stopAsked = true; else { const id = lastId; finish(); if (id) go('detail', id); } };
  const tick = () => { const p = (performance.now() - t0) / 1500; h.style.setProperty('--p', Math.min(100, p * 100) + '%'); if (p >= 1) { up(); act(); } else raf = requestAnimationFrame(tick); };
  const up = () => { cancelAnimationFrame(raf); h.style.setProperty('--p', '0%'); };
  h.addEventListener('pointerdown', e => { e.preventDefault(); up(); t0 = performance.now(); tick(); }); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) h.addEventListener(n, up);
  h.addEventListener('keydown', e => { if (e.key === 'Enter') act(); });
  live.addEventListener('contextmenu', e => e.preventDefault());
}

// ---------- analisi ----------
function result(imuAbs, gpsAbs, gunT, d, date) {
  const imu = imuAbs.filter(q => q.t >= gunT - 4).map(q => ({ ...q, t: q.t - gunT })), g0 = gpsAbs.filter(q => q.t >= gunT - 15);
  if (!g0.length) return null; const o = g0[0], cl = Math.cos(o.lat * Math.PI / 180);
  const gps = g0.map(q => ({ ...q, t: q.t - gunT, x: (q.lon - o.lon) * 111320 * cl, y: (q.lat - o.lat) * 111320 }));
  return summarise(imu, gps, d, date);
}
function summarise(imu, gps, d, date) {
  if (!gps.some(p => p.speed >= 0)) return null;
  const r = Core.analyse(imu, gps, d, { k: calibration() }); if (!r || r.T === null || !isFinite(r.T)) return null;
  const DT = Core.DT, N = r.v.length - 1, end = Math.min(N, Math.round((r.T - r.t0) / DT)), sg = 10, w = []; for (let j = -30; j <= 30; j++) w.push(Math.exp(-.5 * (j / sg) ** 2)); const W = w.reduce((a, b) => a + b);
  const v = Array.from(r.v, (_, i) => { let x = 0; for (let j = -30; j <= 30; j++) if (i + j >= 0) x += w[j + 30] * r.v[Math.min(N, i + j)]; return x / W; });
  const acc = i => { const a = Math.max(0, i - 2), b = Math.min(N, i + 2); return (v[b] - v[a]) / ((b - a) * DT); };
  const cross = x => { for (let i = 1; i <= N; i++) if (r.s[i] >= x) return r.t0 + (i - 1 + (x - r.s[i - 1]) / Math.max(1e-9, r.s[i] - r.s[i - 1])) * DT; };
  const R = (x, n = 3) => +x.toFixed(n), curve = []; for (let i = 0; i <= Math.min(N, end + 100); i += 5) curve.push([R(r.t0 + i * DT, 2), R(r.s[i], 2), R(v[i]), R(acc(i), 2)]);
  let im = 0, am = 0; for (let i = 0; i <= end; i++) { if (v[i] > v[im]) im = i; am = Math.max(am, acc(i)); }
  const splits = []; let p = 0, f = 0; while (f < d - .01) { const to = Math.min(d, f + (d < 20 ? 5 : 10)), c = cross(to); splits.push([f, to, R(c - p), R(c)]); f = to; p = c; }
  const cad = []; for (let c = r.t0 + .6; c + .5 <= r.T + .1; c += .25) { const q = Core.cadence(imu, c - .6, c + .6); if (q) cad.push([R(c, 2), R(q, 2)]); }
  const mean = cad.length > 2 ? cad.reduce((a, q) => a + q[1], 0) / cad.length : null, during = gps.filter(q => q.t >= 0 && q.t <= r.T + 1), ha = during.map(q => q.hAcc).sort((a, b) => a - b);
  return { id: date + '-' + Math.random().toString(36).slice(2, 7), date, d, T: R(r.T), sd: R(r.sd), reaction: r.found ? R(r.t0) : null, falseStart: r.found && r.t0 < .1, vmax: R(v[im]), vmaxAt: R(r.s[im], 1), amax: R(am, 2), vend: R(v[end]), splits, cad, steps: mean ? Math.round(mean * (r.T - r.t0)) : null, curve, fixes: during.length, hAcc: ha.length ? ha[ha.length >> 1] : null, motion: r.useImu, kUsed: calibration() };
}
const lerp = (r, xi, yi, x) => { const c = r.curve, i = c.findIndex(p => p[xi] >= x); if (i < 1) return null; const a = c[i - 1], b = c[i]; return a[yi] + (x - a[xi]) / Math.max(1e-9, b[xi] - a[xi]) * (b[yi] - a[yi]); };
function demo() { // corsa simulata, con tempo vero noto
  const d = 100, A = 8.5 + Math.random() * 1.3, t1 = 1.05 + Math.random() * .3, t2 = 200, T = Core.timeAt(A, t1, t2, d), rt = .15 + Math.random() * .08, vE = A * Core.shape(T, t1, t2), g = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const V = m => m < T ? A * Core.shape(m, t1, t2) : Math.max(1.2, vE - 2.5 * (m - T)), imu = [], gps = [], f = 2.2 * 2 * Math.PI; let s = 0, pm = 0;
  for (let t = -4; t < T + 6; t += 1 / 60) { const m = t - rt, on = m > 0 ? Math.min(1, m / .3) : 0, n = m > 0 ? 1.5 : .1; imu.push({ t, ax: (m > 0 ? (V(m + .01) - V(Math.max(0, m - .01))) / .02 : 0) + on * 8 * Math.sin(f * m) + g() * n, ay: on * 3 * Math.sin(f * m + 2) + g() * n, az: on * 12 * Math.sin(2 * f * m) + g() * n, gx: on * 7 * Math.sin(f * m) + g() * .3, gy: g() * .3, gz: g() * .3 }); }
  for (let t = -8 + Math.random(); t < T + 6; t++) { const m = t - rt - .25; for (; pm < m; pm += .01) s += V(pm) * .01; const v = m > 0 ? V(m) : 0; gps.push({ t, x: s + g() * 1.5, y: g() * 1.5, speed: Math.max(0, v + g() * .2), speedAcc: -1, course: v > 1 ? (90 + g() * 4) : -1, hAcc: 4 }); }
  const r = summarise(imu, gps, d, Date.now()); if (r) { r.demo = true; r.truth = +(T + rt).toFixed(3); } return r;
}

// ---------- schermate ----------
let tab = 'run', detail = null, byDist = true;
const spd = v => pref.kmh ? v * 3.6 : v, unit = () => pref.kmh ? 'km/h' : 'm/s', when = d => new Date(d).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' });
const tile = (l, v, u = '', n = '') => `<div class="tile"><div class="sec">${l}</div><b>${v}</b> <span class="sec">${u}</span><div class="sec">${n}</div></div>`;
const stepper = (k, label) => `<div class="row"><span>${label}</span><span class="step"><button data-dec="${k}" aria-label="Meno">−</button><button data-inc="${k}" aria-label="Più">+</button></span></div>`;
function go(t, id) { tab = t; detail = id ?? null; for (const b of document.querySelectorAll('nav button')) b.toggleAttribute('aria-current', false), (b.dataset.tab === (t === 'detail' ? 'hist' : t)) && b.setAttribute('aria-current', 'page'); charts.length = 0; view.innerHTML = pages[t](); for (const c of charts.splice(0)) c(); if (t === 'run') { status(); startGps(); } scrollTo(0, 0); }
function status() {
  const el = $('#status'); if (!el) return; const a = Math.round(S.acc);
  const [c, t] = S.err && S.acc < 0 ? ['bad', S.err] : S.acc < 0 ? ['warn', 'Cerco il segnale GPS… esci all\'aperto e consenti la posizione.'] : a <= 6 ? ['good', `GPS ottimo (±${a} m)`] : a <= 15 ? ['warn', `GPS discreto (±${a} m): aspetta qualche secondo se puoi.`] : ['bad', `GPS debole (±${a} m): la misura sarà imprecisa.`];
  el.innerHTML = `<div class="note" style="--c:var(--${c})">${esc(t)}</div>` + (!navigator.wakeLock ? '<div class="note" style="--c:var(--warn)">Questo iPhone non può tenere acceso lo schermo da solo: imposta Blocco automatico su Mai mentre corri.</div>' : '') + '<div class="note">Volume al massimo, niente cuffie Bluetooth.</div>';
}
const DIST = [20, 30, 40, 50, 60, 80, 100, 110, 120, 150, 200, 300, 400];
const camCard = () => '<div class="card"><h2>Traguardo con fotocamera</h2>' + (sync !== null ? '<div class="note" style="--c:var(--good)">Sincronizzato, codice confermato. Tieni SprintLab aperta e lo schermo acceso fino alla corsa.</div>' : '<p class="sec">Il modo più preciso: un secondo telefono al traguardo vede quando passi. In pista non serve internet.</p><div class="note" style="--c:var(--warn)">Non sincronizzato</div>') + '<p style="margin:12px 0 6px"><b>Sull\'altro telefono</b>, quello all\'arrivo:</p><button style="width:100%" data-act="finishpage">Usa questo telefono al traguardo</button><p style="margin:14px 0 6px"><b>Sul telefono con cui corri:</b></p><button style="width:100%" data-act="sync">' + (sync !== null ? 'Sincronizza di nuovo' : 'Sincronizza') + '</button><button class="link" data-act="cam">Come si fa</button><div id="camhow" hidden><p>1. Quando hai internet, apri <b>' + esc(location.host + location.pathname.replace(/index\.html$/, '')) + '</b> sull\'altro telefono e tocca «Usa questo telefono al traguardo». Lascia la pagina aperta.<br>2. In pista tocca lì «Accendi la fotocamera» e sistemalo di lato all\'arrivo, a 3–4 m, in orizzontale.<br>3. Su questo telefono tocca Sincronizza e tienilo davanti a quella fotocamera. L\'altro mostra un codice: scrivilo qui.<br>4. Vai alla partenza e premi AVVIA.<br>5. Dopo la corsa copia qui il numero accanto alla tua foto.</p></div></div>';
const pages = {
  run: () => `<h1>SprintLab</h1><div class="card" id="status"></div>
<div class="card"><h2>Distanza</h2><div class="chips">${DIST.map(d => `<button class="chip" data-dist="${d}" aria-pressed="${pref.dist === d}">${d} m</button>`).join('')}<button class="chip" data-dist="x" aria-pressed="${!DIST.includes(pref.dist)}">${DIST.includes(pref.dist) ? 'Altro' : pref.dist + ' m'}</button></div><div id="custom" class="row" hidden><input type="text" id="cd" inputmode="numeric" placeholder="Metri, da 10 a 400" aria-label="Distanza in metri"><button data-act="cd">OK</button></div></div>
<div class="card"><h2>Tempo per prepararti</h2><div class="row"><input type="range" id="delay" min="5" max="60" step="5" value="${pref.delay}" aria-label="Secondi per prepararti"><b id="dl">${pref.delay} s</b></div></div>
<div class="card"><h2>Serie</h2>${stepper('reps', `Prove: ${pref.reps}`)}${pref.reps > 1 ? stepper('rec', `Recupero: ${num(pref.rec, 1)} min`) : ''}</div>
${camCard()}<button class="acc go" data-act="start">AVVIA</button><p class="sec" style="text-align:center;margin-top:8px">Sparo casuale fra ${pref.min} e ${pref.max} s dopo il secondo comando</p>`,
  hist: () => `<h1>Storico</h1>${runs.length ? runs.map(r => `<button class="run" data-open="${esc(r.id)}"><span><b>${r.d} m</b> ${best(r.d)?.id === r.id ? '★ record' : ''}${r.falseStart ? ' falsa partenza' : ''}${r.demo ? ' <span class="sec">simulata</span>' : ''}<br><span class="sec">${when(r.date)}</span></span><span style="text-align:right"><b>${toEnter(r) ? 'Da inserire' : num(timeOf(r)) + ' s'}</b><br><span class="sec">${r.official ? (r.cam ? 'traguardo' : 'ufficiale') : weak(r) ? 'GPS non affidabile' : 'max ' + num(spd(r.vmax), 1) + ' ' + unit()}</span></span></button>`).join('') : '<div class="card"><p>Ancora nessuna corsa.</p><button class="link" data-act="demo">Crea una corsa simulata</button></div>'}`,
  prog: () => {
    const ds = [...new Set(runs.map(r => r.d))].sort((a, b) => a - b); if (!ds.length) return '<h1>Progressi</h1><div class="card">Qui vedrai come migliori, distanza per distanza.</div>';
    const d = ds.includes(pref.pd) ? pref.pd : runs[0].d; let l = runs.filter(r => r.d === d && !r.falseStart && (r.official || !weak(r))); const real = l.filter(r => !r.demo); if (real.length) l = real; l = [...l].reverse(); const m = l.length ? Math.min(...l.map(timeOf)) : null;
    return `<h1>Progressi</h1><div class="chips" style="margin-bottom:12px">${ds.map(x => `<button class="chip" data-pd="${x}" aria-pressed="${x === d}">${x} m</button>`).join('')}</div>${m ? `<div class="tiles">${tile('Miglior tempo', num(m), 's')}${tile('Media ultime ' + Math.min(5, l.length), num(l.slice(-5).reduce((a, r) => a + timeOf(r), 0) / Math.min(5, l.length)), 's')}</div>` : ''}${l.length > 1 ? chart('Tempo', 'corsa', 's', l.map((r, i) => [i + 1, timeOf(r)]), { zero: false, dots: true, xd: 0, d: 2 }) + ((l = l.filter(r => r.vmax && !weak(r))).length > 1 ? chart('Velocità massima', 'corsa', unit(), l.map((r, i) => [i + 1, spd(r.vmax)]), { zero: false, dots: true, xd: 0 }) : '') : '<div class="card">Servono almeno due corse per il grafico.</div>'}`;
  },
  detail: () => {
    const r = runs.find(q => q.id === detail); if (!r) return pages.hist(); const b = r.demo ? null : best(r.d, r.id), T = timeOf(r), t30 = r.curve && r.d > 30 ? lerp(r, 1, 0, 30) : null, xi = byDist ? 1 : 0;
    const ser = (q, f) => { const o = []; for (const p of q.curve) if (p[1] <= q.d && !(o.length && p[xi] <= o[o.length - 1][0])) o.push([p[xi], f(p)]); return o; };
    const cam = r.gunCode == null ? '' : `<div class="card"><h2>Numero al traguardo</h2><p class="sec">Copia il numero accanto alla tua foto: sarà circa fra ${num(r.gunCode + r.d / 10)} e ${num(r.gunCode + r.d / 5 + 1)}.</p><div class="row"><input type="text" id="cam" inputmode="decimal" value="${r.cam ? num(r.official + r.gunCode) : ''}" aria-label="Numero letto al traguardo"><button data-act="camtime">Salva</button></div><p id="cammsg" class="sec"></p></div>`;
    let fly = null; if (r.curve && r.d >= 60) for (let f = 10; f <= r.d - 30; f += 5) { const x = lerp(r, 1, 0, f), y = lerp(r, 1, 0, f + 30); if (x && y && (!fly || y - x < fly[1])) fly = [f, y - x]; }
    return `<button class="link" data-tab="hist">‹ Storico</button><div class="hero"><span class="sec">${r.d} m · ${when(r.date)}</span><b>${T && !toEnter(r) ? num(T) + ' s' : '–'}</b><span class="sec">${r.official ? (r.cam ? 'dalla fotocamera al traguardo' : 'tempo ufficiale') + (r.T ? ' (stima GPS: ' + num(r.T) + ' s)' : '') : toEnter(r) ? 'inserisci il numero letto al traguardo' : weak(r) ? 'non affidabile: GPS troppo debole' : '± ' + num(r.sd) + ' s'}</span>${!r.curve ? '' : weak(r) || (r.official && Math.abs(r.T / r.official - 1) > .05) ? '<br><span class="sec">Velocità, grafici e intertempi di questa corsa non sono attendibili.</span>' : ''}${r.demo ? `<br>Corsa simulata, tempo vero ${num(r.truth)} s` : ''}${r.falseStart ? '<br>⚑ Falsa partenza' : b && !toEnter(r) ? `<br>${T < timeOf(b) ? '★ Record: ' + num(timeOf(b) - T) + ' s meglio' : '+' + num(T - timeOf(b)) + ' s dal migliore'}` : ''}</div>${cam}${!r.curve ? '<div class="card">Il GPS non ha dato dati sufficienti: per questa corsa c\'è solo il tempo.</div>' : `
<div class="tiles">${tile('Velocità massima', num(spd(r.vmax), 1), unit(), `a ${Math.round(r.vmaxAt)} m`)}${tile('Velocità media', num(spd(r.d / T), 1), unit())}${tile('Accelerazione massima', num(r.amax, 1), 'm/s²')}${tile('Reazione', r.reaction === null ? '–' : num(r.reaction, 2), 's', r.reaction === null ? 'non rilevata' : num(T - r.reaction) + ' s dal movimento')}${t30 ? tile('0–30 m', num(t30), 's') : ''}${fly ? tile('30 m lanciati', num(fly[1]), 's', `da ${fly[0]} a ${fly[0] + 30} m`) : ''}${r.steps ? tile('Passi', r.steps, '', `stimati, media ${num(r.d / r.steps)} m`) : ''}${tile('Calo finale', num(Math.max(0, (1 - r.vend / r.vmax) * 100), 1), '%')}</div>
<div class="chips" style="grid-template-columns:1fr 1fr;margin-bottom:12px"><button class="chip" data-x="1" aria-pressed="${byDist}">Per distanza</button><button class="chip" data-x="0" aria-pressed="${!byDist}">Per tempo</button></div>
${chart('Velocità', byDist ? 'm' : 's', unit(), ser(r, p => spd(p[2])), { cmp: b && b.curve ? ser(b, p => spd(p[2])) : null })}${chart('Accelerazione', byDist ? 'm' : 's', 'm/s²', ser(r, p => p[3]))}${chart('Distanza nel tempo', 's', 'm', r.curve.map(p => [p[0], p[1]]))}${r.cad.length > 2 ? chart('Frequenza dei passi', 's', 'passi/s', r.cad, { zero: false, d: 2 }) : ''}
<div class="card"><h2>Intertempi</h2><table><tr><th>Tratto<th>Tempo<th>Totale<th>${unit()}</tr>${r.splits.map(([f, t, x, c]) => `<tr><td>${f}–${t} m<td>${num(x)}<td>${num(c)}<td>${num(spd((t - f) / x), 1)}</tr>`).join('')}</table></div>
<div class="card"><h2>Qualità della misura</h2><div class="note" style="--c:var(--${r.hAcc && r.hAcc <= 8 ? 'good' : 'warn'})">${r.fixes} punti GPS, precisione ±${r.hAcc ? Math.round(r.hAcc) : '?'} m</div><div class="note" style="--c:var(--${r.motion ? 'good' : 'warn'})">${r.motion ? 'Sensori di movimento usati' : 'Solo GPS: sensori non utilizzabili'}</div></div>`}
<div class="card">${r.demo ? '' : `<h2>Tempo ufficiale</h2><p class="sec">Da fotocellule o cronometro, dallo sparo: calibra le corse successive.</p><div class="row"><input type="text" id="off" inputmode="decimal" placeholder="es. 12,34" value="${r.official ? num(r.official) : ''}" aria-label="Tempo ufficiale in secondi"><button data-act="off">Salva</button></div><p id="offmsg" class="sec"></p>`}<h2 style="margin-top:12px">Note</h2><textarea id="notes" rows="2" aria-label="Note">${esc(r.notes || '')}</textarea>${r.curve ? '<button class="link" data-act="csv">Esporta CSV</button><br>' : ''}<button class="link danger" data-act="del">Elimina corsa</button></div>`;
  },
  set: () => `<h1>Impostazioni</h1><div class="card"><h2>Partenza</h2>${stepper('min', `Attesa minima: ${pref.min} s`)}${stepper('max', `Attesa massima: ${pref.max} s`)}<label class="row">Comandi «Ai vostri posti, pronti»<input type="checkbox" data-bool="official" ${pref.official ? 'checked' : ''}></label><label class="row">Risultato a voce<input type="checkbox" data-bool="voice" ${pref.voice ? 'checked' : ''}></label><label class="row">Velocità in km/h<input type="checkbox" data-bool="kmh" ${pref.kmh ? 'checked' : ''}></label><button class="link" data-act="gun">Ascolta lo sparo</button></div>
<div class="card"><h2>Evita i tocchi in tasca</h2><p>Lo schermo resta acceso mentre corri. Con l'<b>Accesso guidato</b> il telefono ignora i tocchi: Impostazioni iPhone › Accessibilità › Accesso guidato › attiva. Poi, in SprintLab, premi AVVIA, clicca tre volte il tasto laterale, in Opzioni spegni «Tocco» e avvia. Tre clic e il codice per uscire. Fallo durante il conto alla rovescia, con un timer lungo.</p></div>
<div class="card"><h2>Precisione</h2><p>Correzione attuale: ${num((calibration() - 1) * 100, 1)} %, da ${runs.filter(r => r.k).length} corse con tempo ufficiale. Il GPS dà circa un punto al secondo; il margine è scritto accanto a ogni tempo.</p></div>
<div class="card"><h2>Dati</h2><p class="sec">Restano solo su questo telefono. Se cancelli i dati di Safari o l'icona, si perdono.</p><button class="link" data-act="demo">Crea corsa simulata</button><br><button class="link" data-act="backup">Esporta tutte le corse</button></div>`
};

// ---------- grafici ----------
const charts = []; let cid = 0;
function chart(title, xu, yu, a, o = {}) { const id = 'c' + ++cid; charts.push(() => draw(id, xu, yu, a, o)); return `<div class="card"><h2>${title}</h2><p class="sec" id="${id}r">Tocca il grafico per leggere i valori (${yu})</p><svg id="${id}" role="img" aria-label="${title}"></svg>${o.cmp ? '<div class="key"><span><i style="background:var(--s1)"></i>Questa corsa</span><span><i style="background:var(--s2)"></i>Migliore</span></div>' : ''}</div>`; }
function draw(id, xu, yu, a, o) {
  const svg = $('#' + id), W = svg.clientWidth || 320, H = 200, L = 36, B = 22, d = o.d ?? 1; if (!a.length) return;
  const all = a.concat(o.cmp || []), xs = all.map(p => p[0]), ys = all.map(p => p[1]); let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); if (o.zero !== false) y0 = Math.min(0, y0); if (x1 === x0) x1++; if (y1 === y0) { y1 += .5; y0 -= .5; }
  const nice = (lo, hi, n) => { const r = (hi - lo) / n, m = 10 ** Math.floor(Math.log10(r)), s = [1, 2, 5, 10].map(k => k * m).find(k => k >= r); return s; }, sy = nice(y0, y1, 4); y0 = Math.floor(y0 / sy) * sy; y1 = Math.ceil(y1 / sy) * sy; const sx = o.dots ? Math.max(1, Math.ceil((x1 - x0) / 6)) : nice(x0, x1, 5);
  const X = x => L + 6 + (x - x0) / (x1 - x0) * (W - L - 16), Y = y => H - B - (y - y0) / (y1 - y0) * (H - B - 10), line = p => 'M' + p.map(q => X(q[0]).toFixed(1) + ' ' + Y(q[1]).toFixed(1)).join('L'); let s = '';
  const dec = v => Math.max(0, -Math.floor(Math.log10(v) + 1e-9)); for (let y = y0; y <= y1 + sy / 2; y += sy) s += `<path d="M${L} ${Y(y)}H${W}" stroke="var(--grid)"/><text x="${L - 4}" y="${Y(y) + 4}" text-anchor="end">${num(y, dec(sy))}</text>`;
  for (let x = Math.ceil(x0 / sx) * sx; x <= x1 + 1e-9; x += sx) s += `<text x="${X(x)}" y="${H - 4}" text-anchor="middle">${num(x, dec(sx))}</text>`;
  if (o.cmp) s += `<path d="${line(o.cmp)}" fill="none" stroke="var(--s2)" stroke-width="2" stroke-dasharray="5 4"/>`; s += `<path d="${line(a)}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round"/>`; if (o.dots) s += a.map(p => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="4" fill="var(--s1)" stroke="var(--card)" stroke-width="2"/>`).join('');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = s + `<path class="cur" stroke="var(--sec)" d=""/>`;
  const near = (l, x) => l.reduce((m, p) => Math.abs(p[0] - x) < Math.abs(m[0] - x) ? p : m), read = e => { const x = x0 + (e.clientX - svg.getBoundingClientRect().left - L - 6) / (W - L - 16) * (x1 - x0), p = near(a, x); svg.querySelector('.cur').setAttribute('d', `M${X(p[0])} 6V${H - B}`); $('#' + id + 'r').textContent = `${xu === 'corsa' ? 'Corsa ' + p[0] : num(p[0], 1) + ' ' + xu}: ${num(p[1], d)} ${yu}` + (o.cmp ? ` · migliore ${num(near(o.cmp, x)[1], d)}` : ''); };
  svg.onpointerdown = read; svg.onpointermove = read;
}

// ---------- azioni ----------
async function share(name, text, type) { const f = new File([text], name, { type }); try { if (navigator.canShare?.({ files: [f] })) return await navigator.share({ files: [f] }); } catch { return; } const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9000); }
const LIM = { reps: [1, 12, 1], rec: [.5, 20, .5], min: [1, 20, 1], max: [1, 20, 1] };
function setOfficial(r, t) { const at = r.curve && lerp(r, 0, 1, t), kk = at && r.kUsed * r.d / at; r.official = t; if (kk > .9 && kk < 1.1 && !weak(r)) r.k = kk; else delete r.k; }
let delArm = 0;
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || busy()) return; const D = b.dataset, r = runs.find(q => q.id === detail);
  if (D.tab) return go(D.tab); if (D.open) return go('detail', D.open);
  if (D.dist === 'x') { $('#custom').hidden = false; return $('#cd').focus(); } if (D.dist) { setPref('dist', +D.dist); return go('run'); }
  if (D.pd) { setPref('pd', +D.pd); return go('prog'); } if (D.x) { const y = scrollY; byDist = D.x === '1'; go('detail', detail); return scrollTo(0, y); }
  const k = D.inc || D.dec; if (k) { const [lo, hi, s] = LIM[k]; setPref(k, Math.min(hi, Math.max(lo, pref[k] + (D.inc ? s : -s)))); if (k === 'min' && pref.max < pref.min) setPref('max', pref.min); if (k === 'max' && pref.min > pref.max) setPref('min', pref.max); const y = scrollY; go(tab); return scrollTo(0, y); }
  switch (D.act) {
    case 'start': return void start();
    case 'gun': return void audio().then(() => fire(ctx.currentTime + .05));
    case 'sync': return void flash();
    case 'finishpage': return void (location.href = 'traguardo.html');
    case 'cam': return void ($('#camhow').hidden = !$('#camhow').hidden);
    case 'camtime': {
      const v = $('#cam').value.trim(), t = +v.replace(',', '.') - r.gunCode; if (!v) { delete r.official; delete r.cam; delete r.k; saveRuns(); return go('detail', r.id); }
      if (!(t > r.d / 13 && t < r.d)) { $('#cammsg').textContent = 'Questo numero non corrisponde alla corsa: controlla di aver scelto la foto giusta.'; return; }
      setOfficial(r, +t.toFixed(3)); r.cam = true; saveRuns(); return go('detail', r.id);
    }
    case 'cd': { const v = Math.round(+$('#cd').value.replace(',', '.')); if (v >= 10 && v <= 400) { setPref('dist', v); go('run'); } return; }
    case 'demo': { const q = demo(); if (q) { runs.unshift(q); saveRuns(); go('detail', q.id); } return; }
    case 'off': {
      const v = $('#off').value.trim(), m = $('#offmsg'); if (!v) { delete r.official; delete r.k; saveRuns(); return go('detail', r.id); }
      const t = +v.replace(',', '.'), ok = t; if (!(t > r.d / 13 && t < r.d)) { m.textContent = 'Scrivi il tempo in secondi, per esempio 7,49.'; return; }
      setOfficial(r, ok); delete r.cam; saveRuns(); return go('detail', r.id);
    }
    case 'csv': return void share(`sprint-${r.d}m.csv`, 'tempo_s;distanza_m;velocita_ms;accelerazione_ms2\n' + r.curve.map(p => p.join(';')).join('\n'), 'text/csv');
    case 'backup': return void share('sprintlab-corse.json', JSON.stringify(runs), 'application/json');
    case 'del': if (Date.now() - delArm > 4000) { delArm = Date.now(); b.textContent = 'Tocca ancora per eliminare: non si può annullare'; return; } delArm = 0; runs = runs.filter(q => q !== r); saveRuns(); return go('hist');
  }
});
document.addEventListener('input', e => { const t = e.target; if (t.id === 'delay') { setPref('delay', +t.value); $('#dl').textContent = t.value + ' s'; } if (t.dataset.bool) setPref(t.dataset.bool, t.checked); if (t.id === 'notes') { const r = runs.find(q => q.id === detail); if (r) { r.notes = t.value; saveRuns(); } } });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});
go('run');
}
