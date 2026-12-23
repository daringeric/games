// Holes and buried cable: work in the ground, and what it leaves behind.
createKit.shelf('ground', ({ def, C, dugGround, groundBlock, cone, boltPts }) => {
  def('bore-pit', 'Bore pit', 'The open hole where crews are drilling under the street. If you see one, work is happening right here.', ['Digging', 'Plated over'], (b, st) => {
    dugGround(b, 7, 5, 2.6, 3.4, 2.2, 1.7, C.grass, -0.1);
    b.part('Shoring', [0, 0.9, 0], () => { for (const s of [1, -1]) b.box(3.4, 1.72, 0.12, C.plank, 0, -1.68, -0.1 + s * 1.04, 0.02); for (const s of [1, -1]) b.box(0.12, 1.72, 1.96, C.plank, s * 1.64, -1.68, -0.1, 0.02); });
    if (st === 'Digging') {
      b.part('Drill pipe', [-1.4, 1.9, 0], () => { b.rod([-3.1, 1.2, -0.1], [1.5, -1.42, -0.1], 0.12, C.steelDark, 10); b.cyl(0.05, 0.24, 0.55, C.orange, 1.62, -1.62, -0.1, 10).rotation.z = -2.1; });
      b.part('Dirt pile', [1.6, 0.5, -0.6], () => { b.ball(0.95, C.soil, 2.55, 0.05, -1.4, 1, 0.75, 1.05, 1); b.ball(0.6, C.soilDark, 2.75, 0.05, -0.35, 1, 0.7, 1, 1); });
    } else b.part('Steel plate', [0, 2, 0], () => { b.box(4.2, 0.12, 2.9, C.steel, 0, 0.02, -0.1, 0.05); for (const x of [-1.8, 1.8]) for (const z of [-1.3, 1.1]) b.cyl(0.1, 0.1, 0.06, C.steelDark, x, 0.13, z, 8); });
    b.part('Barrier', [0, 0.8, 1.4], () => { for (const x of [-1.9, 1.9]) cone(b, x, 1.9, 1.15); b.box(3.2, 0.2, 0.06, C.white, 0, 0.62, 1.9, 0.02); for (const x of [-1.2, -0.4, 0.4, 1.2]) b.box(0.4, 0.2, 0.08, C.red, x, 0.62, 1.9, 0.02); });
  }, { first: true });

  def('open-trench', 'Trench', 'A long slot with the orange conduit going in. Fills behind the crew, then leaves a scar you can follow.', ['Open', 'Filled'], (b, st) => {
    if (st === 'Open') dugGround(b, 10, 4.4, 2, 10, 0.9, 1.2, C.grass, 0.3);
    else { groundBlock(b, 10, 4.4, 1.7, C.grass); b.part('Fresh fill', [0, 0.8, 0], () => b.box(10, 0.1, 1, C.sand, 0, -0.03, 0.3, 0.03)); }
    if (st === 'Open') {
      b.part('Conduit', [0, 1.5, 0], () => { b.wire([[-4.98, -1.02, 0.3], [0, -1.04, 0.3], [2.2, -0.9, 0.3], [3.6, 0.1, 0.35], [4.7, 0.9, 0.5]], 0.15, C.orange, 30); });
      b.part('Dirt bank', [0, 0.6, -1.3], () => { for (let i = 0; i < 7; i++) b.ball(0.55 + (i % 3) * 0.08, i % 2 ? C.soil : C.soilDark, -4 + i * 1.25, 0.02, -1.15 + (i % 2) * 0.16, 1.25, 0.72, 0.85, 1); });
      b.part('Shovel', [0.8, 0.8, 1], () => b.sub(3.2, 0.05, 1.5, [0.2, 0, 0.35], () => { b.cyl(0.05, 0.05, 1.5, C.plank, 0, 0.4, 0, 8); b.box(0.36, 0.5, 0.07, C.steelDark, 0, 0, 0, 0.04); b.box(0.34, 0.08, 0.08, C.ink, 0, 1.9, 0, 0.02); }));
    } else b.part('Marker posts', [0, 0.8, 0.8], () => { for (const x of [-3.6, 3.6]) { b.cyl(0.11, 0.11, 1.05, C.orange, x, 0, 1.2, 10); b.ball(0.11, C.orange, x, 1.05, 1.2, 1, 1, 1, 1); b.cyl(0.115, 0.115, 0.2, C.white, x, 0.72, 1.2, 10); } });
  });

  def('handhole', 'Handhole', 'The box in the sidewalk where crews reach buried cable. A teal lid means it’s yours.', ['Closed', 'Open'], (b, st) => {
    dugGround(b, 4.4, 3.6, 1.9, 2, 1.5, 1.35, C.walk);
    b.part('Box', [0, 0.7, 0], () => { for (const s of [1, -1]) { b.box(2, 1.36, 0.14, C.concrete, 0, -1.34, s * 0.68, 0.02); b.box(0.14, 1.36, 1.24, C.concrete, s * 0.93, -1.34, 0, 0.02); } b.box(1.8, 0.08, 1.3, C.concreteDark, 0, -1.34, 0, 0.02); });
    b.part('Coiled fiber', [0, 1.7, 0], () => { for (let i = 0; i < 4; i++) b.ring(0.5 - (i % 2) * 0.05, 0.075, i % 2 ? C.tealLight : C.teal, -0.25, -1.1 + i * 0.15, 0, [Math.PI / 2, 0, 0]); b.cyl(0.2, 0.2, 0.75, C.black, 0.6, -1.24, 0, 12); });
    b.part('Teal lid', [0, 2.6, 0], () => {
      const lid = () => { b.box(2.14, 0.13, 1.64, C.teal, 0, 0, 0, 0.12); b.box(1.7, 0.03, 1.2, C.tealLight, 0, 0.125, 0, 0.08); b.box(1.56, 0.04, 1.06, C.teal, 0, 0.125, 0, 0.06); for (const s of [1, -1]) b.cyl(0.09, 0.09, 0.04, C.steel, s * 0.86, 0.12, 0, 8); };
      if (st === 'Closed') b.sub(0, -0.03, 0, null, lid); else b.sub(-0.1, 0.8, -1.32, [1.15, 0, 0], lid);
    });
  }, { first: true });

  def('marker-post', 'Buried-fiber marker', 'The orange post that says “fiber below”. One every block keeps a buried route visible from above.', null, (b) => {
    groundBlock(b, 3.4, 2.6, 1.5, C.grass);
    b.part('Post', [0, 1, 0], () => { b.cyl(0.17, 0.17, 1.9, C.orange, 0, 0, 0, 14); b.ball(0.17, C.orange, 0, 1.9, 0, 1, 1, 1, 2); });
    b.part('White band', [0, 1.9, 0.8], () => { b.cyl(0.185, 0.185, 0.55, C.white, 0, 1.1, 0, 14); b.prof(boltPts(0.36), 0.05, C.teal, 0, 1.2, 0.185, 0.005); });
    b.part('Conduit below', [0, 0, 1.4], () => b.rod([-1.7, -0.95, 1.18], [1.7, -0.95, 1.18], 0.17, C.teal, 12));
  }, { first: true });

  def('conduit-run', 'Buried conduit', 'What is under the street, seen from the side. Rock means a slower, pricier bore.', ['In soil', 'Through rock'], (b, st) => {
    const rock = st === 'Through rock';
    b.part('Street surface', [0, 1, 0], () => { b.box(9, 0.26, 3.4, C.road, 0, -0.26, -0.9, 0.04); b.box(9, 0.34, 0.24, C.curb, 0, -0.26, 0.9, 0.03); b.box(9, 0.26, 1, C.grass, 0, -0.26, 1.5, 0.04); for (const x of [-3, 0, 3]) b.box(1.5, 0.03, 0.14, C.white, x, 0, -0.9, 0.01); });
    b.part(rock ? 'Rock' : 'Soil', [0, 0, 0], () => {
      b.box(9, 1, 4.6, rock ? C.rock : C.soil, 0, -1.26, -0.3, 0.04); b.box(9, 1.4, 4.6, rock ? C.rockDark : C.soilDark, 0, -2.66, -0.3, 0.04);
      if (rock) for (const [x, y, s] of [[-3.7, -0.75, 0.5], [-1.9, -2.2, 0.6], [0.6, -0.8, 0.42], [2.2, -2.15, 0.55], [3.8, -0.9, 0.5]]) b.stone(s, x % 2 > 0 ? C.rockDark : '#C3CACF', x, y, 1.9, 1.2, 0.9, 0.5, x);
      else for (const [x, y] of [[-3.8, -0.9], [-1.2, -2.3], [1.7, -0.7], [3.4, -2.1]]) b.stone(0.2, C.rock, x, y, 1.98, 1.2, 0.9, 0.5, x);
    });
    b.part('Conduit', [0, 0, 1.5], () => { b.rod([-4.5, -1.5, 2.02], [3, -1.5, 2.02], 0.3, C.teal, 16); for (const x of [-3, -0.6, 1.8]) { const c = b.cyl(0.35, 0.35, 0.3, C.tealDark, x + 0.15, -1.5, 2.02, 16); c.rotation.z = Math.PI / 2; } });
    b.part('Fiber inside', [1.4, 0, 1.5], () => { for (const [y, z] of [[0.1, 0], [-0.08, 0.1], [-0.08, -0.1]]) b.rod([2.6, -1.5 + y, 2.02 + z], [4.5, -1.5 + y, 2.02 + z], 0.085, C.tealLight, 8); });
  });

  def('locate-flags', 'Locate flags', 'Little flags and paint before anyone digs. This is what “waiting on a permit” looks like on the ground.', null, (b) => {
    b.part('Verge and road', [0, -0.6, 0], () => { b.box(8, 0.24, 2, C.grass, 0, -0.24, -1.1, 0.05); b.box(8, 0.3, 0.24, C.curb, 0, -0.24, 0.02, 0.03); b.box(8, 0.2, 1.9, C.road, 0, -0.24, 1.1, 0.05); }, true);
    b.part('Flags', [0, 1.1, -0.3], () => { for (const [i, x] of [-3.2, -1.6, 0, 1.6, 3.2].entries()) { const z = -0.7 + (i % 2) * 0.22, col = i % 2 ? C.orange : C.purple; b.rod([x, 0, z], [x, 1.05, z], 0.03, C.steelDark); b.box(0.52, 0.36, 0.04, col, x + 0.27, 0.68, z, 0.02); } });
    b.part('Paint marks', [0, 0.5, 0.9], () => { for (const x of [-3, -1.8, -0.6, 0.6, 1.8, 3]) b.box(0.75, 0.03, 0.13, C.orange, x, -0.035, 0.75, 0.01); b.rod([2.7, -0.01, 1.5], [3.4, -0.01, 1.15], 0.05, C.orange); b.rod([2.7, -0.01, 1.5], [3.3, -0.01, 1.8], 0.05, C.orange); });
    b.part('Survey stake', [0.7, 0.8, -0.8], () => { b.box(0.14, 1.3, 0.08, C.plank, 2.4, 0, -1.5, 0.01); b.box(0.16, 0.2, 0.1, C.red, 2.4, 1.02, -1.5, 0.01); });
  });

  def('rock-outcrop', 'Rock outcrop', 'Boulders poking through the verge warn you this street is rock before you price the bore.', null, (b) => {
    b.turf(2.9);
    b.part('Big boulder', [0, 0.7, 0], () => b.stone(1.1, C.rock, -0.3, 0.5, -0.2, 1.25, 0.95, 1, 0.5));
    b.part('Side stones', [1.1, 0.2, 0.7], () => { b.stone(0.72, C.rockDark, 1.1, 0.3, 0.35, 1.1, 0.8, 1, 1.4); b.stone(0.5, '#C3CACF', -1.3, 0.22, 0.95, 1.2, 0.8, 1, 2.1); b.stone(0.3, C.rockDark, 0.35, 0.12, 1.45, 1.2, 0.8, 1, 0.9); });
    b.part('Grass tufts', [0, 0, 1.4], () => { for (const [x, z] of [[1.8, 1], [-2, 0.2], [0.4, -1.6], [-0.5, 1.7]]) for (const a of [-0.35, 0, 0.35]) b.cyl(0.01, 0.07, 0.42, C.leafDark, x + a * 0.3, 0, z, 5).rotation.z = -a; });
  });
});
