// Light Speed Tycoon 3D kit: every game object as a small procedural three.js
// model, in the Toy Town palette (src/render/theme.ts).
//
//   const kit = createKit(THREE);
//   const pole = kit.make('fiber-pole');            // a THREE.Group
//   const home = kit.make('cottage', 'Customer');   // in one of its states
//   kit.explode(home, 0.6);                         // slide its parts apart
//
// Units are metres, y is up, and an object's street side faces +z. Each model
// is a Group of named parts (its "3D elements"); a part is one mesh per colour,
// so the game can recolour or hide a part by name. No textures, no text.
// A part flagged `base` is display ground: pass { base: false } to leave it out
// when the object stands on a street or lot that already exists.
//
// Plain scripts: load this file, then shelves/*.js, then call createKit(THREE).
// `THREE` is passed in, so the kit adds no dependency of its own.

(function (root) {
  'use strict';

  const C = {
    grass: '#BFE0A3', lawn: '#D3EABD', soil: '#C99F72', soilDark: '#A97C50', sand: '#E3C79A',
    road: '#EDE3CC', roadEdge: '#D8C9A6', line: '#FFFFFF', walk: '#F7F1E4', curb: '#D9CDB2',
    concrete: '#D5D8D6', concreteDark: '#B5BBBA', plaza: '#EDE7D8',
    wood: '#9A6638', woodDark: '#74492A', plank: '#D9A868',
    steel: '#BCC6CF', steelDark: '#8494A2', ink: '#2B3842', rubber: '#323C45', black: '#3B454E',
    glass: '#BDE1F0', lit: '#FFD15C', cream: '#FCF8EF', creamShade: '#EFE8DA', white: '#FFFFFF',
    grey: '#DDD7CB', greyRoof: '#CFC8BA',
    amber: '#F6B93B', amberDark: '#DD9C1E', coral: '#E8553A', coralDark: '#C4402A',
    slate: '#9FB4C7', slateDark: '#7F98AF', slateLight: '#C9D6E2',
    teal: '#0E7A6D', tealDark: '#0A5C52', tealLight: '#5FCDBF', glow: '#7CF0DF',
    purple: '#8B6CFF', purpleLight: '#C2B3FF', orange: '#F59E0B', orangeDark: '#C97F06',
    red: '#E11D48', yellow: '#FACC15', leaf: '#7CC25E', leafLight: '#9AD67F', leafDark: '#5FA647',
    rock: '#AEB6BC', rockDark: '#8E989F', rival: '#3E6FB5', rivalDark: '#2B518A', rivalLight: '#A9C4EA',
    cloud: '#8C9DB3', cloudDark: '#6C7D95', cloudLight: '#B4C1D1', skin: '#E8B48C', skin2: '#A8704A', skin3: '#7A4B30', denim: '#4B6B8C',
  };
  /** Roof, awning and trim colour per service state: the same grey / amber / coral code the map uses. */
  const SERVICE = {
    'Not passed': { main: C.greyRoof, dark: '#B9B1A1', wall: '#F0ECE3' },
    Passed: { main: C.amber, dark: C.amberDark, wall: C.cream },
    Customer: { main: C.coral, dark: C.coralDark, wall: C.cream },
  };
  const HOME_STATES = ['Not passed', 'Passed', 'Customer'];

  /** Filled by shelves/*.js, which load after this file: [key, (ctx) => define its objects]. */
  const shelves = [];

  function createKit(THREE) {
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const mats = new Map();
    const geos = new Map();

    function mat(color, o = {}) {
      const key = color + JSON.stringify(o);
      if (!mats.has(key)) {
        const m = new THREE.MeshStandardMaterial({ color, roughness: o.rough ?? 0.82, metalness: 0 });
        if (o.glow) { m.emissive = new THREE.Color(color); m.emissiveIntensity = o.glow; }
        if (o.alpha) { m.transparent = true; m.opacity = o.alpha; }
        m.name = color;
        mats.set(key, m);
      }
      return mats.get(key);
    }
    const cached = (key, make) => { if (!geos.has(key)) geos.set(key, make()); return geos.get(key); };

    /** Rounded, bevelled box standing on y = 0: the kit's basic toy block. */
    function boxGeo(w, h, d, r) {
      return cached(`b${w},${h},${d},${r}`, () => {
        const bev = Math.min(0.06, h / 3, w / 5, d / 5);
        const W = w / 2 - bev, D = d / 2 - bev, q = Math.max(0.001, Math.min(r, W * 0.98, D * 0.98));
        const s = new THREE.Shape();
        s.moveTo(-W + q, -D).lineTo(W - q, -D).quadraticCurveTo(W, -D, W, -D + q).lineTo(W, D - q).quadraticCurveTo(W, D, W - q, D);
        s.lineTo(-W + q, D).quadraticCurveTo(-W, D, -W, D - q).lineTo(-W, -D + q).quadraticCurveTo(-W, -D, -W + q, -D);
        const g = new THREE.ExtrudeGeometry(s, { depth: h - 2 * bev, bevelThickness: bev, bevelSize: bev, bevelSegments: 1, curveSegments: r > 0.25 ? 4 : 1 });
        return g.rotateX(-Math.PI / 2).translate(0, bev, 0);
      });
    }

    /** Collects meshes into named parts. All helpers place by the object's bottom centre. */
    class Builder {
      constructor(opts) { this.root = new THREE.Group(); this.at = this.root; this.opts = opts; }
      part(name, ex, fn, base = false) {
        if (base && this.opts.base === false) return;
        const g = new THREE.Group();
        g.name = name;
        g.userData = { ex, base };
        this.root.add(g);
        const was = this.at; this.at = g; fn(); this.at = was;
      }
      /** A turned or moved sub-assembly inside the current part. */
      sub(x, y, z, rot, fn) {
        const g = new THREE.Group();
        g.position.set(x, y, z);
        if (rot) g.rotation.set(rot[0] ?? 0, rot[1] ?? 0, rot[2] ?? 0);
        this.at.add(g);
        const was = this.at; this.at = g; fn(); this.at = was;
        return g;
      }
      add(geo, color, x = 0, y = 0, z = 0, o) {
        const m = new THREE.Mesh(geo, mat(color, o));
        m.position.set(x, y, z);
        this.at.add(m);
        return m;
      }
      box(w, h, d, color, x, y, z, r = 0.08, o) { return this.add(boxGeo(w, h, d, r), color, x, y, z, o); }
      cyl(rt, rb, h, color, x, y, z, seg = 14, o) {
        return this.add(cached(`c${rt},${rb},${h},${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg).translate(0, h / 2, 0)), color, x, y, z, o);
      }
      ball(r, color, x, y, z, sx = 1, sy = 1, sz = 1, detail = 2, o) {
        const m = this.add(cached(`s${r},${detail}`, () => smooth(new THREE.IcosahedronGeometry(r, detail))), color, x, y, z, o);
        m.scale.set(sx, sy, sz);
        return m;
      }
      dome(r, color, x, y, z, seg = 16) { return this.add(cached(`o${r},${seg}`, () => new THREE.SphereGeometry(r, seg, 7, 0, Math.PI * 2, 0, Math.PI / 2)), color, x, y, z); }
      stone(r, color, x, y, z, sx = 1, sy = 1, sz = 1, turn = 0) {
        const m = this.add(cached(`d${r}`, () => new THREE.DodecahedronGeometry(r, 0)), color, x, y, z);
        m.scale.set(sx, sy, sz); m.rotation.set(turn * 0.7, turn, turn * 0.4);
        return m;
      }
      ring(r, t, color, x, y, z, rot = [0, 0, 0], arc = Math.PI * 2, o) {
        const m = this.add(cached(`t${r},${t},${arc}`, () => new THREE.TorusGeometry(r, t, 6, Math.max(8, Math.round(22 * arc / 6.28)), arc)), color, x, y, z, o);
        m.rotation.set(...rot);
        return m;
      }
      rod(a, b, r, color, seg = 7, o) {
        const p = V(...a), q = V(...b), len = p.distanceTo(q);
        const m = this.add(new THREE.CylinderGeometry(r, r, len, seg), color, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, o);
        m.quaternion.setFromUnitVectors(V(0, 1, 0), q.sub(p).normalize());
        return m;
      }
      wire(pts, r, color, seg = 24, o) {
        const c = new THREE.CatmullRomCurve3(pts.map((p) => V(...p)));
        return this.add(new THREE.TubeGeometry(c, seg, r, 6, false), color, 0, 0, 0, o);
      }
      /** A wire hanging between two points. */
      sag(a, b, drop, r, color, o) { return this.wire(sagPoints(a, b, drop), r, color, 18, o); }
      /** A side silhouette (x, y points) pushed out along z: vehicles, gables, bolts. */
      prof(pts, width, color, x = 0, y = 0, z = 0, bev = 0.08, o) {
        const s = new THREE.Shape(pts.map(([px, py]) => new THREE.Vector2(px, py)));
        const g = new THREE.ExtrudeGeometry(s, { depth: width - 2 * bev, bevelEnabled: bev > 0, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: 1 });
        return this.add(g.translate(0, 0, -width / 2 + bev), color, x, y, z, o);
      }
      /** Gable roof over a w x d box: two slabs, the gable ends and a ridge. Ridge runs along x. */
      gable(w, d, h, color, wall, x, y, z, over = 0.45, ridge = null) {
        const a = Math.atan2(h, d / 2), run = d / 2 + over, len = run / Math.cos(a), t = 0.24;
        this.sub(x, y, z, null, () => {
          const end = this.prof([[-d / 2 + 0.05, 0], [d / 2 - 0.05, 0], [0, h - 0.04]], w - 0.1, wall, 0, 0, 0, 0);
          end.rotation.y = Math.PI / 2;
          for (const s of [1, -1]) {
            const m = this.box(w + 2 * over, t, len, color, 0, h - (run / 2) * Math.tan(a), (s * run) / 2, 0.05);
            m.rotation.x = s * a;
          }
          if (ridge) this.box(w + 2 * over + 0.06, 0.2, 0.42, ridge, 0, h + t * 0.72, 0, 0.05);
        });
      }
      /** Hip roof over a w x d box (w >= d). */
      hip(w, d, h, color, x, y, z, over = 0.5) {
        const W = w / 2 + over, D = d / 2 + over, R = Math.max(0, W - D), t = 0.22;
        this.box(2 * W, t, 2 * D, color, x, y, z, 0.05);
        const p = [[-W, 0, D], [W, 0, D], [W, 0, -D], [-W, 0, -D], [-R, h, 0], [R, h, 0]];
        const f = [0, 1, 5, 0, 5, 4, 1, 2, 5, 2, 3, 4, 2, 4, 5, 3, 0, 4];
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(f.flatMap((i) => p[i]), 3));
        g.computeVertexNormals();
        this.add(g, color, x, y + t, z);
      }
      /** A framed window or door on the street side ('z') or the right side ('x'). */
      pane(w, h, x, y, z, face = 'z', glass = C.glass, frame = C.white, o) {
        const [bw, bd] = face === 'z' ? [w, 0.12] : [0.12, w];
        this.box(bw + (face === 'z' ? 0.2 : 0), h + 0.2, bd + (face === 'z' ? 0 : 0.2), frame, x, y - 0.1, z, 0.03);
        this.box(bw + (face === 'x' ? 0.06 : 0), h, bd + (face === 'z' ? 0.06 : 0), glass, x, y, z, 0.03, o);
      }
      wheel(x, z, r = 0.48, w = 0.34, hub = C.creamShade) {
        this.sub(x, r, z, [Math.PI / 2, 0, 0], () => {
          this.cyl(r, r, w, C.rubber, 0, -w / 2, 0, 16);
          this.cyl(r * 0.52, r * 0.52, w + 0.08, hub, 0, -w / 2 - 0.04, 0, 10);
        });
      }
      wheels(xs, half, r, w, hub) { for (const x of xs) for (const s of [1, -1]) this.wheel(x, s * half, r, w, hub); }
      /** A round of grass to stand on. */
      turf(r = 2.2, color = C.grass) { this.part('Ground', [0, -0.5, 0], () => this.cyl(r, r, 0.22, color, 0, -0.22, 0, 28), true); }
    }

    function smooth(g) {
      const p = g.attributes.position, n = new Float32Array(p.count * 3), v = V(0, 0, 0);
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).normalize(); n.set([v.x, v.y, v.z], i * 3); }
      g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
      return g;
    }
    function sagPoints(a, b, drop, n = 8) {
      return Array.from({ length: n + 1 }, (_, i) => {
        const t = i / n;
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - 4 * drop * t * (1 - t), a[2] + (b[2] - a[2]) * t];
      });
    }

    /** Merge each part to one mesh per material, so a model costs few draw calls. */
    function bake(group) {
      group.updateMatrixWorld(true);
      for (const part of [...group.children]) {
        const by = new Map(), inv = part.matrixWorld.clone().invert();
        part.traverse((o) => { if (o.isMesh) (by.get(o.material) ?? by.set(o.material, []).get(o.material)).push(o); });
        const out = [];
        for (const [material, meshes] of by) {
          const pos = [], nor = [];
          for (const m of meshes) {
            const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(inv.clone().multiply(m.matrixWorld));
            pos.push(g.attributes.position.array); nor.push(g.attributes.normal.array);
          }
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(join(pos), 3));
          g.setAttribute('normal', new THREE.BufferAttribute(join(nor), 3));
          const mesh = new THREE.Mesh(g, material);
          mesh.castShadow = mesh.receiveShadow = true;
          out.push(mesh);
        }
        part.clear();
        if (out.length) part.add(...out); else group.remove(part);
      }
      return group;
    }
    function join(list) {
      const out = new Float32Array(list.reduce((n, a) => n + a.length, 0));
      let at = 0;
      for (const a of list) { out.set(a, at); at += a.length; }
      return out;
    }

    // -----------------------------------------------------------------------
    // Shared pieces
    // -----------------------------------------------------------------------

    const POLE_H = 10.4, FIBER_Y = 6.7, POWER_Y = 9.75, ARM_Z = 1.05;

    function poleShaft(b, h = POLE_H) {
      b.part('Pole', [0, 0, 0], () => {
        b.cyl(0.21, 0.33, h, C.wood, 0, 0, 0, 12);
        b.cyl(0.25, 0.25, 0.1, C.woodDark, 0, h, 0, 12);
        b.box(0.06, 0.42, 0.3, C.steel, 0.3, 1.75, 0, 0.02);
      });
    }
    function powerTop(b, wires = 4.2) {
      b.part('Crossarm', [0, 1.5, 0], () => {
        b.box(0.2, 0.24, 2.6, C.woodDark, 0, POWER_Y - 0.4, 0, 0.04);
        b.rod([0.04, POWER_Y - 1.25, 0], [0.04, POWER_Y - 0.35, 0.85], 0.045, C.steelDark);
        b.rod([0.04, POWER_Y - 1.25, 0], [0.04, POWER_Y - 0.35, -0.85], 0.045, C.steelDark);
      });
      b.part('Insulators', [0, 2.5, 0], () => {
        for (const z of [-ARM_Z, 0.42, ARM_Z]) { b.cyl(0.09, 0.13, 0.3, C.slateDark, 0, POWER_Y - 0.17, z, 8); b.cyl(0.13, 0.13, 0.07, C.slateLight, 0, POWER_Y - 0.02, z, 8); }
      });
      if (wires) b.part('Power lines', [0, 3.6, 0], () => {
        for (const z of [-ARM_Z, 0.42, ARM_Z]) for (const s of [1, -1]) b.wire([[0, POWER_Y + 0.15, z], [s * wires * 0.5, POWER_Y - 0.02, z], [s * wires, POWER_Y - 0.12, z]], 0.035, C.ink, 6);
      });
    }
    function clampAt(b, y = FIBER_Y) {
      b.cyl(0.4, 0.4, 0.72, C.purple, 0, y - 0.36, 0, 16);
      b.cyl(0.43, 0.43, 0.12, C.white, 0, y + 0.36, 0, 16);
      b.cyl(0.43, 0.43, 0.12, C.white, 0, y - 0.48, 0, 16);
      b.box(0.26, 0.22, 0.42, C.steel, 0, y - 0.1, 0.5, 0.03);
    }
    const strand = (b, x0, x1, y0, y1, drop, color = C.purple, z = 0.62, r = 0.085) => b.sag([x0, y0, z], [x1, y1, z], drop, r, color);

    /** A flat slab with a rectangular hole in it. */
    function holed(b, W, D, h, hw, hd, hz, color, y) {
      const s = new THREE.Shape([[-W / 2, -D / 2], [W / 2, -D / 2], [W / 2, D / 2], [-W / 2, D / 2]].map(([x, z]) => new THREE.Vector2(x, z)));
      s.holes.push(new THREE.Path([[-hw / 2, -hz - hd / 2], [-hw / 2, -hz + hd / 2], [hw / 2, -hz + hd / 2], [hw / 2, -hz - hd / 2]].map(([x, z]) => new THREE.Vector2(x, z))));
      return b.add(new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2), color, 0, y, 0);
    }
    /** Ground block with a pit (or, when hw is the full width, a trench) dug into its top. */
    function dugGround(b, W, D, H, hw, hd, depth, top = C.grass, hz = 0) {
      b.part('Ground, cut away', [0, -0.6, 0], () => {
        for (const [color, y, h] of [[top, -0.28, 0.28], [C.soil, -depth, depth - 0.28]]) {
          if (hw < W - 0.01) { holed(b, W, D, h, hw, hd, hz, color, y); continue; }
          const back = D / 2 + hz - hd / 2, front = D / 2 - hz - hd / 2;
          b.box(W, h, back, color, 0, y, -D / 2 + back / 2, 0.03);
          b.box(W, h, front, color, 0, y, D / 2 - front / 2, 0.03);
        }
        b.box(W, H - depth, D, C.soilDark, 0, -H, 0, 0.03);
      });
    }
    /** Solid ground block with one long face to read as a section. */
    function groundBlock(b, W, D, H, top, topH = 0.28, z = 0) {
      b.part('Ground, cut away', [0, -0.6, 0], () => {
        b.box(W, topH, D, top, 0, -topH, z, 0.04);
        b.box(W, H * 0.55, D, C.soil, 0, -topH - H * 0.55, z, 0.04);
        b.box(W, H * 0.45, D, C.soilDark, 0, -topH - H, z, 0.04);
      });
    }

    function person(b, x, z, o = {}) {
      const y = o.y ?? 0, vest = o.vest ?? C.orange, skin = o.skin ?? C.skin;
      b.sub(x, y, z, [0, o.turn ?? 0, 0], () => {
        for (const s of [1, -1]) { b.cyl(0.13, 0.12, 0.78, o.legs ?? C.denim, s * 0.15, 0.08, 0, 8); b.box(0.22, 0.12, 0.36, C.ink, s * 0.15, 0, 0.05, 0.05); }
        b.cyl(0.24, 0.31, 0.72, vest, 0, 0.8, 0, 12);
        b.cyl(0.318, 0.325, 0.08, C.white, 0, 0.98, 0, 12);
        b.ball(0.25, vest, 0, 1.5, 0, 1, 0.55, 1, 1);
        const arm = o.arms ?? [[0.42, 0.95, 0.22], [-0.42, 0.95, 0.1]];
        b.rod([0.24, 1.42, 0], arm[0], 0.085, vest); b.rod([-0.24, 1.42, 0], arm[1], 0.085, vest);
        b.ball(0.1, skin, ...arm[0], 1, 1, 1, 1); b.ball(0.1, skin, ...arm[1], 1, 1, 1, 1);
        b.ball(0.24, skin, 0, 1.82, 0, 1, 1.05, 1, 1);
        const hat = o.hat ?? C.yellow;
        b.sub(0, 1.9, 0, null, () => {
          b.dome(0.29, hat, 0, 0, 0, 14);
          b.cyl(0.36, 0.36, 0.045, hat, 0, -0.01, 0.05, 14);
        });
      });
    }
    function cone(b, x, z, s = 1) {
      b.box(0.55 * s, 0.07 * s, 0.55 * s, C.orangeDark, x, 0, z, 0.06);
      b.cyl(0.05 * s, 0.21 * s, 0.75 * s, C.orange, x, 0.06 * s, z, 12);
      b.cyl(0.118 * s, 0.158 * s, 0.19 * s, C.white, x, 0.33 * s, z, 12);
    }
    const BOLT = [[0.1, 1], [-0.42, 0.42], [-0.06, 0.42], [-0.22, 0], [0.38, 0.6], [0.02, 0.6], [0.3, 1]];
    const boltPts = (s) => BOLT.map(([x, y]) => [x * s, y * s]);

    // -----------------------------------------------------------------------
    // The kit, in shelves. `tells` is what the object tells the player.
    // -----------------------------------------------------------------------

    const items = [];
    let shelf = '';
    const def = (id, name, tells, states, build, extra = {}) => items.push({ id, name, tells, states: states ?? ['Standard'], build, shelf, ...extra });

    const ctx = { THREE, def, C, SERVICE, HOME_STATES, POLE_H, FIBER_Y, poleShaft, powerTop, clampAt, strand, dugGround, groundBlock, sagPoints, person, cone, boltPts };
    for (const [key, fill] of shelves) { shelf = key; fill(ctx); }

    const byId = new Map(items.map((i) => [i.id, i]));

    /** Build one object as a Group of baked, named parts. */
    function make(id, state, opts = {}) {
      const item = byId.get(id);
      if (!item) throw new Error(`No such object in the kit: ${id}`);
      const b = new Builder(opts);
      item.build(b, state ?? item.states[item.show ?? 0]);
      b.root.name = id;
      return bake(b.root);
    }
    /** Slide the parts apart: t = 0 assembled, 1 fully apart. */
    function explode(group, t) {
      for (const p of group.children) p.position.set(...(p.userData.ex ?? [0, 0, 0]).map((v) => v * t));
    }
    const triangles = (group) => { let n = 0; group.traverse((o) => { if (o.isMesh) n += o.geometry.attributes.position.count / 3; }); return n; };

    return { items, make, explode, triangles, colors: C, Builder, bake, FIBER_Y, sagPoints };
  }

  createKit.shelf = (key, fill) => shelves.push([key, fill]);
  root.createKit = createKit;
})(globalThis);
