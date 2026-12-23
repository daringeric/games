// Streets, scenery and events: where everything stands, and what happens there.
createKit.shelf('street', ({ def, C, POLE_H }) => {
  /** A street running along x: road, curbs, planting strips, sidewalks. The strips are where poles belong. */
  const street = (b, L, road, o = {}) => {
    const half = road / 2;
    b.part('Road', [0, 0.8, 0], () => { b.box(L, 0.26, road, C.road, 0, -0.26, 0, 0.03); const n = Math.round(L / 3.2); for (let k = 0; k < n; k++) for (const z of o.main ? [-0.14, 0.14] : [0]) b.box(o.main ? L / n : 1.5, 0.02, 0.13, o.main ? C.amber : C.white, -L / 2 + (k + 0.5) * (L / n), 0, z, 0.01); if (o.main) for (const z of [-half / 2, half / 2]) for (let k = 0; k < n; k++) b.box(1.5, 0.02, 0.13, C.white, -L / 2 + (k + 0.5) * (L / n), 0, z, 0.01); });
    b.part('Curbs', [0, 1.9, 0], () => { for (const s of [1, -1]) b.box(L, 0.42, 0.26, C.curb, 0, -0.28, s * (half + 0.13), 0.04); });
    b.part('Planting strips', [0, 0.4, 0], () => { for (const s of [1, -1]) b.box(L, 0.36, 1.7, C.grass, 0, -0.28, s * (half + 1.11), 0.05); });
    b.part('Sidewalks', [0, -0.8, 0], () => { for (const s of [1, -1]) { b.box(L, 0.36, 1.6, C.walk, 0, -0.26, s * (half + 2.76), 0.05); for (let k = 1; k < L / 1.6; k++) b.box(0.05, 0.02, 1.56, C.curb, -L / 2 + k * 1.6, 0.095, s * (half + 2.76), 0.005); } });
    b.part('Pole spots', [0, 2.4, 0], () => { for (const x of o.spots ?? [-4, 4]) { b.cyl(0.46, 0.46, 0.1, C.purpleLight, x, 0.07, half + 1.1, 18); b.cyl(0.29, 0.29, 0.13, C.purple, x, 0.07, half + 1.1, 18); } });
  };

  def('local-street', 'Neighborhood street', 'A curb, a grass strip and a sidewalk. Poles get their own spot in the strip, so cable leaves the middle of the road for good.', null, (b) => street(b, 14, 6), { first: true });
  def('main-street', 'Main street', 'Four lanes. Wide enough that a crossing overhead or a bore underneath looks like a real decision.', null, (b) => street(b, 14, 10.4, { main: true }));

  def('intersection', 'Intersection', 'Corners are where cabinets stand and routes turn, so each corner has room for one.', null, (b) => {
    const L = 17, h = 3, c = L / 2 - h;
    b.part('Road', [0, 0.8, 0], () => { b.box(L, 0.26, 6, C.road, 0, -0.26, 0, 0.03); for (const s of [1, -1]) b.box(6, 0.26, c, C.road, 0, -0.26, s * (h + c / 2), 0.03); });
    b.part('Crosswalks', [0, 1.9, 0], () => { for (const s of [1, -1]) for (let k = -2; k <= 2; k++) { b.box(0.52, 0.02, 1.4, C.white, k * 1.06, 0, s * 4.1, 0.01); b.box(1.4, 0.02, 0.52, C.white, s * 4.1, 0, k * 1.06, 0.01); } });
    b.part('Corners', [0, -0.4, 0], () => { for (const sx of [1, -1]) for (const sz of [1, -1]) { const x = sx * (h + c / 2), z = sz * (h + c / 2); b.box(c, 0.38, c, C.curb, x, -0.28, z, 1); b.box(c - 0.5, 0.42, c - 0.5, C.walk, x + sx * 0.25, -0.28, z + sz * 0.25, 0.9); b.box(c - 2.4, 0.46, c - 2.4, C.grass, x + sx * 1.2, -0.28, z + sz * 1.2, 0.4); } });
    b.part('Cabinet spot', [0, 1.6, 0], () => { b.box(2.7, 0.1, 1.9, C.tealLight, 5.4, 0.18, 5.4, 0.2); b.box(2.2, 0.12, 1.4, C.concrete, 5.4, 0.19, 5.4, 0.12); });
    b.part('Stop signs', [0, 2.4, 0], () => { for (const [x, z] of [[3.7, -3.9], [-3.7, 3.9]]) { b.cyl(0.06, 0.06, 2.6, C.steel, x, 0.1, z, 8); const m = b.cyl(0.52, 0.52, 0.09, C.red, x, 0, z, 8); m.rotation.set(Math.PI / 2, Math.PI / 8, 0); m.position.set(x, 2.55, z + 0.05); const r = b.cyl(0.6, 0.6, 0.07, C.white, x, 0, z, 8); r.rotation.copy(m.rotation); r.position.set(x, 2.55, z + 0.03); } });
  });

  def('cul-de-sac', 'Cul-de-sac', 'The dead end. The last pole on the line, and usually the priciest homes to reach.', null, (b) => {
    b.part('Sidewalk ring', [0, -0.7, 0], () => { b.cyl(8.6, 8.6, 0.3, C.walk, 0, -0.24, 0, 44); b.box(6.4, 0.3, 9.4, C.walk, 0, -0.24, 7, 0.05); });
    b.part('Curb', [0, 0.4, 0], () => { b.cyl(6.9, 6.9, 0.34, C.curb, 0, -0.24, 0, 44); });
    b.part('Road', [0, 1.3, 0], () => { b.cyl(6.6, 6.6, 0.36, C.road, 0, -0.24, 0, 44); b.box(5, 0.38, 10, C.road, 0, -0.24, 6.7, 0.05); });
    b.part('Island', [0, 2.6, 0], () => { b.cyl(2.3, 2.3, 0.3, C.curb, 0, 0.1, 0, 28); b.cyl(2.05, 2.05, 0.34, C.grass, 0, 0.1, 0, 28); });
    b.part('Tree', [0, 4, 0], () => { b.cyl(0.16, 0.24, 1.7, C.woodDark, 0, 0.4, 0, 10); b.ball(1.35, C.leaf, 0, 2.9, 0, 1, 0.95, 1, 2); b.ball(0.8, C.leafLight, 0.5, 3.4, 0.55, 1, 0.9, 1, 1); });
  });

  def('trees', 'Trees', 'Shade, and trouble: heavy branches over a line mean more storm damage. Bury the cable there.', ['Street tree', 'Overhanging', 'Pine'], (b, st) => {
    b.turf(st === 'Overhanging' ? 3.6 : 2.3);
    if (st === 'Pine') { b.part('Trunk', [0, 0, 0], () => b.cyl(0.18, 0.26, 1.4, C.woodDark, 0, 0, 0, 10)); for (let k = 0; k < 3; k++) b.part(['Low boughs', 'Middle boughs', 'Top'][k], [0, 1 + k, 0], () => b.cyl(0.05, 1.75 - k * 0.42, 2.3 - k * 0.2, k % 2 ? C.leaf : C.leafDark, 0, 1.1 + k * 1.35, 0, 12)); return; }
    b.part('Trunk', [0, 0, 0], () => { b.cyl(0.17, 0.28, 2.6, C.woodDark, 0, 0, 0, 10); if (st === 'Overhanging') b.rod([0, 2.2, 0], [1.5, 4, 0.5], 0.12, C.woodDark); });
    b.part('Main crown', [0, 1.6, 0], () => { b.ball(1.65, C.leaf, 0, 3.6, 0, 1.05, 0.95, 1, 2); b.ball(1.05, C.leafDark, -0.9, 3.2, 0.5, 1, 0.9, 1, 1); });
    b.part(st === 'Overhanging' ? 'Heavy branches' : 'Sunlit crown', [1.4, 2.6, 0.4], () => { b.ball(1, C.leafLight, st === 'Overhanging' ? 1.9 : 0.6, 4.3, 0.55, 1.1, 0.85, 1, 2); if (st === 'Overhanging') b.ball(0.85, C.leaf, 2.7, 4.1, 0.2, 1.1, 0.75, 1, 1); });
    if (st === 'Overhanging') b.part('Line at risk', [0.4, 0, 2.4], () => { b.rod([2.6, 3.15, -3.6], [2.6, 3.15, 3.6], 0.08, C.purple); });
  });

  def('street-light', 'Street light', 'Warm dots along the street at dusk, and a second kind of post so poles are easy to tell apart.', null, (b) => {
    b.turf(1.5);
    b.part('Post', [0, 0, 0], () => { b.cyl(0.24, 0.3, 0.45, C.ink, 0, 0, 0, 12); b.cyl(0.08, 0.12, 5.4, C.steelDark, 0, 0.4, 0, 10); });
    b.part('Arm', [0.2, 1.1, 0], () => b.wire([[0, 5.6, 0], [0.15, 6.1, 0], [0.7, 6.35, 0], [1.5, 6.3, 0]], 0.07, C.steelDark, 12));
    b.part('Lamp', [1, 1.8, 0], () => { b.box(0.95, 0.17, 0.42, C.ink, 1.75, 6.2, 0, 0.08); b.box(0.72, 0.07, 0.3, C.lit, 1.75, 6.14, 0, 0.05, { glow: 0.9 }); });
  });

  def('water-tower', 'Water tower', 'The town’s landmark. It tells you where you are when you zoom out.', null, (b) => {
    b.turf(4.6);
    b.part('Legs', [0, 0, 0], () => { for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) b.rod([x * 2.5, 0, z * 2.5], [x * 1.7, 10.4, z * 1.7], 0.2, C.slateDark, 10); for (const y of [3.4, 7]) { const r = 2.5 - 0.8 * (y / 10.4); for (const [p, q] of [[[1, 1], [1, -1]], [[1, -1], [-1, -1]], [[-1, -1], [-1, 1]], [[-1, 1], [1, 1]]]) b.rod([p[0] * r, y, p[1] * r], [q[0] * r, y, q[1] * r], 0.09, C.slateDark); } });
    b.part('Standpipe', [0, 0, 2.4], () => b.cyl(0.42, 0.42, 10.4, C.slateLight, 0, 0, 0, 14));
    b.part('Walkway', [0, 1.2, 0], () => { b.cyl(3.5, 3.5, 0.18, C.slateDark, 0, 10.3, 0, 30); b.ring(3.42, 0.05, C.white, 0, 11.3, 0, [Math.PI / 2, 0, 0]); for (let k = 0; k < 14; k++) { const a = (k / 14) * 6.283; b.cyl(0.04, 0.04, 0.9, C.white, Math.cos(a) * 3.42, 10.45, Math.sin(a) * 3.42, 6); } });
    b.part('Tank', [0, 3, 0], () => { b.cyl(3, 3, 3.6, C.cream, 0, 10.6, 0, 30); b.cyl(3.03, 3.03, 0.95, C.coral, 0, 11.7, 0, 30); });
    b.part('Cap', [0, 5, 0], () => { b.cyl(0.24, 3.2, 1.8, C.coral, 0, 14.2, 0, 30); b.ball(0.3, C.white, 0, 16.1, 0, 1, 1, 1, 1); });
  });
});

