import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { makeEvaluator, currents, motionAt } from "./physics/coils.js";
import { TEMPLATES } from "./physics/presets.js";
import { defaultSeeds, traceLines } from "./physics/fieldlines.js";
import { buildSystem, layoutWarnings, toConfig, fromConfig } from "./physics/config.js";
import { colorAt, cssGradient, logScale, fmt } from "./render/colormap.js";
import { drawWaveform } from "./ui/waveform.js";
import { makeEditor } from "./ui/editor.js";

const $ = id => document.getElementById(id);
const BINS = 120;                       // field lines are cached every 3°
const FIXED = { B: [3e-8, 3e-5], E: [3e-7, 3e-4] }; // fixed colour ranges (T, V/m)
const CENTRE_LEN = 0.06;                // white arrow length (m) at the largest centre field of the cycle
const DEG = Math.PI / 180;

// ---------- state ----------
const state = {
  theta: 0, playing: true, secondsPerTurn: 4,
  show: { lines: true, arrows: true, centre: true, current: true, axes: true },
  field: "B", plane: "xy", scaleMode: "fixed",
};
let layout = TEMPLATES.rotating.build();
let system, ev, refCentre = 1, motion = null, gridHalf = 0.175;
let lineBins = new Map(), jobId = 0, worker = null, drawnBin = -1, linesStale = false;
let needsRender = true, rebuildPending = false;
const lineKind = () => (state.field === "E" ? "E" : "B");
const arrowKind = () => (state.field === "B" ? "B" : "E");

// ---------- renderer / scene ----------
const canvas = $("view");
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
} catch (err) {
  window.__showError?.("このブラウザーでは3D表示（WebGL）が使えません。別のブラウザーか端末で開いてみてください。", true);
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color("#0b141d");
const camera = new THREE.PerspectiveCamera(45, 1, 0.002, 20);
camera.up.set(0, 0, 1);
const HOME = new THREE.Vector3(0.30, -0.42, 0.30);
camera.position.copy(HOME);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.12;
controls.minDistance = 0.08;
controls.maxDistance = 2.5;
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
controls.target.set(0, 0, 0);
controls.addEventListener("change", () => { needsRender = true; });

scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x203040, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(0.5, -0.4, 0.9); scene.add(sun);

// Faint grid in the XY plane (GridHelper lies in XZ by default).
const grid = new THREE.GridHelper(0.5, 20, 0x2f4a5c, 0x1b2d3a);
grid.rotation.x = Math.PI / 2;
scene.add(grid);

// ---------- axes ----------
function textSprite(text, color, size = 0.018) {
  const c = document.createElement("canvas"); c.width = 128; c.height = 64;
  const g = c.getContext("2d");
  g.font = "bold 44px system-ui,sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
  g.lineWidth = 6; g.strokeStyle = "rgba(0,0,0,.7)"; g.strokeText(text, 64, 34);
  g.fillStyle = color; g.fillText(text, 64, 34);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(size * 2, size, 1); s.renderOrder = 10;
  return s;
}
const axes = new THREE.Group();
for (const [dir, color, name] of [[[1, 0, 0], "#ff8787", "X"], [[0, 1, 0], "#8ce99a", "Y"], [[0, 0, 1], "#74c0fc", "Z"]]) {
  const v = new THREE.Vector3(...dir);
  axes.add(new THREE.ArrowHelper(v, new THREE.Vector3(0, 0, 0), 0.22, new THREE.Color(color).getHex(), 0.014, 0.008));
  const s = textSprite(name, color); s.position.copy(v.clone().multiplyScalar(0.24)); axes.add(s);
}
scene.add(axes);

// ---------- coils and magnets ----------
const coilGroup = new THREE.Group(); scene.add(coilGroup);
const currentGroup = new THREE.Group(); scene.add(currentGroup);
const magnetGroup = new THREE.Group(); scene.add(magnetGroup);
let coilMeshes = [], currentCones = [];
const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0);

