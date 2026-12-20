// Computes field lines for every phase bin in the background, so the
// animation stays smooth on a phone. The page asks for the bin it needs now
// ("want"); that bin is computed next, then the rest in order.

import { makeEvaluator } from "../physics/coils.js";
import { defaultSeeds, traceLines } from "../physics/fieldlines.js";

let job = null;

function pack(lines) {
  let total = 0;
  for (const l of lines) total += l.mags.length;
  const points = new Float32Array(total * 3), mags = new Float32Array(total), offsets = new Uint32Array(lines.length + 1);
  let i = 0;
  lines.forEach((l, k) => { offsets[k] = i; points.set(l.points, 3 * i); mags.set(l.mags, i); i += l.mags.length; });
  offsets[lines.length] = i;
  return { points, mags, offsets };
}

function loop() {
  if (!job) return;
  const { id, ev, seeds, bins, done } = job;
  let b = job.wanted.find(w => !done.has(w));
  if (b === undefined) b = [...Array(bins).keys()].find(k => !done.has(k));
  if (b === undefined) { job = null; return; }
  job.wanted = job.wanted.filter(w => w !== b);
  done.add(b);
  const data = pack(traceLines(ev, (360 * b) / bins, seeds, { kind: job.kind }));
  self.postMessage({ type: "bin", id, bin: b, ...data }, [data.points.buffer, data.mags.buffer, data.offsets.buffer]);
  setTimeout(loop, 0);
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "start") {
    const ev = makeEvaluator(m.system);
    const kind = m.kind === "E" ? "E" : "B";
    job = { id: m.id, ev, kind, seeds: defaultSeeds(m.system, { kind }), bins: m.bins, done: new Set(), wanted: [m.want ?? 0] };
    setTimeout(loop, 0);
  } else if (m.type === "want" && job && job.id === m.id) {
    if (!job.done.has(m.bin)) job.wanted.unshift(m.bin);
  }
};
