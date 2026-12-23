// Many copies of a few models in a few draw calls. A layer refills the pool
// with what should show (begin, add for each copy, end); the pool keeps one
// instanced mesh per model and grows it as needed.

import * as THREE from 'three';

interface Slot {
  mesh: THREE.InstancedMesh;
  used: number;
}

const PLAIN = [1, 1, 1] as const;

export class InstancePool {
  readonly group = new THREE.Group();
  private readonly slots = new Map<string, Slot>();

  constructor(
    private readonly geometryOf: (key: string) => THREE.BufferGeometry,
    private readonly material: THREE.Material,
    private readonly shadows: { cast: boolean; receive: boolean } = { cast: true, receive: true },
    /** Whether copies carry their own tint. */
    private readonly tinted = false,
  ) {}

  begin(): void {
    for (const slot of this.slots.values()) slot.used = 0;
  }

  /** Show one more copy of `key` at a 4x4 matrix (16 numbers, column major), its colours multiplied by `tint`. */
  add(key: string, matrix: ArrayLike<number>, tint: readonly [number, number, number] = PLAIN): void {
    let slot = this.slots.get(key);
    if (!slot || slot.used >= slot.mesh.instanceMatrix.count) slot = this.grow(key, slot);
    slot.mesh.instanceMatrix.array.set(matrix, slot.used * 16);
    if (this.tinted) slot.mesh.instanceColor?.array.set(tint, slot.used * 3);
    slot.used++;
  }

  end(): void {
    for (const { mesh, used } of this.slots.values()) {
      mesh.count = used;
      mesh.visible = used > 0;
      if (used === 0) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Copies shown of each model (a test read-out). */
  counts(): Record<string, number> {
    return Object.fromEntries([...this.slots].filter(([, s]) => s.used > 0).map(([key, s]) => [key, s.used]));
  }

  private grow(key: string, old: Slot | undefined): Slot {
    const size = old ? old.mesh.instanceMatrix.count * 2 : 32;
    const mesh = new THREE.InstancedMesh(this.geometryOf(key), this.material, size);
    mesh.frustumCulled = false;
    if (this.tinted) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(size * 3).fill(1), 3);
    mesh.castShadow = this.shadows.cast;
    mesh.receiveShadow = this.shadows.receive;
    mesh.name = key;
    if (old) {
      mesh.instanceMatrix.array.set(old.mesh.instanceMatrix.array);
      if (old.mesh.instanceColor) mesh.instanceColor?.array.set(old.mesh.instanceColor.array);
      this.group.remove(old.mesh);
      old.mesh.dispose();
    }
    this.group.add(mesh);
    const slot = { mesh, used: old?.used ?? 0 };
    this.slots.set(key, slot);
    return slot;
  }
}

/** A placement matrix: turned about the vertical by `turn`, scaled, at ground (x, y) and height `h`. */
export function placement(x: number, y: number, turn: number, scale: number, h = 0, scaleUp = scale): Float32Array {
  const c = Math.cos(turn) * scale;
  const s = Math.sin(turn) * scale;
  return new Float32Array([c, 0, -s, 0, 0, scaleUp, 0, 0, s, 0, c, 0, x, h, y, 1]);
}
