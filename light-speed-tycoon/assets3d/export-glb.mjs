// Write the kit as .glb files, one per object and state.
//
//   npm i --no-save three@0.160.0
//   node assets3d/export-glb.mjs [out folder] [object id ...]
//
// Named parts stay separate nodes in each file, so a tool or the game can
// recolour, hide or animate one part.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import './kit.js';
for (const shelf of ['poles', 'ground', 'network', 'buildings', 'crews', 'street']) await import(`./shelves/${shelf}.js`);

// GLTFExporter reads its own Blobs through FileReader, which Node lacks.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) { this.result = await blob.arrayBuffer(); this.onloadend?.(); }
};

const [out = 'assets3d/glb', ...only] = process.argv.slice(2);
const kit = globalThis.createKit(THREE);
await mkdir(out, { recursive: true });
let files = 0, bytes = 0;
for (const item of kit.items) {
  if (only.length && !only.includes(item.id)) continue;
  for (const state of item.states) {
    const model = kit.make(item.id, state);
    model.traverse((o) => { if (o.isMesh) o.geometry = mergeVertices(o.geometry); });
    const data = Buffer.from(await new GLTFExporter().parseAsync(model, { binary: true }));
    const suffix = item.states.length > 1 ? `.${state.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : '';
    await writeFile(join(out, `${item.id}${suffix}.glb`), data);
    files++; bytes += data.length;
  }
}
console.log(`${files} files, ${Math.round(bytes / 1024)} KB, in ${out}`);
