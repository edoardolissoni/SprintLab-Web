// Logica comune del traguardo. Sintassi semplice: deve girare anche su telefoni vecchi.
const Finish = (function () {
  'use strict';
  // Lampeggi: durate irregolari (ms) fra un cambio nero/bianco e il successivo, sempre sotto i 3 lampi al secondo.
  const GAPS = [300, 220, 420, 260, 360, 230, 310, 440, 240, 340, 210, 400, 280, 220, 380, 250, 430, 270, 330];
  // Ogni codice da 10 a 99 è un ordine diverso delle stesse durate: chi vede i lampi può leggere il codice.
  function seq(code) {
    const g = GAPS.slice(); let x = code * 7919 + 17;
    for (let i = g.length - 1; i > 0; i--) { x = (x * 1103515245 + 12345) % 2147483648; const j = Math.floor(x / 65536) % (i + 1), k = g[i]; g[i] = g[j]; g[j] = k; }
    const s = [0]; g.forEach(function (v) { s.push(s[s.length - 1] + v / 1000); }); return s;
  }
  const ALL = []; for (let c = 10; c < 100; c++) ALL.push({ code: c, s: seq(c) });
  const mean = function (a) { return a.reduce(function (x, y) { return x + y; }, 0) / a.length; };

  // samples: [{t, y}] luminosità al centro. Ritorna {offset, sd, code}: istante, su questo orologio, del primo lampo e codice letto.
  function matchFlash(samples) {
    if (samples.length < 30) return null;
    let lo = 255, hi = 0; samples.forEach(function (s) { lo = Math.min(lo, s.y); hi = Math.max(hi, s.y); });
    if (hi - lo < 30) return null;
    const mid = (lo + hi) / 2, edges = [];
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1], b = samples[i];
      if ((a.y < mid) !== (b.y < mid)) edges.push({ up: b.y > a.y, t: a.t + (b.t - a.t) * (mid - a.y) / (b.y - a.y) });
    }
    let best = null;
    for (let i = 0; i + GAPS.length < edges.length; i++) if (edges[i].up) for (let c = 0; c < ALL.length; c++) {
      const d = ALL[c].s.map(function (s, k) { return edges[i + k].t - s; }), m = mean(d);
      const sd = Math.sqrt(mean(d.map(function (x) { return (x - m) * (x - m); })));
      if (sd < .03 && d.every(function (x) { return Math.abs(x - m) < .075; }) && (!best || sd < best.sd)) best = { offset: m, sd: sd, code: ALL[c].code };
    }
    return best;
  }

  // Riconosce un corpo che attraversa la linea centrale. push(t, luma) con luma W*H; ritorna {t, speed} al passaggio.
  function Tracker(W, H) {
    const bg = new Float32Array(W * H), occ = new Float32Array(W), c = W / 2;
    let ready = 0, track = [], quiet = -1e9;
    return {
      push: function (t, Y) {
        if (ready < 8) { for (let i = 0; i < bg.length; i++) bg[i] = ready ? bg[i] + (Y[i] - bg[i]) / (ready + 1) : Y[i]; ready++; return null; }
        // differenza media dello sfondo: compensa i cambi di esposizione
        let shift = 0, n = 0; for (let i = 0; i < bg.length; i += 7) { const d = Y[i] - bg[i]; if (Math.abs(d) < 25) { shift += d; n++; } } shift = n > bg.length / 21 ? shift / n : 0;
        occ.fill(0);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x, d = Y[i] - bg[i], on = Math.abs(d - shift) > 20; if (on) occ[x]++; bg[i] += d * (on ? .03 : .1); }
        let top = 0, wide = 0; for (let x = 0; x < W; x++) { occ[x] /= H; top = Math.max(top, occ[x]); if (occ[x] > .15) wide++; }
        if (wide > W * .65) { for (let i = 0; i < bg.length; i++) bg[i] += (Y[i] - bg[i]) * .3; track = []; quiet = t; return null; }
        if (top < .15) { if (track.length && t - track[track.length - 1].t > .2) track = []; return null; }
        // colonne "piene" (busto e testa, non le braccia), attorno alla più piena
        const lim = Math.max(.12, top * .5); let L = -1, R = -1, sx = 0, sw = 0;
        for (let x = 0; x < W; x++) if (occ[x] >= lim) { if (L < 0) L = x; R = x + 1; sx += x * occ[x]; sw += occ[x]; }
        const p = { t: t, L: L, R: R, m: sx / sw }, q = track[track.length - 1];
        if (q && t - q.t > .2) track = [];
        track.push(p); if (track.length > 12) track.shift();
        if (track.length < 3 || t - quiet < .5) return null;
        const f = track[Math.max(0, track.length - 5)], v = (p.m - f.m) / (p.t - f.t), dir = Math.sign(v);
        if (Math.abs(v) < W * .08) return null;
        const a = dir > 0 ? q.R : q.L, b = dir > 0 ? p.R : p.L;
        if (!((dir > 0 && a < c && b >= c) || (dir < 0 && a > c && b <= c))) return null;
        quiet = t + .5;
        return { t: q.t + (p.t - q.t) * (c - a) / (b - a), speed: Math.abs(v) / W };
      }
    };
  }

  // Toglie il tremolio dagli istanti dei fotogrammi: tempo del video + ritardo minimo recente.
  function Clock() {
    const w = [];
    return function (media, now) { w.push([now, now - media]); while (w[0][0] < now - 3) w.shift(); let m = Infinity; for (let i = 0; i < w.length; i++) m = Math.min(m, w[i][1]); return media + m; };
  }
  return { seq: seq, matchFlash: matchFlash, Tracker: Tracker, Clock: Clock };
})();
if (typeof module !== 'undefined') module.exports = Finish;
