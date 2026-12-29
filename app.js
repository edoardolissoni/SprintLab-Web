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
    el.innerHTML = '<h1>Che codice mostra l\'altro telefono?</h1><p class="sec">Se ha visto i lampi, mostra un codice di due cifre. Se non lo mostra, non è sincronizzato: riprova più vicino, con la luminosità al massimo.</p><div class="row" style="margin:16px 0"><input type="text" id="code" inputmode="numeric" maxlength="2" autocomplete="off" aria-label="Codice di due cifre"><button class="acc" id="codeok">Conferma</button></div><p id="codemsg" style="color:#ff8483;min-height:24px"></p><button id="codere">Ripeti i lampi</button> <button id="codetap">Sincronizza a mano</button> <button class="link" id="codeno">Annulla</button>';
    document.body.append(el); const end = r => { clearInterval(iv); el.remove(); done(r); }, iv = setInterval(() => mine !== token && end('no'), 200);
    const test = () => { if ($('#code').value.trim() === String(code)) end('ok'); else $('#codemsg').textContent = 'Codice sbagliato: i telefoni non sono sincronizzati.'; };
    $('#codeok').onclick = test; $('#code').onkeydown = e => { if (e.key === 'Enter') test(); }; $('#codere').onclick = () => end('again'); $('#codetap').onclick = () => end('taps'); $('#codeno').onclick = () => end('no');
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
  phase = 'idle'; if (answer === 'again') return flash(); if (answer === 'taps') return taps();
  if (answer !== 'ok' || Math.abs(performance.now() - Date.now() - p0) > 40) return go('run');
  sync = d.reduce((a, b) => a + b) / d.length + .025; // + ritardo medio con cui lo schermo mostra il fotogramma
  tick0 = [Date.now(), performance.now()]; phase = 'idle'; check();
}

// ---------- timer uguale sui due telefoni ----------
const LAG = .025; // ritardo medio con cui lo schermo mostra un fotogramma
const elapsed = () => performance.now() / 1000 + LAG - sync;
let miniId = 0;
function mini() { const me = ++miniId, step = () => { const e = $('#mini'); if (me !== miniId || !e || sync === null) return; e.textContent = num(elapsed()); requestAnimationFrame(step); }; step(); }
function overlay(html) { const el = document.createElement('div'); el.className = 'full'; el.innerHTML = html; document.body.append(el); return el; }
/** confronto: numero grande, barra che si riempie ogni secondo, lampo bianco a ogni secondo intero (lo misura la fotocamera dell'altro telefono) */
async function check(msg) {
  if (busy() || sync === null) return; const mine = ++token; phase = 'sync'; await keepAwake();
  const el = overlay('<h2>I due timer sono uguali?</h2><p class="sec">' + (msg || 'Metti i telefoni vicini. Per la misura esatta tieni questo schermo davanti alla fotocamera dell\'altro telefono per 6 secondi: ti dice lo scarto.') + '</p><div class="clock" role="timer"></div><div class="track"><i></i></div><button class="acc" data-k="ok">Sì, sono uguali</button><button data-k="taps">Non coincidono: tocca insieme</button><button data-k="flash">Rifai i lampi</button>');
  const ck = el.querySelector('.clock'), bar = el.querySelector('i'), done = await new Promise(res => {
    el.addEventListener('click', e => { const k = e.target.dataset.k; if (k) res(k); });
    const step = () => { if (mine !== token || sync === null) return res(''); const t = elapsed(), f = t - Math.floor(t); ck.textContent = num(t); ck.classList.toggle('on', f < .25); el.style.background = f < .25 ? '#fff' : '#000'; el.style.color = f < .25 ? '#000' : '#fff'; bar.style.transform = 'scaleX(' + f + ')'; requestAnimationFrame(step); }; step(); });
  el.remove(); if (mine !== token) return; phase = 'idle'; if (done === 'taps') return taps(); if (done === 'flash') return flash(); go('run');
}
const TAPS = 5;
/** sincronizzazione a mano: stessi tocchi sui due telefoni, lo zero è la media dei cinque istanti */
async function taps() {
  if (busy()) return; const mine = ++token; phase = 'sync'; sync = null; await keepAwake(); const el = overlay('<h2>Tocca insieme sui due telefoni</h2><p class="sec">Metti i telefoni vicini, un pollice su ciascuno. Tocca i due pulsanti nello stesso istante, 5 volte, circa una al secondo.</p><div class="clock" role="button" tabindex="0" style="background:var(--acc);color:#0b0b0b">0/5</div><button data-k="re">Ricomincia</button><button data-k="no">Annulla</button>');
  const pad = el.querySelector('.clock'); let t = [];
  const done = await new Promise(res => {
    const iv = setInterval(() => { if (mine !== token) { clearInterval(iv); res('no'); } }, 200), end = k => { clearInterval(iv); res(k); };
    const hit = e => { e.preventDefault(); const n = performance.now(), x = (e.timeStamp > 0 && n - e.timeStamp >= 0 && n - e.timeStamp < 500 ? e.timeStamp : n) / 1000; if (t.length && x - t[t.length - 1] < .2) return; t.push(x); pad.textContent = t.length + '/5'; pad.style.opacity = .6; setTimeout(() => { pad.style.opacity = 1; }, 90); if (t.length === TAPS) end('ok'); };
    pad.addEventListener('pointerdown', hit); el.addEventListener('click', e => { const k = e.target.dataset.k; if (k === 're') { t = []; pad.textContent = '0/5'; } else if (k) end(k); }); });
  el.remove(); if (mine !== token) return; phase = 'idle'; if (done !== 'ok') return go('run');
  sync = t.reduce((a, b) => a + b) / TAPS; tick0 = [Date.now(), performance.now()];
  check('Durata dei tuoi 5 tocchi: <b>' + num(t[TAPS - 1] - t[0]) + ' s</b>. L\'altro telefono deve mostrare quasi lo stesso valore (al massimo 0,05 di differenza), altrimenti rifalli.');
}

// ---------- sequenza ----------
let token = 0, phase = 'idle', stopAsked = false, lastId = null;
const busy = () => !['idle', 'done', 'error'].includes(phase);
function show(p, big, cap, hold = 'Tieni premuto 1,5 s per annullare') {
  phase = p; live.className = 'on ' + p; $('#big').textContent = big; $('#big').className = /^[\d:,]*$/.test(big) ? '' : 'word'; $('#cap').textContent = cap; $('#hold').textContent = hold; $('#hold').hidden = !hold;
}
function finish(msg) { // chiude la prova; msg = errore da mostrare
  if (lastId) sync = null; // corsa fatta: per la prossima va rifatta la sincronizzazione
  token++; S.on = false; for (const s of shots) { try { s.stop(); } catch {} } shots.clear(); for (const x of document.querySelectorAll('.full')) x.remove();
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
    const id = lastId; finish(); part = 'sum'; go('detail', id);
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
  const act = () => { if (phase === 'running') stopAsked = true; else { const id = lastId; finish(); part = 'sum'; if (id) go('detail', id); } };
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
  return { id: date + '-' + Math.random().toString(36).slice(2, 7), date, d, T: R(r.T), sd: R(r.sd), reaction: r.found ? R(r.t0) : null, falseStart: r.found && r.t0 < .1, vmax: R(v[im]), vmaxAt: R(r.s[im], 1), amax: R(am, 2), vend: R(v[end]), splits, cad, steps: mean ? Math.round(mean * (r.T - r.t0)) : null, curve, g: gps.filter(q => q.speed >= 0 && q.t > -.5 && q.t < r.T + 1).map(q => [R(q.t, 2), R(q.speed, 2)]), fixes: during.length, hAcc: ha.length ? ha[ha.length >> 1] : null, motion: r.useImu, kUsed: calibration() };
}
const lerp = (r, xi, yi, x) => { const c = r.curve, i = c.findIndex(p => p[xi] >= x); if (i < 1) return null; const a = c[i - 1], b = c[i]; return a[yi] + (x - a[xi]) / Math.max(1e-9, b[xi] - a[xi]) * (b[yi] - a[yi]); };
function demo() { // corsa simulata, con tempo vero noto
  const d = 100, A = 8.5 + Math.random() * 1.3, t1 = 1.05 + Math.random() * .3, t2 = 200, T = Core.timeAt(A, t1, t2, d), rt = .15 + Math.random() * .08, vE = A * Core.shape(T, t1, t2), g = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const V = m => m < T ? A * Core.shape(m, t1, t2) : Math.max(1.2, vE - 2.5 * (m - T)), imu = [], gps = [], f = 2.2 * 2 * Math.PI; let s = 0, pm = 0;
  for (let t = -4; t < T + 6; t += 1 / 60) { const m = t - rt, on = m > 0 ? Math.min(1, m / .3) : 0, n = m > 0 ? 1.5 : .1; imu.push({ t, ax: (m > 0 ? (V(m + .01) - V(Math.max(0, m - .01))) / .02 : 0) + on * 8 * Math.sin(f * m) + g() * n, ay: on * 3 * Math.sin(f * m + 2) + g() * n, az: on * 12 * Math.sin(2 * f * m) + g() * n, gx: on * 7 * Math.sin(f * m) + g() * .3, gy: g() * .3, gz: g() * .3 }); }
  for (let t = -8 + Math.random(); t < T + 6; t++) { const m = t - rt - .25; for (; pm < m; pm += .01) s += V(pm) * .01; const v = m > 0 ? V(m) : 0; gps.push({ t, x: s + g() * 1.5, y: g() * 1.5, speed: Math.max(0, v + g() * .2), speedAcc: -1, course: v > 1 ? (90 + g() * 4) : -1, hAcc: 4 }); }
  const r = summarise(imu, gps, d, Date.now()); if (r) { r.demo = true; r.truth = +(T + rt).toFixed(3); } return r;
}


