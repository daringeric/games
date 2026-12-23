# Toy Town 3D kit

Every game object as a small 3D model, in the same palette as the map (`src/render/theme.ts`). The game's map is built from them: `src/render/kit.ts` loads the shelves and melts each model into one mesh.

- `kit.js`: the modelling helpers and `createKit(THREE)`.
- `shelves/*.js`: the objects, grouped: poles, ground, network, buildings, crews, street (which also holds events).
- `export-glb.mjs`: writes the models as `.glb` files.

The models are code, not files: no textures, no text, a few hundred to about 9,000 triangles each.

```js
// load kit.js, then every shelf, as plain scripts (or import them for their side effect)
const kit = createKit(THREE);          // works with three 0.160 (viewer) to 0.188 (game)
const pole = kit.make('fiber-pole');   // a THREE.Group
const home = kit.make('cottage', 'Customer', { base: false });
kit.items;                             // id, name, what it tells the player, states, shelf
```

- Units are metres, y is up, and an object's street side faces +z. Vehicles drive toward +x.
- A model is a Group of named parts, one mesh per colour. Find a part with `getObjectByName('Roof')`.
- `{ base: false }` leaves out display ground, for placing an object on a street that already exists.
- Homes, apartments and shops use the map's colours for their state: grey not passed, amber passed, coral customer.
- Purple is overhead cable, teal is underground, amber is being built, red is down.

To add an object, call `def(id, name, tells, states, build)` in a shelf. Inside `build`, wrap each piece in `b.part(name, [x, y, z], () => { ... })`; the offset is how far that part slides when the model is taken apart.
