// Field lines of an AC coil system at one instant, by RK4 along the unit
// direction of B (magnetic field lines) or of the induced E (electric field
// lines). Lines are a drawing aid: their spacing does not show the field
// strength (the colour does).

import { currents, currentRates } from "./coils.js";

function frame(n) {
  const h = Math.hypot(...n), nz = n.map(v => v / h);
  const i = [0, 1, 2].reduce((p, q) => (Math.abs(nz[q]) < Math.abs(nz[p]) ? q : p), 0);
  const e = [0, 0, 0]; e[i] = 1;
  const d = e[0] * nz[0] + e[1] * nz[1] + e[2] * nz[2];
  let u = [e[0] - d * nz[0], e[1] - d * nz[1], e[2] - d * nz[2]];
  const hu = Math.hypot(...u); u = u.map(v => v / hu);
  const v = [nz[1] * u[2] - nz[2] * u[1], nz[2] * u[0] - nz[0] * u[2], nz[0] * u[1] - nz[1] * u[0]];
  return [u, v, nz];
}

/** Starting points: rings inside each coil (and outside it for E), around each magnet, and near the centre. */
export function defaultSeeds(system, { perCoil = 6, centre = 8, kind = "B" } = {}) {
  const seeds = [];
  const ringAt = (c, [u, v], r, n, phase = 0) => {
    for (let s = 0; s < n; s++) {
      const t = 2 * Math.PI * (s + phase) / n;
      seeds.push([0, 1, 2].map(k => c[k] + r * (Math.cos(t) * u[k] + Math.sin(t) * v[k])));
    }
  };
  for (const c of system.coils) {
    const f = frame(c.normal);
    ringAt(c.center, f, 0.55 * c.radius, perCoil);
    if (kind === "E") ringAt(c.center, f, 1.35 * c.radius, perCoil, 0.5);
  }
  if (kind === "B") for (const m of system.magnets || []) {
    const mh = Math.hypot(...m.magnetization);
    const f = frame(mh > 0 ? m.magnetization : [0, 0, 1]);
    // Just above the north pole, where the lines leave the magnet.
    const top = [0, 1, 2].map(k => m.center[k] + 1.15 * m.radius * f[2][k]);
    ringAt(top, f, 0.45 * m.radius, 8);
  }
  for (let s = 0; s < centre; s++) {
    const t = 2 * Math.PI * (s + 0.5) / centre;
    seeds.push([0.03 * Math.cos(t), 0.03 * Math.sin(t), (s % 2 ? 1 : -1) * 0.012]);
  }
  return seeds;
}

/**
 * The largest field strength any seed can reach over a cycle (all currents at
 * their peak, plus magnets). Lines stop where the field is a tiny fraction of
 * it, so a field that is zero at this instant draws no noise.
 */
function peakScale(evaluator, seeds, kind) {
  const sys = evaluator.system, w = 2 * Math.PI * sys.frequencyHz;
  const n = sys.coils.length;
  const zero = new Array(n).fill(0);
  const peak = sys.coils.map(c => c.turns * Math.abs(c.amplitudeA));
  const o = { b: [0, 0, 0], e: [0, 0, 0] };
  let top = 0;
  for (const s of seeds) {
    const base = evaluator.combine(s, zero, zero, o);
    if (!base) continue;
    const mag = base.b.slice(); // magnets only (static B, no E)
    let sum = kind === "B" ? Math.hypot(...mag) : 0;
    for (let k = 0; k < n; k++) {
      const one = zero.slice();
      one[k] = kind === "B" ? peak[k] : w * peak[k];
      const r = kind === "B" ? evaluator.combine(s, one, zero, o) : evaluator.combine(s, zero, one, o);
      if (!r) continue;
      sum += kind === "B" ? Math.hypot(r.b[0] - mag[0], r.b[1] - mag[1], r.b[2] - mag[2]) : Math.hypot(...r.e);
    }
    top = Math.max(top, sum); // an upper bound on |field| at this seed over the cycle
  }
  return top;
}

/**
 * Trace both directions from each seed. Returns an array of lines, each
 * { points: Float32Array (xyz...), mags: Float32Array (|B| in T or |E| in V/m) }.
 */
export function traceLines(evaluator, thetaDeg, seeds, {
  step = 0.004, maxSteps = 160, box = 0.3, kind = "B", minFraction = 1e-7,
} = {}) {
  const I = currents(evaluator.system, thetaDeg);
  const dI = currentRates(evaluator.system, thetaDeg);
  const minMag = Math.max(1e-300, minFraction * peakScale(evaluator, seeds, kind));
  const o = { b: [0, 0, 0], e: [0, 0, 0] };
  const dir = (x, sign) => {
    const r = evaluator.combine(x, I, dI, o);
    if (!r) return null;
    const f = kind === "E" ? r.e : r.b;
    const m = Math.hypot(f[0], f[1], f[2]);
    if (!(m > minMag)) return null;
    return [sign * f[0] / m, sign * f[1] / m, sign * f[2] / m, m];
  };
  const lines = [];
  for (const seed of seeds) {
    const halves = [];
    for (const sign of [1, -1]) {
      const pts = [seed.slice()], mags = [];
      let x = seed.slice();
      const d0 = dir(x, sign);
      if (!d0) { halves.push({ pts, mags: [0] }); continue; }
      mags.push(d0[3]);
      for (let s = 0; s < maxSteps; s++) {
        const k1 = dir(x, sign); if (!k1) break;
        const x2 = [x[0] + 0.5 * step * k1[0], x[1] + 0.5 * step * k1[1], x[2] + 0.5 * step * k1[2]];
        const k2 = dir(x2, sign); if (!k2) break;
        const x3 = [x[0] + 0.5 * step * k2[0], x[1] + 0.5 * step * k2[1], x[2] + 0.5 * step * k2[2]];
        const k3 = dir(x3, sign); if (!k3) break;
        const x4 = [x[0] + step * k3[0], x[1] + step * k3[1], x[2] + step * k3[2]];
        const k4 = dir(x4, sign); if (!k4) break;
        x = [0, 1, 2].map(j => x[j] + step / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
        if (Math.abs(x[0]) > box || Math.abs(x[1]) > box || Math.abs(x[2]) > box) break;
        pts.push(x); mags.push(k4[3]);
        // A closed line came back to its seed: stop both halves.
        if (s > 8 && Math.hypot(x[0] - seed[0], x[1] - seed[1], x[2] - seed[2]) < 0.75 * step) { sign === 1 && (halves.closed = true); break; }
      }
      halves.push({ pts, mags });
      if (halves.closed) break;
    }
    const fwd = halves[0], back = halves[1];
    const all = back ? back.pts.slice(1).reverse().concat(fwd.pts) : fwd.pts;
    const allM = back ? back.mags.slice(1).reverse().concat(fwd.mags) : fwd.mags;
    if (all.length < 3) continue;
    const points = new Float32Array(all.length * 3), mags = new Float32Array(all.length);
    all.forEach((p, i) => { points[3 * i] = p[0]; points[3 * i + 1] = p[1]; points[3 * i + 2] = p[2]; mags[i] = allM[i] ?? allM[allM.length - 1]; });
    lines.push({ points, mags });
  }
  return lines;
}
