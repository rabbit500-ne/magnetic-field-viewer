// AC coil systems: sinusoidal currents in ideal circular filaments.
//
// I_k(t) = N_k I_k cos(ωt − φ_k). θ = ωt is the "time phase" in degrees
// shown on the slider. Quasi-static model (簡易モデル): the coil size is much
// smaller than c/f, so B follows the currents instantly, and only the induced
// electric field E = −∂A/∂t is included (no charges on the wires, no feed
// lines, no eddy currents, no magnetic materials). Permanent magnets
// (uniformly magnetized spheres, magnet.js) add a static B and no E.

import { makeLoop } from "./loop.js";
import { makeSphere } from "./magnet.js";

const DEG = Math.PI / 180;

export function validateSystem(system) {
  if (!system || !Array.isArray(system.coils)) throw new Error("system needs a coils list");
  const magnets = system.magnets || [];
  if (system.coils.length === 0 && magnets.length === 0) throw new Error("system needs at least one coil or magnet");
  if (!(system.frequencyHz > 0)) throw new Error("frequencyHz must be positive");
  for (const c of system.coils) {
    if (!(c.radius > 0)) throw new Error("coil radius must be positive");
    if (!Number.isFinite(c.amplitudeA)) throw new Error("amplitudeA must be finite");
    if (!(Number.isInteger(c.turns) && c.turns >= 1)) throw new Error("turns must be a positive integer");
    if (!Number.isFinite(c.phaseDeg)) throw new Error("phaseDeg must be finite");
  }
  for (const m of magnets) {
    if (!(m.radius > 0)) throw new Error("magnet radius must be positive");
    if (!m.magnetization.every(Number.isFinite)) throw new Error("magnetization must be finite");
  }
  return system;
}

/** Ampere-turns of each coil at time phase θ (deg). */
export function currents(system, thetaDeg) {
  return system.coils.map(c => c.turns * c.amplitudeA * Math.cos((thetaDeg - c.phaseDeg) * DEG));
}

/** d(ampere-turns)/dt at θ, in A/s. */
export function currentRates(system, thetaDeg) {
  const w = 2 * Math.PI * system.frequencyHz;
  return system.coils.map(c => -w * c.turns * c.amplitudeA * Math.sin((thetaDeg - c.phaseDeg) * DEG));
}

/**
 * Build an evaluator for a system. evaluator.at(x, θ) returns
 * { b:[T], e:[V/m] } or null near any wire.
 */
export function makeEvaluator(system, { exclusion = 0.002 } = {}) {
  validateSystem(system);
  const loops = system.coils.map(c => makeLoop(c, { exclusion }));
  const spheres = (system.magnets || []).map(m => makeSphere(m));
  const tmp = { b: [0, 0, 0], a: [0, 0, 0] }, tmpS = [0, 0, 0];
  function at(x, thetaDeg, out) {
    const I = currents(system, thetaDeg);
    const dI = currentRates(system, thetaDeg);
    return combine(x, I, dI, out);
  }
  function combine(x, I, dI, out) {
    const o = out || { b: [0, 0, 0], e: [0, 0, 0] };
    o.b[0] = o.b[1] = o.b[2] = 0; o.e[0] = o.e[1] = o.e[2] = 0;
    for (let k = 0; k < loops.length; k++) {
      if (!loops[k](x, tmp)) return null;
      for (let j = 0; j < 3; j++) {
        o.b[j] += I[k] * tmp.b[j];
        o.e[j] -= dI[k] * tmp.a[j];
      }
    }
    for (let k = 0; k < spheres.length; k++) {
      if (!spheres[k](x, tmpS)) return null;
      o.b[0] += tmpS[0]; o.b[1] += tmpS[1]; o.b[2] += tmpS[2];
    }
    return o;
  }
  return { at, combine, system };
}

/**
 * How the field at one point moves over a cycle. With sinusoidal currents of
 * one frequency, B(θ) = S + P cos θ + Q sin θ exactly (S from magnets), so the
 * tip of B traces an ellipse around S. Returns its semi-axes, plane normal and
 * sense, or null when the point is masked.
 */
export function motionAt(evaluator, x, kind = "b") {
  const f = th => { const r = evaluator.at(x, th); return r && r[kind].slice(); };
  const b0 = f(0), b90 = f(90), b180 = f(180), b270 = f(270);
  if (!b0 || !b90 || !b180 || !b270) return null;
  const S = b0.map((v, i) => (v + b180[i]) / 2);
  const P = b0.map((v, i) => (v - b180[i]) / 2), Q = b90.map((v, i) => (v - b270[i]) / 2);
  const pp = dot(P, P), qq = dot(Q, Q), pq = dot(P, Q);
  const mean = (pp + qq) / 2, diff = Math.hypot((pp - qq) / 2, pq);
  const major = Math.sqrt(Math.max(0, mean + diff)), minor = Math.sqrt(Math.max(0, mean - diff));
  const N = cross(P, Q), nN = Math.hypot(...N);
  // Reference size: every coil at its own peak, added by magnitude, plus the magnets.
  // Parts far below it are rounding noise (e.g. exact cancellation at the centre).
  const sys = evaluator.system, n = sys.coils.length, zero = new Array(n).fill(0);
  const w = 2 * Math.PI * sys.frequencyHz, o = { b: [0, 0, 0], e: [0, 0, 0] };
  let reference = Math.hypot(...S);
  for (let k = 0; k < n; k++) {
    const one = zero.slice(); one[k] = sys.coils[k].turns * Math.abs(sys.coils[k].amplitudeA) * (kind === "e" ? w : 1);
    const r = kind === "e" ? evaluator.combine(x, zero, one, o) : evaluator.combine(x, one, zero, o);
    if (r) reference += Math.hypot(...r[kind].map((v, i) => v - (kind === "b" ? S[i] : 0)));
  }
  const noise = 1e-9 * reference;
  const major0 = major;
  return {
    static: S, staticMag: Math.hypot(...S) > noise ? Math.hypot(...S) : 0, P, Q,
    major: major0 > noise ? major0 : 0, minor: major0 > noise ? minor : 0, reference,
    ratio: major0 > noise ? minor / major0 : 0,
    normal: nN > 0 ? N.map(v => v / nN) : [0, 0, 0], // B turns right-handed about this axis as θ grows
  };
}
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