function clearGroup(gr) {
  while (gr.children.length) {
    const o = gr.children.pop();
    o.traverse(x => { x.geometry?.dispose(); if (x.material) [].concat(x.material).forEach(m => { m.map?.dispose(); m.dispose(); }); });
  }
}

function buildCoils() {
  clearGroup(coilGroup); clearGroup(currentGroup);
  coilMeshes = []; currentCones = [];
  for (const c of system.coils) {
    const n = new THREE.Vector3(...c.normal).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(Z, n);
    const tube = Math.min(0.0028, 0.08 * c.radius);
    const mat = new THREE.MeshStandardMaterial({ color: c.color, emissive: c.color, emissiveIntensity: 0.3, roughness: 0.45, metalness: 0.2 });
    const torus = new THREE.Mesh(new THREE.TorusGeometry(c.radius, tube, 12, 96), mat);
    torus.quaternion.copy(q); torus.position.set(...c.center);
    coilGroup.add(torus);
    const label = textSprite(c.label.replace("コイル", ""), c.color, 0.02);
    label.position.set(...c.center).add(n.clone().multiplyScalar(0.012)).add(new THREE.Vector3(0, 0, c.radius + 0.018));
    coilGroup.add(label);
    coilMeshes.push({ mesh: torus, mat });
    // Cones on the wire point along the positive current direction φ̂ = n × ρ̂.
    const u = new THREE.Vector3(1, 0, 0).applyQuaternion(q), v = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const coneGeo = new THREE.ConeGeometry(Math.min(0.0055, 0.15 * c.radius), Math.min(0.016, 0.4 * c.radius), 12);
    const cones = [];
    for (let s = 0; s < 6; s++) {
      const t = (2 * Math.PI * s) / 6;
      const rho = u.clone().multiplyScalar(Math.cos(t)).add(v.clone().multiplyScalar(Math.sin(t)));
      const phi = new THREE.Vector3().crossVectors(n, rho);
      const cone = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({ color: c.color }));
      cone.position.set(...c.center).add(rho.multiplyScalar(c.radius));
      cone.userData.phi = phi;
      currentGroup.add(cone); cones.push(cone);
    }
    currentCones.push(cones);
  }
}

function buildMagnets() {
  clearGroup(magnetGroup);
  for (const m of system.magnets) {
    const g = new THREE.Group();
    const dir = Math.hypot(...m.magnetization) > 0 ? new THREE.Vector3(...m.magnetization).normalize() : Z.clone();
    // North half (where the field leaves) red, south half blue.
    const north = new THREE.Mesh(new THREE.SphereGeometry(m.radius, 32, 16, 0, 2 * Math.PI, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: "#e03131", roughness: 0.5 }));
    const south = new THREE.Mesh(new THREE.SphereGeometry(m.radius, 32, 16, 0, 2 * Math.PI, Math.PI / 2, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: "#1c7ed6", roughness: 0.5 }));
    g.add(north, south);
    g.quaternion.setFromUnitVectors(Y, dir);
    g.position.set(...m.center);
    magnetGroup.add(g);
    const label = textSprite("N", "#ffc9c9", 0.018);
    label.position.set(...m.center).add(dir.clone().multiplyScalar(m.radius + 0.012));
    magnetGroup.add(label);
  }
}

