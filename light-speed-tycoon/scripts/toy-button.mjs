// Photograph a model of the 3D kit (assets3d/) as one of the top bar's toy
// buttons: matte, lit from the upper left like the rest of the set, on clear.
//
//   node scripts/toy-button.mjs <model id> <state or -> <out.png> [turn in degrees] [part to leave out ...]
//
// The CO's button (src/assets/buttons/co.webp) is the central office itself:
//   node scripts/toy-button.mjs central-office - co.png -34 "Backup generator" "Cooling units"
// The Towns button (src/assets/buttons/town.webp) is a few buildings, each with
// where it stands as <id>@<x>,<z>,<turn>, joined by "+":
//   node scripts/toy-button.mjs "mid-rise@6,-5+cottage@-6,1+cottage@5,8" - town.png -28
// The crews' button (src/assets/buttons/truck.webp) is a repair truck:
//   node scripts/toy-button.mjs repair-truck - truck.png -38
// cropped to what is drawn and fitted into a 144 x 144 WebP. Needs Playwright's Chromium (or CHROMIUM=/path/to/chromium).
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'vite';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const [id = 'central-office', state = '-', out = 'toy.png', turn = '-24', ...without] = process.argv.slice(2);
const root = new URL('..', import.meta.url).pathname;
const dir = await mkdtemp(join(root, 'node_modules/.toy-'));
const shelves = ['poles', 'ground', 'network', 'buildings', 'crews', 'street'];
await writeFile(
  join(dir, 'entry.js'),
  `import * as THREE from 'three';
import '${root}assets3d/kit.js';
${shelves.map((s) => `import '${root}assets3d/shelves/${s}.js';`).join('\n')}
window.shoot = (id, state, turn, without) => {
  const SIZE = 1024;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  const kit = globalThis.createKit(THREE);
  const model = new THREE.Group();
  for (const one of id.split('+')) {
    const [name, at = '0,0,0'] = one.split('@');
    const [x = 0, z = 0, own = 0] = at.split(',').map(Number);
    const part = kit.make(name, state === '-' ? undefined : state, { base: false });
    part.position.x += x;
    part.position.z += z;
    part.rotation.y += (own * Math.PI) / 180;
    model.add(part);
  }
  for (const name of without) model.getObjectByName(name)?.removeFromParent();
  model.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; const c = o.material.color; o.material = new THREE.MeshStandardMaterial({ color: c, roughness: 0.62, metalness: 0 }); } });
  model.rotation.y = (turn * Math.PI) / 180;
  scene.add(model);
  const box = new THREE.Box3().setFromObject(model);
  const mid = box.getCenter(new THREE.Vector3());
  const r = box.getSize(new THREE.Vector3()).length() / 2;
  scene.add(new THREE.HemisphereLight('#ffffff', '#d9c8a8', 1.9));
  const sun = new THREE.DirectionalLight('#fff2dc', 2.6);
  sun.position.copy(mid).add(new THREE.Vector3(-1.1, 1.6, 1.5).multiplyScalar(r * 2));
  sun.target.position.copy(mid);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 6;
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.1, far: r * 8 });
  scene.add(sun, sun.target);
  const cam = new THREE.PerspectiveCamera(20, 1, 0.1, r * 40);
  cam.position.copy(mid).add(new THREE.Vector3(0, 0.42, 1).normalize().multiplyScalar(r * 6.2));
  cam.lookAt(mid);
  renderer.render(scene, cam);
  return renderer.domElement.toDataURL('image/png');
};
`,
);
try {
  const { output } = [await build({ root: dir, configFile: false, logLevel: 'error', build: { write: false, lib: { entry: join(dir, 'entry.js'), formats: ['iife'], name: 'toy' } } })].flat()[0];
  const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e.message));
  await page.addScriptTag({ content: output[0].code });
  const url = await page.evaluate(([i, s, t, w]) => window.shoot(i, s, Number(t), w), [id, state, turn, without]);
  await writeFile(out, Buffer.from(url.split(',')[1], 'base64'));
  await browser.close();
} finally {
  await rm(dir, { recursive: true, force: true });
}
