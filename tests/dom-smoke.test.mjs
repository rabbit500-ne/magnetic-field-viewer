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
  for (const [id, val] of [["arrowField", "E"], ["plane", "xz"], ["plane", "yz"], ["scaleMode", "auto"], ["arrowField", "B"], ["scaleMode", "fixed"]]) { $(id).value = val; $(id).dispatchEvent(new w.Event("change")); }
  for (const b of w.document.querySelectorAll("[data-view]")) b.click();
  $("fullscreen").click(); assert.ok(w.document.body.classList.contains("immersive"));
  $("fullscreen").click(); assert.ok(!w.document.body.classList.contains("immersive"));
  run(5);
  assert.equal($("loading").hidden, true);
  assert.deepEqual(errors, []);
});
