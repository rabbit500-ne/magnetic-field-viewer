// Editable layouts (Phase 2): the ranges each input accepts and why, the
// "ring" generator, and the viewer-config/1 JSON that the research engine
// reads back (magnetic_field_explorer.viewer_config) for the formal
// recalculation. DOM-free, shared by the page, the worker and the tests.

import { MU0 } from "./loop.js";
import { magnetizationFrom } from "./magnet.js";

export const SCHEMA = "viewer-config/1";
export const COLORS = ["#ff6b6b", "#ffd43b", "#4dabf7", "#69db7c", "#da77f2", "#ffa94d", "#3bc9db", "#f783ac"];
const DEG = Math.PI / 180;

/**
 * Every input: range in display units, slider step, display unit, and the
 * reason for the limit in plain Japanese (shown next to the input and when a
 * value is refused). `scale` converts display units to SI.
 */
export const LIMITS = {
  count: { label: "コイルの数", min: 1, max: 8, step: 1, unit: "個", int: true,
    why: "表示を軽く保つための上限です。研究用の計算エンジンは何個でも扱えます。" },
  distance: { label: "中心からの距離", min: 0, max: 25, step: 0.5, unit: "cm", scale: 0.01,
    why: "表示する範囲（中心から ±30 cm）に収めるための上限です。" },
  radius: { label: "コイルの半径", min: 0.5, max: 15, step: 0.5, unit: "cm", scale: 0.01,
    why: "コイルは太さのない輪として計算します。導線の太さが半径よりずっと小さいときに成り立つので、小さすぎる半径は扱いません。" },
  turns: { label: "巻き数", min: 1, max: 1000, step: 1, unit: "回", int: true,
    why: "巻き数は電流を N 倍するだけとして扱います（巻線の厚みや長さは無視）。巻線の大きさが半径より小さいときに成り立ちます。" },
  current: { label: "電流の最大値", min: 0, max: 100, step: 0.1, unit: "A",
    why: "計算は電流に比例するので上限は表示上のものです。実際のコイルは発熱するため、実機で流せるかは別に安全評価が必要です。" },
  frequency: { label: "周波数", min: 0.1, max: 100000, step: 0.01, unit: "Hz", log: true,
    why: "このモデルは、コイルが電磁波の波長（c/f、100 kHz で約3 km）よりずっと小さいときに成り立ちます。実際のコイルは数 kHz を超えると、導線の表面に電流が寄る効果（表皮効果）や巻線どうしの静電容量で、このモデルからずれていきます。" },
  phaseStep: { label: "隣どうしの位相差", min: 0, max: 180, step: 1, unit: "°",
    why: "0° はすべて同じタイミング（単相）です。180° を超える差は、回転方向を逆にした小さい差と同じになります。" },
  tilt: { label: "傾き", min: -90, max: 90, step: 1, unit: "°",
    why: "コイルの軸を水平から上（＋）・下（−）に傾ける角度です。±90° で真上・真下を向きます。" },
  turn: { label: "輪全体の回転", min: 0, max: 359, step: 1, unit: "°",
    why: "コイルの並びを z 軸のまわりに回します。並び方そのものは変わりません。" },
  x: { label: "位置 x", min: -25, max: 25, step: 0.5, unit: "cm", scale: 0.01, why: "表示する範囲（±30 cm）に収めるための範囲です。" },
  y: { label: "位置 y", min: -25, max: 25, step: 0.5, unit: "cm", scale: 0.01, why: "表示する範囲（±30 cm）に収めるための範囲です。" },
  z: { label: "位置 z", min: -25, max: 25, step: 0.5, unit: "cm", scale: 0.01, why: "表示する範囲（±30 cm）に収めるための範囲です。" },
  azimuth: { label: "軸の向き（方位）", min: 0, max: 359, step: 1, unit: "°",
    why: "真上から見た軸の向きです。0° が x 軸の向き、90° が y 軸の向きです。" },
  elevation: { label: "軸の向き（仰角）", min: -90, max: 90, step: 1, unit: "°",
    why: "水平からの角度です。90° で真上を向きます。" },
  phase: { label: "電流の位相", min: 0, max: 359, step: 1, unit: "°",
    why: "電流 I cos(θ − 位相) の、山が来るタイミングです。0〜360° で1周期です。" },
  magRadius: { label: "磁石の半径", min: 0.3, max: 5, step: 0.1, unit: "cm", scale: 0.01,
    why: "一様に磁化した球として計算します。小さな永久磁石の大きさの範囲です。" },
  br: { label: "磁石の強さ（残留磁束密度）", min: 0, max: 1.5, step: 0.01, unit: "T",
    why: "いちばん強いネオジム磁石でも約1.2〜1.4 T です。それより強い永久磁石はありません。" },
};

