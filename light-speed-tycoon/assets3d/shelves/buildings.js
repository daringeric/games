// Homes, apartments and shops. The roof (or awning, or parapet) carries the
// service state in the map's own colours: grey not passed, amber passed, coral
// customer. The street side is +z: front walk, door and driveway all face it.
createKit.shelf('homes', ({ def, C, SERVICE, HOME_STATES }) => {
  const lot = (b, w = 13, d = 13, path = 0, drive = null) => b.part('Lot', [0, -0.9, 0], () => {
    b.box(w, 0.2, d, C.lawn, 0, -0.2, 0, 0.7);
    b.box(1.1, 0.04, d / 2 - 2.6, C.road, path, 0, d / 4 + 1.2, 0.05);
    if (drive !== null) b.box(2.7, 0.04, d / 2 - 0.4, C.concrete, drive, 0, d / 4 + 0.1, 0.05);
  }, true);
  const bush = (b, x, z, r = 0.5) => b.ball(r, C.leaf, x, r * 0.62, z, 1.1, 0.85, 1, 1);
  const fiberBox = (b, st, x, y, z) => { if (st === 'Customer') b.part('Home fiber box', [1.4, 0.4, 0.6], () => { b.box(0.16, 0.7, 0.5, C.slateLight, x, y, z, 0.05); b.box(0.06, 0.13, 0.13, C.glow, x + 0.1, y + 0.45, z, 0.02, { glow: 0.9 }); }); };
  const stepAndDoor = (b, x, z, color) => { b.pane(1.05, 2.05, x, 0.25, z, 'z', color); b.box(1.9, 0.24, 1.1, C.concrete, x, 0, z + 0.5, 0.06); b.cyl(0.05, 0.05, 0.05, C.amber, x + 0.36, 1.25, z + 0.1, 8); };

  def('cottage', 'Cottage', 'The small family home. Most of the town is this size.', HOME_STATES, (b, st) => {
    const s = SERVICE[st];
    lot(b);
    b.part('Walls', [0, 0, 0], () => { b.box(8, 3, 6, s.wall, 0, 0, -1.4, 0.12); b.box(8.1, 0.36, 6.1, C.concreteDark, 0, 0, -1.4, 0.12); });
    b.part('Roof', [0, 2.8, 0], () => b.gable(8, 6, 2.3, s.main, s.wall, 0, 2.95, -1.4, 0.55, s.dark));
    b.part('Chimney', [0.8, 4.6, 0], () => { b.box(0.8, 2.1, 0.8, '#C98B6B', 2.3, 4, -2.6, 0.04); b.box(1, 0.22, 1, C.creamShade, 2.3, 6.1, -2.6, 0.05); });
    b.part('Porch', [0, 0.4, 3], () => { b.box(3, 0.24, 1.7, C.concrete, 0, 0, 2.4, 0.08); for (const x of [-1.25, 1.25]) b.box(0.2, 2.3, 0.2, C.white, x, 0.2, 3, 0.03); b.box(3.4, 0.22, 2, s.dark, 0, 2.5, 2.4, 0.08); });
    b.part('Door and windows', [0, 0, 1.7], () => { stepAndDoor(b, 0, 1.64, s.dark); b.pane(1.4, 1.2, -2.6, 1.1, 1.64); b.pane(1.4, 1.2, 2.6, 1.1, 1.64); b.pane(1.2, 1.2, 4.03, 1.1, -0.4, 'x'); b.pane(1.2, 1.2, 4.03, 1.1, -3, 'x'); });
    fiberBox(b, st, 4.1, 1.2, 1);
    b.part('Garden', [0, -0.3, 2.2], () => { bush(b, -3.5, 2.4); bush(b, -2.5, 2.5, 0.4); bush(b, 2.7, 2.5, 0.45); bush(b, 3.6, 2.3, 0.52); });
  }, { first: true, show: 2 });

  def('ranch', 'Ranch house', 'Long and low with a carport, for the wider lots at the edge of town.', HOME_STATES, (b, st) => {
    const s = SERVICE[st];
    lot(b, 14, 12, -2.2, 4.2);
    b.part('Walls', [0, 0, 0], () => { b.box(8.4, 2.7, 5.4, s.wall, -1.8, 0, -1.6, 0.12); b.box(8.5, 0.36, 5.5, '#C98B6B', -1.8, 0, -1.6, 0.12); });
    b.part('Roof', [0, 2.6, 0], () => { b.hip(8.4, 5.4, 1.7, s.main, -1.8, 2.7, -1.6, 0.6); });
    b.part('Carport', [2, 1.2, 0], () => { b.box(3.9, 0.24, 5.2, s.dark, 4.3, 2.55, -1.5, 0.1); for (const [x, z] of [[6, 0.8], [6, -3.8]]) b.box(0.22, 2.55, 0.22, C.white, x, 0, z, 0.03); });
    b.part('Door and windows', [0, 0, 1.7], () => { stepAndDoor(b, -2.2, 1.14, s.dark); b.pane(2.4, 1.2, -4.4, 0.95, 1.14); b.pane(1.5, 1.2, 0.6, 0.95, 1.14); b.pane(1.4, 1.1, 2.43, 1, -1.6, 'x'); });
    fiberBox(b, st, 2.5, 1.1, 0.4);
    b.part('Garden', [0, -0.3, 2.2], () => { bush(b, -5.4, 2); bush(b, -4.4, 2.1, 0.42); bush(b, 0.7, 2, 0.46); });
  }, { show: 1 });

  def('two-story', 'Two-story house', 'A bigger family home with a garage. Breaks up the rows so streets don’t look stamped.', HOME_STATES, (b, st) => {
    const s = SERVICE[st];
    lot(b, 13, 13, -1.6, 3.8);
    b.part('Ground floor', [0, 0, 0], () => { b.box(6.6, 2.8, 6.2, s.wall, -1.6, 0, -1.6, 0.12); b.box(6.7, 0.34, 6.3, C.concreteDark, -1.6, 0, -1.6, 0.12); });
    b.part('Upper floor', [0, 1.7, 0], () => { b.box(6.8, 0.24, 6.4, s.dark, -1.6, 2.75, -1.6, 0.1); b.box(6.6, 2.7, 6.2, s.wall, -1.6, 2.95, -1.6, 0.12); b.pane(1.2, 1.25, -3.3, 3.75, 1.54); b.pane(1.2, 1.25, 0.1, 3.75, 1.54); b.pane(1.2, 1.25, 1.73, 3.75, -1.6, 'x'); });
    b.part('Roof', [0, 4.2, 0], () => b.gable(6.6, 6.2, 2.3, s.main, s.wall, -1.6, 5.6, -1.6, 0.5, s.dark));
    b.part('Garage', [2.2, 0, 0], () => { b.box(3.9, 2.6, 5.4, s.wall, 3.7, 0, -1.8, 0.1); b.hip(3.9, 5.4 * 0.72, 1.1, s.main, 3.7, 2.6, -1.8, 0.4); b.box(4.6, 0.22, 6.2, s.main, 3.7, 2.55, -1.8, 0.05); b.box(2.9, 2.05, 0.12, C.white, 3.7, 0.06, 0.9, 0.04); for (const y of [0.5, 1, 1.5]) b.box(2.7, 0.05, 0.05, C.grey, 3.7, y, 0.98, 0.01); });
    b.part('Door and windows', [0, 0, 1.7], () => { stepAndDoor(b, -1.6, 1.54, s.dark); b.pane(1.3, 1.25, -3.6, 1, 1.54); b.pane(1.1, 1.25, 0.5, 1, 1.54); b.box(2.1, 0.18, 1.2, s.dark, -1.6, 2.5, 2.1, 0.06); });
    fiberBox(b, st, 5.72, 1.1, 0.2);
    b.part('Garden', [0, -0.3, 2.2], () => { bush(b, -4.4, 2.3); bush(b, -3.4, 2.4, 0.42); bush(b, 0.6, 2.3, 0.44); });
  }, { show: 2 });

  def('farmhouse', 'Farmhouse', 'The rural edge: one home, a long way from the next. You can see why the drop costs more.', HOME_STATES, (b, st) => {
    const s = SERVICE[st];
    b.part('Lot', [0, -0.9, 0], () => { b.box(18, 0.2, 14, C.grass, 0, -0.2, 0, 0.9); b.box(1.8, 0.04, 6.4, C.sand, -3.6, 0, 3.8, 0.05); for (let i = 0; i < 4; i++) b.box(7, 0.14, 0.5, i % 2 ? C.leaf : C.soil, 4.8, 0, 2.6 + i * 1.05, 0.06); }, true);
    b.part('Walls', [0, 0, 0], () => { b.box(6.4, 3.2, 6, s.wall, -3.6, 0, -2.2, 0.1); });
    b.part('Roof', [0, 2.6, 0], () => b.gable(6.4, 6, 2.9, s.main, s.wall, -3.6, 3.15, -2.2, 0.55, s.dark));
    b.part('Wraparound porch', [0, 0.3, 2.8], () => { b.box(7.4, 0.26, 2, C.plank, -3.6, 0, 1.7, 0.06); b.box(7.6, 0.2, 2.1, s.dark, -3.6, 2.5, 1.7, 0.06); for (const x of [-7, -4.8, -2.4, -0.2]) b.box(0.18, 2.3, 0.18, C.white, x, 0.24, 2.5, 0.02); });
    b.part('Door and windows', [0, 0, 1.6], () => { b.pane(1.1, 2, -3.6, 0.3, 0.84, 'z', s.dark); b.pane(1, 1.2, -5.6, 1, 0.84); b.pane(1, 1.2, -1.6, 1, 0.84); b.pane(1.1, 1.2, -0.37, 1.1, -2.2, 'x'); });
    b.part('Barn', [2.4, 0, 0], () => { b.box(5, 3.2, 4.6, '#B9543F', 5, 0, -3.6, 0.08); b.gable(5, 4.6, 2, C.greyRoof, '#B9543F', 5, 3.15, -3.6, 0.35, '#B9B1A1'); b.box(2.3, 2.4, 0.1, C.white, 5, 0.04, -1.26, 0.03); b.box(1.9, 2.1, 0.12, '#A34735', 5, 0.12, -1.25, 0.02); });
    b.part('Silo', [3.4, 1.4, -0.6], () => { b.cyl(1.05, 1.05, 5.6, C.steel, 1.35, 0, -5, 18); b.dome(1.05, C.steelDark, 1.35, 5.6, -5, 18); });
    fiberBox(b, st, -0.3, 1.2, 0.2);
  }, { show: 0 });

  def('house-frame', 'New house going up', 'The town is growing: a home is coming here soon. A good reason to have cable on this street already.', ['Framing', 'Foundation'], (b, st) => {
    b.part('Dirt lot', [0, -0.9, 0], () => { b.box(13, 0.2, 13, C.sand, 0, -0.2, 0, 0.7); b.box(2.6, 0.04, 4.4, C.soil, 3.4, 0, 4, 0.05); }, true);
    b.part('Foundation', [0, 0, 0], () => { b.box(8, 0.4, 6, C.concrete, 0, 0, -1.4, 0.06); if (st === 'Foundation') for (const x of [-3, -1, 1, 3]) b.cyl(0.05, 0.05, 0.7, C.steelDark, x, 0.36, 1.2, 6); });
    if (st === 'Framing') {
      b.part('Wall frame', [0, 1.4, 0], () => {
        for (const z of [1.45, -4.25]) { for (let x = -3.85; x <= 3.9; x += 1.1) b.box(0.14, 2.7, 0.14, C.plank, x, 0.4, z, 0.02); for (const y of [0.4, 2.98]) b.box(7.9, 0.14, 0.18, C.plank, 0, y, z, 0.02); }
        for (const x of [3.85, -3.85]) { for (let z = -3.2; z < 1.2; z += 1.1) b.box(0.14, 2.7, 0.14, C.plank, x, 0.4, z, 0.02); b.box(0.18, 0.14, 5.8, C.plank, x, 2.98, -1.4, 0.02); }
      });
      b.part('Roof trusses', [0, 3.6, 0], () => { for (let x = -3.85; x <= 3.9; x += 1.54) { b.rod([x, 3.1, 1.7], [x, 5.3, -1.4], 0.08, C.plank, 5); b.rod([x, 3.1, -4.5], [x, 5.3, -1.4], 0.08, C.plank, 5); } b.box(8, 0.16, 0.14, C.plank, 0, 5.26, -1.4, 0.02); });
    }
    b.part('Lumber stack', [-1.4, 0, 1.8], () => { for (let r = 0; r < 3; r++) for (let i = 0; i < 4 - r; i++) b.box(3.4, 0.2, 0.34, r % 2 ? C.plank : '#E5BD86', -3, 0.1 + r * 0.21, 3.8 + i * 0.38 + r * 0.19, 0.02); for (const x of [-4.2, -1.8]) b.box(0.2, 0.12, 1.7, C.woodDark, x, 0, 4.4, 0.02); });
    b.part('Conduit stub', [0.6, 0.6, 1.8], () => { b.cyl(0.14, 0.14, 1.1, C.orange, 1.6, 0, 2.6, 10); b.cyl(0.17, 0.17, 0.12, C.white, 1.6, 0.8, 2.6, 10); });
  });
});

