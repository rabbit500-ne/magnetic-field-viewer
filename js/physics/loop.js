// Field of an ideal thin circular current loop, in SI units.
//
// Model (簡易モデル / browser preview): one filament of radius a, current I,
// vacuum, magnetostatic per instant (quasi-static). Exact closed form with
// complete elliptic integrals (Jackson, Classical Electrodynamics, §5.5;
// Smythe). Positive current follows the right-hand rule about `normal`.
//
// Exports per-ampere fields so that time-varying currents only need a
// linear combination: B(x, t) = Σ_k I_k(t) b_k(x).

export const MU0 = 1.25663706127e-6; // N/A², CODATA 2022 central value (same as the research engine)

/** Complete elliptic integrals K(m), E(m) with parameter m = k², 0 <= m < 1 (AGM). */
export function ellipKE(m) {
  let a = 1, b = Math.sqrt(1 - m), c = Math.sqrt(m);
  let sum = 0.5 * c * c; // 2^{n-1} c_n^2 at n = 0
  let pow = 0.5;
  for (let i = 0; i < 40 && Math.abs(c) > 1e-16 * a; i++) {
    const an = 0.5 * (a + b);
    const bn = Math.sqrt(a * b);
    c = 0.5 * (a - b);
    a = an; b = bn;
    pow *= 2;
    sum += pow * c * c;
  }
  const K = Math.PI / (2 * a);
  return [K, K * (1 - sum)];
}

function unit(v) {
  const n = Math.hypot(v[0], v[1], v[2]);
  if (!(n > 0)) throw new Error("normal must be nonzero");
  return [v[0] / n, v[1] / n, v[2] / n];
}

/**
 * A loop description: { center:[x,y,z] (m), normal:[nx,ny,nz], radius (m) }.
 * Returns a closure that evaluates the per-ampere B (T/A) and A (T·m/A)
 * at a point, or null when the point is within `exclusion` (m) of the wire.
 */
export function makeLoop({ center, normal, radius }, { exclusion = 0.002 } = {}) {
  if (!(radius > 0)) throw new Error("radius must be positive");
  const n = unit(normal);
  const a = radius;
  const k0 = MU0 / (2 * Math.PI);
  const kA = MU0 / Math.PI;
  return function fieldAt(x, out) {
    const dx = x[0] - center[0], dy = x[1] - center[1], dz = x[2] - center[2];
    const z = dx * n[0] + dy * n[1] + dz * n[2];
    const px = dx - z * n[0], py = dy - z * n[1], pz = dz - z * n[2];
    const rho = Math.hypot(px, py, pz);
    if (Math.hypot(rho - a, z) <= exclusion) return null;
    const o = out || { b: [0, 0, 0], a: [0, 0, 0] };
    const z2 = z * z;
    const sum2 = (a + rho) * (a + rho) + z2;
    const dif2 = (a - rho) * (a - rho) + z2;
    if (rho < 1e-9 * a) {
      // On the axis: B along n, A = 0.
      const bz = MU0 * a * a / (2 * Math.pow(a * a + z2, 1.5));
      o.b[0] = bz * n[0]; o.b[1] = bz * n[1]; o.b[2] = bz * n[2];
      o.a[0] = 0; o.a[1] = 0; o.a[2] = 0;
      return o;
    }
    const m = 4 * a * rho / sum2;
    const [K, E] = ellipKE(m);
    const sq = Math.sqrt(sum2);
    const bz = k0 / sq * (K + (a * a - rho * rho - z2) / dif2 * E);
    const br = k0 * z / (rho * sq) * (-K + (a * a + rho * rho + z2) / dif2 * E);
    const k = Math.sqrt(m);
    const aphi = kA / k * Math.sqrt(a / rho) * ((1 - m / 2) * K - E);
    const rx = px / rho, ry = py / rho, rz = pz / rho; // ρ̂
    const fx = n[1] * rz - n[2] * ry, fy = n[2] * rx - n[0] * rz, fz = n[0] * ry - n[1] * rx; // φ̂ = n × ρ̂
    o.b[0] = br * rx + bz * n[0]; o.b[1] = br * ry + bz * n[1]; o.b[2] = br * rz + bz * n[2];
    o.a[0] = aphi * fx; o.a[1] = aphi * fy; o.a[2] = aphi * fz;
    return o;
  };
}

/** Numerical Biot–Savart (midpoint rule) used only to check the closed form in tests. */
export function biotSavartLoop({ center, normal, radius }, x, segments = 4096) {
  const n = unit(normal);
  const i = [0, 1, 2].reduce((p, q) => (Math.abs(n[q]) < Math.abs(n[p]) ? q : p), 0);
  const e = [0, 0, 0]; e[i] = 1;
  const d = e[0] * n[0] + e[1] * n[1] + e[2] * n[2];
  const u = unit([e[0] - d * n[0], e[1] - d * n[1], e[2] - d * n[2]]);
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const b = [0, 0, 0], A = [0, 0, 0];
  const step = 2 * Math.PI * radius / segments;
  for (let s = 0; s < segments; s++) {
    const t = 2 * Math.PI * (s + 0.5) / segments, c = Math.cos(t), sn = Math.sin(t);
    const q = [0, 1, 2].map(k => center[k] + radius * (c * u[k] + sn * v[k]));
    const dl = [0, 1, 2].map(k => step * (-sn * u[k] + c * v[k]));
    const r = [x[0] - q[0], x[1] - q[1], x[2] - q[2]];
    const R = Math.hypot(r[0], r[1], r[2]);
    const f = MU0 / (4 * Math.PI) / (R * R * R);
    b[0] += f * (dl[1] * r[2] - dl[2] * r[1]);
    b[1] += f * (dl[2] * r[0] - dl[0] * r[2]);
    b[2] += f * (dl[0] * r[1] - dl[1] * r[0]);
    for (let k = 0; k < 3; k++) A[k] += MU0 / (4 * Math.PI) * dl[k] / R;
  }
  return { b, a: A };
}