// ---------- section arrows (instanced) ----------
const ARROW_N = 15, ARROW_LEN = 0.014;
const arrowGeo = (() => {
  const shaft = new THREE.CylinderGeometry(0.0011, 0.0011, ARROW_LEN * 0.62, 6); shaft.translate(0, ARROW_LEN * 0.31, 0);
  const head = new THREE.ConeGeometry(0.0032, ARROW_LEN * 0.38, 8); head.translate(0, ARROW_LEN * 0.81, 0);
  const merged = mergeGeometries([shaft, head]);
  merged.translate(0, -ARROW_LEN / 2, 0); // centred on the sample point
  return merged;
})();
function mergeGeometries(geos) {
  const pos = [], nor = [], idx = []; let base = 0;
  for (const g of geos) {
    const gi = g.index ? g : g.toNonIndexed();
    pos.push(...gi.attributes.position.array); nor.push(...gi.attributes.normal.array);
    const ix = gi.index ? Array.from(gi.index.array) : [...Array(gi.attributes.position.count).keys()];
    idx.push(...ix.map(i => i + base)); base += gi.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}
const arrows = new THREE.InstancedMesh(arrowGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), ARROW_N * ARROW_N);
arrows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
scene.add(arrows);
let arrowPoints = [], arrowScale = new THREE.Vector3(1, 1, 1);
function layoutExtent() {
  let e = 0.05;
  for (const c of system.coils) e = Math.max(e, Math.hypot(...c.center) + c.radius);
  for (const m of system.magnets) e = Math.max(e, Math.hypot(...m.center) + m.radius);
  return e;
}
function buildArrowPoints() {
  arrowPoints = [];
  gridHalf = Math.min(0.28, Math.max(0.08, 1.2 * layoutExtent()));
  const spacing = (2 * gridHalf) / (ARROW_N - 1);
  arrowScale.setScalar(spacing / 0.025);
  const h = (ARROW_N - 1) / 2;
  for (let i = 0; i < ARROW_N; i++) for (let j = 0; j < ARROW_N; j++) {
    const a = (i - h) * spacing, b = (j - h) * spacing;
    const p = state.plane === "xy" ? [a, b, 0] : state.plane === "xz" ? [a, 0, b] : [0, a, b];
    // Skip points hidden inside a magnet or next to a wire.
    if (!ev.at(p, 0)) continue;
    arrowPoints.push(p);
  }
}

// ---------- centre arrow and its tip path ----------
const centreArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 0), CENTRE_LEN, 0xffffff, 0.016, 0.01);
scene.add(centreArrow);
let centreTrail = null;
function buildTrail() {
  if (centreTrail) { scene.remove(centreTrail); centreTrail.geometry.dispose(); centreTrail = null; }
  if (!motion || !motion.major) return;
  const pts = [];
  for (let th = 0; th <= 360; th += 3) {
    const r = ev.at([0, 0, 0], th);
    pts.push(new THREE.Vector3(...r.b).multiplyScalar(CENTRE_LEN / refCentre));
  }
  centreTrail = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.004, gapSize: 0.003, transparent: true, opacity: 0.6 }));
  centreTrail.computeLineDistances();
  scene.add(centreTrail);
}

