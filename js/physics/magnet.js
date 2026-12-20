// Uniformly magnetized sphere (簡易モデル): a permanent magnet whose
// magnetization M (A/m) is fixed and does not respond to the coils.
//
// Outside the sphere its field is exactly that of a point dipole
// m = (4/3)πR³M at the centre: B = (μ0/3)(R/r)³ (3(M·n)n − M).
// The inside is not computed (null), as in the research engine's
// sphere_field. A static magnet has no induced electric field.

import { MU0 } from "./loop.js";

/** { center:[m], radius (m), magnetization:[A/m] } -> fieldAt(x, outB) or null inside. */
export function makeSphere({ center, radius, magnetization }, { clearance = 0 } = {}) {
  if (!(radius > 0)) throw new Error("magnet radius must be positive");
  const M = magnetization;
  return function fieldAt(x, out) {
    const dx = x[0] - center[0], dy = x[1] - center[1], dz = x[2] - center[2];
    const r = Math.hypot(dx, dy, dz);
    if (r <= radius + clearance) return null;
    const nx = dx / r, ny = dy / r, nz = dz / r;
    const p = M[0] * nx + M[1] * ny + M[2] * nz;
    const f = (MU0 / 3) * Math.pow(radius / r, 3);
    const o = out || [0, 0, 0];
    o[0] = f * (3 * p * nx - M[0]); o[1] = f * (3 * p * ny - M[1]); o[2] = f * (3 * p * nz - M[2]);
    return o;
  };
}

/** Remanence Br (T) and a direction -> magnetization vector (A/m), M = Br/μ0 along the direction. */
export function magnetizationFrom(brT, dir) {
  const h = Math.hypot(dir[0], dir[1], dir[2]);
  if (!(h > 0)) return [0, 0, 0];
  return dir.map(v => (brT / MU0) * v / h);
}
