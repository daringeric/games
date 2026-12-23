// The Toy Town 3D kit (assets3d/), loaded into the game with types. The kit
// is plain scripts that hang createKit on globalThis, so the same files also
// serve the asset page and the glTF export; the imports below run them in order.
//
// kit.make returns a Group of named parts in metres, y up, street side +z,
// vehicles driving +x. The map wants one mesh per object instead, so
// kitGeometry merges a model into a single geometry with its colours baked
// into the vertices: any number of copies then draw in one call.

import * as THREE from 'three';
import '../../assets3d/kit.js';
import '../../assets3d/shelves/poles.js';
import '../../assets3d/shelves/ground.js';
import '../../assets3d/shelves/network.js';
import '../../assets3d/shelves/buildings.js';
import '../../assets3d/shelves/crews.js';
import '../../assets3d/shelves/street.js';

interface Kit {
  make(id: string, state?: string, opts?: { base?: boolean }): THREE.Group;
  /** Height of the fiber on a pole, metres. */
  FIBER_Y: number;
}

declare global {
  var createKit: ((three: typeof THREE) => Kit) | undefined;
}

let kit: Kit | null = null;

function theKit(): Kit {
  if (!kit) {
    if (!globalThis.createKit) throw new Error('The 3D kit did not load');
    kit = globalThis.createKit(THREE);
  }
  return kit;
}

export interface KitPick {
  /** Only these parts, by name. */
  only?: readonly string[];
  /** Everything but these parts. */
  without?: readonly string[];
  /** Move the model so this point (metres) becomes its origin. */
  origin?: readonly [number, number, number];
}

const cache = new Map<string, THREE.BufferGeometry>();

/** One kit model (without its display ground) as a single vertex-coloured geometry, in metres. */
export function kitGeometry(id: string, state?: string, pick: KitPick = {}): THREE.BufferGeometry {
  const key = JSON.stringify([id, state ?? '', pick]);
  const cached = cache.get(key);
  if (cached) return cached;
  const group = theKit().make(id, state, { base: false });
  for (const part of [...group.children]) {
    if ((pick.only && !pick.only.includes(part.name)) || pick.without?.includes(part.name)) group.remove(part);
  }
  group.updateMatrixWorld(true);
  const chunks: { pos: ArrayLike<number>; nor: ArrayLike<number>; color: THREE.Color }[] = [];
  let count = 0;
  const [ox, oy, oz] = pick.origin ?? [0, 0, 0];
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const geometry = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld).translate(-ox, -oy, -oz);
    const pos = geometry.getAttribute('position');
    const nor = geometry.getAttribute('normal');
    if (!pos || !nor) return;
    chunks.push({ pos: pos.array, nor: nor.array, color: (o.material as THREE.MeshStandardMaterial).color });
    count += pos.count;
  });
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  let at = 0;
  for (const c of chunks) {
    position.set(c.pos, at);
    normal.set(c.nor, at);
    for (let i = 0; i < c.pos.length; i += 3) color.set([c.color.r, c.color.g, c.color.b], at + i);
    at += c.pos.length;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  cache.set(key, geometry);
  return geometry;
}