// ---------- field lines ----------
const lineMat = new LineMaterial({ vertexColors: true, linewidth: 2.2, worldUnits: false, transparent: true, opacity: 0.9 });
let lineObj = null;
function showLines(bin) {
  const data = lineBins.get(bin);
  if (!data) return false;
  if (lineObj) { scene.remove(lineObj); lineObj.geometry.dispose(); lineObj = null; }
  const { points, mags, offsets } = data;
  const nLines = offsets.length - 1;
  let segs = 0;
  for (let k = 0; k < nLines; k++) segs += Math.max(0, offsets[k + 1] - offsets[k] - 1);
  const pos = new Float32Array(segs * 6), col = new Float32Array(segs * 6);
  // With "B lines + E arrows" the lines are drawn plain so that the colours belong to the arrows only.
  const plain = state.field === "BE";
  const sc = colourScale(lineKind()), c = [0, 0, 0];
  let w = 0;
  for (let k = 0; k < nLines; k++) {
    for (let i = offsets[k]; i < offsets[k + 1] - 1; i++) {
      for (let e = 0; e < 2; e++) {
        const p = i + e;
        pos[w + 3 * e] = points[3 * p]; pos[w + 3 * e + 1] = points[3 * p + 1]; pos[w + 3 * e + 2] = points[3 * p + 2];
        if (plain) ca.set("#b9d7e8"); else { colorAt(sc.t(mags[p]), c); ca.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace); }
        col[w + 3 * e] = ca.r; col[w + 3 * e + 1] = ca.g; col[w + 3 * e + 2] = ca.b;
      }
      w += 6;
    }
  }
  const g = new LineSegmentsGeometry(); g.setPositions(pos); g.setColors(col);
  lineObj = new LineSegments2(g, lineMat);
  lineObj.visible = state.show.lines;
  scene.add(lineObj);
  drawnBin = bin;
  linesStale = false; lineMat.opacity = plain ? 0.55 : 0.9;
  return true;
}
function ensureWorker() {
  if (worker || typeof Worker === "undefined") return worker;
  try {
    worker = new Worker(new URL("./workers/fieldlines.worker.js", import.meta.url), { type: "module" });
    worker.onmessage = e => {
      const m = e.data;
      if (m.type !== "bin" || m.id !== jobId) return;
      lineBins.set(m.bin, { points: m.points, mags: m.mags, offsets: m.offsets });
      if (m.bin === binOf(state.theta) && (drawnBin !== m.bin || linesStale)) { showLines(m.bin); needsRender = true; }
      updateLoading();
    };
    worker.onerror = () => { worker = null; };
  } catch { worker = null; }
  return worker;
}
/** Recompute all field lines for the current system. While a slider is moving, the old lines stay, dimmed, until the new ones arrive. */
function startLines({ live = false } = {}) {
  jobId++;
  lineBins = new Map();
  const want = binOf(state.theta);
  const w = ensureWorker();
  if (w && live && lineObj) { linesStale = true; lineMat.opacity = 0.22; drawnBin = -1; }
  else {
    // Draw the current instant right away on this thread, then let the worker fill the rest.
    drawnBin = -1;
    lineBins.set(want, packLines(traceLines(ev, (360 * want) / BINS, defaultSeeds(system, { kind: lineKind() }), { kind: lineKind() })));
    showLines(want);
  }
  w?.postMessage({ type: "start", id: jobId, system: plainSystem(), bins: BINS, want, kind: lineKind() });
  updateLoading();
}
const plainSystem = () => JSON.parse(JSON.stringify(system));
function packLines(lines) {
  let total = 0; for (const l of lines) total += l.mags.length;
  const points = new Float32Array(total * 3), mags = new Float32Array(total), offsets = new Uint32Array(lines.length + 1);
  let i = 0;
  lines.forEach((l, k) => { offsets[k] = i; points.set(l.points, 3 * i); mags.set(l.mags, i); i += l.mags.length; });
  offsets[lines.length] = i;
  return { points, mags, offsets };
}
const binOf = th => ((Math.round((th / 360) * BINS) % BINS) + BINS) % BINS;
function ensureLinesFor(theta) {
  const b = binOf(theta);
  if (b === drawnBin && !linesStale) return;
  if (lineBins.has(b)) { showLines(b); return; }
  if (worker) { worker.postMessage({ type: "want", id: jobId, bin: b }); }
  else { lineBins.set(b, packLines(traceLines(ev, (360 * b) / BINS, defaultSeeds(system, { kind: lineKind() }), { kind: lineKind() }))); showLines(b); }
}
function updateLoading() {
  $("loading").hidden = lineBins.size > 0 || linesStale;
}

// ---------- colour scale ----------
let autoRange = { B: FIXED.B.slice(), E: FIXED.E.slice() };
function colourScale(kind) {
  const r = state.scaleMode === "fixed" ? FIXED[kind] : autoRange[kind];
  return logScale(r[0], r[1]);
}
function updateLegend() {
  const kind = state.field === "E" ? "E" : state.field === "BE" ? "E" : "B";
  const sc = colourScale(kind), unit = kind === "B" ? "T" : "V/m";
  const what = state.field === "BE" ? "矢印の色：電場 E の強さ" : kind === "B" ? "磁場 B の強さ" : "電場 E の強さ";
  $("legendTitle").textContent = what + (state.scaleMode === "fixed" ? "（固定）" : "（自動）");
  $("legendBar").style.background = cssGradient();
  $("legendLo").textContent = fmt(sc.lo, unit);
  $("legendMid").textContent = fmt(Math.sqrt(sc.lo * sc.hi), unit);
  $("legendHi").textContent = fmt(sc.hi, unit);
}

