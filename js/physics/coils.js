// AC coil systems: sinusoidal currents in ideal circular filaments.
//
// I_k(t) = N_k I_k cos(ωt − φ_k). θ = ωt is the "time phase" in degrees
// shown on the slider. Quasi-static model (簡易モデル): the coil size is much
// smaller than c/f, so B follows the currents instantly, and only the induced
// electric field E = −∂A/∂t is included (no charges on the wires, no feed
// lines, no eddy currents, no magnetic materials).

import { makeLoop } from "./loop.js";

const DEG = Math.PI / 180;

export function validateSystem(system) {
  if (!system || !Array.isArray(system.coils) || system.coils.length === 0)
    throw new Error("system needs at least one coil");
  if (!(system.frequencyHz > 0)) throw new Error("frequencyHz must be positive");
  for (const c of system.coils) {
    if (!(c.radius > 0)) throw new Error("coil radius must be positive");
    if (!Number.isFinite(c.amplitudeA)) throw new Error("amplitudeA must be finite");
    if (!(Number.isInteger(c.turns) && c.turns >= 1)) throw new Error("turns must be a positive integer");
    if (!Number.isFinite(c.phaseDeg)) throw new Error("phaseDeg must be finite");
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
  const tmp = { b: [0, 0, 0], a: [0, 0, 0] };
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
    return o;
  }
  return { at, combine, system };
}
