// The "条件を変える" panel: a slider and a number box for every input, each
// showing its accepted range. Values outside the range are refused with the
// reason from LIMITS and nothing changes.

import { LIMITS, checkValue, ringCoils, axisFrom, anglesOf, defaultMagnet } from "../physics/config.js";

const $ = id => document.getElementById(id);
const fmtNum = (v, key) => {
  const L = LIMITS[key];
  if (L.int) return String(Math.round(v));
  if (L.log) return String(+v.toPrecision(4));
  const d = Math.max(0, -Math.floor(Math.log10(L.step) + 1e-9));
  return String(+v.toFixed(Math.min(4, d + 1)));
};

export function makeEditor({ getLayout, onChange, onMessage }) {
  const rows = [];
  let selected = 0;

  /** One input row. get() returns the display value; set(v) applies a checked value. */
  function row(container, key, get, set, { suffix } = {}) {
    const L = LIMITS[key];
    const id = `ed-${container.id}-${key}`;
    const wrap = document.createElement("div");
    wrap.className = "row";
    wrap.innerHTML = `<div class="rowhead"><label for="${id}">${L.label}</label><span class="range">${L.min.toLocaleString("ja-JP")}〜${L.max.toLocaleString("ja-JP")} ${L.unit}</span></div>
      <div class="ctl"><input type="range" aria-label="${L.label}のスライダー"><input type="number" id="${id}" inputmode="decimal" step="any"><span class="unit">${L.unit}</span></div>
      <p class="err" role="alert" hidden></p>`;
    container.appendChild(wrap);
    const [slider, box] = wrap.querySelectorAll("input"), err = wrap.querySelector(".err");
    const toS = v => (L.log ? Math.log10(v) : v), fromS = s => (L.log ? +Math.pow(10, s).toPrecision(3) : s);
    slider.min = toS(L.min); slider.max = toS(L.max); slider.step = L.log ? 0.01 : L.step;
    const show = msg => { err.hidden = !msg; err.textContent = msg || ""; box.setAttribute("aria-invalid", String(!!msg)); };
    const apply = v => {
      const e = checkValue(key, v);
      if (e) { show(e); return false; }
      show(null); set(v); return true;
    };
    slider.addEventListener("input", () => { const v = fromS(Number(slider.value)); box.value = fmtNum(v, key); apply(v); });
    box.addEventListener("input", () => { if (box.value.trim() !== "") apply(Number(box.value)); });
    box.addEventListener("change", () => { const v = Number(box.value); if (box.value.trim() === "" || !apply(v)) { /* keep the old value in the model */ } });
    const r = {
      key, container, refresh() {
        const v = get();
        if (document.activeElement !== box) { box.value = fmtNum(v, key); show(null); }
        if (document.activeElement !== slider) slider.value = String(toS(v));
      },
    };
    rows.push(r);
    if (suffix) wrap.querySelector(".rowhead").insertAdjacentHTML("beforeend", suffix);
    return r;
  }

  const L0 = () => getLayout();
  const ringLayout = ring => ({ ...L0(), mode: "ring", ring, coils: ringCoils(ring) });
  const setRing = (k, v) => {
    const lay = L0();
    const ring = { ...lay.ring, [k]: v };
    if (k === "count") ring.phaseStep = ring.phaseStep === 0 ? 0 : Math.min(180, 360 / v); // keep the pattern balanced
    if (lay.mode !== "ring") onMessage("「輪に並べる」の設定に切り替えました。コイルを1つずつ変えた分はなくなります。");
    onChange(ringLayout(ring));
  };

  // Whole system.
  const global = $("globalRows");
  row(global, "frequency", () => L0().frequencyHz, v => onChange({ ...L0(), frequencyHz: v }));

  // Ring generator.
  const ringBox = $("ringRows");
  for (const k of ["count", "distance", "radius", "turns", "current", "phaseStep", "tilt", "turn"])
    row(ringBox, k, () => L0().ring[k], v => setRing(k, v));
  const rev = document.createElement("label");
  rev.className = "check";
  rev.innerHTML = `<input type="checkbox" id="ringReverse"> 回転方向を逆にする（位相の順番を逆にする）`;
  ringBox.appendChild(rev);
  $("ringReverse").onchange = e => setRing("reverse", e.target.checked);

  // One coil at a time.
  const coilBox = $("coilRows");
  const coilAt = () => L0().coils[selected];
  const setCoil = patch => {
    const lay = L0();
    const coils = lay.coils.map((c, i) => (i === selected ? { ...c, ...patch } : c));
    onChange({ ...lay, mode: "custom", coils });
  };
  const pos = i => ({ get: () => coilAt().center[i] * 100, set: v => { const c = coilAt().center.slice(); c[i] = v / 100; setCoil({ center: c }); } });
  for (const [k, i] of [["x", 0], ["y", 1], ["z", 2]]) { const p = pos(i); row(coilBox, k, p.get, p.set); }
  row(coilBox, "azimuth", () => anglesOf(coilAt().normal).azimuth, v => setCoil({ normal: axisFrom(v, anglesOf(coilAt().normal).elevation) }));
  row(coilBox, "elevation", () => anglesOf(coilAt().normal).elevation, v => setCoil({ normal: axisFrom(anglesOf(coilAt().normal).azimuth, v) }));
  row(coilBox, "radius", () => coilAt().radius * 100, v => setCoil({ radius: v / 100 }));
  row(coilBox, "turns", () => coilAt().turns, v => setCoil({ turns: v }));
  row(coilBox, "current", () => coilAt().amplitudeA, v => setCoil({ amplitudeA: v }));
  row(coilBox, "phase", () => coilAt().phaseDeg, v => setCoil({ phaseDeg: v }));
  $("coilPick").onchange = e => { selected = Number(e.target.value); refresh(); };
  $("addCoil").onclick = () => {
    const lay = L0();
    if (lay.coils.length >= LIMITS.count.max) { onMessage(`コイルは ${LIMITS.count.max} 個までです。${LIMITS.count.why}`, true); return; }
    const coils = lay.coils.concat([{ center: [0, 0, 0.12], normal: [0, 0, 1], radius: 0.04, turns: 1, amplitudeA: 1, phaseDeg: 0 }]);
    selected = coils.length - 1;
    onChange({ ...lay, mode: "custom", coils });
    onMessage(`コイル${coils.length}を足しました（中心の真上 12 cm、軸は上向き）。`);
  };
  $("removeCoil").onclick = () => {
    const lay = L0();
    if (!lay.coils.length) return;
    if (lay.coils.length === 1 && !(lay.magnets || []).length) { onMessage("コイルも磁石もなくなるので、最後の1つは消せません。", true); return; }
    const coils = lay.coils.filter((_, i) => i !== selected);
    onMessage(`コイル${selected + 1}を消しました。残りの番号は詰めています。`);
    selected = Math.max(0, Math.min(selected, coils.length - 1));
    onChange({ ...lay, mode: "custom", coils });
  };

  // The magnet.
  const magBox = $("magnetRows");
  const magAt = () => (L0().magnets || [])[0] || defaultMagnet();
  const setMag = patch => { const lay = L0(); onChange({ ...lay, magnets: [{ ...magAt(), ...patch }] }); };
  for (const k of ["x", "y", "z"]) row(magBox, k, () => magAt()[k], v => setMag({ [k]: v }));
  row(magBox, "magRadius", () => magAt().radius, v => setMag({ radius: v }));
  row(magBox, "br", () => magAt().br, v => setMag({ br: v }));
  row(magBox, "azimuth", () => magAt().azimuth, v => setMag({ azimuth: v }));
  row(magBox, "elevation", () => magAt().elevation, v => setMag({ elevation: v }));
  $("magnetOn").onchange = e => {
    const lay = L0();
    if (!e.target.checked && !lay.coils.length) { e.target.checked = true; onMessage("コイルがないので、磁石は外せません。", true); return; }
    onChange({ ...lay, magnets: e.target.checked ? [magAt()] : [] });
  };

  // The table of ranges, built from the same LIMITS the inputs use.
  const tb = $("limitsTable");
  if (tb) tb.innerHTML = Object.values(LIMITS).filter((L, i, a) => a.findIndex(x => x.label === L.label) === i)
    .map(L => `<tr><th scope="row">${L.label}</th><td>${L.min.toLocaleString("ja-JP")}〜${L.max.toLocaleString("ja-JP")} ${L.unit}</td><td>${L.why}</td></tr>`).join("");

  function refresh() {
    const lay = L0();
    selected = Math.min(selected, Math.max(0, lay.coils.length - 1));
    const pick = $("coilPick");
    pick.innerHTML = lay.coils.map((_, i) => `<option value="${i}">コイル${i + 1}</option>`).join("");
    pick.value = String(selected);
    const hasCoil = lay.coils.length > 0;
    coilBox.hidden = !hasCoil; pick.disabled = !hasCoil; $("removeCoil").disabled = !hasCoil;
    $("noCoil").hidden = hasCoil;
    $("ringReverse").checked = !!lay.ring.reverse;
    $("ringMode").textContent = lay.mode === "ring" ? "いまはこの並べ方を使っています。" : "いまはコイルを個別に置いた配置です。ここを動かすと輪の並べ方に切り替わり、個別の変更はなくなります。";
    const hasMag = (lay.magnets || []).length > 0;
    $("magnetOn").checked = hasMag; magBox.hidden = !hasMag;
    for (const r of rows) if (r.container !== coilBox || hasCoil) r.refresh();
  }

  return { refresh, ringLayout };
}