createKit.shelf('places', ({ def, C, SERVICE, HOME_STATES }) => {
  const APT_STATES = ['Not passed', 'Passed', 'Some customers', 'Every unit'];
  const aptTone = (st) => SERVICE[st === 'Not passed' || st === 'Passed' ? st : 'Customer'];
  /** Coral-lit windows show how many units subscribe. */
  const isLit = (st, i) => st === 'Every unit' || (st === 'Some customers' && (i * 7) % 5 < 2);
  const paneFor = (b, st, i, w, h, x, y, z, face) => (isLit(st, i) ? b.pane(w, h, x, y, z, face, C.lit, C.coral, { glow: 0.35 }) : b.pane(w, h, x, y, z, face));
  const wallBox = (b, x, z) => b.part('Fiber box on the street side', [1.2, 0.2, 2.2], () => { b.box(0.95, 1.35, 0.32, C.teal, x, 0.75, z, 0.07); b.box(0.6, 0.11, 0.06, C.glow, x, 1.82, z + 0.17, 0.03, { glow: 0.8 }); b.cyl(0.08, 0.08, 0.8, C.tealLight, x, 0, z, 8); });
  const parking = (b, W, D, bays, z) => b.part('Lot and parking', [0, -1.1, 0], () => { b.box(W, 0.22, D, C.plaza, 0, -0.22, 0, 0.8); for (let i = 0; i <= bays; i++) b.box(0.13, 0.03, 3, C.white, -W / 2 + 1.4 + i * 2.7, 0, z, 0.01); }, true);

  def('walk-up', 'Walk-up apartments', '8 to 15 homes on one splitter port. Lit windows are the units paying you.', APT_STATES, (b, st) => {
    const s = aptTone(st); let i = 0;
    parking(b, 18, 15, 3, 5.6);
    for (let f = 0; f < 2; f++) b.part(f ? 'Second floor' : 'Ground floor', [0, f * 2, 0], () => {
      const y = f * 3;
      b.box(14, 3, 7.4, f ? '#E8DCC6' : '#DDCDB2', 0, y, -2.4, 0.08); b.box(14.14, 0.2, 7.54, s.dark, 0, y + 2.86, -2.4, 0.08);
      for (const x of [-5.6, -3.2, 3.2, 5.6]) paneFor(b, st, i++, 1.3, 1.3, x, y + 1, 1.34);
      for (const z of [-4.4, -2.2, 0]) paneFor(b, st, i++, 1.2, 1.3, 7.04, y + 1, z, 'x');
    });
    b.part('Stairs and landing', [0, 0.6, 3.2], () => { b.box(4, 0.2, 1.7, C.concrete, 0, 3, 2.1, 0.04); for (let k = 0; k < 8; k++) b.box(1.3, 0.16, 0.5, C.concrete, 1.9 - k * 0.42, 0.3 + k * 0.36, 2.5, 0.02).rotation.y = Math.PI / 2; for (const x of [-1.9, 1.9]) b.box(0.18, 6.2, 0.18, C.white, x, 0, 2.8, 0.02); b.box(4, 0.1, 0.1, C.white, 0, 4.1, 2.85, 0.02); b.pane(1.1, 2, -0.9, 0.1, 1.34, 'z', s.dark); b.pane(1.1, 2, -0.9, 3.2, 1.34, 'z', s.dark); });
    b.part('Roof', [0, 5, 0], () => { b.hip(14, 7.4, 2, s.main, 0, 6, -2.4, 0.6); });
    wallBox(b, 6.6, 1.5);
  }, { show: 2 });

  def('mid-rise', 'Mid-rise apartments', '16 to 30 homes. Worth a detour, once you know which street serves it.', APT_STATES, (b, st) => {
    const s = aptTone(st); let i = 0;
    parking(b, 17, 16, 3, 6);
    b.part('Lobby floor', [0, 0, 0], () => { b.box(12, 3.4, 8.4, C.slateDark, 0, 0, -2.4, 0.14); b.pane(3, 2.5, -2, 0.12, 1.84, 'z', C.glass); b.box(0.12, 2.5, 0.1, C.white, -2, 0.12, 1.94, 0.01); b.pane(2.2, 1.4, 2.4, 1, 1.84); b.pane(2.2, 1.4, 6.04, 1, -2.4, 'x'); });
    b.part('Entrance canopy', [0, 0.6, 2.6], () => { b.box(4.4, 0.24, 1.9, s.main, -2, 2.85, 2.6, 0.1); for (const x of [-3.9, -0.1]) b.cyl(0.08, 0.08, 2.85, C.white, x, 0, 3.3, 8); });
    for (let f = 0; f < 4; f++) b.part(`Floor ${f + 2}`, [0, 1.3 + f * 1.3, 0], () => {
      const y = 3.4 + f * 2.9;
      b.box(12, 2.9, 8.4, C.slate, 0, y, -2.4, 0.14); b.box(12.16, 0.2, 8.56, C.slateLight, 0, y, -2.4, 0.14);
      for (const x of [-4.5, -1.5, 1.5, 4.5]) paneFor(b, st, i++, 1.5, 1.45, x, y + 0.85, 1.84);
      for (const z of [-5, -2.4, 0.2]) paneFor(b, st, i++, 1.4, 1.45, 6.04, y + 0.85, z, 'x');
      for (const x of [-4.5, 4.5]) { b.box(2.2, 0.14, 1.1, C.concrete, x, y + 0.45, 2.3, 0.03); b.box(2.2, 0.09, 0.08, C.white, x, y + 1.2, 2.8, 0.02); for (const k of [-1, 0, 1]) b.box(0.06, 0.7, 0.06, C.white, x + k, y + 0.55, 2.8, 0.01); }
    });
    b.part('Roof edge', [0, 8, 0], () => { b.box(12.4, 0.6, 8.8, s.main, 0, 15, -2.4, 0.16); b.box(11.4, 0.12, 7.8, C.creamShade, 0, 15.52, -2.4, 0.1); });
    b.part('Roof machinery', [0, 9.4, 0], () => { b.box(2.8, 1.9, 2.6, C.slateLight, -3, 15.6, -3.6, 0.1); for (const x of [1.2, 3.4]) { b.box(1.5, 0.95, 1.5, C.steel, x, 15.6, -3.4, 0.1); b.cyl(0.5, 0.5, 0.1, C.steelDark, x, 16.55, -3.4, 14); } });
    wallBox(b, 5.2, 2);
  }, { first: true, show: 2 });

  def('tower', 'Apartment tower', '31 to 48 homes in one stop. The landmark everyone wires first.', APT_STATES, (b, st) => {
    const s = aptTone(st); let i = 0;
    parking(b, 17, 17, 3, 6.6);
    b.part('Podium', [0, 0, 0], () => { b.box(13, 3.6, 10.6, C.slateDark, 0, 0, -1.6, 0.2); b.box(13.3, 0.36, 10.9, s.main, 0, 3.5, -1.6, 0.2); b.pane(3.4, 2.6, 0, 0.12, 3.74, 'z', C.glass); b.pane(2.2, 1.5, -4.4, 1, 3.74); b.pane(2.2, 1.5, 4.4, 1, 3.74); b.box(4.6, 0.24, 1.7, C.white, 0, 2.9, 4.4, 0.1); });
    for (let g = 0; g < 4; g++) b.part(`Floors ${g * 2 + 2} and ${g * 2 + 3}`, [0, 1.4 + g * 1.4, 0], () => {
      const y = 3.86 + g * 5.4;
      b.box(9.4, 5.4, 8, g % 2 ? C.slate : '#A9BDCF', 0, y, -2, 0.5); b.box(9.56, 0.24, 8.16, C.slateLight, 0, y, -2, 0.5);
      for (const f of [0, 1]) { for (const x of [-3, 0, 3]) paneFor(b, st, i++, 1.8, 1.5, x, y + 0.8 + f * 2.6, 2.04); for (const z of [-4.4, -2, 0.4]) paneFor(b, st, i++, 1.6, 1.5, 4.74, y + 0.8 + f * 2.6, z, 'x'); }
    });
    b.part('Crown', [0, 8.6, 0], () => { b.box(9.9, 0.8, 8.5, s.main, 0, 25.46, -2, 0.5); b.box(5.4, 2.2, 4.6, C.slateLight, 0, 26.2, -2.2, 0.3); b.box(5.7, 0.3, 4.9, s.dark, 0, 28.4, -2.2, 0.3); });
    b.part('Mast', [0, 10.6, 0], () => { b.cyl(0.06, 0.13, 4, C.steel, 0, 28.7, -2.2, 8); b.ball(0.24, C.red, 0, 32.8, -2.2, 1, 1, 1, 1, { glow: 0.7 }); });
    wallBox(b, 5.9, 3.8);
  }, { show: 3 });

  const awning = (b, s, w, x, y, z, n) => { for (let k = 0; k < n; k++) { const m = b.box(w / n, 0.14, 1.5, k % 2 ? C.white : s.main, x - w / 2 + (k + 0.5) * (w / n), y, z, 0.02); m.rotation.x = 0.32; } };

  def('corner-shop', 'Corner shop', 'Businesses pay more than homes. The striped awning carries the service color.', HOME_STATES, (b, st) => {
    const s = SERVICE[st];
    b.part('Lot', [0, -0.9, 0], () => b.box(12, 0.22, 12, C.plaza, 0, -0.22, 0, 0.6), true);
    b.part('Walls', [0, 0, 0], () => { b.box(9, 4.2, 7, s.wall, 0, 0, -1.4, 0.12); b.box(9.1, 0.5, 7.1, C.creamShade, 0, 0, -1.4, 0.12); });
    b.part('Shop window', [0, 0, 1.8], () => { b.pane(3.4, 1.9, -2.4, 0.85, 2.14); b.pane(1.2, 2.4, 0.6, 0.2, 2.14, 'z', C.glass, s.dark); b.pane(1.9, 1.9, 3, 0.85, 2.14); b.pane(2.6, 1.7, 4.54, 1, -1.4, 'x'); for (const [x, c] of [[-3.4, C.coral], [-2.6, C.amber], [-1.8, C.tealLight]]) b.box(0.5, 0.6, 0.12, c, x, 0.92, 2.26, 0.04); });
    b.part('Striped awning', [0, 0.8, 3], () => awning(b, s, 9.2, 0, 3.05, 2.8, 11));
    b.part('Roof', [0, 2.6, 0], () => { b.box(9.4, 0.6, 7.4, C.creamShade, 0, 4.15, -1.4, 0.12); b.box(8.5, 0.1, 6.5, s.main, 0, 4.72, -1.4, 0.1); b.box(1.5, 0.95, 1.4, C.steel, 2.4, 4.8, -2.6, 0.1); b.cyl(0.48, 0.48, 0.08, C.steelDark, 2.4, 5.75, -2.6, 14); });
    b.part('Crates', [1.6, 0, 2.2], () => { for (const [x, c] of [[-3.9, C.coral], [-2.8, C.leaf]]) { b.box(0.9, 0.5, 0.7, C.plank, x, 0, 3.4, 0.04); for (let k = 0; k < 4; k++) b.ball(0.18, c, x - 0.24 + (k % 2) * 0.46, 0.56, 3.26 + (k >> 1) * 0.28, 1, 1, 1, 1); } });
  }, { show: 2 });

  def('diner', 'Diner', 'A chrome-trimmed local spot. Gives a commercial street its own shape.', HOME_STATES, (b, st) => {
    const s = SERVICE[st];
    b.part('Lot', [0, -0.9, 0], () => { b.box(15, 0.22, 11, C.plaza, 0, -0.22, 0, 0.6); for (let i = 0; i < 5; i++) b.box(0.13, 0.03, 2.6, C.white, -5.4 + i * 2.7, 0, 3.8, 0.01); }, true);
    b.part('Body', [0, 0, 0], () => { b.box(12, 3.6, 5.4, s.wall, 0, 0, -1.8, 1.3); b.box(12.16, 0.9, 5.56, s.main, 0, 0.35, -1.8, 1.34); for (const y of [1.28, 3.1]) b.box(12.24, 0.14, 5.64, C.steel, 0, y, -1.8, 1.36); });
    b.part('Window band', [0, 0, 1.8], () => { for (const x of [-4.2, -2.2, 2.2, 4.2]) b.pane(1.7, 1.35, x, 1.55, 0.92); b.pane(1.3, 2.4, 0, 0.3, 0.98, 'z', C.glass, s.dark); b.pane(2, 1.35, 6.02, 1.55, -1.8, 'x'); });
    b.part('Roof', [0, 2.4, 0], () => { b.box(12.5, 0.4, 5.9, C.steel, 0, 3.58, -1.8, 1.4); b.box(11.4, 0.22, 4.8, C.cream, 0, 3.95, -1.8, 1.2); b.box(1.6, 0.8, 1.4, C.steelDark, -3.4, 4.1, -2.4, 0.1); });
    b.part('Cup sign', [0, 4.4, 1], () => { for (const x of [1.4, 3]) b.cyl(0.08, 0.08, 1.4, C.steelDark, x, 4.1, -0.6, 8); b.cyl(0.95, 0.7, 1.35, C.white, 2.2, 5.3, -0.6, 18); b.cyl(0.84, 0.84, 0.08, '#8A5A3C', 2.2, 6.6, -0.6, 18); b.cyl(0.97, 0.87, 0.3, s.main, 2.2, 5.85, -0.6, 18); b.ring(0.38, 0.12, C.white, 3.2, 6.02, -0.6); });
  }, { show: 1 });

  def('office', 'Office block', 'A business that will ask for more than a home plan. The natural place for business-grade service later.', HOME_STATES, (b, st) => {
    const s = SERVICE[st];
    b.part('Lot', [0, -1, 0], () => b.box(14, 0.22, 13, C.plaza, 0, -0.22, 0, 0.6), true);
    for (let f = 0; f < 3; f++) b.part(['Ground floor', 'Middle floor', 'Top floor'][f], [0, f * 1.8, 0], () => {
      const y = f * 3.1;
      b.box(10, 3.1, 7.6, s.wall, 0, y, -1.8, 0.4); b.box(9.2, 1.7, 7.72, C.glass, 0, y + 0.8, -1.8, 0.4); b.box(10.12, 1.7, 6.8, C.glass, 0, y + 0.8, -1.8, 0.4);
      for (let k = -2; k <= 2; k++) b.box(0.14, 1.8, 7.84, C.white, k * 1.85, y + 0.75, -1.8, 0.02); for (let k = -1; k <= 1; k++) b.box(10.24, 1.8, 0.14, C.white, 0, y + 0.75, -1.8 + k * 1.8, 0.02);
    });
    b.part('Entrance', [0, 0.4, 2.8], () => { b.pane(2.2, 2.5, 0, 0.1, 2.08, 'z', C.slateDark, C.white); b.box(3.6, 0.26, 1.7, s.main, 0, 2.8, 2.8, 0.1); });
    b.part('Roof', [0, 5.4, 0], () => { b.box(10.4, 0.6, 8, s.main, 0, 9.3, -1.8, 0.4); b.box(9.4, 0.1, 7, C.creamShade, 0, 9.84, -1.8, 0.3); for (const x of [-2.2, 0.4]) { b.box(1.7, 1, 1.7, C.steel, x, 9.9, -2.6, 0.1); b.cyl(0.55, 0.55, 0.1, C.steelDark, x, 10.9, -2.6, 14); } });
  }, { show: 2 });
});