/** Check one display-unit value. Returns null when fine, or a Japanese reason. */
export function checkValue(key, v) {
  const L = LIMITS[key];
  if (typeof v !== "number" || !Number.isFinite(v)) return `${L.label}には数を入れてください。`;
  if (L.int && !Number.isInteger(v)) return `${L.label}は整数で入れてください。`;
  if (v < L.min || v > L.max) return `${L.label}は ${L.min}〜${L.max} ${L.unit} の範囲です。${L.why}`;
  return null;
}

export function defaultRing() {
  return { count: 3, distance: 10, radius: 4, turns: 1, current: 1, phaseStep: 120, reverse: false, tilt: 0, turn: 0 };
}

/**
 * Coils evenly around the z axis, axes pointing outward and tilted up by
 * `tilt`; coil k carries the phase k × phaseStep (or −k × phaseStep when
 * reversed). Same geometry as the research engine's ac_coils.ring().
 */
export function ringCoils(p) {
  const n = p.count;
  const ct = Math.cos(p.tilt * DEG), st = Math.sin(p.tilt * DEG);
  const out = [];
  for (let k = 0; k < n; k++) {
    const a = p.turn * DEG + (2 * Math.PI * k) / n;
    const ph = (((p.reverse ? -1 : 1) * k * p.phaseStep) % 360 + 360) % 360;
    out.push({
      center: [p.distance * 0.01 * Math.cos(a), p.distance * 0.01 * Math.sin(a), 0],
      normal: [ct * Math.cos(a), ct * Math.sin(a), st],
      radius: p.radius * 0.01, turns: p.turns, amplitudeA: p.current, phaseDeg: ph,
    });
  }
  return out;
}

/** Axis direction from azimuth/elevation (deg) and back. */
export function axisFrom(azDeg, elDeg) {
  return [Math.cos(elDeg * DEG) * Math.cos(azDeg * DEG), Math.cos(elDeg * DEG) * Math.sin(azDeg * DEG), Math.sin(elDeg * DEG)];
}
export function anglesOf(n) {
  const h = Math.hypot(...n);
  const el = Math.asin(Math.max(-1, Math.min(1, n[2] / h))) / DEG;
  let az = Math.atan2(n[1], n[0]) / DEG;
  if (Math.abs(el) > 89.999) az = 0;
  return { azimuth: round((az + 360) % 360, 1e-6) % 360, elevation: round(el, 1e-6) };
}
function round(v, q) { return Math.round(v / q) * q; }

export function defaultMagnet() {
  return { x: 0, y: 0, z: 8, radius: 1, br: 0.3, azimuth: 0, elevation: 90 };
}

/** A layout (what the editor holds) -> the system the physics code uses. */
export function buildSystem(layout) {
  const coils = layout.coils.map((c, k) => ({
    id: `coil${k + 1}`, label: `コイル${k + 1}`, color: COLORS[k % COLORS.length], ...c,
  }));
  const magnets = (layout.magnets || []).map(m => ({
    center: [m.x * 0.01, m.y * 0.01, m.z * 0.01], radius: m.radius * 0.01,
    magnetization: magnetizationFrom(m.br, axisFrom(m.azimuth, m.elevation)), br: m.br,
  }));
  return { coils, magnets, frequencyHz: layout.frequencyHz };
}

/** Layout -> viewer-config/1 (SI units; the research engine reads this). */
export function toConfig(layout) {
  const sys = buildSystem(layout);
  return {
    schema: SCHEMA,
    note: "Saved from magnetic-field-viewer. SI units, right-handed axes. Currents I_k cos(wt - phase_deg); turns multiply the current.",
    frequency_hz: sys.frequencyHz,
    coils: sys.coils.map(c => ({ center_m: c.center.slice(), normal: c.normal.slice(), radius_m: c.radius,
      turns: c.turns, current_a: c.amplitudeA, phase_deg: c.phaseDeg })),
    magnets: sys.magnets.map(m => ({ center_m: m.center.slice(), radius_m: m.radius,
      magnetization_a_per_m: m.magnetization.slice() })),
    viewer: { mode: layout.mode, ring: layout.mode === "ring" ? { ...layout.ring } : undefined },
  };
}

/**
 * viewer-config/1 -> layout. Every value is checked against LIMITS; returns
 * { layout } or { errors: [Japanese reasons] }. Nothing is applied on error.
 */
