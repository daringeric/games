// The map's few materials, shared by every layer: lit toys, flat ink laid
// over the ground, and cable whose thickness follows the zoom.

import * as THREE from 'three';

/** Lit, vertex-coloured: ground, buildings, trees, trucks. */
export const solid = new THREE.MeshLambertMaterial({ vertexColors: true });

/** Unlit ink on the ground (overlays, highlights): colours show exactly as the theme has them; buildings stand in front of it. */
export const ink = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });

/** Unlit ink that shows through buildings (rings and marks that must never hide). */
export const inkOnTop = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, depthTest: false });

/** A cable material and the knob for its radius, world px. */
export interface CableMaterial {
  material: THREE.Material;
  radius: { value: number };
}

/**
 * Cable as geometry on its centre line, pushed out sideways by the `side`
 * attribute times a radius the camera sets, so a line stays readable from
 * above the town and true to size up close without being rebuilt. A vertex
 * whose alpha is 0 is not drawn (a span that is down).
 */
export function cableMaterial(lit = true): CableMaterial {
  const radius = { value: 1 };
  const params = { vertexColors: true, alphaTest: 0.5 };
  const material = lit ? new THREE.MeshLambertMaterial(params) : new THREE.MeshBasicMaterial(params);
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uRadius'] = radius;
    shader.vertexShader = `uniform float uRadius;\nattribute vec3 side;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      // Cable along the ground rests on it however thick it is drawn, not half sunk.
      '#include <begin_vertex>\n\ttransformed.y += uRadius * length(side) * step(transformed.y, 3.0);\n\ttransformed += side * uRadius;',
    );
  };
  return { material, radius };
}
