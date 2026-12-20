// Demo layouts built from general physics (公開用デモ). Geometry only:
// no research results are stored here.

const COLORS = ["#ff6b6b", "#ffd43b", "#4dabf7", "#69db7c", "#da77f2", "#ffa94d"];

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
  return { coils, frequencyHz };
}

export const PRESETS = {
  rotating: {
    title: "3相・正回転",
    short: "正回転",
    build: () => ring([0, 120, 240]),
    note: "3つのコイルに120°ずつずらした電流を流すと、中心の磁場は強さをほぼ保ったまま上から見て左回り（反時計回り）に回ります。",
  },
  reversed: {
    title: "3相・逆回転",
    short: "逆回転",
    build: () => ring([0, 240, 120]),
    note: "コイル2と3の電流の順番を入れ替えただけで、回る向きが逆（時計回り）になります。",
  },
  single: {
    title: "単相（比較用）",
    short: "単相",
    build: () => ring([0, 0, 0]),
    note: "3つのコイルに同じタイミングの電流を流すと、中心では打ち消し合い、磁場は回りません。外側の磁場も向きは変わらず、強さが伸び縮みするだけです。",
  },
};
