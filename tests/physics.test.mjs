// Run with: node --test tests/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MU0, ellipKE, makeLoop, biotSavartLoop } from "../js/physics/loop.js";
import { makeEvaluator, currents } from "../js/physics/coils.js";
import { ring, PRESETS } from "../js/physics/presets.js";
import { defaultSeeds, traceLines } from "../js/physics/fieldlines.js";

const rel = (a, b) => Math.hypot(...a.map((v, i) => v - b[i])) / Math.max(Math.hypot(...b), 1e-300);

test("elliptic integrals match known values", () => {
  const [K0, E0] = ellipKE(0);
  assert.ok(Math.abs(K0 - Math.PI / 2) < 1e-15 && Math.abs(E0 - Math.PI / 2) < 1e-15);
  const [K, E] = ellipKE(0.5); // A&S table 17.1
  assert.ok(Math.abs(K - 1.8540746773013719) < 1e-13);
  assert.ok(Math.abs(E - 1.3506438810476755) < 1e-13);
});

test("on-axis field equals the textbook formula", () => {
  const a = 0.04, f = makeLoop({ center: [0, 0, 0], normal: [0, 0, 1], radius: a });
  for (const z of [0, 0.01, 0.1, -0.2]) {
    const want = MU0 * a * a / (2 * Math.pow(a * a + z * z, 1.5));
    const r = f([0, 0, z]);
    assert.ok(Math.abs(r.b[2] / want - 1) < 1e-12, `z=${z}`);
    assert.ok(Math.abs(r.b[0]) < 1e-20 && Math.abs(r.b[1]) < 1e-20);
  }
});

test("closed form agrees with numerical Biot–Savart off the axis", () => {
  const L = { center: [0.1, 0.02, -0.01], normal: [0.3, 0.5, 0.8], radius: 0.04 };
  const f = makeLoop(L);
  for (const x of [[0, 0, 0], [0.12, 0.03, 0.02], [0.3, -0.1, 0.2], [0.1, 0.06, 0.0]]) {
    const a = f(x), b = biotSavartLoop(L, x, 8192);
    assert.ok(rel(a.b, b.b) < 1e-9, `B at ${x}`);
    assert.ok(rel(a.a, b.a) < 1e-9, `A at ${x}`);
  }
});

test("curl A equals B (finite differences)", () => {
  const f = makeLoop({ center: [0, 0, 0], normal: [0, 1, 1], radius: 0.04 });
  const x = [0.03, -0.02, 0.05], h = 1e-5;
  const A = p => f(p).a;
  const d = (i, j) => { const p = x.slice(), m = x.slice(); p[j] += h; m[j] -= h; return (A(p)[i] - A(m)[i]) / (2 * h); };
  const curl = [d(2, 1) - d(1, 2), d(0, 2) - d(2, 0), d(1, 0) - d(0, 1)];
  assert.ok(rel(curl, f(x).b) < 1e-6);
});

test("points next to the wire are excluded", () => {
  const f = makeLoop({ center: [0, 0, 0], normal: [0, 0, 1], radius: 0.04 }, { exclusion: 0.002 });
  assert.equal(f([0.041, 0, 0]), null);
  assert.notEqual(f([0.043, 0, 0]), null);
});

test("matches the research Python engine fixture", () => {
  const fx = JSON.parse(readFileSync(new URL("./fixtures/python-engine.json", import.meta.url)));
  assert.equal(fx.schema, "viewer-fixture/1");
  let worst = 0, n = 0;
  for (const c of fx.cases) for (const L of c.loops) {
    const f = makeLoop(L, { exclusion: fx.engine.exclusion_m });
    c.points.forEach((p, i) => {
      const r = f(p);
      if (L.b[i] === null) { assert.equal(r, null); return; }
      worst = Math.max(worst, rel(r.b, L.b[i]));
      // A vanishes on a coil axis; compare there against the case scale instead.
      const scale = Math.max(Math.hypot(...L.a[i]), 1e-3 * Math.max(...L.a.filter(Boolean).map(v => Math.hypot(...v))));
      worst = Math.max(worst, Math.hypot(...r.a.map((v, j) => v - L.a[i][j])) / scale);
      n++;
    });
  }
  assert.ok(n > 20);
  assert.ok(worst < 1e-12, `worst relative difference ${worst}`);
});

test("three-phase ring: centre field keeps its strength and turns with θ", () => {
  const ev = makeEvaluator(PRESETS.rotating.build());
  const ref = Math.hypot(...ev.at([0, 0, 0], 0).b);
  const b0 = MU0 * 0.04 ** 2 / (2 * Math.pow(0.04 ** 2 + 0.1 ** 2, 1.5));
  assert.ok(Math.abs(ref / (1.5 * b0) - 1) < 1e-12);
  for (const th of [0, 37, 90, 180, 271]) {
    const b = ev.at([0, 0, 0], th).b;
    assert.ok(Math.abs(Math.hypot(...b) / ref - 1) < 1e-12);
    const ang = (Math.atan2(b[1], b[0]) * 180 / Math.PI + 360) % 360;
    assert.ok(Math.abs(((ang - th + 540) % 360) - 180) < 1e-9, `θ=${th} got ${ang}`);
  }
});

test("reversed order turns the other way; single phase cancels at the centre", () => {
  const rev = makeEvaluator(PRESETS.reversed.build());
  const b = rev.at([0, 0, 0], 90).b;
  assert.ok(Math.abs(Math.atan2(b[1], b[0]) * 180 / Math.PI + 90) < 1e-9);
  const single = makeEvaluator(PRESETS.single.build());
  for (const th of [0, 45, 90]) assert.ok(Math.hypot(...single.at([0, 0, 0], th).b) < 1e-20);
});

test("induced E is linear in frequency and zero when currents are momentarily steady", () => {
  const s = ring([0, 0, 0]);
  const ev = makeEvaluator(s), ev2 = makeEvaluator({ ...s, frequencyHz: 100 });
  const x = [0.05, 0.05, 0.02];
  assert.ok(Math.hypot(...ev.at(x, 0).e) < 1e-25); // dI/dt = 0 at the peak
  const e1 = ev.at(x, 90).e, e2 = ev2.at(x, 90).e;
  assert.ok(rel(e2, e1.map(v => 2 * v)) < 1e-12);
  assert.deepEqual(currents(s, 0), [1, 1, 1]);
});

test("field lines are traced and stay inside the box", () => {
  const ev = makeEvaluator(PRESETS.rotating.build());
  const lines = traceLines(ev, 0, defaultSeeds(ev.system));
  assert.ok(lines.length > 10);
  for (const l of lines) {
    assert.equal(l.points.length, 3 * l.mags.length);
    for (let i = 0; i < l.points.length; i++) assert.ok(Math.abs(l.points[i]) <= 0.31);
  }
});
