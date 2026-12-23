// Trucks, machines and people. They show who is working where, and on what.
// Vehicles drive toward +x.
createKit.shelf('crews', ({ def, C, person, cone, boltPts }) => {
  /** A cab: side silhouette, glass, lights. x0 is its back, w its width. */
  const cab = (b, color, x0, y0, w, o = {}) => {
    const h = o.h ?? 1.75, L = o.len ?? 1.9;
    b.prof([[0, 0], [L, 0], [L, 0.78], [L * 0.72, h * 0.62], [L * 0.6, h], [0, h]], w, color, x0, y0, 0, 0.09);
    b.prof([[0.2, h * 0.52], [L * 0.62, h * 0.52], [L * 0.53, h - 0.2], [0.2, h - 0.2]], w + 0.06, C.glass, x0, y0, 0, 0.02);
    const g = b.box(0.08, h * 0.46, w - 0.34, C.glass, x0 + L * 0.68, y0 + h * 0.52, 0, 0.03); g.rotation.z = 0.32;
    for (const s of [1, -1]) b.box(0.1, 0.24, 0.36, '#FFF1B8', x0 + L - 0.02, y0 + 0.34, s * (w / 2 - 0.34), 0.03, { glow: 0.4 });
    b.box(0.2, 0.26, w + 0.1, C.steelDark, x0 + L + 0.02, y0 - 0.06, 0, 0.05);
  };
  const vanBody = (b, color, o = {}) => b.prof([[-2.7, 0], [2.6, 0], [2.68, 0.86], [2.0, 1.16], [1.34, 2.16], [1.1, 2.24], [-2.62, 2.24], [-2.7, 2.1]], 2.05, color, 0, 0.42, 0, 0.12);
  const vanGlass = (b) => {
    b.prof([[1.02, 1.2], [1.72, 1.2], [1.2, 1.95], [1.02, 1.95]], 2.11, C.glass, 0, 0.42, 0, 0.02);
    const g = b.box(0.08, 1.06, 1.72, C.glass, 1.75, 1.62, 0, 0.05); g.rotation.z = 0.585;
    for (const s of [1, -1]) { b.box(0.1, 0.24, 0.34, '#FFF1B8', 2.66, 0.86, s * 0.72, 0.03, { glow: 0.4 }); b.box(0.08, 0.5, 0.18, C.red, -2.7, 1.1, s * 0.86, 0.03); }
    b.box(0.2, 0.24, 2.1, C.steelDark, 2.64, 0.36, 0, 0.05); b.box(0.2, 0.24, 2.1, C.steelDark, -2.7, 0.36, 0, 0.05);
  };
  const ladder = (b, x, y, z, len) => { for (const s of [1, -1]) b.box(len, 0.09, 0.07, C.amber, x, y, z + s * 0.2, 0.01); for (let k = 0; k <= len / 0.45; k++) b.box(0.06, 0.06, 0.4, C.amber, x - len / 2 + 0.1 + k * 0.45 * 0.97, y + 0.02, z, 0.01); };
  const beacon = (b, x, y, z, on = true) => { b.cyl(0.14, 0.16, 0.08, C.ink, x, y, z, 12); b.ball(0.15, C.orange, x, y + 0.12, z, 1, 1.05, 1, 1, on ? { glow: 0.9 } : undefined); };
  const reel = (b, x, y, z, r, w, cable, wrap) => b.sub(x, y, z, [Math.PI / 2, 0, 0], () => {
    for (const s of [1, -1]) { b.cyl(r, r, 0.12, C.plank, 0, s * w / 2 - 0.06, 0, 22); b.cyl(r * 0.24, r * 0.24, 0.16, C.woodDark, 0, s * w / 2 - 0.08, 0, 12); }
    b.cyl(r * 0.74, r * 0.74, w - 0.1, cable, 0, -w / 2 + 0.05, 0, 22);
    for (let k = 0; k < 4; k++) b.ring(r * 0.75, 0.045, wrap, 0, -w / 2 + 0.24 + k * (w - 0.48) / 3, 0, [Math.PI / 2, 0, 0]);
  });
  const track = (b, z, len = 3, h = 0.72) => { b.box(len, h, 0.56, C.rubber, 0, 0, z, 0.1); b.box(len - 0.5, h - 0.32, 0.6, C.steelDark, 0, 0.16, z, 0.08); for (let k = -1; k <= 1; k++) { const m = b.cyl(0.17, 0.17, 0.66, C.steel, k * len * 0.28, h / 2, z - 0.33, 10); m.rotation.x = Math.PI / 2; } };

  def('bucket-truck', 'Bucket truck', 'Aerial crew at work. Park it under the pole they’re on and the player can see progress, pole by pole.', ['Boom up', 'Driving'], (b, st) => {
    const up = st === 'Boom up';
    b.part('Frame and wheels', [0, 0, 0], () => { b.box(7, 0.34, 1.5, C.ink, -0.2, 0.5, 0, 0.05); b.wheels([2.3, -1.6, -2.7], 1.02, 0.55, 0.42); if (up) for (const x of [-3.2, 0.9]) for (const s of [1, -1]) { b.box(0.2, 0.86, 0.2, C.steel, x, 0.06, s * 1.38, 0.02); b.box(0.52, 0.09, 0.52, C.orangeDark, x, 0, s * 1.38, 0.04); b.box(0.16, 0.16, 0.7, C.steel, x, 0.72, s * 1.1, 0.02); } });
    b.part('Cab', [1.9, 0.2, 0], () => { cab(b, C.orange, 1.35, 0.72, 2.2); });
    b.part('Tool body', [-1, 0.9, 0], () => { b.box(4.5, 1.15, 2.25, C.white, -1.45, 0.84, 0, 0.1); for (const x of [-3, -1.9, -0.8, 0.2]) { b.box(0.9, 0.78, 2.31, C.creamShade, x - 0.1, 1, 0, 0.04); b.box(0.2, 0.07, 2.36, C.steelDark, x - 0.1, 1.34, 0, 0.02); } b.box(4.52, 0.16, 2.3, C.orange, -1.45, 1.9, 0, 0.06); });
    b.part('Turntable', [-0.6, 2.2, 0], () => { b.cyl(0.62, 0.72, 0.3, C.steelDark, -1.5, 2.04, 0, 18); b.box(0.86, 0.8, 0.76, C.orange, -1.5, 2.3, 0, 0.1); });
    const j = up ? [-3.2, 6.1, 0] : [2.4, 3.15, 0], tip = up ? [0.9, 8.4, 0] : [-2.7, 3.6, 0];
    b.part('Lower boom', [-0.6, 3.2, 0], () => { b.rod([-1.5, 2.8, 0], j, 0.21, C.white, 10); b.ball(0.31, C.steelDark, ...j, 1, 1, 1, 1); });
    b.part('Upper boom', [0.2, 4.2, 0], () => { b.rod(j, tip, 0.15, C.orange, 10); b.ball(0.22, C.steelDark, ...tip, 1, 1, 1, 1); });
    b.part(up ? 'Bucket and lineworker' : 'Bucket', [1.6, 4.4, 0.6], () => {
      const x = tip[0] + (up ? 0.72 : -0.2), y = tip[1] - 0.85;
      if (up) person(b, x, 0, { y: y + 0.12, turn: 1.2, arms: [[0.4, 1.5, 0.42], [-0.32, 1.5, 0.45]] });
      b.box(1, 1.05, 0.95, C.white, x, y, 0, 0.2); b.box(1.08, 0.14, 1.03, C.orange, x, y + 0.98, 0, 0.2);
    });
    b.part('Beacon', [2, 1.8, 0], () => beacon(b, 1.9, 2.5, 0));
  }, { first: true });

  def('repair-truck', 'Repair truck', 'The little truck that rolls when a line goes down. Follow it to the break.', ['Rolling', 'On site'], (b, st) => {
    b.part('Frame and wheels', [0, 0, 0], () => { b.box(4.8, 0.3, 1.5, C.ink, 0, 0.42, 0, 0.05); b.wheels([1.6, -1.5], 0.92, 0.47, 0.36); });
    b.part('Cab', [1.4, 0.2, 0], () => { b.prof([[-0.5, 0], [2.4, 0], [2.42, 0.72], [1.5, 0.92], [0.95, 1.7], [-0.5, 1.7]], 1.95, C.coral, 0.05, 0.56, 0, 0.1); b.prof([[-0.3, 0.95], [1.28, 0.95], [0.86, 1.52], [-0.3, 1.52]], 2.01, C.glass, 0.05, 0.56, 0, 0.02); const g = b.box(0.08, 0.86, 1.6, C.glass, 1.4, 1.42, 0, 0.04); g.rotation.z = 0.6; for (const s of [1, -1]) b.box(0.1, 0.22, 0.32, '#FFF1B8', 2.45, 0.92, s * 0.66, 0.03, { glow: 0.4 }); b.box(0.18, 0.22, 2, C.white, 2.46, 0.5, 0, 0.05); });
    b.part('Tool box bed', [-1.1, 0.6, 0], () => { b.box(2.1, 0.95, 2, C.white, -1.5, 0.58, 0, 0.08); for (const x of [-2, -1]) b.box(0.82, 0.62, 2.06, C.creamShade, x, 0.74, 0, 0.04); b.box(2.12, 0.13, 2.05, C.coral, -1.5, 1.48, 0, 0.05); });
    b.part('Ladder rack', [-0.3, 2.1, 0], () => { for (const x of [-2.3, -0.8]) { for (const s of [1, -1]) b.box(0.08, 0.95, 0.08, C.steelDark, x, 1.55, s * 0.85, 0.01); b.box(0.08, 0.08, 1.8, C.steelDark, x, 2.45, 0, 0.01); } ladder(b, -0.7, 2.54, -0.3, 4); });
    b.part('Coil of fiber', [-1.2, 1.2, 1.2], () => { for (let k = 0; k < 3; k++) b.ring(0.42, 0.08, k % 2 ? C.purpleLight : C.purple, -1.6, 1.68 + k * 0.13, 0.42, [Math.PI / 2, 0, 0]); });
    b.part('Beacon', [0.9, 2.2, 0], () => { b.box(0.2, 0.1, 1.2, C.ink, 0.35, 2.28, 0, 0.03); for (const s of [1, -1]) b.box(0.26, 0.18, 0.42, s > 0 ? C.red : C.orange, 0.35, 2.36, s * 0.36, 0.06, { glow: 0.9 }); });
    if (st === 'On site') b.part('Tech and cones', [0.4, 0, 2.4], () => { person(b, -0.6, 2.4, { vest: C.coral, hat: C.white, turn: -0.5, skin: C.skin2 }); cone(b, 1.3, 2.3); cone(b, -2.6, 2.2); });
  }, { first: true });

  def('splice-van', 'Splicing van', 'The van and its tent: someone is joining glass. The last step before a street lights.', ['With tent', 'Driving'], (b, st) => {
    b.part('Wheels', [0, 0, 0], () => { b.box(5, 0.26, 1.6, C.ink, 0, 0.34, 0, 0.05); b.wheels([1.7, -1.6], 0.94, 0.45, 0.34); });
    b.part('Body', [0, 1.2, 0], () => { vanBody(b, C.purple); b.box(5.24, 0.24, 2.1, C.purpleLight, -0.04, 1.06, 0, 0.06); });
    b.part('Glass and lights', [1.4, 1.2, 0], () => vanGlass(b));
    b.part('Roof ladder', [0, 2.8, 0], () => { ladder(b, -0.6, 2.74, 0.3, 3.4); beacon(b, -2.1, 2.68, -0.4); });
    b.part('Bolt badge', [0, 1.2, 1.4], () => b.prof(boltPts(1), 0.1, C.white, -1.1, 1.22, 1.04, 0.01));
    if (st === 'With tent') {
      b.part('Splice tent', [-0.6, 2, 2.6], () => { b.prof([[-1.15, 0], [1.15, 0], [1.15, 1.25], [0, 2.1], [-1.15, 1.25]], 1.9, C.white, -0.6, 0.02, 3, 0.05); b.prof([[-1.25, 1.2], [0, 2.13], [1.25, 1.2], [1.25, 1.36], [0, 2.3], [-1.25, 1.36]], 2, C.orange, -0.6, 0.02, 3, 0.01); b.box(1, 1.3, 0.06, C.ink, -0.6, 0.02, 3.96, 0.02); });
      b.part('Cones', [0.8, 0, 3], () => { cone(b, 1.5, 2.6); cone(b, 1.5, 4); cone(b, -2.6, 4); });
    }
  });

  def('install-van', 'Install van', 'Parked outside means a new customer today. The happiest thing on the map.', null, (b) => {
    b.part('Wheels', [0, 0, 0], () => { b.box(5, 0.26, 1.6, C.ink, 0, 0.34, 0, 0.05); b.wheels([1.7, -1.6], 0.94, 0.45, 0.34); });
    b.part('Body', [0, 1.2, 0], () => { vanBody(b, C.white); b.box(5.24, 0.42, 2.1, C.coral, -0.04, 0.72, 0, 0.06); });
    b.part('Glass and lights', [1.4, 1.2, 0], () => vanGlass(b));
    b.part('Bolt badge', [0, 1.2, 1.4], () => b.prof(boltPts(1.05), 0.1, C.coral, -1.1, 1.24, 1.04, 0.01));
    b.part('Roof ladder', [0, 2.6, 0], () => ladder(b, -0.6, 2.74, 0, 3.4));
    b.part('Installer with a router box', [0.4, 0, 2.4], () => { person(b, 0.4, 2.3, { vest: C.coral, hat: C.coral, turn: 0.5, arms: [[0.24, 1.15, 0.4], [-0.24, 1.15, 0.4]] }); b.sub(0.4, 0, 2.3, [0, 0.5, 0], () => { b.box(0.7, 0.42, 0.42, C.plank, 0, 0.98, 0.56, 0.03); b.box(0.72, 0.1, 0.12, C.coral, 0, 1.33, 0.56, 0.01); }); });
  }, { first: true });

  def('drill-rig', 'Directional drill', 'Pushes a pipe under the street without digging it up. Its nose points where the bore is going.', null, (b) => {
    b.part('Tracks', [0, -0.4, 0], () => { for (const s of [1, -1]) track(b, s * 0.95, 3.6); });
    b.part('Engine deck', [-0.8, 1, 0], () => { b.box(3, 0.95, 1.7, C.orange, -0.5, 0.74, 0, 0.14); b.box(1.2, 0.42, 1.4, C.orangeDark, -1.2, 1.66, 0, 0.12); for (let k = 0; k < 4; k++) b.box(0.05, 0.5, 1.2, C.ink, -2 - 0.01, 0.95, 0, 0.01); b.cyl(0.08, 0.08, 0.6, C.steelDark, -1.5, 2.05, -0.4, 8); });
    b.part('Operator', [-0.4, 1.6, 1.6], () => { b.box(0.7, 0.14, 0.7, C.ink, -0.6, 1.5, 1.02, 0.05); b.box(0.14, 0.7, 0.7, C.ink, -0.92, 1.6, 1.02, 0.05); person(b, -0.6, 1.02, { y: 0.88, turn: 1.57, arms: [[0.3, 1.0, 0.5], [-0.3, 1.0, 0.5]] }); });
    b.part('Drill frame', [0.8, 1.8, 0], () => b.sub(1, 1.5, 0, [0, 0, -0.3], () => { b.box(6.4, 0.24, 0.62, C.steel, 0, 0, 0, 0.05); for (const s of [1, -1]) b.box(6.4, 0.14, 0.1, C.steelDark, 0, 0.24, s * 0.26, 0.02); b.box(0.95, 0.62, 0.74, C.orange, -1.6, 0.3, 0, 0.1); }));
    b.part('Drill pipe', [2, 1.8, 0], () => b.sub(1, 1.5, 0, [0, 0, -0.3], () => { b.rod([-1.2, 0.56, 0], [4.1, 0.56, 0], 0.09, C.slateLight, 10); }));
    b.part('Spare pipe rack', [0, 2.6, -1.2], () => b.sub(0.4, 1.9, -0.55, [0, 0, -0.3], () => { for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) b.rod([-1.6, 0.2 + r * 0.19, -k * 0.19], [1.6, 0.2 + r * 0.19, -k * 0.19], 0.08, C.slateLight, 8); }));
    b.part('Front stake', [2.4, 0, 0], () => { b.box(0.34, 0.72, 1.7, C.orangeDark, 3.7, 0, 0, 0.06); for (const s of [1, -1]) b.cyl(0.07, 0.07, 1.1, C.steelDark, 3.7, 0, s * 0.6, 8); });
  });

  def('mini-digger', 'Mini digger', 'Digs pits and trenches. On rocky streets it swaps the bucket for a breaker.', ['Bucket', 'Rock breaker'], (b, st) => {
    b.part('Tracks', [0, -0.4, 0], () => { for (const s of [1, -1]) track(b, s * 0.8, 2.6, 0.62); b.box(1.4, 0.3, 1.2, C.ink, 0, 0.3, 0, 0.05); });
    b.part('Dozer blade', [1.4, -0.4, 0], () => { b.box(0.16, 0.62, 2.2, C.orange, 1.75, 0.06, 0, 0.04); for (const s of [1, -1]) b.box(0.7, 0.12, 0.12, C.steelDark, 1.4, 0.3, s * 0.4, 0.02); });
    b.part('House', [-0.8, 0.9, 0], () => { b.cyl(0.6, 0.66, 0.2, C.steelDark, 0, 0.6, 0, 18); b.box(2.1, 0.75, 1.75, C.orange, -0.35, 0.78, 0, 0.3); b.box(0.75, 0.6, 1.6, C.orangeDark, -0.98, 1.4, 0, 0.24); });
    b.part('Cab', [-0.4, 2.4, -0.2], () => { b.box(1.1, 1.5, 1.05, C.glass, 0.0, 1.5, -0.3, 0.14); for (const x of [-0.5, 0.5]) for (const z of [-0.78, 0.18]) b.box(0.11, 1.52, 0.11, C.orange, x, 1.5, z, 0.02); b.box(1.32, 0.16, 1.26, C.orange, 0, 3, -0.3, 0.12); beacon(b, -0.3, 3.16, -0.3); });
    b.part('Boom', [0.9, 1.4, 0.4], () => { b.rod([0.55, 1.35, 0.5], [2.1, 2.95, 0.5], 0.17, C.orange, 8); b.rod([2.1, 2.95, 0.5], [2.75, 2.5, 0.5], 0.15, C.orange, 8); b.rod([0.85, 1.25, 0.5], [1.75, 2.35, 0.5], 0.07, C.steel, 8); b.ball(0.2, C.steelDark, 2.75, 2.5, 0.5, 1, 1, 1, 1); });
    b.part('Arm', [1.9, 1, 0.4], () => { b.rod([2.75, 2.5, 0.5], [3.35, 1.05, 0.5], 0.13, C.orange, 8); b.rod([2.4, 2.86, 0.5], [2.98, 2.3, 0.5], 0.06, C.steel, 8); });
    if (st === 'Bucket') b.part('Bucket', [2.8, 0.2, 0.4], () => { b.prof([[0, 0.75], [0.62, 0.66], [0.74, 0.12], [0.34, -0.16], [-0.2, 0.06]], 0.95, C.steelDark, 3.02, 0.34, 0.5, 0.05); for (const s of [-0.3, 0, 0.3]) b.box(0.3, 0.09, 0.1, C.steel, 2.84, 0.32, 0.5 + s, 0.01); });
    else b.part('Breaker', [2.8, 0.2, 0.4], () => { b.box(0.42, 0.86, 0.42, C.ink, 3.42, 0.5, 0.5, 0.06); b.cyl(0.11, 0.03, 0.62, C.steel, 3.42, -0.04, 0.5, 8); b.stone(0.42, C.rock, 3.5, 0.02, 0.6, 1.4, 0.5, 1, 1); b.stone(0.22, C.rockDark, 2.9, 0.06, 0.95, 1, 0.8, 1, 2); });
  });

  def('reel-trailer', 'Cable reel trailer', 'Purple means the overhead crew, teal means the underground crew. It empties as the route fills in.', ['Overhead cable', 'Underground cable'], (b, st) => {
    const cable = st === 'Overhead cable' ? C.purple : C.teal;
    b.part('Trailer frame', [0, 0, 0], () => { for (const s of [1, -1]) { b.box(3.6, 0.2, 0.18, C.amber, 0, 0.52, s * 0.92, 0.03); } b.box(0.18, 0.2, 2, C.amber, -1.75, 0.52, 0, 0.03); b.rod([1.75, 0.62, 0.9], [3.1, 0.62, 0], 0.09, C.amber); b.rod([1.75, 0.62, -0.9], [3.1, 0.62, 0], 0.09, C.amber); b.ball(0.16, C.steelDark, 3.15, 0.62, 0, 1, 1, 1, 1); b.cyl(0.06, 0.06, 0.6, C.steelDark, 2.7, 0.04, 0, 8); });
    b.part('Wheels', [0, -0.3, 0], () => b.wheels([-0.4], 1.22, 0.42, 0.3));
    b.part('Reel stands', [0, 0.8, 0], () => { for (const s of [1, -1]) { b.rod([-0.9, 0.7, s * 0.92], [0, 1.9, s * 0.92], 0.08, C.amberDark); b.rod([0.9, 0.7, s * 0.92], [0, 1.9, s * 0.92], 0.08, C.amberDark); } b.rod([0, 1.9, -1.1], [0, 1.9, 1.1], 0.09, C.steel, 10); });
    b.part('Wooden reel', [0, 2.4, 0], () => reel(b, 0, 1.9, 0, 1.28, 1.5, cable, cable === C.purple ? C.purpleLight : C.tealLight));
    b.part('Cable tail', [-1.4, 1.2, 0], () => b.wire([[-0.7, 2.55, 0], [-1.7, 2.3, 0.05], [-2.4, 1.1, 0.2], [-3.2, 0.12, 0.3], [-4, 0.1, 0.2]], 0.09, cable, 26));
  });

  def('crew', 'Crew', 'Little people make the work readable: climbing, splicing, waving traffic past.', ['Lineworker', 'Splicer', 'Flagger'], (b, st) => {
    b.turf(1.5);
    if (st === 'Lineworker') {
      b.part('Lineworker', [0, 0, 0], () => person(b, 0, 0, { turn: 0.3, arms: [[0.44, 1.05, 0.2], [-0.42, 1.15, 0.24]] }));
      b.part('Tool belt', [0, 0, 1.3], () => { b.cyl(0.34, 0.34, 0.13, C.woodDark, 0, 0.78, 0, 14); for (const a of [-0.5, 0.5, 1.4]) b.box(0.15, 0.24, 0.12, C.woodDark, Math.sin(a) * 0.36, 0.62, Math.cos(a) * 0.36, 0.02); });
      b.part('Coil on the shoulder', [1.1, 0.4, 0], () => { for (const k of [0, 0.1]) b.ring(0.36, 0.055, k ? C.purpleLight : C.purple, 0.36 + k, 1.25, -0.05, [0, 1.3, 0.2]); });
    } else if (st === 'Splicer') {
      b.part('Splicer', [-0.8, 0, 0], () => person(b, -0.35, 0, { turn: 0.9, vest: C.purple, hat: C.white, skin: C.skin2, arms: [[0.2, 1.1, 0.5], [-0.2, 1.1, 0.5]] }));
      b.part('Workbench', [0.9, 0, 0], () => { b.box(0.8, 0.08, 1.1, C.plank, 0.62, 0.92, 0.12, 0.03); for (const x of [0.32, 0.92]) for (const z of [-0.32, 0.56]) b.box(0.07, 0.92, 0.07, C.steelDark, x, 0, z, 0.01); });
      b.part('Fusion splicer', [0.9, 1, 0], () => { b.box(0.44, 0.24, 0.36, C.ink, 0.6, 1, 0.1, 0.04); b.box(0.3, 0.05, 0.24, C.glow, 0.6, 1.24, 0.1, 0.02, { glow: 0.9 }); });
      b.part('Fiber ends', [0.9, 1.7, 0.5], () => { b.wire([[0.6, 1.14, 0.3], [0.62, 1.1, 0.6], [0.7, 0.5, 0.85], [0.6, 0.05, 1]], 0.03, C.purple, 14); b.wire([[0.6, 1.14, -0.1], [0.62, 1.1, -0.4], [0.7, 0.5, -0.75], [0.6, 0.05, -0.95]], 0.03, C.tealLight, 14); });
    } else {
      b.part('Flagger', [0, 0, 0], () => person(b, -0.1, 0, { turn: 0.35, hat: C.orange, vest: C.yellow, skin: C.skin3, arms: [[0.62, 1.32, 0.22], [-0.46, 1.0, 0.15]] }));
      b.part('Sign', [1, 0.6, 0.3], () => { b.rod([0.55, 0.05, 0.16], [0.55, 2.2, 0.16], 0.04, C.plank); const m = b.cyl(0.46, 0.46, 0.07, C.orange, 0.55, 2.2, 0.16, 8); m.rotation.set(Math.PI / 2, 0, 0); m.position.y = 2.5; const n = b.cyl(0.36, 0.36, 0.085, C.white, 0.55, 2.5, 0.15, 8); n.rotation.x = Math.PI / 2; });
    }
  });

  def('rival-van', 'Cable company van', 'The competition. When it turns up in your neighborhood, a promo is on its way.', null, (b) => {
    b.part('Wheels', [0, 0, 0], () => { b.box(5, 0.26, 1.6, C.ink, 0, 0.34, 0, 0.05); b.wheels([1.7, -1.6], 0.94, 0.45, 0.34); });
    b.part('Body', [0, 1.2, 0], () => { vanBody(b, C.rival); b.box(5.24, 0.3, 2.1, C.rivalDark, -0.04, 0.6, 0, 0.06); });
    b.part('Glass and lights', [1.4, 1.2, 0], () => vanGlass(b));
    b.part('Coax badge', [0, 1.2, 1.4], () => { b.ring(0.42, 0.09, C.white, -1.1, 1.78, 1.06); b.ball(0.14, C.white, -1.1, 1.78, 1.07, 1, 1, 0.5, 1); });
    b.part('Roof ladder', [0, 2.6, 0], () => ladder(b, -0.6, 2.74, 0, 3.4));
  });

  def('town-car', 'Town cars', 'Slow traffic, so the streets feel lived in. They could queue where you’re digging up the road.', ['Amber', 'Mint', 'Sky'], (b, st) => {
    const col = { Amber: C.amber, Mint: '#8FD6B4', Sky: '#8FBFE8' }[st];
    b.part('Wheels', [0, 0, 0], () => { b.box(3.4, 0.24, 1.3, C.ink, 0, 0.26, 0, 0.05); b.wheels([1.15, -1.15], 0.78, 0.38, 0.28); });
    b.part('Body', [0, 0.9, 0], () => { b.box(4, 0.72, 1.75, col, 0, 0.36, 0, 0.42); for (const s of [1, -1]) { b.box(0.1, 0.2, 0.34, '#FFF1B8', 1.94, 0.66, s * 0.52, 0.03, { glow: 0.4 }); b.box(0.1, 0.18, 0.3, C.red, -1.94, 0.68, s * 0.52, 0.03); } });
    b.part('Cabin', [0, 2, 0], () => { b.prof([[-1.25, 0], [1.05, 0], [0.5, 0.78], [-0.95, 0.78]], 1.5, C.glass, -0.1, 1.06, 0, 0.1); b.box(1.36, 0.12, 1.4, col, -0.32, 1.8, 0, 0.18); });
  });
});