export function fromConfig(data) {
  const errors = [];
  if (!data || typeof data !== "object") return { errors: ["ファイルの中身が読めませんでした（JSON ではないようです）。"] };
  if (data.schema !== SCHEMA) return { errors: [`この形式（${String(data.schema)}）には対応していません。${SCHEMA} の設定ファイルを選んでください。`] };
  const fHz = data.frequency_hz;
  const fe = checkValue("frequency", fHz); if (fe) errors.push(fe);
  const vec = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  const coils = [];
  const list = Array.isArray(data.coils) ? data.coils : [];
  if (list.length > LIMITS.count.max) errors.push(`コイルは ${LIMITS.count.max} 個までです（ファイルには ${list.length} 個）。${LIMITS.count.why}`);
  list.slice(0, LIMITS.count.max).forEach((c, i) => {
    const tag = `コイル${i + 1}：`;
    if (!vec(c.center_m) || !vec(c.normal) || !(Math.hypot(...(c.normal || [0])) > 0)) { errors.push(tag + "位置か軸の向きが正しくありません。"); return; }
    const vals = { x: c.center_m[0] * 100, y: c.center_m[1] * 100, z: c.center_m[2] * 100, radius: c.radius_m * 100, turns: c.turns, current: Math.abs(c.current_a), phase: (((c.phase_deg % 360) + 360) % 360) };
    for (const [k, v] of Object.entries(vals)) { const e = checkValue(k, k === "phase" ? Math.min(v, 359.999) : v); if (e) errors.push(tag + e); }
    const sign = c.current_a < 0 ? -1 : 1; // a negative amplitude is the same coil with its axis flipped
    coils.push({ center: c.center_m.slice(), normal: c.normal.map(v => sign * v), radius: c.radius_m, turns: c.turns,
      amplitudeA: Math.abs(c.current_a), phaseDeg: vals.phase });
  });
  const magnets = [];
  const mlist = Array.isArray(data.magnets) ? data.magnets : [];
  if (mlist.length > 1) errors.push("磁石は1つまで置けます。");
  mlist.slice(0, 1).forEach(m => {
    if (!vec(m.center_m) || !vec(m.magnetization_a_per_m)) { errors.push("磁石の位置か磁化が正しくありません。"); return; }
    const M = m.magnetization_a_per_m, mh = Math.hypot(...M);
    const ang = mh > 0 ? anglesOf(M) : { azimuth: 0, elevation: 90 };
    const mm = { x: m.center_m[0] * 100, y: m.center_m[1] * 100, z: m.center_m[2] * 100, radius: m.radius_m * 100, br: MU0 * mh, ...ang };
    for (const k of ["x", "y", "z", "br"]) { const e = checkValue(k, mm[k]); if (e) errors.push("磁石：" + e); }
    const e = checkValue("magRadius", mm.radius); if (e) errors.push("磁石：" + e);
    magnets.push(mm);
  });
  if (!coils.length && !magnets.length) errors.push("コイルも磁石もありません。");
  if (errors.length) return { errors };
  let mode = "custom", ring;
  const r = data.viewer && data.viewer.ring;
  if (data.viewer && data.viewer.mode === "ring" && r) {
    const keys = ["count", "distance", "radius", "turns", "current", "phaseStep", "tilt", "turn"];
    if (keys.every(k => checkValue(k, r[k]) === null) && r.count === coils.length) { mode = "ring"; ring = { ...defaultRing(), ...r, reverse: !!r.reverse }; }
  }
  return { layout: { mode, ring: ring || defaultRing(), coils, magnets, frequencyHz: fHz } };
}

/** Plain-Japanese warnings about layouts the model computes but a bench could not build. */
export function layoutWarnings(system, { box = 0.3, exclusion = 0.002 } = {}) {
  const out = [];
  const pts = c => {
    const n = c.normal, h = Math.hypot(...n), nz = n.map(v => v / h);
    const i = [0, 1, 2].reduce((p, q) => (Math.abs(nz[q]) < Math.abs(nz[p]) ? q : p), 0);
    const e = [0, 0, 0]; e[i] = 1;
    const d = nz[i];
    const u0 = e.map((v, k) => v - d * nz[k]), hu = Math.hypot(...u0), u = u0.map(v => v / hu);
    const v = [nz[1] * u[2] - nz[2] * u[1], nz[2] * u[0] - nz[0] * u[2], nz[0] * u[1] - nz[1] * u[0]];
    return Array.from({ length: 72 }, (_, s) => { const t = (2 * Math.PI * s) / 72; return [0, 1, 2].map(k => c.center[k] + c.radius * (Math.cos(t) * u[k] + Math.sin(t) * v[k])); });
  };
  const distToWire = (p, c) => {
    const n = c.normal, h = Math.hypot(...n);
    const d = p.map((v, k) => v - c.center[k]);
    const z = (d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / h;
    const rho = Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - z * z));
    return Math.hypot(rho - c.radius, z);
  };
  const cs = system.coils, wires = cs.map(pts);
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
    const dmin = Math.min(...wires[i].map(p => distToWire(p, cs[j])));
    if (dmin < 2 * exclusion) out.push(`${cs[i].label}と${cs[j].label}の導線が重なっています。実際には作れない配置ですが、計算はそのまま続けます。`);
  }
  for (const m of system.magnets || []) {
    cs.forEach((c, i) => {
      if (Math.min(...wires[i].map(p => Math.hypot(...p.map((v, k) => v - m.center[k])))) <= m.radius + exclusion)
        out.push(`${c.label}の導線が磁石に食い込んでいます。実際には作れない配置ですが、計算はそのまま続けます。`);
    });
  }
  cs.forEach((c, i) => {
    if (wires[i].some(p => p.some(v => Math.abs(v) > box))) out.push(`${c.label}の一部が表示範囲（±30 cm）の外にはみ出しています。`);
  });
  return out;
}