// ---------- per-frame update ----------
const m4 = new THREE.Matrix4(), qa = new THREE.Quaternion(), va = new THREE.Vector3(), tiny = new THREE.Vector3(1e-3, 1e-3, 1e-3), ca = new THREE.Color();
const tmpField = { b: [0, 0, 0], e: [0, 0, 0] }, col3 = [0, 0, 0];
const periodMs = () => 1000 / system.frequencyHz;
function fmtTime(ms) {
  if (ms >= 1000) return `${(ms / 1000).toPrecision(3)} 秒`;
  if (ms >= 1) return `${ms.toPrecision(3)} ミリ秒`;
  return `${(ms * 1000).toPrecision(3)} マイクロ秒`;
}
function updateField() {
  const th = state.theta;
  // Section arrows.
  const kind = arrowKind();
  const vals = [];
  let count = 0;
  for (const p of arrowPoints) {
    const r = ev.at(p, th, tmpField);
    if (!r) continue;
    const f = kind === "B" ? r.b : r.e;
    const mag = Math.hypot(f[0], f[1], f[2]);
    vals.push(mag);
    if (mag > 0) { va.set(f[0] / mag, f[1] / mag, f[2] / mag); qa.setFromUnitVectors(Y, va); }
    else qa.identity();
    m4.compose(va.set(...p), qa, mag > 0 ? arrowScale : tiny);
    arrows.setMatrixAt(count, m4);
    count++;
  }
  arrows.count = count;
  if (state.scaleMode === "auto" && vals.length) {
    const s = vals.filter(v => v > 0).sort((a, b) => a - b);
    if (s.length) {
      const lo = s[Math.floor(0.05 * (s.length - 1))], hi = s[Math.floor(0.95 * (s.length - 1))];
      autoRange[kind] = [lo, Math.max(hi, lo * 10)];
    }
  }
  const sc = colourScale(kind);
  for (let i = 0; i < count; i++) {
    colorAt(sc.t(vals[i]), col3); ca.setRGB(col3[0], col3[1], col3[2], THREE.SRGBColorSpace);
    arrows.setColorAt(i, ca);
  }
  arrows.instanceMatrix.needsUpdate = true;
  if (arrows.instanceColor) arrows.instanceColor.needsUpdate = true;
  arrows.visible = state.show.arrows;

  // Centre arrow (always the magnetic field).
  const c = ev.at([0, 0, 0], th);
  const cm = c ? Math.hypot(...c.b) : 0;
  const rel = refCentre > 0 ? cm / refCentre : 0;
  centreArrow.visible = !!c && state.show.centre && rel > 0.02;
  if (centreArrow.visible) {
    centreArrow.setDirection(va.set(c.b[0] / cm, c.b[1] / cm, c.b[2] / cm));
    const L = Math.max(0.02, CENTRE_LEN * rel);
    centreArrow.setLength(L, Math.min(0.016, 0.4 * L), Math.min(0.01, 0.25 * L));
  }
  if (centreTrail) centreTrail.visible = state.show.centre;

  // Coil currents: brightness and cone direction/size follow I_k(θ).
  const I = currents(system, th);
  const imax = Math.max(1e-300, ...system.coils.map(k => Math.abs(k.amplitudeA * k.turns)));
  I.forEach((i, k) => {
    const f = i / imax;
    coilMeshes[k].mat.emissiveIntensity = 0.15 + 0.85 * Math.abs(f);
    for (const cone of currentCones[k]) {
      const s = Math.abs(f);
      cone.visible = state.show.current && s > 0.05;
      cone.scale.setScalar(0.35 + 0.65 * s);
      cone.quaternion.setFromUnitVectors(Y, va.copy(cone.userData.phi).multiplyScalar(Math.sign(f) || 1));
    }
  });

  if (state.show.lines) ensureLinesFor(th);
  if (lineObj) lineObj.visible = state.show.lines;
  axes.visible = state.show.axes;

  // Read-outs.
  const ang = c ? ((Math.atan2(c.b[1], c.b[0]) / DEG) + 360) % 360 : 0;
  const amps = system.coils.length <= 4 ? "<br>" + system.coils.map((k, j) => {
    const i = k.amplitudeA * Math.cos((th - k.phaseDeg) * DEG);
    return `<span style="color:${k.color}">${j + 1}: ${i >= 0 ? "+" : "−"}${Math.abs(i).toPrecision(2)} A</span>`;
  }).join("　") : "";
  $("readout").innerHTML = (c ? `中心の磁場 <b>${fmt(cm, "T")}</b>` + (rel > 0.02 && Math.hypot(c.b[0], c.b[1]) > 0.1 * cm ? ` ・ 水平の向き <b>${ang.toFixed(0)}°</b>` : "")
    : "中心は磁石の中か導線のそばなので計算していません") + amps;
  $("phaseOut").textContent = `${Math.round(th) % 360}°（t = ${fmtTime((th / 360) * periodMs())}）`;
  if (document.activeElement !== $("phase")) $("phase").value = String(Math.round(th) % 360);
  drawWaveform($("wave"), system, th);
  if (state.scaleMode === "auto") updateLegend();
  needsRender = true;
}

