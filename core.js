// Motore di calcolo, uguale a quello dell'app iPhone.
const Core = (() => {
const DT = 0.02;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

function onset(imu) { // imu: t rel. gun; returns {t, falseStart, found}
  const pre = imu.filter(s => s.t >= -2.5 && s.t < -1.0);
  const mag = s => Math.hypot(s.ax, s.ay, s.az);
  // 30 ms moving average of the magnitude
  const m = []; let q = [], sum = 0;
  for (const s of imu) { q.push([s.t, mag(s)]); sum += mag(s); while (q[0][0] < s.t - 0.03) sum -= q.shift()[1]; m.push(sum / q.length); }
  let base = 0.3, sd = 0.1;
  if (pre.length > 20) {
    const v = []; imu.forEach((s, i) => { if (s.t >= -2.5 && s.t < -1.0) v.push(m[i]); });
    v.sort((a, b) => a - b); base = v[v.length >> 1];
    const d = v.map(x => Math.abs(x - base)).sort((a, b) => a - b); sd = 1.4826 * d[d.length >> 1];
  }
  const hi = clamp(base + 6 * sd, base + 1.2, base + 4), lo = base + (hi - base) * 0.35;
  for (let i = 0; i < imu.length; i++) {
    const t = imu[i].t; if (t < -1.0) continue; if (t > 3) break;
    if (m[i] <= hi) continue;
    let s = 0, n = 0; for (let j = i; j < imu.length && imu[j].t < t + 0.3; j++) { s += m[j]; n++; }
    if (n < 5 || s / n < hi) continue;       // must be sustained, not a click
    let j = i; while (j > 0 && m[j] > lo && imu[j].t > t - 0.25) j--;
    return { t: imu[j].t, found: true };
  }
  return { t: 0.15, found: false };
}

// v(t)=A(e^{-t/t2}-e^{-t/t1}); t from first movement
const shape = (t, t1, t2) => t <= 0 ? 0 : Math.exp(-t / t2) - Math.exp(-t / t1);
const shapeInt = (t, t1, t2) => t <= 0 ? 0 : t2 * (1 - Math.exp(-t / t2)) - t1 * (1 - Math.exp(-t / t1));
const shapeAcc = (t, t1, t2) => t <= 0 ? 0 : -Math.exp(-t / t2) / t2 + Math.exp(-t / t1) / t1;

function timeAt(A, t1, t2, D) { let a = 0, b = 200; for (let i = 0; i < 50; i++) { const c = (a + b) / 2; if (A * shapeInt(c, t1, t2) < D) a = c; else b = c; } return b; }

function fitModel(gps, t0, D) { // gps t rel. gun
  const T1 = []; for (let x = 0.6; x <= 2.41; x += 0.1) T1.push(x);
  const T2 = [40, 60, 90, 150, 300, 2000];
  let end = 0, s = 0; const g = gps.filter(p => p.speed >= 0 && p.t > t0 - 0.5);
  for (let i = 1; i < g.length && s < D; i++) { s += (g[i].speed + g[i - 1].speed) / 2 * (g[i].t - g[i - 1].t); end = g[i].t - t0; }
  let best = null;
  for (let it = 0; it < 3; it++) {
    best = null;
    for (const t1 of T1) for (const t2 of T2) for (let lag = 0; lag <= 1.21; lag += 0.1) {
      let sxy = 0, sxx = 0; const pts = [];
      for (const p of g) { const t = p.t - t0 - lag; if (t < 0 || t > end) continue; const w = 1 / gv(p), f = shape(t, t1, t2); sxy += w * f * p.speed; sxx += w * f * f; pts.push([f, p.speed, w]); }
      if (pts.length < 2) continue;
      // weak prior on A keeps short runs sane
      const pA = 1 / 9; const A = (sxy + 8.5 * pA) / (sxx + pA); let c = 0.5 * pA * (A - 8.5) ** 2;
      for (const [f, y, w] of pts) c += 0.5 * w * (y - A * f) ** 2;
      c += 0.5 * ((t1 - 1.25) / 0.3) ** 2 + 0.5 * ((lag - 0.25) / 0.3) ** 2 + 0.5 * ((1 / t2 - 1 / 150) / 0.006) ** 2;
      c -= 0; // points leaving the window are handled by iterating on `end`
      if (!best || c / 1 < best.c) best = { c, A, t1, t2, lag };
    }
    if (!best) return null;
    end = timeAt(best.A, best.t1, best.t2, D);
  }
  best.T = end; return best;
}
const gv = p => Math.max(p.speedAcc > 0 ? p.speedAcc : 0.5, 0.35) ** 2;

function yaw(imu, gps, t0, lag) { // rotation arbitrary frame -> east/north
  let vx = 0, vy = 0, k = 0, c = 0, d = 0; const g = gps.filter(p => p.speed > 2 && p.course >= 0 && p.t - lag > t0 + 0.4 && p.t - lag < t0 + 6);
  for (let i = 1; i < imu.length && k < g.length; i++) {
    if (imu[i].t < t0) continue; const dt = clamp(imu[i].t - imu[i - 1].t, 0, 0.05);
    vx += imu[i].ax * dt; vy += imu[i].ay * dt;
    while (k < g.length && imu[i].t >= g[k].t - lag) { const r = g[k].course * Math.PI / 180, e = g[k].speed * Math.sin(r), n = g[k].speed * Math.cos(r); d += vx * e + vy * n; c += vx * n - vy * e; k++; }
  }
  return (k === 0) ? null : Math.atan2(c, d);
}

function analyse(imu, gps, D, opt = {}) {
  const on = onset(imu), t0 = on.t;
  const g = gps.filter(p => p.speed >= 0);
  const model = fitModel(g, t0, D); if (!model) return null;
  const tEnd = Math.min(gps[gps.length - 1].t, t0 + model.T + 6);
  const N = Math.max(2, Math.floor((tEnd - t0) / DT));
  // course interpolation
  const cs = g.filter(p => p.speed > 2.5 && p.course >= 0);
  const th = yaw(imu, g, t0, model.lag);
  const useImu = imu.length > 50 && th !== null && cs.length > 1;
  const aImu = new Float64Array(N), aMod = new Float64Array(N);
  let turn = 0; for (let i = 1; i < cs.length; i++) if (cs[i].t - t0 < model.T + 1) { let x = cs[i].course - cs[0].course; x = ((x + 540) % 360) - 180; turn = Math.max(turn, Math.abs(x)); }
  if (useImu) {
    const ct = Math.cos(th), st = Math.sin(th); let j = 0, c = 0;
    for (let i = 0; i < N; i++) {
      const a = t0 + i * DT, b = a + DT; let sx = 0, sy = 0, n = 0;
      while (j < imu.length && imu[j].t < a) j++;
      while (j < imu.length && imu[j].t < b) { sx += imu[j].ax; sy += imu[j].ay; n++; j++; }
      if (!n) { aImu[i] = i ? aImu[i - 1] : 0; continue; }
      sx /= n; sy /= n; const e = ct * sx - st * sy, no = st * sx + ct * sy;
      const tl = a + model.lag; while (c + 1 < cs.length && cs[c + 1].t <= tl) c++;
      let h = cs[c].course; if (c + 1 < cs.length && tl > cs[c].t) { let dd = ((cs[c + 1].course - h + 540) % 360) - 180; h += dd * (tl - cs[c].t) / (cs[c + 1].t - cs[c].t); }
      const r = h * Math.PI / 180; aImu[i] = e * Math.sin(r) + no * Math.cos(r);
    }
  }
  for (let i = 0; i < N; i++) { const t = (i + 0.5) * DT; aMod[i] = t < model.T ? model.A * shapeAcc(t, model.t1, model.t2) : 0; }
  // along-track positions, straight runs only
  let origin = null; const pre = gps.filter(p => p.t < t0 && p.t > t0 - 15 && p.hAcc > 0 && p.hAcc < 20);
  if (pre.length && turn < 20 && D <= 120 && cs.length > 1) {
    const w = pre.map(p => 1 / p.hAcc ** 2), W = w.reduce((a, b) => a + b, 0);
    let sx = 0, sy = 0; cs.forEach(p => { sx += Math.sin(p.course * Math.PI / 180); sy += Math.cos(p.course * Math.PI / 180); }); const m = Math.hypot(sx, sy);
    origin = { x: pre.reduce((a, p, i) => a + p.x * w[i], 0) / W, y: pre.reduce((a, p, i) => a + p.y * w[i], 0) / W, ux: sx / m, uy: sy / m };
  }
  const hyps = []; const kinds = useImu ? [[0, 1], [0.5, 0.5], [1, 0]] : [[0, 1]];
  for (const [wi, wm] of kinds) for (const q of [0.25, 0.7, 2]) for (let lag = 0; lag <= 1.01; lag += 0.1) {
    const a = new Float64Array(N); for (let i = 0; i < N; i++) a[i] = wi * aImu[i] + wm * aMod[i];
    const f = filter(a, g, t0, lag, q, origin, model.T);
    hyps.push({ ...f, a, lp: f.ll - 0.5 * ((lag - 0.25) / 0.3) ** 2, lag, q, wi });
  }
  const mx = Math.max(...hyps.map(h => h.lp)); let W = 0;
  for (const h of hyps) { h.w = Math.exp(h.lp - mx); if (h.w < 0.003) h.w = 0; W += h.w; }
  const v = new Float64Array(N + 1), s = new Float64Array(N + 1); const parts = [];
  for (const h of hyps) if (h.w > 0) { const r = smooth(h, N); const w = h.w / W; for (let i = 0; i <= N; i++) { v[i] += w * r.v[i]; s[i] += w * r.s[i]; } parts.push([w, r]); }
  const k = opt.k || 1; for (let i = 0; i <= N; i++) { v[i] = Math.max(0, v[i] * k); s[i] *= k; }
  for (let i = 1; i <= N; i++) s[i] = Math.max(s[i], s[i - 1]);
  const cross = x => { for (let i = 1; i <= N; i++) if (s[i] >= x) return (i - 1 + (x - s[i - 1]) / Math.max(1e-9, s[i] - s[i - 1])) * DT; return null; };
  const T = cross(D); let sd = null;
  if (T !== null) { const i = Math.min(N, Math.round(T / DT)); let vr = 0; for (const [w, r] of parts) vr += w * (r.p[i] + (r.s[i] * k - s[i]) ** 2); vr += (0.012 * D) ** 2 + 0.3 ** 2; sd = Math.sqrt(vr) / Math.max(v[i], 1); }
  return { t0, found: on.found, T: T === null ? null : T + t0, sd, model, v, s, useImu, wImu: hyps.reduce((a, h) => a + h.w * h.wi, 0) / W };
}

function filter(a, g, t0, lag, q, origin, Tm) {
  const N = a.length; let x = [0, 0, 0], P = [1e-4, 0, 0, 0.0025, 0, 0.25]; // ss sv sb vv vb bb
  const X = new Float64Array((N + 1) * 3), PF = new Float64Array((N + 1) * 6), XP = new Float64Array((N + 1) * 3), PP = new Float64Array((N + 1) * 6);
  let ll = 0, k = 0; while (k < g.length && g[k].t - lag - t0 < DT / 2) k++;
  const put = (B, S, i, n) => { for (let j = 0; j < n; j++) B[i * n + j] = S[j]; };
  put(X, x, 0, 3); put(PF, P, 0, 6);
  for (let i = 1; i <= N; i++) {
    const qs = i * DT > Tm ? Math.max(q, 2.5) : q;
    const ac = a[i - 1] - x[2]; x = [x[0] + x[1] * DT + 0.5 * ac * DT * DT, x[1] + ac * DT, x[2]];
    let [ss, sv, sb, vv, vb, bb] = P; const d = DT;
    // F=[1 d 0;0 1 -d;0 0 1]
    P = [ss + 2 * d * sv + d * d * vv, sv + d * vv - d * sb - d * d * vb, sb + d * vb, vv - 2 * d * vb + d * d * bb + qs * qs * d, vb - d * bb, bb + 0.04 * d];
    put(XP, x, i, 3); put(PP, P, i, 6);
    while (k < g.length && g[k].t - lag - t0 < (i + 0.5) * DT) {
      const m = g[k++];
      const upd = (h, z, R) => { // h: 0 position, 1 speed
        const c = h ? [P[1], P[3], P[4]] : [P[0], P[1], P[2]], S = c[h] + R, e = z - x[h];
        const K = c.map(y => y / S); x = x.map((y, j) => y + K[j] * e);
        P = [P[0] - K[0] * c[0], P[1] - K[0] * c[1], P[2] - K[0] * c[2], P[3] - K[1] * c[1], P[4] - K[1] * c[2], P[5] - K[2] * c[2]];
        ll -= 0.5 * (e * e / S + Math.log(S));
      };
      upd(1, m.speed, gv(m));
      if (origin && m.hAcc > 0 && m.hAcc < 20) upd(0, (m.x - origin.x) * origin.ux + (m.y - origin.y) * origin.uy, 6 * Math.max(m.hAcc, 3) ** 2);
    }
    put(X, x, i, 3); put(PF, P, i, 6);
  }
  return { ll, X, PF, XP, PP };
}

function smooth(h, N) { // RTS
  const v = new Float64Array(N + 1), s = new Float64Array(N + 1), p = new Float64Array(N + 1);
  const full = (B, i) => { const o = i * 6; return [[B[o], B[o + 1], B[o + 2]], [B[o + 1], B[o + 3], B[o + 4]], [B[o + 2], B[o + 4], B[o + 5]]]; };
  let xs = [h.X[N * 3], h.X[N * 3 + 1], h.X[N * 3 + 2]], Ps = full(h.PF, N); s[N] = xs[0]; v[N] = xs[1]; p[N] = Ps[0][0];
  const F = [[1, DT, 0], [0, 1, -DT], [0, 0, 1]];
  const mul = (A, B) => A.map(r => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j])); const tr = A => [0, 1, 2].map(i => [0, 1, 2].map(j => A[j][i]));
  const inv = m => { const [[a, b, c], [d, e, f], [g, hh, i]] = m; const A = e * i - f * hh, B = -(d * i - f * g), C = d * hh - e * g, D = a * A + b * B + c * C; return [[A / D, (c * hh - b * i) / D, (b * f - c * e) / D], [B / D, (a * i - c * g) / D, (c * d - a * f) / D], [C / D, (b * g - a * hh) / D, (a * e - b * d) / D]]; };
  for (let i = N - 1; i >= 0; i--) {
    const Pf = full(h.PF, i), Pp = full(h.PP, i + 1), C = mul(mul(Pf, tr(F)), inv(Pp));
    const d = [0, 1, 2].map(j => xs[j] - h.XP[(i + 1) * 3 + j]);
    xs = [0, 1, 2].map(j => h.X[i * 3 + j] + C[j][0] * d[0] + C[j][1] * d[1] + C[j][2] * d[2]);
    const E = Ps.map((r, a) => r.map((y, b) => y - Pp[a][b])), G = mul(mul(C, E), tr(C)); Ps = Pf.map((r, a) => r.map((y, b) => y + G[a][b]));
    s[i] = xs[0]; v[i] = xs[1]; p[i] = Math.max(0, Ps[0][0]);
  }
  return { v, s, p };
}