// ---------- analisi della corsa ----------
let part = 'sum', sim = { v: 0, a: 0, e: 0, r: 0 }; const memo = new Map();
const badGps = r => weak(r) || !!(r.official && r.T && Math.abs(r.T / r.official - 1) > .05); // il GPS non va d'accordo con il tempo vero
function profile(r) { // profili compatibili con la corsa; usa anche i tempi alla fotocamera su altre distanze negli ultimi 45 giorni
  if (r.falseStart || toEnter(r)) return null;
  const by = {}; if (r.official) for (const q of runs) if (q.official && q.d !== r.d && !q.falseStart && q.d <= 200 && Math.abs(q.date - r.date) < 45 * 864e5 && (!by[q.d] || q.official < by[q.d])) by[q.d] = q.official;
  const others = Object.entries(by).map(([d, T]) => ({ d: +d, T })), key = r.id + timeOf(r) + JSON.stringify(others); if (!memo.has(key)) { if (memo.size > 60) memo.clear(); memo.set(key, Coach.fit(r, { gpsOk: !!r.curve && !badGps(r), others })); } return memo.get(key);
}
const BADGE = { ok: ['good', '✓', 'Bene'], low: ['warn', '↓', 'Da migliorare'], high: ['s1', '↑', 'Punto forte'], unsure: ['sec', '?', 'Non si può dire'], info: ['sec', 'i', 'Informativo'] };
const badge = (v, id) => { let b = BADGE[v]; if (v === 'high' && ['loss', 'rt'].includes(id)) b = ['warn', '↑', 'Da migliorare']; if (['cad', 'len'].includes(id) && v !== 'ok' && v !== 'unsure' && v !== 'info') b = ['warn', v === 'low' ? '↓' : '↑', v === 'low' ? 'Basso' : 'Alto']; return '<span class="badge" data-i="' + b[1] + '" style="--c:var(--' + b[0] + ')">' + b[2] + '</span>'; };
const val = q => { const f = q.unit === 'v' ? spd : x => x, u = q.unit === 'v' ? unit() : q.unit, p = x => num(f(x), q.dec); return '<b>' + p(q.s.m) + '</b> <span class="sec">' + u + (q.s.lo !== null && p(q.s.lo) !== p(q.s.hi) ? ' · fra ' + p(q.s.lo) + ' e ' + p(q.s.hi) : '') + '</span>'; };
const rep = (r, P) => Coach.report(r, P, { sex: pref.sex, height: +pref.height || 0, weak: badGps(r), goal: goalOf(r.d) });
const QUAL = [['bad', 'Affidabilità bassa: il GPS era debole e manca un tempo preciso. Prendi tutto come indicazione.'], ['warn', 'Affidabilità media.'], ['good', 'Affidabilità buona: tempo della fotocamera o ufficiale e GPS che concordano.']];
function quality(r, R, P) { let [c, t] = QUAL[R.quality]; if (R.quality === 1) t += r.official ? (P.ev ? ' Il tempo è preciso; il resto è ricostruito anche dagli altri tuoi tempi, senza GPS.' : ' Il tempo è preciso, ma il GPS no: velocità e accelerazione sono ricostruite dal solo tempo.') : ' Il tempo viene dal GPS, senza fotocamera al traguardo.'; return '<div class="note" style="--c:var(--' + c + ')">' + t + '</div>'; }
const tipHtml = t => '<div class="tip' + (t.sure ? '' : ' soft') + '"><b>' + t.title + '</b><p>' + t.why + '</p><p class="sec">' + t.how + '</p></div>';
const NOFIT = '<div class="card">Per questa corsa non c\'è ancora un\'analisi: serve un tempo valido, senza falsa partenza. Se hai usato la fotocamera, inserisci prima il numero letto al traguardo.</div>';
const you = () => pref.sex && pref.height ? '' : '<div class="card"><h2>Per confronti giusti</h2><p class="sec">Servono solo ai valori di riferimento e restano su questo telefono.</p>' + youRows() + '</div>';
const youRows = () => '<label class="row">Riferimenti<select data-sel="sex"><option value="">Scegli</option><option value="m"' + (pref.sex === 'm' ? ' selected' : '') + '>Uomini</option><option value="f"' + (pref.sex === 'f' ? ' selected' : '') + '>Donne</option></select></label><label class="row">Altezza in cm<input type="text" inputmode="numeric" data-num="height" value="' + esc(pref.height || '') + '" style="width:110px" placeholder="es. 178"></label>';
const goalOf = d => (pref.goals || {})[d] || null;