createKit.shelf('events', ({ def, C, person, cone, boltPts, clampAt, FIBER_Y, sagPoints }) => {
  def('work-zone', 'Cones and barricade', 'Marks a street that’s under construction before you spot the crew.', null, (b) => {
    b.part('Road', [0, -0.6, 0], () => b.box(8, 0.22, 4.6, C.road, 0, -0.22, 0, 0.5), true);
    b.part('Barricade', [0, 0.4, -0.6], () => { for (const x of [-1.5, 1.5]) { b.rod([x, 0, -0.95], [x, 1.7, -0.6], 0.07, C.white); b.rod([x, 0, -0.25], [x, 1.7, -0.6], 0.07, C.white); } for (const y of [0.6, 1.2]) { b.box(3.8, 0.34, 0.1, C.white, 0, y, -0.5, 0.03); for (let k = -2; k <= 2; k++) b.box(0.4, 0.35, 0.12, C.orange, k * 0.78, y, -0.5, 0.02).rotation.z = 0; } });
    b.part('Warning lights', [0, 1.8, -0.6], () => { for (const x of [-1.5, 1.5]) { b.cyl(0.12, 0.12, 0.12, C.ink, x, 1.66, -0.6, 10); b.ball(0.17, C.amber, x, 1.92, -0.6, 1, 1, 1, 1, { glow: 0.9 }); } });
    b.part('Cones', [0, 0, 1.6], () => { for (const [x, z] of [[-3, 0.6], [-1.4, 1.3], [0.4, 1.5], [2.2, 1.1], [3.2, 0.1]]) cone(b, x, z, 1.15); });
  }, { first: true });

  def('permit-board', 'Permit board', 'You’ve paid, city hall hasn’t signed. It fills with check marks as the days go by.', ['Waiting', 'Nearly there'], (b, st) => {
    b.turf(1.9, C.grass);
    b.part('Posts', [0, 0, -0.8], () => { for (const x of [-0.85, 0.85]) b.box(0.15, 2.9, 0.15, C.wood, x, 0, -0.1, 0.02); });
    b.part('Board', [0, 0, 0], () => { b.box(2.3, 2, 0.14, C.plank, 0, 1, 0.04, 0.08); b.box(2, 1.7, 0.08, C.white, 0, 1.12, 0.12, 0.05); });
    b.part('Clip', [0, 0.9, 0.6], () => { b.box(0.8, 0.24, 0.2, C.steelDark, 0, 2.86, 0.12, 0.05); b.cyl(0.13, 0.13, 0.12, C.steel, 0, 3.08, 0.12, 12); });
    b.part('Check marks', [0, 0, 1.4], () => { const n = st === 'Waiting' ? 1 : 3; for (let k = 0; k < 3; k++) { const y = 2.42 - k * 0.48; b.box(0.95, 0.12, 0.04, C.slateLight, 0.32, y - 0.08, 0.18, 0.01); b.box(0.36, 0.32, 0.04, k < n ? C.teal : C.slateLight, -0.62, y - 0.18, 0.18, 0.04); if (k < n) { b.rod([-0.74, y - 0.04, 0.23], [-0.65, y - 0.12, 0.23], 0.03, C.white); b.rod([-0.65, y - 0.12, 0.23], [-0.5, y + 0.07, 0.23], 0.03, C.white); } } });
  }, { first: true });

  def('storm', 'Storm cloud', 'Hangs over the blocks it hit, bigger for a worse storm, and fades over the days that follow.', ['Squall', 'Major storm'], (b, st) => {
    const big = st === 'Major storm', k = big ? 1.35 : 1;
    b.part('Shadow on the ground', [0, -0.6, 0], () => { b.cyl(3.4 * k, 3.4 * k, 0.12, C.grass, 0, -0.12, 0, 36); b.cyl(2.7 * k, 2.7 * k, 0.14, '#A5C68C', 0, -0.12, 0, 36); }, true);
    const y = 6.4;
    b.part('Cloud base', [0, 0, 0], () => { for (const [x, z, r] of [[-1.9, 0, 1.2], [-0.4, 0.4, 1.5], [1.4, 0.1, 1.3], [0.3, -1, 1.25]]) b.ball(r * k, big ? C.cloudDark : C.cloud, x * k, y, z * k, 1.1, 0.72, 1, 2); });
    b.part('Cloud top', [0, 1.6, 0], () => { for (const [x, z, r] of [[-0.9, 0, 1.1], [0.7, 0.2, 1.25], [0, -0.7, 0.9]]) b.ball(r * k, big ? C.cloud : C.cloudLight, x * k, y + 0.95 * k, z * k, 1.1, 0.8, 1, 2); });
    b.part('Lightning', [0, -0.6, 2.2], () => { b.prof(boltPts(3.4), 0.42, C.yellow, 0.4, 2.1, 0.7, 0.05, { glow: 0.7 }); if (big) b.prof(boltPts(2.3), 0.36, C.yellow, -2.1, 3.1, 0.5, 0.05, { glow: 0.7 }); });
    b.part('Rain', [0, -1.4, -0.4], () => { for (let i = 0; i < (big ? 22 : 12); i++) { const a = i * 2.4, r = 0.6 + (i % 5) * 0.5 * k; const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.75, h = 1.4 + (i % 4) * 0.8; b.rod([x, h, z], [x - 0.22, h + 0.75, z], 0.045, '#8CB9DB', 5); } });
  }, { first: true });

  def('fallen-tree', 'Tree on the line', 'Why a street went dark: this tree, on that span. The crew has to clear it first.', null, (b) => {
    const X = 6.4, Z = -1;
    b.part('Ground strip', [0, -0.6, 0], () => b.box(16, 0.22, 8, C.grass, 0, -0.22, 0.4, 0.8), true);
    b.part('Poles', [0, 0, 0], () => { for (const s of [1, -1]) { b.cyl(0.21, 0.32, 8.2, C.wood, s * X, 0, Z - 0.6, 12); b.sub(s * X, 0, Z - 0.6, null, () => clampAt(b)); } });
    b.part('Dragged-down fiber', [0, 1.6, 0], () => b.wire([[-X, FIBER_Y, Z], [-4, 4.4, Z], [-1.6, 2, Z + 0.1], [0, 1.45, Z + 0.1], [1.6, 2, Z + 0.1], [4, 4.4, Z], [X, FIBER_Y, Z]], 0.13, C.purple, 40));
    b.part('Trunk and roots', [0, 0.3, 2.6], () => { b.rod([-0.9, 0.5, 3.4], [0.1, 1.9, -1.4], 0.34, C.woodDark, 10); for (const [x, y, z] of [[-1.7, 0.9, 3.9], [-1, 1.5, 4], [-0.3, 0.7, 4], [-1.4, 0.2, 4]]) b.rod([-0.9, 0.5, 3.3], [x, y, z], 0.12, C.woodDark); b.ball(0.8, C.soilDark, -1, 0.35, 3.6, 1.1, 0.8, 0.7, 1); });
    b.part('Crown', [0, 2.2, -1], () => { b.ball(2, C.leaf, 0.3, 2.1, -1.6, 1.15, 0.85, 1, 2); b.ball(1.4, C.leafLight, 1.5, 2.7, -1, 1.1, 0.85, 1, 2); b.ball(1.35, C.leafDark, -1.5, 1.8, -1.1, 1.1, 0.85, 1, 2); b.ball(1.05, C.leaf, 0.4, 3.2, -0.6, 1.1, 0.8, 1, 1); });
    b.part('Outage marker', [0, 3.2, 0.6], () => { const m = b.cyl(1.05, 1.05, 0.34, C.red, 0, 0, 0, 24); m.rotation.x = Math.PI / 2; m.position.set(0.3, 7, -0.2); b.prof(boltPts(1.35), 0.2, C.white, 0.3, 6.32, 0.2, 0.02); });
  }, { first: true });

  def('campaign-tent', 'Campaign stand', 'Your neighborhood campaign, running here for about two months.', null, (b) => {
    b.part('Sidewalk', [0, -0.6, 0], () => b.box(6.6, 0.2, 5, C.walk, 0, -0.2, 0.3, 0.6), true);
    b.part('Tent frame', [0, 0, 0], () => { for (const x of [-1.7, 1.7]) for (const z of [-1.5, 1]) b.cyl(0.06, 0.06, 2.5, C.white, x, 0, z, 8); });
    b.part('Striped canopy', [0, 1.9, 0], () => {
      const W = 4.2, n = 7, w = W / n;
      for (let k = 0; k < n; k++) {
        const x = -W / 2 + (k + 0.5) * w, col = k % 2 ? C.white : C.coral;
        for (const s of [1, -1]) { b.box(w, 0.12, 1.75, col, x, 2.92, -0.25 + s * 0.79, 0.01).rotation.x = s * 0.48; b.box(w, 0.4, 0.08, col, x, 2.16, -0.25 + s * 1.55, 0.01); }
      }
    });
    b.part('Table', [0, 0, 1.4], () => { b.box(2.7, 0.95, 0.85, C.purple, 0, 0, 0.9, 0.05); b.box(2.9, 0.1, 1, C.white, 0, 0.95, 0.9, 0.05); for (const [x, c] of [[-0.9, C.coral], [-0.3, C.amber], [0.3, C.tealLight]]) b.box(0.36, 0.08, 0.5, c, x, 1.05, 0.95, 0.02); b.box(0.52, 0.4, 0.4, C.plank, 1, 1.05, 0.85, 0.03); });
    b.part('Your rep and a neighbor', [0, 0, -0.2], () => { person(b, -0.2, -0.2, { vest: C.coral, hat: C.coral, arms: [[0.5, 1.6, 0.2], [-0.4, 1, 0.3]] }); person(b, 2.2, 2, { vest: '#8FBFE8', hat: C.woodDark, turn: -2.3, skin: C.skin3 }); });
    b.part('Flag', [-1, 1.4, 0], () => { b.cyl(0.05, 0.07, 4.2, C.steel, -2.5, 0, 0.9, 8); b.prof([[0, 0], [1.35, 0.42], [0, 0.9]], 0.07, C.coral, -2.46, 3.2, 0.9, 0.01); });
  });

  def('yard-sign', 'Yard sign', 'Word of mouth, visible. Happy customers put one up and their neighbors notice.', null, (b) => {
    b.part('Lawn', [0, -0.5, 0], () => b.cyl(1.1, 1.1, 0.18, C.lawn, 0, -0.18, 0, 26), true);
    b.part('Wire legs', [0, 0, -0.5], () => { for (const x of [-0.42, 0.42]) b.rod([x, 0, 0], [x, 0.95, 0], 0.035, C.steelDark); });
    b.part('Sign', [0, 0.5, 0], () => { b.box(1.75, 1.15, 0.1, C.white, 0, 0.62, 0, 0.1); b.box(1.6, 1, 0.12, C.coral, 0, 0.7, 0, 0.08); });
    b.part('White bolt', [0, 0.5, 1], () => b.prof(boltPts(0.78), 0.05, C.white, 0, 0.8, 0.09, 0.005));
  });

  def('rival-billboard', 'Cable promo billboard', 'The cable company cut its price here. Answer it, or watch customers drift.', null, (b) => {
    b.turf(3.2);
    b.part('Posts', [0, 0, -0.8], () => { for (const x of [-1.8, 1.8]) b.cyl(0.16, 0.2, 3.6, C.steelDark, x, 0, -0.2, 10); b.box(5.4, 0.12, 0.8, C.steelDark, 0, 2.6, 0.2, 0.03); });
    b.part('Panel', [0, 0, 0], () => { b.box(6, 3.2, 0.28, C.white, 0, 2.8, 0, 0.1); b.box(5.6, 2.8, 0.32, C.rival, 0, 3, 0, 0.08); });
    b.part('Coax ring', [0, 0.4, 1.6], () => { b.ring(0.72, 0.17, C.white, -1.4, 4.4, 0.24); b.ball(0.24, C.white, -1.4, 4.4, 0.24, 1, 1, 0.5, 1); });
    b.part('Price-cut arrow', [0, 0.4, 2.4], () => b.prof([[-0.4, 2], [0.4, 2], [0.4, 0.95], [0.95, 0.95], [0, 0], [-0.95, 0.95], [-0.4, 0.95]], 0.2, C.yellow, 1.3, 3.4, 0.26, 0.03));
    b.part('Lamps', [0, 2, 1], () => { for (const x of [-1.8, 0, 1.8]) { b.rod([x, 5.9, 0], [x, 6.4, 0.7], 0.05, C.ink); b.box(0.5, 0.16, 0.3, C.lit, x, 6.26, 0.75, 0.05, { glow: 0.8 }); } });
  });
});