function cadence(imu, a, b) { // steps/s in [a,b] from the thigh swing (gyro autocorrelation)
  const w = imu.filter(s => s.t >= a && s.t < b); if (w.length < 60) return null;
  const n = w.length, dt = (w[n - 1].t - w[0].t) / (n - 1); const ch = ['gx', 'gy', 'gz'].map(c => { const m = w.reduce((q, s) => q + s[c], 0) / n; return w.map(s => s[c] - m); });
  const r = lag => { let x = 0, e0 = 0, e1 = 0; for (const c of ch) for (let i = 0; i + lag < n; i++) { x += c[i] * c[i + lag]; e0 += c[i] ** 2; e1 += c[i + lag] ** 2; } return x / Math.sqrt(e0 * e1 + 1e-12); };
  const L0 = Math.round(0.34 / dt), L1 = Math.min(Math.round(0.95 / dt), Math.floor(n * 0.6)); let best = -1, bl = 0; const R = [];
  for (let l = L0 - 1; l <= L1 + 1; l++) R[l] = r(l);
  for (let l = L0; l <= L1; l++) if (R[l] >= R[l - 1] && R[l] >= R[l + 1] && R[l] > best + 0.05) { best = R[l]; bl = l; }
  if (best < 0.35) return null; const den = R[bl - 1] - 2 * R[bl] + R[bl + 1], o = den ? 0.5 * (R[bl - 1] - R[bl + 1]) / den : 0;
  return 2 / ((bl + o) * dt);
}
return { analyse, onset, cadence, shape, shapeInt, shapeAcc, timeAt, DT };
})();
