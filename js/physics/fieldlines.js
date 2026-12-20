// Magnetic field lines of an AC coil system at one instant, by RK4 along the
// unit direction of B. Lines are a drawing aid: their spacing does not show
// the field strength (the colour does).

import { currents, currentRates } from "./coils.js";

export function defaultSeeds(system, { perCoil = 6, centre = 8 } = {}) {
  const seeds = [];
  for (const c of system.coils) {
    const n = c.normal, h = Math.hypot(...n);
    const nz = n.map(v => v / h);
    const i = [0, 1, 2].reduce((p, q) => (Math.abs(nz[q]) < Math.abs(nz[p]) ? q : p), 0);
    const e = [0, 0, 0]; e[i] = 1;
    const d = e[0] * nz[0] + e[1] * nz[1] + e[2] * nz[2];
    let u = [e[0] - d * nz[0], e[1] - d * nz[1], e[2] - d * nz[2]];
    const hu = Math.hypot(...u); u = u.map(v => v / hu);
    const v = [nz[1] * u[2] - nz[2] * u[1], nz[2] * u[0] - nz[0] * u[2], nz[0] * u[1] - nz[1] * u[0]];
    for (let s = 0; s < perCoil; s++) {
      const t = 2 * Math.PI * s / perCoil, r = 0.55 * c.radius;
      seeds.push([0, 1, 2].map(k => c.center[k] + r * (Math.cos(t) * u[k] + Math.sin(t) * v[k])));
    }
  }
  for (let s = 0; s < centre; s++) {
    const t = 2 * Math.PI * (s + 0.5) / centre;
    seeds.push([0.03 * Math.cos(t), 0.03 * Math.sin(t), (s % 2 ? 1 : -1) * 0.012]);
  }
  return seeds;
}

/**
 * Trace both directions from each seed. Returns an array of lines, each
 * { points: Float32Array (xyz...), mags: Float32Array (|B| in T) }.
 */
export function traceLines(evaluator, thetaDeg, seeds, {
  step = 0.004, maxSteps = 160, box = 0.3, minB = 1e-10,
} = {}) {
  const I = currents(evaluator.system, thetaDeg);
  const dI = currentRates(evaluator.system, thetaDeg);
  const o = { b: [0, 0, 0], e: [0, 0, 0] };
  const dir = (x, sign) => {
    const r = evaluator.combine(x, I, dI, o);
    if (!r) return null;
    const m = Math.hypot(r.b[0], r.b[1], r.b[2]);
    if (!(m > minB)) return null;
    return [sign * r.b[0] / m, sign * r.b[1] / m, sign * r.b[2] / m, m];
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