// ---------- the layout ----------
function describeMotion() {
  const el = $("motion");
  if (!motion) { el.innerHTML = "中心は磁石の中か導線のそばにあるので、計算していません。"; return; }
  const lines = [];
  if (!motion.major && !motion.staticMag) lines.push("中心の磁場はいつもゼロです。どの瞬間も、コイルどうしの磁場がちょうど打ち消し合っています。");
  else if (!motion.major) lines.push(`中心の磁場は時間で変わりません（${fmt(motion.staticMag, "T")}、磁石の磁場だけ）。`);
  else {
    if (motion.ratio < 0.02) lines.push("<b>回りません。</b>向きは1本の線の上を行ったり来たりするだけで、強さが伸び縮みします。");
    else {
      const nz = motion.normal[2];
      const sense = Math.abs(nz) > 0.9 ? (nz > 0 ? "上から見て<b>左回り</b>（反時計回り）" : "上から見て<b>右回り</b>（時計回り）")
        : `傾いた面の中で回ります（回転の軸 ${motion.normal.map(v => v.toFixed(2)).join(", ")}、右ねじの向き）`;
      lines.push(`${sense}に回ります。`);
      lines.push(motion.ratio > 0.99 ? "強さはほぼ一定のまま、<b>円</b>を描きます。"
        : `<b>楕円</b>を描きます。いちばん弱い向きの強さは、いちばん強い向きの ${motion.ratio.toFixed(2)} 倍です（1 なら円）。`);
    }
    lines.push(`変化する部分の強さ：最大 ${fmt(motion.major, "T")}・最小 ${fmt(motion.minor, "T")}`);
    if (motion.staticMag) lines.push(`これに、時間で変わらない磁石の磁場 ${fmt(motion.staticMag, "T")} が足されるので、回る磁場の中心がずれます（重ね合わせ）。`);
  }
  el.innerHTML = lines.map(t => `<span>${t}</span>`).join("");
}
function describeLayout() {
  const n = system.coils.length, m = system.magnets.length;
  const parts = [];
  if (layout.mode === "ring" && n) {
    const r = layout.ring;
    parts.push(`${n}つのコイルを中心から ${r.distance} cm の輪に並べ、` + (r.phaseStep === 0 ? "同じタイミングの電流を流しています。" : `電流のタイミングを隣どうし ${r.phaseStep}° ずつ${r.reverse ? "逆の順番で" : ""}ずらしています。`));
  } else if (n) parts.push(`${n}つのコイルを個別に置いています。`);
  if (m) parts.push("磁石の球を1つ置いています（赤い側が N 極）。");
  if (!n) parts.push("コイルはありません。磁石の磁場は時間で変わらないので、再生しても絵は動きません。");
  $("presetNote").textContent = parts.join("");
  const P = (360 / Math.max(1, n)), r = layout.ring;
  const which = layout.mode !== "ring" ? "" : r.phaseStep === 0 ? "single" : Math.abs(r.phaseStep - Math.min(180, P)) < 1e-9 ? (r.reverse ? "reversed" : "rotating") : "";
  document.querySelectorAll("[data-preset]").forEach(b => b.setAttribute("aria-checked", String(b.dataset.preset === which)));
  $("periodText").textContent = `${fmtTime(periodMs())}（${system.frequencyHz} Hz）`;
}
function rebuild({ live = false } = {}) {
  rebuildPending = false;
  system = buildSystem(layout);
  ev = makeEvaluator(system);
  motion = motionAt(ev, [0, 0, 0], "b");
  refCentre = motion ? motion.staticMag + motion.major : 0;
  buildCoils(); buildMagnets(); buildArrowPoints(); buildTrail();
  describeLayout(); describeMotion();
  const warn = layoutWarnings(system);
  $("warnings").hidden = !warn.length;
  $("warnings").innerHTML = warn.map(w => `<li>${w}</li>`).join("");
  startLines({ live });
  editor.refresh();
  updateField();
}
function setLayout(next, { live = false, templateKey = "" } = {}) {
  layout = next;
  $("template").value = templateKey;
  if (live) { liveEdit = true; rebuildPending = true; } else rebuild();
}
let liveEdit = false;
const editor = makeEditor({
  getLayout: () => layout,
  onChange: next => setLayout(next, { live: true }),
  onMessage: (msg, bad) => { $("ioMsg").textContent = msg; $("ioMsg").classList.toggle("bad", !!bad); },
});

