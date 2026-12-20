// Loads index.html and js/main.js in jsdom with a GPU-free renderer, then
// drives the controls. Needs jsdom: `npm i --no-save jsdom`. Skipped otherwise.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

let JSDOM;
try { ({ JSDOM } = await import("jsdom")); } catch { /* not installed */ }

test("page boots, animates and reacts to the controls", { skip: !JSDOM && "jsdom not installed" }, async () => {
  register("./smoke/hooks.mjs", import.meta.url);
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8")
    .replace(/<script type="module"[^>]*><\/script>/, "");
  const dom = new JSDOM(html, { pretendToBeVisual: true, url: "https://example.test/" });
  const w = dom.window;
  const errors = [];
  w.addEventListener("error", e => errors.push(e.message));
  // Canvas 2D stub, sizes, ResizeObserver, rAF.
  const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ width: 10 })), set: (t, k, v) => ((t[k] = v), true) });
  w.HTMLCanvasElement.prototype.getContext = function (type) { return type === "2d" ? ctx2d : null; };
  for (const k of ["clientWidth", "clientHeight"]) Object.defineProperty(w.HTMLElement.prototype, k, { get() { return k === "clientWidth" ? 375 : 420; }, configurable: true });
  w.ResizeObserver = class { constructor(f) { this.f = f; } observe() { this.f([]); } };
  const frames = [];
  w.requestAnimationFrame = f => (frames.push(f), frames.length);
  for (const k of ["window", "document", "navigator", "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ResizeObserver", "requestAnimationFrame", "getComputedStyle", "devicePixelRatio", "PointerEvent"]) {
    if (!(k in globalThis) || k === "window" || k === "document") Object.defineProperty(globalThis, k, { value: w[k] ?? w, configurable: true, writable: true });
  }
  globalThis.window = w; globalThis.document = w.document; globalThis.self = w;
  await import("../js/main.js");
  const v = w.__viewer;
  assert.ok(v, "viewer exported");
  const run = (n, ms = 16) => { let t = performance.now(); for (let i = 0; i < n; i++) { const fs = frames.splice(0); t += ms; fs.forEach(f => f(t)); } };
  run(30);
  assert.ok(v.state.theta > 0, "animation advanced");
  assert.ok(globalThis.__renders > 0, "rendered");
  assert.ok(v.lineBins().size >= 1, "field lines computed");
  const $ = id => w.document.getElementById(id);
  assert.match($("readout").innerHTML, /µT/);
  assert.ok($("legendHi").textContent.length > 0);
  // Pause, scrub, step.
  $("play").click(); assert.equal(v.state.playing, false);
  $("phase").value = "90"; $("phase").dispatchEvent(new w.Event("input"));
  assert.match($("readout").innerHTML, /90°/);
  $("stepFwd").click(); assert.equal(v.state.theta, 95);
  // Presets, toggles, selects, views, full screen.
  for (const p of ["single", "reversed", "rotating"]) w.document.querySelector(`[data-preset="${p}"]`).click();
  for (const id of ["showLines", "showArrows", "showCentre", "showCurrent", "showAxes"]) { $(id).checked = false; $(id).dispatchEvent(new w.Event("change")); $(id).checked = true; $(id).dispatchEvent(new w.Event("change")); }
  for (const [id, val] of [["field", "E"], ["plane", "xz"], ["field", "BE"], ["plane", "yz"], ["scaleMode", "auto"], ["field", "B"], ["scaleMode", "fixed"]]) { $(id).value = val; $(id).dispatchEvent(new w.Event("change")); }
  for (const b of w.document.querySelectorAll("[data-view]")) b.click();
  $("fullscreen").click(); assert.ok(w.document.body.classList.contains("immersive"));
  $("fullscreen").click(); assert.ok(!w.document.body.classList.contains("immersive"));
  run(5);
  assert.equal($("loading").hidden, true);

  // Phase 2: every template, then live edits through the sliders and number boxes.
  for (const opt of w.document.querySelectorAll("#template option")) {
    if (!opt.value) continue;
    $("template").value = opt.value; $("template").dispatchEvent(new w.Event("change"));
    run(2);
    assert.ok(v.system.coils.length + v.system.magnets.length > 0, opt.value);
  }
  $("template").value = "rotating"; $("template").dispatchEvent(new w.Event("change"));
  const box = key => $(`ed-ringRows-${key}`);
  const type = (el, val) => { el.value = String(val); el.dispatchEvent(new w.Event("input")); el.dispatchEvent(new w.Event("change")); };
  type(box("count"), 5); run(2);
  assert.equal(v.system.coils.length, 5);
  assert.equal(v.layout.ring.phaseStep, 72);
  assert.ok(Math.abs(v.motion.ratio - 1) < 1e-9, "5 coils at 72° still turn in a circle");
  type(box("count"), 12); run(2);
  assert.equal(v.system.coils.length, 5, "out-of-range count refused");
  const err = box("count").closest(".row").querySelector(".err");
  assert.equal(err.hidden, false); assert.match(err.textContent, /1〜8/);
  type(box("phaseStep"), 100); run(2);
  assert.ok(v.motion.ratio < 0.99, "an uneven phase step gives an ellipse");
  assert.match($("motion").textContent, /楕円/);
  type(box("tilt"), 40); run(2);
  assert.ok(Math.abs(v.system.coils[0].normal[2] - Math.sin(40 * Math.PI / 180)) < 1e-12);
  // Slider path, including the log-scale frequency slider.
  const fSlider = $("globalRows").querySelector("input[type=range]");
  fSlider.value = "3"; fSlider.dispatchEvent(new w.Event("input")); run(2);
  assert.equal(v.system.frequencyHz, 1000);
  assert.match($("periodText").textContent, /1\.00 ミリ秒/);
  // One coil at a time; the layout becomes custom.
  $("coilPick").value = "1"; $("coilPick").dispatchEvent(new w.Event("change"));
  type($("ed-coilRows-z"), 3); run(2);
  assert.equal(v.layout.mode, "custom");
  assert.ok(Math.abs(v.system.coils[1].center[2] - 0.03) < 1e-12);
  $("addCoil").click(); run(2); assert.equal(v.system.coils.length, 6);
  $("removeCoil").click(); run(2); assert.equal(v.system.coils.length, 5);
  // The magnet.
  $("magnetOn").checked = true; $("magnetOn").dispatchEvent(new w.Event("change")); run(2);
  assert.equal(v.system.magnets.length, 1);
  type($("ed-magnetRows-br"), 2); run(2);
  assert.match($("ed-magnetRows-br").closest(".row").querySelector(".err").textContent, /1\.4 T/);
  assert.ok(Math.abs(v.system.magnets[0].br - 0.3) < 1e-12, "too strong a magnet refused");
  // Save and load: the same layout comes back; a bad file changes nothing.
  const { toConfig } = await import("../js/physics/config.js");
  const before = JSON.stringify(v.system);
  assert.equal(v.loadText(JSON.stringify(toConfig(v.layout))), true); run(2);
  assert.equal(JSON.stringify(v.system), before);
  assert.equal(v.loadText("{not json"), false);
  assert.match($("ioMsg").textContent, /読み込めませんでした/);
  assert.equal(JSON.stringify(v.system), before);
  $("save").click();
  // The quick buttons go back to a balanced ring.
  w.document.querySelector('[data-preset="reversed"]').click(); run(2);
  assert.equal(v.layout.mode, "ring"); assert.ok(v.motion.normal[2] < -0.99);
  $("resetLayout").click(); run(2);
  assert.equal(v.system.coils.length, 3);
  assert.ok($("limitsTable").children.length >= 10);
  assert.deepEqual(errors, []);
});