const catOf = r => toEnter(r) || (!r.official && weak(r)) || r.falseStart ? null : Coach.level(r.d, timeOf(r), pref.sex);
function ladderCard(d, T) {
  const L = Coach.level(d, T, pref.sex); return '<div class="card"><h2>Categorie sui ' + d + ' m, ' + (pref.sex === 'f' ? 'donne' : 'uomini') + '</h2><table class="lad"><tr><th>Categoria<th>Tempo da fare</tr>' + Coach.ladder(d, pref.sex).map(q => '<tr' + (q.i === L.i ? ' class="me" aria-current="true"' : '') + '><td>' + q.name + (q.i === L.i ? ' · tu, ' + num(T) + ' s' : '') + '<td>' + (q.T ? num(q.T) + ' s' : 'oltre') + '</tr>').join('') + '</table>' + (L.next ? '<p class="read">Per <b>' + L.next[1] + '</b> ti mancano ' + num(T - Coach.record(d, pref.sex) / L.next[0] * 100) + ' s.</p>' : '<p class="read">Sei nella categoria più alta.</p>') + '<p class="sec">Valori per adulti, con partenza allo sparo. «Olimpico» parte dal minimo per i Giochi di Parigi 2024 (100, 200 e 400 m), riportato a questa distanza. Le altre soglie sono indicative.' + (pref.sex ? '' : ' Scegli uomini o donne nelle Impostazioni.') + '</p></div>';
}
function summary(r) {
  const P = profile(r); if (!P) return NOFIT; const R = rep(r, P), sure = R.tips.filter(t => t.sure), good = R.rows.filter(q => q.verdict === 'ok' || (q.id === 'vmax' || q.id === 'a0') && q.verdict === 'high');
  return '<div class="card"><h2>In breve</h2><p>' + r.d + ' m in ' + num(timeOf(r)) + ' s. Categoria: <b>' + R.level.name + '</b> (' + num(R.level.pct, 0) + '% della velocità media del primato mondiale' + (pref.sex === 'f' ? ' femminile' : ' maschile') + ')' + (R.level.next ? '. Per ' + R.level.next[1] + ' serve circa ' + num(Coach.record(r.d, pref.sex) / R.level.next[0] * 100) + ' s' : '') + '.</p>' + quality(r, R, P) + (good.length ? '<p class="read">Va bene: ' + good.map(q => q.name.toLowerCase()).join(', ') + '.</p>' : '') + (sure.length ? '<p class="read">Da migliorare: ' + sure.map(q => q.title.toLowerCase()).join(', ') + '.</p>' : '<p class="read">Nessun punto debole certo con questi dati.</p>') + '<button class="link" data-part="ana">Vedi la categoria di ogni voce ›</button></div>' + ladderCard(r.d, timeOf(r)) + '<div class="card"><h2>Cosa fare adesso</h2>' + R.tips.slice(0, 3).map(tipHtml).join('') + '<p class="sec">Sono indicazioni generali di preparazione atletica. Scaldati sempre, lascia 48 ore fra due allenamenti intensi e fermati se senti dolore.</p></div>';
}
const infoBtn = id => INFO[id] ? '<button class="inf" data-info="' + id + '" aria-label="Informazioni su ' + esc(INFO[id].t) + '"></button>' : '';
const segs = g => '<div class="gr" role="img" aria-label="' + catText(g) + '">' + Coach.NAMES.map((_, i) => '<i class="' + (i === g.i ? 'x' : i >= g.a && i <= g.b ? 'w' : '') + '"></i>').join('') + '</div>';
const catText = g => Coach.NAMES[g.i] + (g.a !== g.b ? ' (fra ' + Coach.NAMES[g.a] + ' e ' + Coach.NAMES[g.b] + ')' : '');
function profileCard(r, R) { // ogni voce sulla stessa scala di dieci categorie
  const L = R.rows.filter(q => q.g), s = R.spread, avg = R.rows.find(q => q.id === 'avg').g, vv = R.rows.find(q => q.id === 'vmax').verdict; let t = 'Il tuo tempo vale <b>' + avg.name + '</b>. ';
  if (!R.ev) t += 'Per questa corsa conosco solo il tempo, quindi velocità e accelerazione seguono per forza la sua categoria. Serve un buon GPS o un tempo della fotocamera su un\'altra distanza, per esempio 30 m, per vederle separate.';
  else if (!s && ['low', 'high'].includes(vv)) t += 'Le voci sono a livelli vicini, ma ' + (vv === 'low' ? 'la velocità massima è un po\' indietro rispetto all\'accelerazione.' : 'l\'accelerazione è un po\' indietro rispetto alla velocità massima.');
  else if (!s) t += 'Le voci sono tutte più o meno allo stesso livello: sei equilibrato.';
  else t += (s.sure ? 'Il tuo punto più alto è' : 'Sembra che il tuo punto più alto sia') + ' <b>' + s.hi.name.toLowerCase() + '</b> (' + s.hi.g.name + '), il più basso <b>' + s.lo.name.toLowerCase() + '</b> (' + s.lo.g.name + ').' + (s.sure ? '' : ' I margini si sovrappongono: è un indizio, non una certezza.');
  return '<div class="card"><h2>Il tuo profilo per categorie</h2><p>' + t + '</p>' + L.map(q => '<div class="pf"><div class="top"><span>' + q.name + '</span><b>' + q.g.name + '</b></div>' + segs(q.g) + '</div>').join('') + '<p class="sec">Da sinistra, Principiante; a destra, Élite mondiale. Verde acceso: la tua categoria. Verde scuro: le altre possibili, dato il margine.</p></div>';
}
function openInfo(id) {
  const q = INFO[id]; if (!q) return; const r = runs.find(x => x.id === detail), P = r && profile(r), row = P && rep(r, P).rows.find(x => x.id === id), g = row && row.g, back = document.activeElement;
  const f = row && row.unit === 'v' ? spd : x => x, u = row && row.unit === 'v' ? unit() : row ? row.unit : '';
  const sec = (h, t) => '<h3>' + h + '</h3><p>' + t + '</p>', el = document.createElement('div'); el.className = 'sheet';
  const table = g ? '<h3>Le categorie</h3><table class="lad"><tr><th>Categoria<th>' + (g.up ? 'Da' : 'Entro') + '</tr>' + Coach.NAMES.map((n, i) => '<tr' + (i === g.i ? ' class="me" aria-current="true"' : '') + '><td>' + n + (i === g.i ? ' · tu' : '') + '<td>' + (i ? num(f(g.c[i - 1]), row.unit === 'v' ? 1 : row.dec) + ' ' + u : g.up ? 'sotto' : 'oltre') + '</tr>').reverse().join('') + '</table><p class="sec">' + (id === 'avg' ? 'Calcolate dal primato mondiale su questa distanza.' : ['rt', 'cad', 'len', 'loss'].includes(id) ? 'Scala indicativa: questa voce dipende poco dal livello o è molto personale.' : 'È il valore tipico di chi corre i ' + (r.d <= 80 ? 60 : 100) + ' m nel tempo di quella categoria. Scala indicativa.') + '</p>' : row ? sec('Categoria', 'Questa voce non ha una categoria' + (id === 'loss' ? ' qui: serve una distanza di almeno 80 m e dati oltre al solo tempo.' : id === 'vmax' || id === 'len' ? ' su una distanza così breve.' : id === 'rt' ? ' in una falsa partenza.' : ': descrive come corri, non quanto sei forte.')) : '';
  el.innerHTML = '<div role="dialog" aria-modal="true" aria-label="' + esc(q.t) + '"><h2>' + q.t + '</h2>' + (row ? '<p>In questa corsa: ' + val(row) + '</p>' + (g ? '<p class="read">Categoria: <b>' + catText(g) + '</b></p>' : '') : '') + sec('Che cos\'è', q.c) + sec('Come la calcola SprintLab', q.m) + sec('Quanto fidarsi', q.a) + sec('Come si migliora', q.g) + sec('Lo sapevi?', q.k) + table + '<button class="acc" style="width:100%;margin-top:18px" data-close="1">Chiudi</button></div>';
  const key = e => { if (e.key === 'Escape') end(); }, end = () => { removeEventListener('keydown', key); document.body.style.overflow = ''; el.remove(); back?.focus?.({ preventScroll: true }); };
  el.addEventListener('click', e => { e.stopPropagation(); if (e.target === el || e.target.dataset.close) end(); }); addEventListener('keydown', key); document.body.style.overflow = 'hidden'; document.body.append(el); el.querySelector('[data-close]').focus({ preventScroll: true }); el.firstChild.scrollTop = 0;
}
function targetHtml(r, R) { // velocità e spinta attuali contro quelle che servono
  const t = R.target; if (!t) return ''; const row = (n, now, to, u, d) => '<tr><td>' + n + '<td>' + num(now, d) + '<td>' + num(to, d) + ' ' + u + '<td>' + (to > now * 1.005 ? '↑ ' + num((to / now - 1) * 100, 1) + '%' : 'ok') + '</tr>', g = id => R.rows.find(q => q.id === id).s.m;
  return '<div class="card"><h2>' + (t.goal ? 'Per il tuo obiettivo' : 'Per passare a ' + R.level.next[1]) + ': ' + num(t.T) + ' s</h2><table><tr><th>Voce<th>Oggi<th>Serve<th>Manca</tr>' + row('Velocità media', spd(g('avg')), spd(t.avg), unit(), 1) + row('Velocità massima', spd(g('vmax')), spd(t.vmax), unit(), 1) + row('Spinta iniziale', g('a0'), t.a0, 'm/s²', 1) + '</table><p class="sec">Migliorando velocità massima e spinta nella stessa misura. ' + (t.goal ? '' : 'Puoi scegliere un obiettivo tuo in Simula.') + '</p></div>';
}
function analysis(r) {
  const P = profile(r); if (!P) return NOFIT; const R = rep(r, P), mx = Math.max(...R.gains.map(g => -g.dt.m)), b = r.demo ? null : best(r.d, r.id), B = b && profile(b);
  let cmp = ''; if (B) { const c = Coach.compare(P, B); cmp = '<div class="card"><h2>Rispetto alla tua migliore (' + num(timeOf(b)) + ' s)</h2>' + c.map(q => '<div class="row"><span>' + num(q.a, 0) + '–' + num(q.b, 0) + ' m</span><span><b>' + (q.dt > 0 ? '+' : '−') + num(Math.abs(q.dt)) + ' s</b> <span class="sec">± ' + num(q.e) + '</span></span></div>').join('') + '<p class="sec">' + (c.some(q => q.sure) ? 'La differenza è chiara ' + c.filter(q => q.sure).map(q => 'fra ' + num(q.a, 0) + ' e ' + num(q.b, 0) + ' m').join(' e ') + '.' : 'Le differenze per tratto sono più piccole del margine: non si può dire dove hai perso o guadagnato.') + '</p></div>'; }
  const need30 = !P.ev || !runs.some(q => q.official && q.d === 30);
  return profileCard(r, R) + '<div class="card"><h2>Ogni voce, con il suo margine</h2>' + quality(r, R, P) + R.rows.map(q => '<div class="met"><div class="top"><span>' + q.name + '</span>' + infoBtn(q.id) + '</div>' + val(q) + (q.g ? segs(q.g) + '<p style="font-size:14px"><b style="font-size:14px">' + q.g.name + '</b>' + (q.g.a !== q.g.b ? ', fra ' + Coach.NAMES[q.g.a] + ' e ' + Coach.NAMES[q.g.b] : '') + '</p>' : '') + (q.verdict === 'info' || (q.g && q.verdict === 'unsure') ? '' : '<div style="margin:4px 0">' + badge(q.verdict, q.id) + '</div>') + '<p class="sec">' + (q.ref ? 'Riferimento: ' + q.ref + '. ' : '') + q.text + '</p></div>').join('') + '</div>' + targetHtml(r, R)
    + '<div class="card"><h2>Quanto rende ogni miglioramento</h2><p class="sec">Secondi guadagnati sui ' + r.d + ' m</p>' + R.gains.map(g => '<div class="bar"><span>' + g.name[0].toUpperCase() + g.name.slice(1) + '<br><span class="sec">' + (g.k === 'r' ? '−0,03 s' : g.k === 'e' ? '20% di calo in meno' : '+' + g.q + '%') + '</span></span><i style="width:' + Math.max(2, -g.dt.m / mx * 100) + '%"></i><span>' + num(Math.max(0, -g.dt.m)) + ' s</span></div>').join('') + '<button class="link" data-part="sim">Prova tu nel simulatore ›</button></div>' + cmp
    + '<div class="card"><h2>Tempi equivalenti</h2><p class="sec">Che cosa potresti fare oggi su altre distanze, con questo profilo</p><table><tr><th>Distanza<th>Tempo<th>Fra</tr>' + Coach.predict(P).map(q => '<tr><td>' + q.d + ' m<td>' + num(q.m) + '<td>' + num(q.lo) + '–' + num(q.hi) + '</tr>').join('') + '</table></div>'
    + '<div class="card"><h2>Come leggere i margini</h2><p class="sec">«Fra … e …» contiene il valore vero circa 8 volte su 10. SprintLab dà un giudizio solo se quasi tutte le ricostruzioni compatibili con i dati sono d\'accordo; altrimenti scrive «Non si può dire». Le categorie sono indicative.</p>' + (need30 ? '<p class="read"><b>Per margini più stretti senza GPS:</b> corri anche un 30 m con la fotocamera al traguardo. La differenza fra i due tempi separa l\'accelerazione dalla velocità massima.</p>' : '') + '</div>' + you();
}
const SL = [['v', 'Velocità massima', 0, 15, .5, '%'], ['a', 'Spinta iniziale', 0, 30, 1, '%'], ['e', 'Calo nel finale', 0, 60, 5, '%'], ['r', 'Reazione', 0, .15, .01, ' s']];
const slText = (k, v) => !v ? 'uguale' : k === 'v' || k === 'a' ? '+' + num(v, k === 'v' ? 1 : 0) + '%' : k === 'e' ? '−' + num(v, 0) + '%' : '−' + num(v) + ' s';
function simPage(r) {
  const P = profile(r); if (!P) return NOFIT; const g = goalOf(r.d);
  return '<div class="card"><h2>Cosa succede se miglioro…</h2>' + SL.map(([k, n, a, b, s]) => '<label class="sl"><span class="top"><span>' + n + '</span><b id="sv' + k + '">' + slText(k, sim[k]) + '</b></span><span class="ba" id="sb' + k + '"></span><input type="range" data-sim="' + k + '" min="' + a + '" max="' + b + '" step="' + s + '" value="' + sim[k] + '"></label>').join('') + '<div id="simout"></div><button class="link" data-act="simreset">Azzera</button></div>' + chart('Velocità: adesso e simulata', 'm', unit(), simCurve(P), { id: 'simc', cmp: Coach.curve(Coach.simulate(P, sim).Q, true).map(q => [q[0], spd(q[1])]), names: ['Adesso', 'Simulata'] })
    + '<div class="card"><h2>Se cambia la velocità media</h2><table><tr><th>Media<th>' + unit() + '<th>Tempo<th>Differenza</tr><tr><td>adesso<td>' + num(spd(r.d / timeOf(r)), 1) + '<td>' + num(timeOf(r)) + '<td>–</tr>' + [1, 2, 3, 5].map(p => { const T = timeOf(r) / (1 + p / 100); return '<tr><td>+' + p + '%<td>' + num(spd(r.d / T), 1) + '<td>' + num(T) + '<td>−' + num(timeOf(r) - T) + '</tr>'; }).join('') + '</table></div>'
    + '<div class="card"><h2>Il tuo obiettivo sui ' + r.d + ' m</h2><div class="row"><input type="text" id="goal" inputmode="decimal" placeholder="es. ' + num(timeOf(r) * .97) + '" value="' + (g ? num(g) : '') + '" aria-label="Tempo obiettivo in secondi"><button data-act="goal">Salva</button></div>' + goalHtml(r, P, g) + '</div><p class="sec" style="margin-bottom:12px">Il simulatore cambia una voce e lascia uguali le altre. Nella realtà migliorano insieme e in modo graduale: pochi punti percentuali in una stagione sono già tanto.</p>';
}
const simCurve = P => Coach.curve(P, true).map(q => [q[0], spd(q[1])]);
function goalTo(P, k, x, ch = { [k]: x }) { const [f, u, d, c] = SIMV[k](), a = c(Coach.stat(P, f).m), b = c(Coach.stat(Coach.simulate(P, ch).Q, f).m); return '<p class="sec">' + (k === 'v' ? 'Velocità massima: ' : 'Spinta iniziale: ') + num(a, d) + ' → ' + num(b, d) + ' ' + u + '</p>'; }
function goalHtml(r, P, g) {
  if (!g) return '<p class="sec" id="goalmsg">Scrivi il tempo che vuoi raggiungere: ti dico quanto serve.</p>'; const gain = timeOf(r) - g; if (gain <= 0) return '<p class="read" id="goalmsg">Con questa corsa l\'hai già raggiunto. Scegline uno nuovo!</p>';
  const L = [['v', 'solo velocità massima', 20], ['a', 'solo spinta iniziale', 40]].map(([k, n, m]) => { const x = Coach.need(P, k, gain, m); return '<div class="row"><span>Con ' + n + '</span><b>' + (x === null ? 'non basta' : '+' + num(x, 1) + '%') + '</b></div>' + (x === null ? '' : goalTo(P, k, x)); });
  let lo = 0, hi = 25, both = null; const f = x => -Coach.simulate(P, { v: x, a: x }).dt.m; if (f(25) >= gain) { for (let i = 0; i < 14; i++) { const c = (lo + hi) / 2; f(c) < gain ? lo = c : hi = c; } both = hi; }
  return '<p class="read" id="goalmsg">Devi togliere <b>' + num(gain) + ' s</b>. Ti serve:</p>' + L.join('') + '<div class="row"><span>Con entrambe insieme</span><b>' + (both === null ? 'non basta' : '+' + num(both, 1) + '%') + '</b></div>' + (both === null ? '' : goalTo(P, 'v', both, { v: both, a: both }) + goalTo(P, 'a', both, { v: both, a: both })) + (both === null || both > 8 ? '<p class="sec">È un salto grande: fissa prima una tappa intermedia, per esempio ' + num(timeOf(r) - gain / 3) + ' s.</p>' : '');
}
// voce di ogni cursore: [valore, unità, decimali, conversione]
const SIMV = { v: () => [Coach.M.vmax, unit(), 1, spd], a: () => [Coach.M.a0, 'm/s²', 1, x => x], e: () => [Coach.M.loss, '%', 1, x => x], r: () => [p => p.t0, 's', 2, x => x] };
const signed = (x, d) => (x < 0 ? '−' : '+') + num(Math.abs(x), d);
function beforeAfter(r, P, k) { // "31,5 → 33,1 km/h": effetto del solo cursore
  const [f, u, d, c] = SIMV[k](), a = c(Coach.stat(P, f).m), note = k === 'r' && (r.reaction === null || r.reaction === undefined || r.falseStart || r.motion === false) ? ' · stimata' : k === 'v' && r.d < 40 ? ' · raggiunta in ' + r.d + ' m' : '';
  if (k === 'e' && a < .05) return 'Su questa distanza non rallenti nel finale: non cambia nulla.';
  if (!sim[k]) return num(a, d) + ' ' + u + note; const b = c(Coach.stat(Coach.simulate(P, { [k]: sim[k] }).Q, f).m);
  return num(a, d) + ' → <b>' + num(b, d) + '</b> ' + u + ' (' + signed(+b.toFixed(d) - +a.toFixed(d), d) + ')' + note + (k === 'r' && a - b < sim.r - .006 ? '. Sotto 0,10 s è falsa partenza: mi fermo lì.' : '');
}
function simTable(r, P, s) { // tutte le voci, con i cursori insieme
  const M = Coach.M, T = timeOf(r), N = T + s.dt.m, id = x => x, L = [['Tempo', T, N, 's', 2], ['Velocità media', spd(r.d / T), spd(r.d / N), unit(), 1]];
  const add = (n, f, u, d, c = id) => L.push([n, c(Coach.stat(P, f).m), c(Coach.stat(s.Q, f).m), u, d]);
  add('Velocità massima', M.vmax, unit(), 1, spd); add('Spinta iniziale', M.a0, 'm/s²', 1); add('Primi 10 m', M.t10, 's', 2); if (r.d >= 30) add('Primi 30 m', M.t30, 's', 2); if (r.d >= 60) add('30 m lanciati', M.fly, 's', 2); add('Potenza massima', M.power, 'W/kg', 1); if (r.d >= 60) add('Calo nel finale', M.loss, '%', 1); add('Reazione', p => p.t0, 's', 2);
  return '<h3 style="margin-top:14px">Tutto insieme: adesso e dopo</h3><table><tr><th>Voce<th>Adesso<th>Dopo<th>Cambia</tr>' + L.map(([n, a, b, u, d]) => { const x = +b.toFixed(d) - +a.toFixed(d), z = Math.abs(x) < 1e-9; return '<tr><td>' + n + ' <span class="sec">' + u + '</span><td>' + num(a, d) + '<td>' + num(b, d) + '<td>' + (z ? '=' : signed(x, d)) + '</tr>'; }).join('') + '</table><p class="sec">Alcune voci cambiano anche se non le hai toccate, perché dipendono dalle altre.</p>';
}
function simUpdate() {
  const r = runs.find(q => q.id === detail), P = r && profile(r), o = $('#simout'); if (!P || !o) return; for (const [k] of SL) { $('#sv' + k).textContent = slText(k, sim[k]); $('#sb' + k).innerHTML = beforeAfter(r, P, k); }
  const s = Coach.simulate(P, sim), T = timeOf(r), any = SL.some(q => sim[q[0]]); o.innerHTML = '<div class="hero" style="padding:12px 0 4px"><span class="sec">Il tuo tempo diventerebbe</span><b>' + num(T + s.dt.m) + ' s</b><span class="sec">' + (any ? '−' + num(-s.dt.m) + ' s, fra −' + num(Math.max(0, -s.dt.hi)) + ' e −' + num(-s.dt.lo) : 'sposta un cursore') + '</span></div>' + (any ? simTable(r, P, s) : '');
  if ($('#simc')) draw('simc', 'm', unit(), simCurve(P), { cmp: Coach.curve(s.Q, true).map(q => [q[0], spd(q[1])]), names: ['Adesso', 'Simulata'] });
}
function readings(r, P) { // una frase sotto ogni grafico
  const o = {}; if (!P) return o; const R = rep(r, P), g = id => R.rows.find(q => q.id === id), n = (x, d = 0) => num(x, d);
  o.v = (g('x95') ? 'Sei quasi al massimo (95%) dopo circa ' + n(g('x95').s.m) + ' m. ' : '') + g('vmax').text + (g('loss') ? ' ' + g('loss').text : ''); o.a = 'L\'accelerazione è massima al via e scende man mano che la velocità sale: è normale. ' + g('a0').text;
  o.c = g('cad') ? g('cad').text + (g('len') ? ' Passo stimato alla massima velocità: ' + num(g('len').s.m) + ' m.' : '') : ''; if (r.cad && r.cad.length > 5) { const k = Math.ceil(r.cad.length / 3), av = l => l.reduce((a, q) => a + q[1], 0) / l.length, dd = 1 - av(r.cad.slice(-k)) / av(r.cad.slice(k, -k).length ? r.cad.slice(k, -k) : r.cad); if (dd > .05) o.c += ' Nel finale la frequenza cala del ' + n(dd * 100) + '%: segno di stanchezza.'; }
  return o;
}
function graphs(r) {
  const P = profile(r), b = r.demo ? null : best(r.d, r.id), B = b && profile(b), xi = byDist ? 1 : 0, ok = r.curve && !badGps(r), T = timeOf(r), rd = readings(r, P); if (!P && !r.curve) return NOFIT;
  const ser = f => { const o = []; for (const p of r.curve) if (p[1] <= r.d && !(o.length && p[xi] <= o[o.length - 1][0])) o.push([p[xi], f(p)]); return o; }, xu = byDist ? 'm' : 's'; let h = '<div class="chips" style="grid-template-columns:1fr 1fr;margin-bottom:12px"><button class="chip" data-x="1" aria-pressed="' + byDist + '">Per distanza</button><button class="chip" data-x="0" aria-pressed="' + !byDist + '">Per tempo</button></div>';
  if (P) { const c = Coach.curve(P, byDist); h += chart('Velocità ricostruita', xu, unit(), c.map(q => [q[0], spd(q[1])]), { band: c.map(q => [q[0], spd(q[2]), spd(q[3])]), cmp: B ? Coach.curve(B, byDist).map(q => [q[0], spd(q[1])]) : null, names: ['Questa corsa', 'Migliore'], note: rd.v + ' La fascia chiara è il margine.' }); }
  if (r.curve) { if (!ok) h += '<div class="card"><div class="note" style="--c:var(--warn)">I grafici qui sotto vengono dal solo GPS, che in questa corsa non è attendibile.</div></div>'; h += chart('Velocità misurata dal GPS', xu, unit(), ser(p => spd(p[2])), { note: ok ? 'Le piccole gobbe sono rumore del GPS, non cambi di ritmo.' : '' }) + chart('Accelerazione', xu, 'm/s²', ser(p => p[3]), { note: ok ? rd.a : '' }) + chart('Distanza nel tempo', 's', 'm', r.curve.map(p => [p[0], p[1]])) + (r.cad.length > 2 ? chart('Frequenza dei passi', 's', 'passi/s', r.cad, { zero: false, d: 2, note: rd.c }) : ''); }
  if (P) { const st = r.d < 20 ? 5 : r.d <= 120 ? 10 : 20, rows = []; for (let a = 0; a < r.d - .01; a += st) { const z = Math.min(r.d, a + st), s = Coach.stat(P, Coach.M.seg(a, z)), t = Coach.stat(P, p => Coach.M.t(z)(p) + p.t0); rows.push([a, z, s, t]); } h += '<div class="card"><h2>Intertempi ricostruiti</h2><table><tr><th>Tratto<th>Tempo<th>Margine<th>Totale</tr>' + rows.map(([a, z, s, t], i) => '<tr><td>' + a + '–' + z + ' m<td>' + num(s.m) + '<td>±' + num((s.hi - s.lo) / 2) + '<td>' + num(t.m) + '</tr>').join('') + '</table><p class="sec">Il primo tratto non comprende la reazione, il totale sì.</p></div>'; }
  if (r.curve) h += '<div class="card"><h2>Qualità della misura</h2><div class="note" style="--c:var(--' + (r.hAcc && r.hAcc <= 8 ? 'good' : 'warn') + ')">' + r.fixes + ' punti GPS, precisione ±' + (r.hAcc ? Math.round(r.hAcc) : '?') + ' m</div><div class="note" style="--c:var(--' + (r.motion ? 'good' : 'warn') + ')">' + (r.motion ? 'Sensori di movimento usati' : 'Solo GPS: sensori non utilizzabili') + '</div></div>';
  return h;
}
function overall(d, l) { // analisi di tutte le corse di una distanza, in ordine di data
  const off = l.filter(r => r.official), q = (off.length >= 4 ? off : l).map(r => ({ date: r.date, T: timeOf(r) })).sort((a, b) => a.date - b.date), t = Coach.trend(q);
  if (!t) return '<div class="card"><h2>Andamento</h2><p class="sec">Con almeno 4 corse affidabili sui ' + d + ' m ti dico se stai migliorando davvero o se è solo variabilità.</p></div>';
  const cv = t.sd / (q.reduce((a, x) => a + x.T, 0) / q.length) * 100; let s = t.slope === null ? 'Le corse sono troppo vicine nel tempo per vedere una tendenza.' : !t.sure ? 'Nessuna tendenza chiara: le differenze rientrano nella normale variabilità.' : t.slope < 0 ? 'Stai migliorando di circa ' + num(-t.slope) + ' s ogni 30 giorni.' : 'Stai rallentando di circa ' + num(t.slope) + ' s ogni 30 giorni: valuta qualche giorno di scarico.';
  const days = {}; for (const x of q) (days[new Date(x.date).toDateString()] ||= []).push(x.T); const f = Object.values(days).filter(x => x.length > 2).map(x => (x[x.length - 1] / Math.min(...x) - 1) * 100); if (f.length) { const m = f.reduce((a, b) => a + b) / f.length; s += m > 3 ? '<br><br>Nelle sedute con più prove l\'ultima è più lenta del ' + num(m, 1) + '%: allunga il recupero o fanne una in meno.' : '<br><br>Nelle sedute con più prove tieni bene fino all\'ultima.'; }
  const g = goalOf(d), m = Math.min(...q.map(x => x.T)); return '<div class="card"><h2>Andamento</h2><p>' + s + '</p><p class="read">Fra una corsa e l\'altra varii di circa ' + num(cv, 1) + '%' + (cv < 1.5 ? ': sei molto costante.' : cv < 3 ? ': è normale.' : ': parecchio. Stesso riscaldamento e stesso recupero rendono i confronti più utili.') + '</p>' + (g ? '<p class="read">Obiettivo ' + num(g) + ' s: ' + (m <= g ? 'raggiunto!' : 'mancano ' + num(m - g) + ' s.') + '</p>' : '') + '</div>';
}