// ---------- save / load ----------
function save() {
  const blob = new Blob([JSON.stringify(toConfig(layout), null, 1) + "\n"], { type: "application/json" });
  const d = new Date(), pad = v => String(v).padStart(2, "0");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `magnet-layout-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  $("ioMsg").textContent = "設定を JSON ファイルに書き出しました。研究用 Python で読み込んで正式に計算し直せます。";
  $("ioMsg").classList.remove("bad");
}
function loadText(text) {
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  const res = fromConfig(data);
  if (res.errors) {
    $("ioMsg").innerHTML = "読み込めませんでした。何も変えていません。<br>" + res.errors.map(e => `・${e}`).join("<br>");
    $("ioMsg").classList.add("bad");
    return false;
  }
  setLayout(res.layout);
  $("ioMsg").textContent = "設定を読み込みました。";
  $("ioMsg").classList.remove("bad");
  return true;
}

// ---------- views ----------
function setView(kind) {
  const d = camera.position.distanceTo(controls.target) || HOME.length();
  controls.target.set(0, 0, 0);
  const dist = Math.max(0.35, Math.min(d, 0.7));
  if (kind === "top") camera.position.set(0, -1e-4, dist);
  else if (kind === "front") camera.position.set(0, -dist, 0);
  else if (kind === "side") camera.position.set(dist, 0, 0);
  else camera.position.copy(HOME);
  camera.lookAt(0, 0, 0);
  controls.update();
  needsRender = true;
}

// ---------- resize ----------
function resize() {
  const vp = $("viewport");
  const w = vp.clientWidth, h = vp.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Keep the whole layout in view on a narrow portrait screen.
  camera.fov = w / h < 0.8 ? 58 : 45;
  camera.updateProjectionMatrix();
  lineMat.resolution.set(w, h);
  needsRender = true;
}
new ResizeObserver(resize).observe($("viewport"));
window.addEventListener("orientationchange", () => setTimeout(resize, 250));

// ---------- UI wiring ----------
$("play").onclick = () => { state.playing = !state.playing; $("play").textContent = state.playing ? "一時停止" : "再生"; last = performance.now(); };
const step = d => { state.playing = false; $("play").textContent = "再生"; state.theta = (state.theta + d + 360) % 360; state.theta = Math.round(state.theta); updateField(); };
$("stepBack").onclick = () => step(-5);
$("stepFwd").onclick = () => step(5);
$("phase").addEventListener("input", e => {
  state.playing = false; $("play").textContent = "再生";
  state.theta = Number(e.target.value); updateField();
});
$("speed").onchange = e => { state.secondsPerTurn = Number(e.target.value); };
// Quick buttons: the phase pattern of the ring (forward, reverse, all together).
document.querySelectorAll("[data-preset]").forEach(b => {
  b.onclick = () => {
    const r = { ...layout.ring };
    if (layout.mode !== "ring") { Object.assign(r, { count: Math.min(8, Math.max(1, layout.coils.length || 3)) }); }
    if (b.dataset.preset === "single") r.phaseStep = 0;
    else { r.phaseStep = Math.min(180, 360 / r.count); r.reverse = b.dataset.preset === "reversed"; }
    setLayout(editor.ringLayout(r));
  };
});
document.querySelectorAll("[data-view]").forEach(b => { b.onclick = () => setView(b.dataset.view); });
for (const [id, key] of [["showLines", "lines"], ["showArrows", "arrows"], ["showCentre", "centre"], ["showCurrent", "current"], ["showAxes", "axes"]]) {
  $(id).onchange = e => { state.show[key] = e.target.checked; updateField(); };
}
$("field").onchange = e => { state.field = e.target.value; updateLegend(); startLines(); updateField(); };
$("plane").onchange = e => { state.plane = e.target.value; buildArrowPoints(); updateField(); };
$("scaleMode").onchange = e => {
  state.scaleMode = e.target.value;
  updateField(); updateLegend();
  const b = drawnBin; drawnBin = -1; if (b >= 0) showLines(b);
};
$("template").onchange = e => { const t = TEMPLATES[e.target.value]; if (t) setLayout(t.build(), { templateKey: e.target.value }); };
$("save").onclick = save;
$("loadFile").onchange = e => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  f.text().then(loadText).finally(() => { e.target.value = ""; });
};
$("resetLayout").onclick = () => setLayout(TEMPLATES.rotating.build(), { templateKey: "rotating" });
$("fullscreen").onclick = async () => {
  const on = !document.body.classList.contains("immersive");
  document.body.classList.toggle("immersive", on);
  $("fullscreen").textContent = on ? "戻る" : "全画面";
  const el = document.documentElement;
  try {
    if (on && el.requestFullscreen && !document.fullscreenElement) await el.requestFullscreen();
    else if (!on && document.fullscreenElement) await document.exitFullscreen();
  } catch { /* iPhone Safari: the CSS mode alone is used */ }
  setTimeout(resize, 50);
};
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && document.body.classList.contains("immersive")) {
    document.body.classList.remove("immersive"); $("fullscreen").textContent = "全画面"; setTimeout(resize, 50);
  }
});
document.addEventListener("visibilitychange", () => { last = performance.now(); });

document.addEventListener("visibilitychange", () => { last = performance.now(); });

// ---------- loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  // Edits made while dragging a slider are applied at most once per frame.
  if (rebuildPending) { rebuild({ live: liveEdit }); liveEdit = false; }
  if (state.playing && system.coils.length) {
    state.theta = (state.theta + (360 * dt) / state.secondsPerTurn) % 360;
    updateField();
  }
  if (controls.update()) needsRender = true;
  if (needsRender) { renderer.render(scene, camera); needsRender = false; }
  requestAnimationFrame(frame);
}

updateLegend();
rebuild();
resize();
requestAnimationFrame(frame);
window.__viewer = { state, get system() { return system; }, get ev() { return ev; }, get layout() { return layout; }, get motion() { return motion; }, lineBins: () => lineBins, renderer, loadText, rebuild: () => rebuild() };
