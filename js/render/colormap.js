// Log-scale colour map shared by arrows, field lines and the legend.

const STOPS = [
  [0.00, [0.18, 0.20, 0.55]],
  [0.25, [0.13, 0.55, 0.85]],
  [0.50, [0.20, 0.80, 0.60]],
  [0.75, [0.98, 0.82, 0.25]],
  [1.00, [0.96, 0.33, 0.25]],
];

export function colorAt(t, out = [0, 0, 0]) {
  const x = Math.min(1, Math.max(0, t));
  for (let i = 1; i < STOPS.length; i++) {
    if (x <= STOPS[i][0]) {
      const [t0, c0] = STOPS[i - 1], [t1, c1] = STOPS[i];
      const f = (x - t0) / (t1 - t0);
      out[0] = c0[0] + f * (c1[0] - c0[0]);
      out[1] = c0[1] + f * (c1[1] - c0[1]);
      out[2] = c0[2] + f * (c1[2] - c0[2]);
      return out;
    }
  }
  return out;
}

export function cssGradient() {
  return "linear-gradient(90deg," + STOPS.map(([t, c]) =>
    `rgb(${c.map(v => Math.round(v * 255)).join(",")}) ${t * 100}%`).join(",") + ")";
}

/** A log scale between lo and hi (both > 0). */
export function logScale(lo, hi) {
  const a = Math.log10(lo), b = Math.log10(hi);
  return { lo, hi, t: v => (v > 0 ? (Math.log10(v) - a) / (b - a) : 0) };
}

/** Human-readable value with a unit prefix, e.g. 1.2e-6 T -> "1.2 µT". */
export function fmt(v, unit) {
  if (!(v > 0)) return `0 ${unit}`;
  const p = [[1, ""], [1e-3, "m"], [1e-6, "µ"], [1e-9, "n"]];
  for (const [s, pre] of p) {
    if (v >= s * 0.9995) {
      const x = v / s;
      return `${x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)} ${pre}${unit}`;
    }
  }
  return `${(v / 1e-9).toPrecision(2)} n${unit}`;
}
