// Phase 2: editable layouts, magnets, electric field lines, and the whole-layout
// cases computed by the research Python engine (tests/fixtures/python-engine.json).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MU0 } from "../js/physics/loop.js";
import { makeEvaluator, motionAt } from "../js/physics/coils.js";
import { makeSphere } from "../js/physics/magnet.js";
import { LIMITS, checkValue, ringCoils, defaultRing, buildSystem, toConfig, fromConfig, layoutWarnings, axisFrom, anglesOf } from "../js/physics/config.js";
import { TEMPLATES } from "../js/physics/presets.js";
import { defaultSeeds, traceLines } from "../js/physics/fieldlines.js";

const fx = JSON.parse(readFileSync(new URL("./fixtures/python-engine.json", import.meta.url)));
const rel = (a, b) => Math.hypot(...a.map((v, i) => v - b[i])) / Math.max(Math.hypot(...b), 1e-300);

test("whole layouts match the research Python engine (B and induced E)", () => {
  assert.ok(fx.systems.length >= 4);
  let worst = 0, n = 0, masked = 0;
  for (const s of fx.systems) {
    const res = fromConfig(s.config);
    assert.ok(res.layout, `${s.name}: ${res.errors}`);
    const ev = makeEvaluator(buildSystem(res.layout), { exclusion: fx.engine.exclusion_m });
    for (const smp of s.samples) {
      s.points.forEach((p, i) => {
        const r = ev.at(p, smp.theta_deg);
        if (smp.b[i] === null) { assert.equal(r, null, `${s.name} point ${i} should be masked`); masked++; return; }
        assert.ok(r, `${s.name} point ${i}`);
        worst = Math.max(worst, rel(r.b, smp.b[i]));
        // E vanishes at some instants; compare against the case's typical E there.
        const eScale = Math.max(Math.hypot(...smp.e[i]), 1e-3 * Math.max(...smp.e.filter(Boolean).map(v => Math.hypot(...v))), 1e-300);
        const de = Math.hypot(...r.e.map((v, j) => v - smp.e[i][j]));
        if (Math.max(...smp.e.filter(Boolean).map(v => Math.hypot(...v))) > 0) worst = Math.max(worst, de / eScale);
        else assert.ok(Math.hypot(...r.e) === 0);
        n++;
      });
    }
  }
  assert.ok(n > 100 && masked > 0);
  assert.ok(worst < 1e-11, `worst relative difference ${worst}`);
});

test("the ring generator places coils like the research engine's ring()", () => {
  const s = fx.systems.find(x => x.name === "ring5_tilted");
  const g = s.generator;
  const coils = ringCoils({ count: g.count, distance: g.distance_m * 100, radius: g.radius_m * 100, turns: g.turns,
    current: g.current_a, phaseStep: g.phase_step_deg, reverse: false, tilt: g.tilt_deg, turn: g.turn_deg });
  coils.forEach((c, k) => {
    const want = s.config.coils[k];
    assert.ok(rel(c.center, want.center_m) < 1e-14 && rel(c.normal, want.normal) < 1e-14);
    assert.equal(c.turns, want.turns);
    assert.ok(Math.abs(c.amplitudeA - want.current_a) < 1e-15);
    assert.ok(Math.abs(c.phaseDeg - want.phase_deg) < 1e-12);
  });
});

test("sphere magnet: dipole outside, nothing inside, no induced E", () => {
  const br = 1.2, R = 0.01;
  const f = makeSphere({ center: [0, 0, 0], radius: R, magnetization: [0, 0, br / MU0] });
  assert.equal(f([0, 0, 0.005]), null);
  const axis = f([0, 0, 2 * R]), eq = f([2 * R, 0, 0]);
  assert.ok(Math.abs(axis[2] / ((2 / 3) * br / 8) - 1) < 1e-14);   // (2/3) Br (R/r)^3 on the axis
  assert.ok(Math.abs(eq[2] / (-(1 / 3) * br / 8) - 1) < 1e-14);    // −(1/3) Br (R/r)^3 at the equator
  const ev = makeEvaluator(buildSystem(TEMPLATES.magnetOnly.build()));
  const r = ev.at([0.05, 0.02, 0.01], 33);
  assert.deepEqual(r.e, [0, 0, 0]);
});

test("every input has a range, a unit and a reason; values outside are refused", () => {
  for (const [k, L] of Object.entries(LIMITS)) {
    assert.ok(L.label && L.unit && L.why && L.min < L.max, k);
    assert.equal(checkValue(k, L.min), null); assert.equal(checkValue(k, L.max), null);
    assert.match(checkValue(k, L.max + 1), /範囲/);
    assert.match(checkValue(k, NaN), /数/);
  }
  assert.match(checkValue("count", 2.5), /整数/);
});

test("saving and loading a layout gives the same fields", () => {
  for (const [name, t] of Object.entries(TEMPLATES)) {
    const layout = t.build();
    const cfg = JSON.parse(JSON.stringify(toConfig(layout)));
    assert.equal(cfg.schema, "viewer-config/1");
    const back = fromConfig(cfg);
    assert.ok(back.layout, `${name}: ${back.errors}`);
    assert.equal(back.layout.mode, layout.mode);
    const a = makeEvaluator(buildSystem(layout)), b = makeEvaluator(buildSystem(back.layout));
    for (const p of [[0.03, 0.02, 0.04], [-0.12, 0.05, 0.0]]) {
      const ra = a.at(p, 70), rb = b.at(p, 70);
      assert.ok((ra === null) === (rb === null));
      if (ra) { assert.ok(rel(rb.b, ra.b) < 1e-12, name); }
    }
  }
  assert.ok(fromConfig({ schema: "viewer-config/9" }).errors[0].includes("対応していません"));
  const bad = toConfig(TEMPLATES.rotating.build()); bad.coils[0].radius_m = 0.5;
  assert.match(fromConfig(bad).errors.join(), /半径/);
});