// ---------- schermate ----------
let tab = 'run', detail = null, byDist = true;
const spd = v => pref.kmh ? v * 3.6 : v, unit = () => pref.kmh ? 'km/h' : 'm/s', when = d => new Date(d).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' });
const tile = (l, v, u = '', n = '', id = '') => `<div class="tile">${infoBtn(id)}<div class="sec">${l}</div><b>${v}</b> <span class="sec">${u}</span><div class="sec">${n}</div></div>`;
const stepper = (k, label) => `<div class="row"><span>${label}</span><span class="step"><button data-dec="${k}" aria-label="Meno">−</button><button data-inc="${k}" aria-label="Più">+</button></span></div>`;
function go(t, id) { tab = t; detail = id ?? null; for (const b of document.querySelectorAll('nav button')) b.toggleAttribute('aria-current', false), (b.dataset.tab === (t === 'detail' ? 'hist' : t)) && b.setAttribute('aria-current', 'page'); charts.length = 0; try { view.innerHTML = pages[t](); } catch (e) { console.error(e); charts.length = 0; view.innerHTML = '<h1>Qualcosa non va</h1><div class="card"><p>Questa pagina non si apre. Le tue corse sono salve. Mandami questo messaggio:</p><p class="sec" style="margin-top:8px">' + esc(e.message) + '</p></div>'; } for (const c of charts.splice(0)) c(); if (t === 'run') { status(); startGps(); mini(); } simUpdate(); scrollTo(0, 0); }
function status() {
  const el = $('#status'); if (!el) return; const a = Math.round(S.acc);
  const [c, t] = S.err && S.acc < 0 ? ['bad', S.err] : S.acc < 0 ? ['warn', 'Cerco il segnale GPS… esci all\'aperto e consenti la posizione.'] : a <= 6 ? ['good', `GPS ottimo (±${a} m)`] : a <= 15 ? ['warn', `GPS discreto (±${a} m): aspetta qualche secondo se puoi.`] : ['bad', `GPS debole (±${a} m): la misura sarà imprecisa.`];
  el.innerHTML = `<div class="note" style="--c:var(--${c})">${esc(t)}</div>` + (!navigator.wakeLock ? '<div class="note" style="--c:var(--warn)">Questo iPhone non può tenere acceso lo schermo da solo: imposta Blocco automatico su Mai mentre corri.</div>' : '') + '<div class="note">Volume al massimo, niente cuffie Bluetooth.</div>';
}
const DIST = [20, 30, 40, 50, 60, 80, 100, 110, 120, 150, 200, 300, 400];
const camCard = () => '<div class="card"><h2>Traguardo con fotocamera</h2>' + (sync !== null ? '<div class="note" style="--c:var(--good)">Sincronizzato: questo numero dev\'essere uguale sull\'altro telefono.</div><div class="mini" id="mini"></div><button style="width:100%" data-act="check">Confronta i timer a schermo intero</button><p class="sec" style="margin-top:8px">Tieni SprintLab aperta e lo schermo acceso fino alla corsa. Dopo andrà rifatto.</p>' : '<p class="sec">Il modo più preciso: un secondo telefono al traguardo vede quando passi. In pista non serve internet. Va sincronizzato prima di ogni corsa.</p><div class="note" style="--c:var(--warn)">Non sincronizzato</div>') + '<p style="margin:12px 0 6px"><b>Sull\'altro telefono</b>, quello all\'arrivo:</p><button style="width:100%" data-act="finishpage">Usa questo telefono al traguardo</button><p style="margin:14px 0 6px"><b>Sul telefono con cui corri:</b></p><button style="width:100%" data-act="sync">' + (sync !== null ? 'Sincronizza di nuovo' : 'Sincronizza') + '</button><button style="width:100%;margin-top:8px" data-act="taps">Sincronizza a mano, toccando insieme</button><button class="link" data-act="cam">Come si fa</button><div id="camhow" hidden><p><b>Con l\'app Android Traguardo</b><br>1. Aprila sull\'altro telefono e tocca Sincronizza.<br>2. Qui tocca Sincronizza e tieni questo schermo davanti a quella fotocamera. Scrivi qui il codice che appare, poi controlla che i due timer siano uguali.<br>3. Sistema l\'altro telefono di lato all\'arrivo, a 3–4 m, in orizzontale, con la riga verde sul traguardo.<br>4. Vai alla partenza e premi AVVIA.<br>5. Sull\'altro telefono tocca «Fine corsa», scegli il tuo arrivo e copia qui il numero.</p><p class="sec" style="margin-top:8px">Senza l\'app: con internet apri ' + esc(location.host + location.pathname.replace(/index\.html$/, '')) + ' sull\'altro telefono e tocca «Usa questo telefono al traguardo».</p></div></div>';
const pages = {
  run: () => `<h1>SprintLab</h1><div class="card" id="status"></div>
<div class="card"><h2>Distanza</h2><div class="chips">${DIST.map(d => `<button class="chip" data-dist="${d}" aria-pressed="${pref.dist === d}">${d} m</button>`).join('')}<button class="chip" data-dist="x" aria-pressed="${!DIST.includes(pref.dist)}">${DIST.includes(pref.dist) ? 'Altro' : pref.dist + ' m'}</button></div><div id="custom" class="row" hidden><input type="text" id="cd" inputmode="numeric" placeholder="Metri, da 10 a 400" aria-label="Distanza in metri"><button data-act="cd">OK</button></div></div>
<div class="card"><h2>Tempo per prepararti</h2><div class="row"><input type="range" id="delay" min="5" max="60" step="5" value="${pref.delay}" aria-label="Secondi per prepararti"><b id="dl">${pref.delay} s</b></div></div>
<div class="card"><h2>Serie</h2>${stepper('reps', `Prove: ${pref.reps}`)}${pref.reps > 1 ? stepper('rec', `Recupero: ${num(pref.rec, 1)} min`) : ''}</div>
${camCard()}<button class="acc go" data-act="start">AVVIA</button><p class="sec" style="text-align:center;margin-top:8px">Sparo casuale fra ${pref.min} e ${pref.max} s dopo il secondo comando</p>`,
  hist: () => `<h1>Storico</h1>${runs.length ? runs.map(r => `<button class="run" data-open="${esc(r.id)}"><span><b>${r.d} m</b> ${best(r.d)?.id === r.id ? '★ record' : ''}${r.falseStart ? ' falsa partenza' : ''}${r.demo ? ' <span class="sec">simulata</span>' : ''}<br><span class="sec">${catOf(r) ? '<b style="font-size:13px;color:var(--ink)">' + catOf(r).name + '</b> · ' : ''}${when(r.date)}</span></span><span style="text-align:right"><b>${toEnter(r) ? 'Da inserire' : num(timeOf(r)) + ' s'}</b><br><span class="sec">${r.official ? (r.cam ? 'traguardo' : 'ufficiale') : weak(r) ? 'GPS non affidabile' : 'max ' + num(spd(r.vmax), 1) + ' ' + unit()}</span></span></button>`).join('') : '<div class="card"><p>Ancora nessuna corsa.</p><button class="link" data-act="demo">Crea una corsa simulata</button></div>'}`,
  prog: () => {
    const ds = [...new Set(runs.map(r => r.d))].sort((a, b) => a - b); if (!ds.length) return '<h1>Progressi</h1><div class="card">Qui vedrai come migliori, distanza per distanza.</div>';
    const d = ds.includes(pref.pd) ? pref.pd : runs[0].d; let l = runs.filter(r => r.d === d && !r.falseStart && (r.official || !weak(r))); const real = l.filter(r => !r.demo); if (real.length) l = real; l = [...l].sort((a, b) => a.date - b.date); const all = l, m = l.length ? Math.min(...l.map(timeOf)) : null;
    return `<h1>Progressi</h1><div class="chips" style="margin-bottom:12px">${ds.map(x => `<button class="chip" data-pd="${x}" aria-pressed="${x === d}">${x} m</button>`).join('')}</div>${m ? `<div class="tiles">${tile('Miglior tempo', num(m), 's')}${tile('Media ultime ' + Math.min(5, l.length), num(l.slice(-5).reduce((a, r) => a + timeOf(r), 0) / Math.min(5, l.length)), 's')}</div>` : ''}${l.length > 1 ? chart('Tempo', 'corsa', 's', l.map((r, i) => [i + 1, timeOf(r)]), { zero: false, dots: true, xd: 0, d: 2 }) + ((l = l.filter(r => r.vmax && !weak(r))).length > 1 ? chart('Velocità massima', 'corsa', unit(), l.map((r, i) => [i + 1, spd(r.vmax)]), { zero: false, dots: true, xd: 0 }) : '') : '<div class="card">Servono almeno due corse per il grafico.</div>'}${overall(d, all)}${m ? ladderCard(d, m) : ''}`;
  },
  detail: () => {
    const r = runs.find(q => q.id === detail); if (!r) return pages.hist(); const b = r.demo ? null : best(r.d, r.id), T = timeOf(r), t30 = r.curve && r.d > 30 ? lerp(r, 1, 0, 30) : null;
    const cam = r.gunCode == null ? '' : `<div class="card"><h2>Numero al traguardo</h2><p class="sec">Copia il numero mostrato dall'altro telefono: sarà circa fra ${num(r.gunCode + r.d / 10)} e ${num(r.gunCode + r.d / 5 + 1)}.</p><div class="row"><input type="text" id="cam" inputmode="decimal" value="${r.cam ? num(r.official + r.gunCode) : ''}" aria-label="Numero letto al traguardo"><button data-act="camtime">Salva</button></div><p id="cammsg" class="sec"></p></div>`;
    let fly = null; if (r.curve && r.d >= 60) for (let f = 10; f <= r.d - 30; f += 5) { const x = lerp(r, 1, 0, f), y = lerp(r, 1, 0, f + 30); if (x && y && (!fly || y - x < fly[1])) fly = [f, y - x]; }
    return `<button class="link" data-tab="hist">‹ Storico</button><div class="hero"><span class="sec">${r.d} m · ${when(r.date)}</span><b>${T && !toEnter(r) ? num(T) + ' s' : '–'}</b>${catOf(r) ? `<span class="cat">${catOf(r).name}</span><br>` : ''}<span class="sec">${r.official ? (r.cam ? 'dalla fotocamera al traguardo' : 'tempo ufficiale') + (r.T ? ' (stima GPS: ' + num(r.T) + ' s)' : '') : toEnter(r) ? 'inserisci il numero letto al traguardo' : weak(r) ? 'non affidabile: GPS troppo debole' : '± ' + num(r.sd) + ' s'}</span>${!r.curve ? '' : weak(r) || (r.official && Math.abs(r.T / r.official - 1) > .05) ? '<br><span class="sec">Il GPS di questa corsa non è attendibile: le analisi ne tengono conto.</span>' : ''}${r.demo ? `<br>Corsa simulata, tempo vero ${num(r.truth)} s` : ''}${r.falseStart ? '<br>⚑ Falsa partenza' : b && !toEnter(r) ? `<br>${T < timeOf(b) ? '★ Record: ' + num(timeOf(b) - T) + ' s meglio' : '+' + num(T - timeOf(b)) + ' s dal migliore'}` : ''}</div>${toEnter(r) ? cam : ''}<div class="seg">${[['sum', 'Riepilogo'], ['ana', 'Analisi'], ['sim', 'Simula'], ['gra', 'Grafici']].map(([k, n]) => `<button class="chip" data-part="${k}" aria-pressed="${part === k}">${n}</button>`).join('')}</div>${part === 'ana' ? analysis(r) : part === 'sim' ? simPage(r) : part === 'gra' ? graphs(r) : summary(r) + (toEnter(r) ? '' : cam) + (r.curve && !badGps(r) ? `<div class="tiles">${tile('Velocità massima', num(spd(r.vmax), 1), unit(), 'dal GPS', 'vmax')}${tile('Velocità media', num(spd(r.d / T), 1), unit(), '', 'avg')}${tile('Accelerazione massima', num(r.amax, 1), 'm/s²', '', 'amax')}${tile('Reazione', r.reaction === null ? '–' : num(r.reaction, 2), 's', r.reaction === null ? 'non rilevata' : num(T - r.reaction) + ' s dal movimento', 'rt')}${t30 ? tile('0–30 m', num(t30), 's', 'dallo sparo', 't30') : ''}${fly ? tile('30 m lanciati', num(fly[1]), 's', `da ${fly[0]} a ${fly[0] + 30} m`, 'fly') : ''}${r.steps ? tile('Passi', r.steps, '', `stimati, media ${num(r.d / r.steps)} m`, 'steps') : ''}${tile('Calo finale', num(Math.max(0, (1 - r.vend / r.vmax) * 100), 1), '%', '', 'loss')}</div>` : '')}
<div class="card" ${part === 'sum' ? '' : 'hidden'}>${r.demo ? '' : `<h2>Tempo ufficiale</h2><p class="sec">Da fotocellule o cronometro, dallo sparo: calibra le corse successive.</p><div class="row"><input type="text" id="off" inputmode="decimal" placeholder="es. 12,34" value="${r.official ? num(r.official) : ''}" aria-label="Tempo ufficiale in secondi"><button data-act="off">Salva</button></div><p id="offmsg" class="sec"></p>`}<h2 style="margin-top:12px">Note</h2><textarea id="notes" rows="2" aria-label="Note">${esc(r.notes || '')}</textarea>${r.curve ? '<button class="link" data-act="csv">Esporta CSV</button><br>' : ''}<button class="link danger" data-act="del">Elimina corsa</button></div>`;
  },
  set: () => `<h1>Impostazioni</h1><div class="card"><h2>Partenza</h2>${stepper('min', `Attesa minima: ${pref.min} s`)}${stepper('max', `Attesa massima: ${pref.max} s`)}<label class="row">Comandi «Ai vostri posti, pronti»<input type="checkbox" data-bool="official" ${pref.official ? 'checked' : ''}></label><label class="row">Risultato a voce<input type="checkbox" data-bool="voice" ${pref.voice ? 'checked' : ''}></label><label class="row">Velocità in km/h<input type="checkbox" data-bool="kmh" ${pref.kmh ? 'checked' : ''}></label><button class="link" data-act="gun">Ascolta lo sparo</button></div>
<div class="card"><h2>Per le analisi</h2><p class="sec">Servono solo ai valori di riferimento e restano su questo telefono.</p>${youRows()}</div>
<div class="card"><h2>Evita i tocchi in tasca</h2><p>Lo schermo resta acceso mentre corri. Con l'<b>Accesso guidato</b> il telefono ignora i tocchi: Impostazioni iPhone › Accessibilità › Accesso guidato › attiva. Poi, in SprintLab, premi AVVIA, clicca tre volte il tasto laterale, in Opzioni spegni «Tocco» e avvia. Tre clic e il codice per uscire. Fallo durante il conto alla rovescia, con un timer lungo.</p></div>
<div class="card"><h2>Precisione</h2><p>Correzione attuale: ${num((calibration() - 1) * 100, 1)} %, da ${runs.filter(r => r.k).length} corse con tempo ufficiale. Il GPS dà circa un punto al secondo; il margine è scritto accanto a ogni tempo.</p></div>
<div class="card"><h2>Dati</h2><p class="sec">Restano solo su questo telefono. Se cancelli i dati di Safari o l'icona, si perdono.</p><button class="link" data-act="demo">Crea corsa simulata</button><br><button class="link" data-act="backup">Esporta tutte le corse</button></div>`
};

