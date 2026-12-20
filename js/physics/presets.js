// Demo layouts built from general physics (公開用デモ). Geometry only:
// no research results are stored here.

import { COLORS, defaultRing, defaultMagnet, ringCoils, buildSystem } from "./config.js";

/**
 * Coils evenly around the z axis, each coil axis pointing outward from the
 * axis and tilted up by tiltDeg. This is the same kind of layout as the
 * research case AC-ROT-001 (A: three coils, 120° apart, 120° phase steps).
 */
export function ring(phasesDeg, {
  radius = 0.04, distance = 0.10, tiltDeg = 0, amplitudeA = 1, turns = 1, frequencyHz = 50,
} = {}) {
  const n = phasesDeg.length;
  const ct = Math.cos(tiltDeg * Math.PI / 180), st = Math.sin(tiltDeg * Math.PI / 180);
  const coils = phasesDeg.map((ph, k) => {
    const a = 2 * Math.PI * k / n;
    return {
      id: `coil${k + 1}`, label: `コイル${k + 1}`, color: COLORS[k % COLORS.length],
      center: [distance * Math.cos(a), distance * Math.sin(a), 0],
      normal: [ct * Math.cos(a), ct * Math.sin(a), st],
      radius, turns, amplitudeA, phaseDeg: ph,
    };
  });
  return { coils, magnets: [], frequencyHz };
}

const ringLayout = (over = {}, extra = {}) => {
  const r = { ...defaultRing(), ...over };
  return { mode: "ring", ring: r, coils: ringCoils(r), magnets: [], frequencyHz: 50, ...extra };
};
const coil = (center, normal, phaseDeg) => ({ center, normal, radius: 0.04, turns: 1, amplitudeA: 1, phaseDeg });

/**
 * Four coils at the vertices of a regular tetrahedron centred on the origin,
 * distance from it, each axis pointing at the centre. One edge lies on top
 * along x (z = +h), the opposite edge at the bottom along y (z = -h):
 * A = (s, 0, h), B = (0, s, -h), C = (-s, 0, h), D = (0, -s, -h),
 * s = distance·√(2/3), h = distance/√3. With phases 0°, 90°, 180°, 270° the
 * coils' moments add to a vector that turns in the plane z = 0 about +z.
 */
export function tetrahedron(phasesDeg = [0, 90, 180, 270], distance = 0.10) {
  const s = distance * Math.sqrt(2 / 3), h = distance / Math.sqrt(3);
  const v = [[s, 0, h], [0, s, -h], [-s, 0, h], [0, -s, -h]];
  return v.map((c, k) => coil(c, c.map(x => -x / distance), phasesDeg[k]));
}

/** Starting layouts offered in the editor ("ひな形"). Each build() returns a fresh layout. */
export const TEMPLATES = {
  rotating: { title: "3相・正回転（AC-ROT-001 と同じ種類）", build: () => ringLayout() },
  reversed: { title: "3相・逆回転", build: () => ringLayout({ reverse: true }) },
  single: { title: "単相（3つとも同じタイミング）", build: () => ringLayout({ phaseStep: 0 }) },
  six: { title: "6コイル・60°ずつ", build: () => ringLayout({ count: 6, phaseStep: 60 }) },
  tilted: { title: "3相を30°上に傾ける", build: () => ringLayout({ tilt: 30 }) },
  crossed: { title: "2つのコイルを直角に置き、90°ずらす", build: () => ({
    mode: "custom", ring: defaultRing(), magnets: [], frequencyHz: 50,
    coils: [coil([0.1, 0, 0], [1, 0, 0], 0), coil([0, 0.1, 0], [0, 1, 0], 90)] }) },
  stack: { title: "同じ軸に3段重ねる（上下方向）", build: () => ({
    mode: "custom", ring: defaultRing(), magnets: [], frequencyHz: 50,
    coils: [coil([0, 0, -0.06], [0, 0, 1], 0), coil([0, 0, 0], [0, 0, 1], 120), coil([0, 0, 0.06], [0, 0, 1], 240)] }) },
  tetrahedron: { title: "正四面体の頂点に4つ、中心向き・90°ずつ", build: () => ({
    mode: "custom", ring: defaultRing(), magnets: [], frequencyHz: 50, coils: tetrahedron() }) },
  magnet: { title: "3相＋上に磁石", build: () => ringLayout({}, { magnets: [defaultMagnet()] }) },
  magnetOnly: { title: "磁石だけ", build: () => ({
    mode: "custom", ring: defaultRing(), coils: [], frequencyHz: 50,
    magnets: [{ ...defaultMagnet(), z: 0, br: 1.2 }] }) },
};

// Phase 1 names, kept for the tests.
export const PRESETS = {
  rotating: { build: () => buildSystem(TEMPLATES.rotating.build()) },
  reversed: { build: () => buildSystem(TEMPLATES.reversed.build()) },
  single: { build: () => buildSystem(TEMPLATES.single.build()) },
};
