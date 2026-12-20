// Real three.js, except a renderer that needs no GPU (for the DOM smoke test).
export * from "../../vendor/three/three.module.min.js";
export class WebGLRenderer {
  constructor({ canvas }) { this.domElement = canvas; this.renders = 0; globalThis.__renders = 0; }
  setPixelRatio() {}
  setSize() {}
  render(scene, camera) { scene.updateMatrixWorld(); camera.updateMatrixWorld(); globalThis.__renders++; }
}
