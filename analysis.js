'use strict';
// Analisi della corsa. Invece di un solo profilo di velocità ne tiene molti, tutti compatibili con il tempo e con il GPS,
// pesati per quanto sono credibili: da lì escono i margini, e un giudizio si dà solo se quasi tutti concordano.
const Coach = (() => {
const { shape, shapeInt, timeAt } = Core;
const REC = { m: [[10, 1.87], [20, 2.89], [30, 3.79], [40, 4.64], [50, 5.48], [60, 6.34], [100, 9.58], [200, 19.19], [400, 43.03]], f: [[10, 1.99], [20, 3.15], [30, 4.13], [40, 5.06], [50, 5.98], [60, 6.92], [100, 10.49], [200, 21.34], [400, 47.6]] };
function record(d, sex) { const r = REC[sex === 'f' ? 'f' : 'm']; if (d <= 10) return r[0][1] * Math.pow(d / 10, .75); let i = 1; while (i < r.length - 1 && r[i][0] < d) i++; const [a, b] = [r[i - 1], r[i]], u = Math.log(d / a[0]) / Math.log(b[0] / a[0]); return a[1] * Math.pow(b[1] / a[1], u); }
// categorie: % della velocità media del primato mondiale. «Olimpico» parte dal minimo per i Giochi (100 m: 10,00 e 11,07),
// diverso per distanza (200 m: 20,16 e 22,57; 400 m: 45,00 e 50,95); le altre soglie sono indicative.
const NAMES = ['Principiante', 'Amatore', 'Amatore allenato', 'Agonista', 'Regionale', 'Interregionale', 'Nazionale', 'Internazionale', 'Olimpico', 'Élite mondiale'];
const CUTS = { m: [0, 58, 66, 74, 81, 87, 91.5, 94, 95.7, 98], f: [0, 57, 65, 73, 80, 86, 90, 92.5, 94.7, 97.5] };
const OLY = { m: [[100, 95.75], [200, 95.15], [400, 95.55]], f: [[100, 94.7], [200, 94.5], [400, 93.4]] };
const cuts = (sex, d) => { const k = sex === 'f' ? 'f' : 'm', c = [...CUTS[k]], o = OLY[k]; let v = o[0][1]; for (let i = 1; i < o.length; i++) if (d > o[i - 1][0]) v = o[i - 1][1] + (o[i][1] - o[i - 1][1]) * Math.min(1, (d - o[i - 1][0]) / (o[i][0] - o[i - 1][0])); c[8] = v; return c; };
const rank = (p, sex, d) => { const c = cuts(sex, d); let i = c.length - 1; while (i > 0 && p < c[i]) i--; return i; };
function level(d, T, sex) { const p = record(d, sex) / T * 100, i = rank(p, sex, d), c = cuts(sex, d); return { pct: p, i, name: NAMES[i], next: i < c.length - 1 ? [c[i + 1], NAMES[i + 1]] : null }; }
/** tutte le categorie con il tempo per entrarci, dalla più alta */
const ladder = (d, sex) => cuts(sex, d).map((c, i) => ({ i, name: NAMES[i], T: c ? record(d, sex) / c * 100 : null })).reverse();

/** run: {d, T|official, sd, reaction, hAcc, curve, g}; o: {gpsOk, others:[{d,T}]} -> profili {w,A,t1,t2,t0,T} o null */
function fit(run, o = {}) {
  const d = run.d, T = run.official || run.T; if (!T || !(T > d / 13 && T < d)) return null;
  const sT = run.official ? .03 : Math.max(run.sd || .3, (run.hAcc || 15) / (d / T) * .5);
  const Ts = run.official ? [[T, 0]] : [-1.6, -.8, 0, .8, 1.6].map(z => [T + z * sT, -z * z / 2]);
  const R0 = run.reaction > .05 && run.reaction < .8 ? [[run.reaction - .03, -.5], [run.reaction, 0], [run.reaction + .03, -.5]] : [[.13, -.5], [.2, 0], [.29, -.5]];
  let pts = [], sg = 1, sk = .05, lags = [0];
  if (o.gpsOk && (run.g || run.curve)) {
    const h = run.hAcc || 10; sg = .35 + .06 * h; sk = .02 + .004 * h;
    if (run.g) { pts = run.g.filter(p => p[0] > .3 && p[0] < T); lags = [0, .15, .3, .45, .6, .8]; }
    else { let n = .6; for (const p of run.curve) if (p[0] >= n && p[0] < T && p[1] <= d) { pts.push([p[0], p[2]]); n += 1; } lags = [-.2, 0, .2]; sg *= 1.3; }
  }
  const raw = [];
  for (const [TT, lT] of Ts) for (const [t0, l0] of R0) for (let t1 = .5; t1 < 2.35; t1 += .1) for (let r = .0005; r < .024; r += .003) {
    const t2 = 1 / r, m = TT - t0; if (m <= 0) continue; const A = d / shapeInt(m, t1, t2), p = { A, t1, t2, t0, T: TT }; if (vmax(p, d) > 12.6) continue;
    let l = lT + l0 - .5 * ((t1 - 1.15) / .25) ** 2 - .5 * ((r - .0067) / .006) ** 2;
    if (pts.length) { let best = -Infinity; for (const lag of lags) { let sxy = 1 / sk ** 2, sxx = sxy, sum = 0; const F = []; for (const [t, y] of pts) { const f = A * shape(t - t0 - lag, t1, t2); F.push([f, y]); sxy += f * y / sg ** 2; sxx += f * f / sg ** 2; } const k = sxy / sxx; for (const [f, y] of F) sum += ((y - k * f) / sg) ** 2; sum += ((k - 1) / sk) ** 2; best = Math.max(best, -.5 * sum - .5 * ((lag - (run.g ? .25 : 0)) / .3) ** 2); } l += best; }
    for (const q of o.others || []) l -= .5 * ((timeAt(A, t1, t2, q.d) + .2 - q.T) / (.015 * q.T + .05)) ** 2;
    raw.push({ ...p, l });
  }
  if (!raw.length) return null; const mx = Math.max(...raw.map(p => p.l)); let P = raw.map(p => ({ ...p, w: Math.exp(p.l - mx) })).sort((a, b) => b.w - a.w).slice(0, 220); const W = P.reduce((a, p) => a + p.w, 0); P.forEach(p => { p.w /= W; }); P = P.filter(p => p.w > 1e-4); P.d = d; P.pts = pts.length; P.ev = pts.length >= 3 || (o.others || []).length > 0; return P; // ev: ci sono dati sul profilo, non solo il tempo
}
const peak = p => Math.log(p.t2 / p.t1) * p.t1 * p.t2 / (p.t2 - p.t1);
function vmax(p) { return p.A * shape(Math.min(peak(p), p.T - p.t0), p.t1, p.t2); }
const at = (p, x) => timeAt(p.A, p.t1, p.t2, x); // secondi dal primo movimento
const vAt = (p, x) => p.A * shape(at(p, x), p.t1, p.t2);
const x95 = p => { const v = .95 * vmax(p); let a = 0, b = Math.min(peak(p), p.T - p.t0); for (let i = 0; i < 30; i++) { const c = (a + b) / 2; if (p.A * shape(c, p.t1, p.t2) < v) a = c; else b = c; } return p.A * shapeInt(b, p.t1, p.t2); };
const M = { vmax, x95, pct20: p => vAt(p, 20) / vmax(p) * 100, loss: p => (1 - p.A * shape(p.T - p.t0, p.t1, p.t2) / vmax(p)) * 100, a0: p => p.A * (1 / p.t1 - 1 / p.t2), power: p => p.A * p.A / 4 / p.t1, t10: p => at(p, 10), t30: p => at(p, 30), fly: p => at(p, 60) - at(p, 30), t: x => p => at(p, x), seg: (a, b) => p => at(p, b) - at(p, a) };
/** media e intervallo che contiene l'80% dei profili */
function stat(P, f) { const v = P.map(p => [f(p), p.w]).sort((a, b) => a[0] - b[0]); let c = 0, m = 0, lo = null, hi = v[v.length - 1][0]; for (const [x, w] of v) { m += x * w; c += w; if (lo === null && c >= .1) lo = x; if (c >= .9) { hi = x; break; } } m = 0; for (const [x, w] of v) m += x * w; return { m, lo, hi }; }
const prob = (P, f) => P.reduce((a, p) => a + (f(p) ? p.w : 0), 0);
/** 'low' | 'ok' | 'high' | 'unsure': serve l'80% dei profili da una parte */
function judge(P, f, lo, hi) { const l = prob(P, p => f(p) < lo), h = prob(P, p => f(p) > hi); return l > .8 ? 'low' : h > .8 ? 'high' : 1 - l - h > .6 ? 'ok' : 'unsure'; }

/** ch: v = % velocità massima, a = % spinta iniziale, e = % di calo in meno, r = secondi di reazione in meno */
// ogni voce cambia proprio della quantità chiesta: la punta della curva e il calo vengono ricalibrati
const crest = p => p.A * shape(peak(p), p.t1, p.t2);
function change(p, ch) {
  const v = 1 + (ch.v || 0) / 100, a = 1 + (ch.a || 0) / 100, e = Math.min(.98, (ch.e || 0) / 100), t0 = p.t0 - (ch.r || 0), c0 = crest(p);
  const make = m => { const q = { ...p, t2: p.t2 * m, t0 }; let k = v; for (let i = 0; i < 4; i++) { q.A = p.A * k; q.t1 = p.t1 * k / a; k *= v * c0 / crest(q); } return q; };
  let q = v === 1 && a === 1 ? { ...p, t0 } : make(1); if (!e) return q;
  const loss = q => { q.T = timeAt(q.A, q.t1, q.t2, p.dist) + q.t0; return M.loss(q); }, want = loss(q) * (1 - e); if (want < 1e-6) return q;
  let lo = 1, hi = 1 / (1 - e); for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (loss(make(m)) > want) lo = m; else hi = m; } return make((lo + hi) / 2);
}
const base = P => P.base || (P.base = P.map(p => timeAt(p.A, p.t1, p.t2, P.d) + p.t0));
/** variazione di tempo (negativa = più veloce): l'errore della misura si elide, resta quello del profilo */
function simulate(P, ch) { if (ch.r) ch = { ...ch, r: Math.min(ch.r, Math.max(0, stat(P, p => p.t0).m - .1)) }; const b = base(P), Q = P.map((p, i) => { const q = change({ ...p, dist: P.d }, ch); q.T = timeAt(q.A, q.t1, q.t2, P.d) + q.t0; q.dt = q.T - b[i]; return q; }); Q.d = P.d; return { Q, dt: stat(Q, q => q.dt) }; }
/** quanto deve migliorare una sola voce per guadagnare "gain" secondi; null se non basta */
function need(P, key, gain, max) { if (gain <= 0) return 0; if (-simulate(P, { [key]: max }).dt.m < gain) return null; let a = 0, b = max; for (let i = 0; i < 18; i++) { const c = (a + b) / 2; if (-simulate(P, { [key]: c }).dt.m < gain) a = c; else b = c; } return b; }
const lossRef = d => d <= 60 ? [0, 3] : d <= 120 ? [0, 3 + (d - 60) * .125] : d <= 200 ? [2, 10 + (d - 120) * .1] : [6, 18 + (d - 200) * .06];
/** curva media con fascia: per distanza (byX) o per tempo dallo sparo */
function curve(P, byX, n = 32) { const o = []; const T = P.reduce((a, p) => a + p.T * p.w, 0); for (let i = 0; i <= n; i++) { const x = byX ? P.d * i / n : T * i / n, s = stat(P, byX ? p => x ? vAt(p, x) : 0 : p => p.A * shape(x - p.t0, p.t1, p.t2)); o.push([x, s.m, s.lo, s.hi]); } return o; }

// ---- categoria di ogni voce. Per le voci della curva la soglia è il valore di un atleta tipico che entra appena in quella categoria:
// una voce più alta della categoria del tempo è un punto forte, una più bassa un punto debole.
const FROM = ['vmax', 'a0', 'power', 't10', 't30', 'fly'], refMemo = {};
function refs(sex, d) { const k = (sex === 'f' ? 'f' : 'm') + d; return refMemo[k] || (refMemo[k] = cuts(sex, d).slice(1).map(c => { const P = fit({ d, official: record(d, sex) / c * 100 }); return Object.fromEntries(FROM.map(q => [q, stat(P, M[q]).m])); })); }
const HAND = { rt: [.34, .29, .25, .22, .195, .175, .165, .155, .145], cadm: [3.5, 3.75, 3.95, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6], cadf: [3.45, 3.7, 3.9, 4.05, 4.15, 4.25, 4.35, 4.45, 4.55], len: [1.75, 1.9, 2.02, 2.12, 2.2, 2.27, 2.32, 2.37, 2.42], loss: [14, 11, 9, 7, 5.7, 4.7, 3.9, 3.2, 2.5] };
/** 9 soglie dalla più bassa alla più alta; up: valori alti = meglio */
function scale(id, d, sex) {
  const rd = d <= 80 ? 60 : 100;
  if (id === 'avg') return { up: true, c: cuts(sex, d).slice(1).map(c => d / (record(d, sex) / c * 100)) };
  if (FROM.includes(id)) return { up: !['t10', 't30', 'fly'].includes(id), c: refs(sex, rd).map(q => q[id]) };
  if (id === 'rt') return { up: false, c: HAND.rt }; if (id === 'cad') return { up: true, c: HAND['cad' + (sex === 'f' ? 'f' : 'm')] };
  if (id === 'len') return { up: true, c: HAND.len.map(x => x * (sex === 'f' ? .92 : 1)) };
  if (id === 'loss' && d >= 80) return { up: false, c: HAND.loss.map(x => x * lossRef(d)[1] / 8) };
  return null;
}
/** posizione di un valore: i categoria centrale, a-b categorie dentro il margine, pos posizione continua per i confronti */
function grade(id, s, d, sex) {
  const q = scale(id, d, sex); if (!q) return null; const ok = (x, c) => q.up ? x >= c - 1e-9 : x <= c + 1e-9, at = x => { let i = 0; while (i < 9 && ok(x, q.c[i])) i++; return i; };
  const i = at(s.m), e = [at(s.lo ?? s.m), at(s.hi ?? s.m)], u = i > 0 && i < 9 ? (s.m - q.c[i - 1]) / (q.c[i] - q.c[i - 1]) : .5; return { i, a: Math.min(i, ...e), b: Math.max(i, ...e), pos: i + Math.min(.99, Math.max(0, u)), name: NAMES[i], c: q.c, up: q.up };
}

/** tutto quello che serve alla scheda; c = {sex, height, weak, best (profili del record), goal} */
function report(run, P, c = {}) {
  const d = run.d, T = run.official || run.T, n = (v, k = 2) => v.toFixed(k).replace('.', ','), rows = [], tips = [], S = f => stat(P, f), longEnough = d >= 40;
  const lv = level(d, T, c.sex), vm = S(vmax), pc = d > 20 ? S(M.pct20) : null, ls = S(M.loss), a0 = S(M.a0), xx = S(x95), avg = d / T;
  const add = (id, name, s, unit, dec, ref, verdict, text) => rows.push({ id, name, s, unit, dec, ref, verdict, text });
  const one = x => ({ m: x, lo: null, hi: null }), ch = [['v', 'velocità massima', 3], ['a', 'spinta iniziale', 3], ['e', 'tenuta finale', 20], ['r', 'reazione', .03]].map(([k, name, q]) => ({ k, name, q, dt: simulate(P, { [k]: q }).dt }));
  add('avg', 'Velocità media', run.official ? one(avg) : { m: avg, lo: d / (T + (run.sd || .3)), hi: d / Math.max(.1, T - (run.sd || .3)) }, 'v', 1, null, run.official ? 'info' : 'unsure', `È distanza diviso tempo, ${run.official ? 'quindi è precisa' : 'ma il tempo viene dal GPS: è indicativa'}. Rispetto alla tua velocità massima stimata: ${n(avg / vm.m * 100, 0)}%.`);
  const pv = !longEnough || !P.ev ? 'unsure' : judge(P, M.pct20, 91, 96);
  add('vmax', 'Velocità massima', vm, 'v', 1, null, pv === 'high' ? 'low' : pv === 'low' ? 'high' : pv, !longEnough ? `In ${d} m non arrivi alla velocità massima: provala su almeno 60 m.` : pv === 'high' ? 'Bassa rispetto alla tua accelerazione: arrivi presto al massimo e poi non cresci più.' : pv === 'low' ? 'Alta rispetto alla tua accelerazione: il motore c\'è, ma impieghi troppo a raggiungerla.' : pv === 'ok' ? 'In equilibrio con la tua accelerazione, per il tempo che fai.' : 'Con questi dati non si può dire se sia alta o bassa rispetto all\'accelerazione.');
  add('a0', 'Spinta iniziale', a0, 'm/s²', 1, null, pv === 'unsure' ? 'unsure' : pv === 'low' ? 'low' : pv === 'high' ? 'high' : 'ok', `Accelerazione nei primissimi istanti. ${pv === 'low' ? 'È il tuo punto debole rispetto alla velocità massima.' : pv === 'high' ? 'È il tuo punto forte.' : pv === 'ok' ? 'Coerente con la tua velocità massima.' : 'Il margine è troppo largo per un giudizio.'}`);
  if (pc && longEnough) add('pct', 'Velocità raggiunta ai 20 m', pc, '%', 0, '91–96% del massimo', pv === 'high' ? 'info' : pv, 'Dice come è distribuita la tua corsa: sotto il 91% l\'accelerazione è lenta, sopra il 96% manca velocità massima.');
  // tendenza quando non c'è certezza, e quanto servirebbe per il traguardo (obiettivo scelto o fascia successiva)
  const pl = prob(P, p => M.pct20(p) < 91), ph = prob(P, p => M.pct20(p) > 96), byId = k => rows.find(q => q.id === k);
  if (pv === 'unsure' && P.ev && longEnough && Math.max(pl, ph) > .5) { byId('vmax').text = 'Indizio, non certezza (circa ' + Math.round(Math.max(pl, ph) * 100) + '%): ' + (ph > pl ? 'il limite sembra la velocità massima più che l\'accelerazione.' : 'il limite sembra l\'accelerazione più che la velocità massima.'); byId('a0').text = 'Accelerazione nei primissimi istanti. ' + (ph > pl ? 'Sembra buona rispetto alla velocità massima.' : 'Sembra bassa rispetto alla velocità massima.'); }
  const T2 = c.goal || (lv.next ? record(d, c.sex) / lv.next[0] * 100 : null); let target = null;
  if (T2 && T2 < T) { let lo = 0, hi = 60; for (let i = 0; i < 14; i++) { const x = (lo + hi) / 2; if (-simulate(P, { v: x, a: x }).dt.m < T - T2) lo = x; else hi = x; } target = { T: T2, goal: !!c.goal, avg: d / T2, vmax: vm.m * (1 + hi / 100), a0: a0.m * (1 + hi / 100), k: hi }; }
  add('t10', 'Primi 10 m', S(M.t10), 's', 2, null, 'info', 'Dal primo movimento, senza la reazione.');
  if (d >= 30) add('t30', 'Primi 30 m', S(M.t30), 's', 2, null, 'info', 'Dal primo movimento, senza la reazione: è la tua fase di accelerazione.');
  if (d >= 60) add('fly', '30 m lanciati', S(M.fly), 's', 2, null, 'info', 'Fra i 30 e i 60 m, quando sei già in velocità.');
  add('power', 'Potenza massima', S(M.power), 'W/kg', 1, null, 'info', 'Spinta e velocità insieme, per ogni chilo di peso. Stima semplificata.');
  if (longEnough) add('x95', 'Quasi al massimo (95%) dopo', xx, 'm', 0, null, 'info', 'Più arriva tardi, più a lungo stai ancora accelerando: con un\'alta velocità massima è normale.');
  const lr = lossRef(d), lj = d >= 60 && P.ev ? judge(P, M.loss, lr[0], lr[1]) : 'unsure';
  if (d >= 60) add('loss', 'Calo nel finale', ls, '%', 1, `fino a ${n(lr[1], 0)}% circa`, lj === 'low' ? 'ok' : lj, lj === 'high' ? 'Perdi più del previsto per questa distanza.' : lj === 'unsure' ? 'Il GPS non basta per misurare bene un calo così piccolo.' : 'Tieni bene la velocità fino in fondo.');
  const okR = run.reaction != null && run.motion !== false; let rj = 'unsure';
  if (okR) { rj = run.falseStart ? 'high' : run.reaction < .1 ? 'high' : run.reaction <= .24 ? 'ok' : run.reaction > .3 ? 'high' : 'unsure'; add('rt', 'Reazione allo sparo', { m: run.reaction, lo: Math.max(0, run.reaction - .04), hi: run.reaction + .04 }, 's', 2, '0,12–0,24 s', rj, run.falseStart ? 'Sotto 0,10 s è falsa partenza: ti sei mosso prima di poter reagire.' : rj === 'high' ? 'Lenta: qui si guadagna tempo senza correre più forte.' : rj === 'ok' ? 'Nella norma.' : 'Un po\' lenta, ma dentro il margine del sensore.'); }
  let cad = null, len = null; const cs = (run.cad || []).map(q => q[1]).filter(x => x > 3 && x < 5.6).sort((a, b) => a - b);
  if (cs.length > 3 && !c.weak) { cad = cs[Math.floor(cs.length * .75)]; const cr = c.sex === 'f' ? [4.1, 4.7] : [4.2, 5]; const cj = cad < cr[0] - .2 ? 'low' : cad < cr[0] ? 'unsure' : cad > cr[1] + .2 ? 'high' : 'ok'; add('cad', 'Frequenza dei passi', { m: cad, lo: cad - .15, hi: cad + .15 }, 'passi/s', 2, `${n(cr[0], 1)}–${n(cr[1], 1)} negli allenati`, cj, cj === 'low' ? 'Bassa: i piedi restano a terra troppo o il passo è allungato in avanti.' : 'Frequenza e ampiezza sono personali: conta il loro prodotto.');
    if (longEnough) { const L = { m: vm.m / cad, lo: vm.lo / (cad + .15), hi: vm.hi / (cad - .15) }; len = L; const h = c.height > 120 ? c.height / 100 : 0; const j = !h ? 'info' : L.hi < 1.1 * h ? 'low' : L.lo > 1.4 * h ? 'high' : L.lo > 1.1 * h && L.hi < 1.4 * h ? 'ok' : 'unsure'; add('len', 'Ampiezza del passo', L, 'm', 2, h ? `${n(1.1 * h)}–${n(1.4 * h)} m per la tua altezza` : null, j, h ? 'Alla velocità massima.' : 'Alla velocità massima. Scrivi la tua altezza nelle Impostazioni per il confronto.'); } }

  // ---- categorie per voce, voce più alta e più bassa (reazione, calo e passi hanno scale indicative: fuori dal confronto)
  for (const q of rows) q.g = (q.id === 'vmax' || q.id === 'len') && !longEnough || q.id === 'rt' && run.falseStart || q.id === 'loss' && !P.ev ? null : grade(q.id, q.s, d, c.sex);
  const cmp = rows.filter(q => q.g && ['vmax', 't10', 't30', 'fly'].includes(q.id)).sort((a, b) => b.g.pos - a.g.pos), hiQ = cmp[0], loQ = cmp[cmp.length - 1];
  const spread = cmp.length > 1 && hiQ.g.pos - loQ.g.pos >= .8 ? { hi: hiQ, lo: loQ, sure: hiQ.g.a > loQ.g.b } : null;

  // ---- consigli: prima ciò che i dati mostrano davvero, poi ciò che rende di più
  const G = k => ch.find(q => q.k === k), g = k => `Con il ${G(k).q}% in più guadagneresti circa ${n(-G(k).dt.m)} s sui ${d} m.`;
  const tip = (id, sure, title, why, how) => tips.push({ id, sure, title, why, how });
  const ACC = 'Partenze da 10–30 m al massimo, 6–8 volte, con 2–3 minuti di recupero. Aggiungi 4–6 sprint in leggera salita o con traino leggero di 10–20 m. In palestra: squat e stacchi.', VEL = 'Sprint lanciati: 20–30 m di rincorsa progressiva e 20 m al massimo, 4–6 volte, con 4–6 minuti di recupero. Corri alto, con le ginocchia su e il piede che cade sotto il bacino.';
  if (pv === 'low') tip('a', true, 'Lavora sull\'accelerazione', `Ai 20 m raggiungi il ${n(pc.m, 0)}% della tua velocità massima (di solito 91–96%). ${g('a')}`, ACC);
  if (pv === 'high') tip('v', true, 'Lavora sulla velocità massima', `Ai 20 m sei già al ${n(pc.m, 0)}% del massimo: acceleri bene, poi il limite è la punta di velocità. ${g('v')}`, VEL);
  if (lj === 'high') tip('e', true, d <= 120 ? 'Tieni la velocità nel finale' : 'Allena la resistenza alla velocità', `Nel finale perdi circa il ${n(ls.m, 0)}%. Ridurre il calo di un quinto vale circa ${n(-G('e').dt.m)} s.`, d <= 120 ? '3–4 prove da 80–120 m al 95%, con 6–8 minuti di recupero. Negli ultimi metri resta rilassato: spalle basse, non allungare il passo.' : '2–4 prove da 150–250 m al 90–95%, con 8–12 minuti di recupero.');
  if (okR && rj === 'high' && !run.falseStart && run.reaction > .3) tip('r', true, 'Reagisci prima allo sparo', `Hai reagito in ${n(run.reaction)} s: arrivare a 0,20 s vale ${n(run.reaction - .2)} s, senza correre più forte.`, '8–10 partenze da 5–10 m con lo sparo dell\'app, attesa casuale. Concentrati sul primo movimento, non sul rumore.');
  if (run.falseStart) tip('r', true, 'Aspetta lo sparo', 'Il sensore ha visto un movimento prima di 0,10 s: questo tempo non è confrontabile con gli altri.', 'Nei «Pronti» resta immobile e reagisci al suono, senza anticiparlo.');
  if (cad && rows.find(q => q.id === 'cad').verdict === 'low') tip('c', true, 'Aumenta la frequenza dei passi', `Fai circa ${n(cad, 1)} passi al secondo.`, 'Skip veloce, andature a ginocchia alte e corsa rapida su ostacolini bassi a 1,5–1,8 m: 4–6 serie da 20 m.');
  if (!tips.some(t => t.id === 'v' || t.id === 'a')) { const v = G('v'), a = G('a'), k = v.dt.m < a.dt.m ? 'v' : 'a'; tip(k, false, k === 'v' ? 'Dove rende di più: velocità massima' : 'Dove rende di più: accelerazione', `${pv === 'ok' ? 'Il tuo profilo è equilibrato.' : 'I dati non mostrano un punto debole certo.'} Su ${d} m un miglioramento del 3% vale circa ${n(-v.dt.m)} s nella velocità massima e ${n(-a.dt.m)} s nella spinta iniziale.`, k === 'v' ? VEL : ACC); }
  const quality = run.official ? (c.weak || !P.pts ? 1 : 2) : c.weak ? 0 : 1;
  return { rows, tips, spread, ev: P.ev, gains: ch.filter(q => q.k !== 'r' || okR).sort((a, b) => a.dt.m - b.dt.m), level: lv, target, quality, vmax: vm, len, cad };
}
/** dove si è perso o guadagnato rispetto a un'altra corsa della stessa distanza */
function compare(P, B) { const d = P.d, c = Math.min(30, d / 2); return [[0, c], [c, d]].map(([a, b]) => { const x = stat(P, M.seg(a, b)), y = stat(B, M.seg(a, b)), e = Math.hypot((x.hi - x.lo) / 2, (y.hi - y.lo) / 2); return { a, b, dt: x.m - y.m, e, sure: Math.abs(x.m - y.m) > e }; }); }
/** tempi equivalenti su altre distanze */
function predict(P) { const d = P.d; return [30, 60, 80, 100, 150, 200].filter(x => x !== d && x >= d * .3 && x <= d * 2).map(x => { const s = stat(P, p => at(p, x) + p.t0), k = x > d ? .02 * (x / d - 1) * s.m : .01 * s.m; return { d: x, m: s.m, lo: s.lo - k, hi: s.hi + k }; }); }
/** andamento: l = [{date,T}] in ordine; pendenza in secondi ogni 30 giorni */
function trend(l) { const n = l.length; if (n < 4) return null; const x = l.map(q => (q.date - l[0].date) / 2592e6), y = l.map(q => q.T), mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n, sxx = x.reduce((a, v) => a + (v - mx) ** 2, 0); const sd = Math.sqrt(y.reduce((a, v) => a + (v - my) ** 2, 0) / (n - 1)); if (x[n - 1] < .25 || !sxx) return { n, sd, slope: null }; const b = x.reduce((a, v, i) => a + (v - mx) * (y[i] - my), 0) / sxx, e = Math.sqrt(y.reduce((a, v, i) => a + (v - my - b * (x[i] - mx)) ** 2, 0) / (n - 2) / sxx); return { n, sd, slope: b, se: e, sure: Math.abs(b) > 1.6 * e, days: x[n - 1] * 30 }; }
return { fit, report, simulate, need, stat, curve, compare, predict, trend, level, ladder, grade, NAMES, record, judge, M };
})();
if (typeof module !== 'undefined') module.exports = Coach;