// ---------- grafici ----------
const charts = []; let cid = 0;
function chart(title, xu, yu, a, o = {}) { const id = o.id || 'c' + ++cid; charts.push(() => draw(id, xu, yu, a, o)); return `<div class="card"><h2>${title}</h2><p class="sec" id="${id}r">Tocca il grafico per leggere i valori (${yu})</p><svg id="${id}" role="img" aria-label="${title}"></svg>${o.cmp ? `<div class="key"><span><i style="background:var(--s1)"></i>${o.names[0]}</span><span><i style="background:var(--s2)"></i>${o.names[1]}</span></div>` : ''}${o.note ? `<p class="read">${o.note}</p>` : ''}</div>`; }
function draw(id, xu, yu, a, o) {
  const svg = $('#' + id), W = svg.clientWidth || 320, H = 200, L = 36, B = 22, d = o.d ?? 1; if (!a.length) return;
  const all = a.concat(o.cmp || []), xs = all.map(p => p[0]), ys = all.map(p => p[1]).concat(o.band ? o.band.flatMap(p => [p[1], p[2]]) : []); let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); if (o.zero !== false) y0 = Math.min(0, y0); if (x1 === x0) x1++; if (y1 === y0) { y1 += .5; y0 -= .5; }
  const nice = (lo, hi, n) => { const r = (hi - lo) / n, m = 10 ** Math.floor(Math.log10(r)), s = [1, 2, 5, 10].map(k => k * m).find(k => k >= r); return s; }, sy = nice(y0, y1, 4); y0 = Math.floor(y0 / sy) * sy; y1 = Math.ceil(y1 / sy) * sy; const sx = o.dots ? Math.max(1, Math.ceil((x1 - x0) / 6)) : nice(x0, x1, 5);
  const X = x => L + 6 + (x - x0) / (x1 - x0) * (W - L - 16), Y = y => H - B - (y - y0) / (y1 - y0) * (H - B - 10), line = p => 'M' + p.map(q => X(q[0]).toFixed(1) + ' ' + Y(q[1]).toFixed(1)).join('L'); let s = '';
  const dec = v => Math.max(0, -Math.floor(Math.log10(v) + 1e-9)); for (let y = y0; y <= y1 + sy / 2; y += sy) s += `<path d="M${L} ${Y(y)}H${W}" stroke="var(--grid)"/><text x="${L - 4}" y="${Y(y) + 4}" text-anchor="end">${num(y, dec(sy))}</text>`;
  for (let x = Math.ceil(x0 / sx) * sx; x <= x1 + 1e-9; x += sx) s += `<text x="${X(x)}" y="${H - 4}" text-anchor="middle">${num(x, dec(sx))}</text>`;
  if (o.band) s += `<path d="${line(o.band.map(p => [p[0], p[2]]))}L${line([...o.band].reverse().map(p => [p[0], p[1]])).slice(1)}Z" fill="var(--s1)" opacity=".22"/>`;
  if (o.cmp) s += `<path d="${line(o.cmp)}" fill="none" stroke="var(--s2)" stroke-width="2" stroke-dasharray="5 4"/>`; s += `<path d="${line(a)}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round"/>`; if (o.dots) s += a.map(p => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="4" fill="var(--s1)" stroke="var(--card)" stroke-width="2"/>`).join('');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = s + `<path class="cur" stroke="var(--sec)" d=""/>`;
  const near = (l, x) => l.reduce((m, p) => Math.abs(p[0] - x) < Math.abs(m[0] - x) ? p : m), read = e => { const x = x0 + (e.clientX - svg.getBoundingClientRect().left - L - 6) / (W - L - 16) * (x1 - x0), p = near(a, x); svg.querySelector('.cur').setAttribute('d', `M${X(p[0])} 6V${H - B}`); $('#' + id + 'r').textContent = `${xu === 'corsa' ? 'Corsa ' + p[0] : num(p[0], 1) + ' ' + xu}: ${num(p[1], d)} ${yu}` + (o.cmp ? ` · ${o.names[1].toLowerCase()} ${num(near(o.cmp, x)[1], d)}` : ''); };
  svg.onpointerdown = read; svg.onpointermove = read;
}

// ---------- azioni ----------
async function share(name, text, type) { const f = new File([text], name, { type }); try { if (navigator.canShare?.({ files: [f] })) return await navigator.share({ files: [f] }); } catch { return; } const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9000); }
const LIM = { reps: [1, 12, 1], rec: [.5, 20, .5], min: [1, 20, 1], max: [1, 20, 1] };
function setOfficial(r, t) { const at = r.curve && lerp(r, 0, 1, t), kk = at && r.kUsed * r.d / at; r.official = t; if (kk > .9 && kk < 1.1 && !weak(r)) r.k = kk; else delete r.k; }
let delArm = 0;
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || busy()) return; const D = b.dataset, r = runs.find(q => q.id === detail);
  if (D.info) return openInfo(D.info); if (D.tab) return go(D.tab); if (D.open) { part = 'sum'; sim = { v: 0, a: 0, e: 0, r: 0 }; return go('detail', D.open); } if (D.part) { part = D.part; const y = scrollY, m = $('.seg').offsetTop - 60; go('detail', detail); return scrollTo(0, Math.min(y, m)); }
  if (D.dist === 'x') { $('#custom').hidden = false; return $('#cd').focus(); } if (D.dist) { setPref('dist', +D.dist); return go('run'); }
  if (D.pd) { setPref('pd', +D.pd); return go('prog'); } if (D.x) { const y = scrollY; byDist = D.x === '1'; go('detail', detail); return scrollTo(0, y); }
  const k = D.inc || D.dec; if (k) { const [lo, hi, s] = LIM[k]; setPref(k, Math.min(hi, Math.max(lo, pref[k] + (D.inc ? s : -s)))); if (k === 'min' && pref.max < pref.min) setPref('max', pref.min); if (k === 'max' && pref.min > pref.max) setPref('min', pref.max); const y = scrollY; go(tab); return scrollTo(0, y); }
  switch (D.act) {
    case 'start': return void start();
    case 'gun': return void audio().then(() => fire(ctx.currentTime + .05));
    case 'sync': return void flash();
    case 'check': return void check();
    case 'taps': return void taps();
    case 'finishpage': return void (location.href = 'traguardo.html');
    case 'simreset': sim = { v: 0, a: 0, e: 0, r: 0 }; for (const x of document.querySelectorAll('[data-sim]')) x.value = 0; return simUpdate();
    case 'goal': { const v = $('#goal').value.trim(), t = +v.replace(',', '.'), g = { ...(pref.goals || {}) }; if (!v) delete g[r.d]; else if (t > r.d / 13 && t < r.d) g[r.d] = t; else { $('#goalmsg').textContent = 'Scrivi il tempo in secondi, per esempio ' + num(timeOf(r) * .97) + '.'; return; } setPref('goals', g); const y = scrollY; go('detail', r.id); return scrollTo(0, y); }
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
document.addEventListener('input', e => { const t = e.target; if (t.id === 'delay') { setPref('delay', +t.value); $('#dl').textContent = t.value + ' s'; } if (t.dataset.sim) { sim[t.dataset.sim] = +t.value; return simUpdate(); } if (t.dataset.sel) { setPref(t.dataset.sel, t.value); } if (t.dataset.num) { const v = +t.value; setPref(t.dataset.num, v > 120 && v < 230 ? v : ''); } if (t.dataset.bool) setPref(t.dataset.bool, t.checked); if (t.id === 'notes') { const r = runs.find(q => q.id === detail); if (r) { r.notes = t.value; saveRuns(); } } });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});
go('run');
}