test("centre motion: circle for 3-phase, line for single phase, offset by a magnet", () => {
  const m = motionAt(makeEvaluator(buildSystem(TEMPLATES.rotating.build())), [0, 0, 0], "b");
  assert.ok(Math.abs(m.ratio - 1) < 1e-12 && m.normal[2] > 0.999999); // counter-clockwise from above
  const r = motionAt(makeEvaluator(buildSystem(TEMPLATES.reversed.build())), [0, 0, 0], "b");
  assert.ok(r.normal[2] < -0.999999);
  const s = motionAt(makeEvaluator(buildSystem({ ...TEMPLATES.single.build(), coils: ringCoils({ ...defaultRing(), phaseStep: 0 }) })), [0.01, 0.02, 0], "b");
  assert.ok(s.ratio < 1e-9);
  // Ellipse when the phase step is off 120°.
  const off = motionAt(makeEvaluator(buildSystem({ ...TEMPLATES.rotating.build(), coils: ringCoils({ ...defaultRing(), phaseStep: 100 }) })), [0, 0, 0], "b");
  assert.ok(off.ratio > 0.3 && off.ratio < 0.95);
  const withMag = motionAt(makeEvaluator(buildSystem(TEMPLATES.magnet.build())), [0, 0, 0], "b");
  assert.ok(withMag.staticMag > 1e-6 && Math.abs(withMag.ratio - 1) < 1e-9);
});

test("electric field lines close around the coil axes; field lines work for every template", () => {
  const ev = makeEvaluator(buildSystem(TEMPLATES.rotating.build()));
  const lines = traceLines(ev, 30, defaultSeeds(ev.system, { kind: "E" }), { kind: "E" });
  assert.ok(lines.length > 10);
  for (const [name, t] of Object.entries(TEMPLATES)) {
    const e = makeEvaluator(buildSystem(t.build()));
    const ls = traceLines(e, 0, defaultSeeds(e.system));
    assert.ok(ls.length > 3, name);
  }
  // Single phase at θ = 90°: the currents are zero, so no magnetic lines are drawn (no noise).
  const single = makeEvaluator(buildSystem(TEMPLATES.single.build()));
  assert.equal(traceLines(single, 90, defaultSeeds(single.system)).length, 0);
  // Magnet only: no electric field anywhere.
  const mo = makeEvaluator(buildSystem(TEMPLATES.magnetOnly.build()));
  assert.equal(traceLines(mo, 0, defaultSeeds(mo.system, { kind: "E" }), { kind: "E" }).length, 0);
});

test("layout warnings: overlapping coils, coil through a magnet, out of view", () => {
  const sys = buildSystem({ ...TEMPLATES.rotating.build(), coils: ringCoils({ ...defaultRing(), distance: 0 }) });
  assert.ok(layoutWarnings(sys).some(w => w.includes("重なって")));
  assert.equal(layoutWarnings(buildSystem(TEMPLATES.rotating.build())).length, 0);
  const big = buildSystem({ ...TEMPLATES.rotating.build(), coils: [{ center: [0.25, 0, 0], normal: [0, 1, 0], radius: 0.1, turns: 1, amplitudeA: 1, phaseDeg: 0 }] });
  assert.ok(layoutWarnings(big).some(w => w.includes("はみ出し")));
  const mag = TEMPLATES.magnet.build(); mag.magnets[0] = { ...mag.magnets[0], x: 10, z: 0, radius: 4.5 };
  assert.ok(layoutWarnings(buildSystem(mag)).some(w => w.includes("磁石")));
});

test("axis angles round-trip", () => {
  for (const [az, el] of [[0, 0], [90, 0], [200, 35], [10, -60], [0, 90]]) {
    const a = anglesOf(axisFrom(az, el));
    assert.ok(Math.abs(a.azimuth - az) < 1e-6 && Math.abs(a.elevation - el) < 1e-6, `${az},${el}`);
  }
});

test("tetrahedron template: a regular tetrahedron, axes at the centre, moment turning about +z", () => {
  const cs = TEMPLATES.tetrahedron.build().coils;
  assert.equal(cs.length, 4);
  const d = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  const edges = [];
  for (let i = 0; i < 4; i++) {
    assert.ok(Math.abs(Math.hypot(...cs[i].center) - 0.10) < 1e-12);
    const n = cs[i].normal, c = cs[i].center;
    assert.ok(d(n, c.map(x => -x / 0.10)) < 1e-12);  // unit axis pointing at the centre
    for (let j = i + 1; j < 4; j++) edges.push(d(cs[i].center, cs[j].center));
  }
  for (const e of edges) assert.ok(Math.abs(e - edges[0]) < 1e-12);
  // total moment Σ n_k cos(θ - φ_k) stays in z = 0, keeps its length and turns about +z
  const m = th => [0, 1, 2].map(k => cs.reduce((acc, c) => acc + c.normal[k] * Math.cos(th - c.phaseDeg * Math.PI / 180), 0));
  const a = m(0), b = m(Math.PI / 2);
  assert.ok(Math.abs(a[2]) < 1e-12 && Math.abs(b[2]) < 1e-12);
  assert.ok(Math.abs(Math.hypot(...a) - Math.hypot(...b)) < 1e-12);
  assert.ok(a[0] * b[1] - a[1] * b[0] > 0);
  assert.equal(layoutWarnings(buildSystem(TEMPLATES.tetrahedron.build())).length, 0);
});
