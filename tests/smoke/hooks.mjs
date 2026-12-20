const shim = new URL("./three-shim.mjs", import.meta.url).href;
const addons = new URL("../../vendor/three/addons/", import.meta.url).href;
export async function resolve(spec, ctx, next) {
  if (spec === "three") return { url: shim, shortCircuit: true };
  if (spec.startsWith("three/addons/")) return { url: addons + spec.slice("three/addons/".length), shortCircuit: true };
  return next(spec, ctx);
}
