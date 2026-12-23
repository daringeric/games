// Network gear: the boxes the player buys, upgrades and has to find again.
createKit.shelf('network', ({ def, C, clampAt }) => {
  def('central-office', 'Central office', 'Home base. Every route starts here, so it has to stand out from any height.', null, (b) => {
    b.part('Yard', [0, -0.8, 0], () => { b.box(18, 0.24, 14, C.plaza, 0, -0.24, 0, 1); for (const x of [-5.5, -3, -0.5]) b.box(0.14, 0.03, 2.6, C.white, x, 0, 5.2, 0.01); }, true);
    b.part('Main hall', [0, 0, 0], () => { b.box(12, 5, 8, C.teal, -0.5, 0, -1, 0.5); b.box(12.14, 0.7, 8.14, C.tealDark, -0.5, 0, -1, 0.5); b.box(12.14, 0.42, 8.14, C.tealLight, -0.5, 3.9, -1, 0.5); });
    b.part('Roof', [0, 2, 0], () => { b.box(12.5, 0.42, 8.5, C.tealDark, -0.5, 5, -1, 0.5); b.box(11.4, 0.1, 7.4, C.cream, -0.5, 5.38, -1, 0.4); });
    b.part('Cooling units', [-0.6, 3.8, 0], () => { for (const x of [-4.4, -2.3]) { b.box(1.6, 1, 1.6, C.steel, x, 5.45, -2.6, 0.12); b.cyl(0.56, 0.56, 0.1, C.steelDark, x, 6.45, -2.6, 14); } });
    b.part('Dish and mast', [1, 3.6, 0], () => {
      b.cyl(0.07, 0.11, 4.2, C.steel, 4.2, 5.4, -3.2, 8); b.ball(0.17, C.red, 4.2, 9.65, -3.2, 1, 1, 1, 1, { glow: 0.5 });
      b.sub(1.9, 6.5, -1, [0.95, 0.7, 0], () => { b.cyl(1.25, 0.32, 0.5, C.white, 0, 0, 0, 20); b.cyl(1.08, 0.2, 0.04, C.slateLight, 0, 0.49, 0, 20); b.cyl(0.04, 0.04, 0.85, C.steelDark, 0, 0.4, 0, 6); b.ball(0.13, C.coral, 0, 1.25, 0, 1, 1, 1, 1); });
      b.cyl(0.16, 0.24, 1.1, C.steelDark, 1.9, 5.45, -1, 10);
    });
    b.part('CO sign', [0, 0.4, 2.2], () => { b.ring(0.62, 0.17, C.white, -1.25, 3.05, 3.12, [0, 0, 0.9], 4.5); b.ring(0.62, 0.17, C.white, 0.45, 3.05, 3.12); });
    b.part('Doors', [0, 0, 3.2], () => { b.pane(2.1, 2.4, -4.4, 0.14, 3.02, 'z', C.tealLight); b.pane(1.5, 0.9, 2.6, 2.4, 3.02); b.pane(1.5, 0.9, 4.4, 2.4, 3.02); b.box(3, 0.16, 1.3, C.cream, -4.4, 2.75, 3.6, 0.1); });
    b.part('Backup generator', [2.2, 0, 0.8], () => { b.box(2.1, 1.5, 3.2, C.amber, 7.2, 0.12, -1.8, 0.16); b.box(2.3, 0.14, 3.4, C.ink, 7.2, 0, -1.8, 0.1); b.cyl(0.13, 0.13, 0.7, C.steelDark, 7.2, 1.6, -2.7, 8); for (const z of [-2.5, -1.8, -1.1]) b.box(0.05, 0.8, 0.4, C.amberDark, 8.24, 0.5, z, 0.02); });
  }, { first: true });

  def('cabinet', 'Splitter cabinet', 'Serves the homes around it. Its light tells you how it’s doing without a click.', ['Live', 'Full', 'No signal', 'Going in'], (b, st) => {
    const dim = st === 'No signal', body = dim ? '#8FA8A4' : C.teal, dark = dim ? '#75908B' : C.tealDark;
    const light = { Live: C.glow, Full: C.red, 'No signal': '#CBD5D3' }[st];
    b.turf(2.5);
    b.part('Concrete pad', [0, 0, 0], () => { b.box(3, 0.24, 2.1, C.concrete, 0, 0, 0, 0.12); if (st === 'Going in') for (const x of [-0.5, 0, 0.5]) { b.cyl(0.11, 0.11, 0.75, C.orange, x, 0.2, -0.1, 10); b.rod([x, 0.9, -0.1], [x + 0.12, 1.45, 0.05], 0.05, C.tealLight); } });
    if (st === 'Going in') {
      b.part('Cabinet on its hoist', [0, 1.6, 0], () => { b.box(2, 2.2, 1.15, C.teal, 0, 2.6, 0, 0.14); b.box(2.2, 0.2, 1.35, C.tealDark, 0, 4.8, 0, 0.14); for (const x of [-0.8, 0.8]) b.rod([x, 5, 0], [0, 6.3, 0], 0.035, C.ink); b.ring(0.18, 0.05, C.orange, 0, 6.45, 0); });
      b.part('Cones', [0, 0, 1.2], () => { for (const [x, z] of [[-1.6, 1.5], [1.6, 1.5]]) { b.box(0.5, 0.07, 0.5, C.orangeDark, x, 0, z, 0.05); b.cyl(0.05, 0.19, 0.7, C.orange, x, 0.06, z, 12); b.cyl(0.11, 0.145, 0.17, C.white, x, 0.3, z, 12); } });
      return;
    }
    b.part('Body', [0, 0.7, -0.6], () => b.box(2, 2.2, 1.15, body, 0, 0.24, 0, 0.14));
    b.part('Doors', [0, 0.7, 1.4], () => { for (const s of [1, -1]) { b.box(0.92, 1.86, 0.08, dark, s * 0.48, 0.42, 0.57, 0.05); b.box(0.06, 0.4, 0.09, C.white, s * 0.13, 1.15, 0.63, 0.02); for (let i = 0; i < 4; i++) b.box(0.52, 0.06, 0.05, body, s * 0.5, 0.62 + i * 0.13, 0.61, 0.02); } });
    b.part('Status light', [0, 2.2, 1.4], () => b.box(1.6, 0.17, 0.12, light, 0, 2.1, 0.62, 0.05, dim ? undefined : { glow: 0.75 }));
    b.part('Rain cap', [0, 2.4, 0], () => { b.box(2.26, 0.22, 1.4, C.white, 0, 2.44, 0, 0.14); if (st === 'Full') { b.cyl(0.28, 0.32, 0.12, C.ink, 0, 2.66, 0, 14); b.ball(0.27, C.red, 0, 2.8, 0, 1, 1.1, 1, 2, { glow: 0.8 }); } });
    if (st === 'Full') b.part('Red ring', [0, -0.2, 0], () => b.ring(2.15, 0.09, C.red, 0, 0.06, 0, [Math.PI / 2, 0, 0], undefined, { glow: 0.4 }));
  }, { first: true });

  def('cabinet-inside', 'Inside the cabinet', 'Each splitter you buy is a tray you can see. Eight trays and it’s full.', ['1 splitter', '4 splitters', '8 splitters'], (b, st) => {
    const n = parseInt(st, 10);
    b.part('Concrete pad', [0, -0.5, 0], () => b.box(3, 0.24, 2.1, C.concrete, 0, 0, 0, 0.12));
    b.part('Shell', [0, 0, -1], () => { b.box(2.3, 2.7, 0.12, C.teal, 0, 0.24, -0.55, 0.03); for (const s of [1, -1]) b.box(0.12, 2.7, 1.15, C.teal, s * 1.09, 0.24, 0, 0.03); b.box(2.3, 0.12, 1.15, C.tealDark, 0, 0.24, 0, 0.03); b.box(2.5, 0.2, 1.4, C.white, 0, 2.92, 0, 0.12); });
    b.part('Open doors', [0, 0, 1.4], () => { for (const s of [1, -1]) b.sub(s * 1.12, 0.34, 0.6, [0, s * -1.05, 0], () => { b.box(1.06, 2.5, 0.09, C.tealDark, s * -0.0 + s * 0.53, 0, 0, 0.05); b.box(0.06, 0.4, 0.1, C.white, s * 0.95, 1.1, 0.03, 0.02); }); });
    b.part(`Splitter trays (${n} of 8)`, [0, 0, 2.6], () => { for (let i = 0; i < 8; i++) { const y = 0.5 + i * 0.29; if (i < n) { b.box(1.5, 0.2, 0.9, C.purple, -0.12, y, 0, 0.03); for (let k = 0; k < 6; k++) b.box(0.11, 0.09, 0.05, C.glow, -0.66 + k * 0.21, y + 0.05, 0.46, 0.01, { glow: 0.6 }); } } });
    b.part('Empty slots', [0, 0, 0.6], () => { for (let i = n; i < 8; i++) b.box(1.5, 0.05, 0.8, C.steelDark, -0.12, 0.58 + i * 0.29, -0.05, 0.01); });
    b.part('Feeder and patch cords', [1.2, 0, 1.8], () => { b.rod([0.9, 0.36, 0.1], [0.9, 2.75, 0.1], 0.08, C.tealLight); for (let i = 0; i < n; i++) b.wire([[0.62, 0.6 + i * 0.29, 0.42], [0.82, 0.55 + i * 0.29, 0.5], [0.9, 0.42 + i * 0.29, 0.18]], 0.03, C.yellow, 6); });
  });

  def('olt-rack', 'Line-card rack', 'The machine inside the central office. Each card you add lights 16 more splitters’ worth of town.', ['1 card', '4 cards', '8 cards'], (b, st) => {
    const n = parseInt(st, 10);
    b.part('Raised floor', [0, -0.6, 0], () => { b.box(4, 0.14, 3, C.slateLight, 0, -0.14, 0, 0.1); for (const x of [-0.67, 0.67]) b.box(0.03, 0.02, 3, C.slate, x, 0, 0, 0.01); }, true);
    b.part('Rack frame', [0, 0, -1], () => { for (const x of [-1.05, 1.05]) for (const z of [-0.6, 0.6]) b.box(0.13, 4.4, 0.13, C.ink, x, 0, z, 0.02); b.box(2.3, 0.14, 1.4, C.ink, 0, 4.4, 0, 0.04); b.box(2.3, 0.14, 1.4, C.ink, 0, 0, 0, 0.04); });
    b.part('Patch panel', [0, 1.4, 1], () => { b.box(2, 0.62, 0.5, C.steel, 0, 3.6, 0.4, 0.03); for (let r = 0; r < 2; r++) for (let i = 0; i < 9; i++) b.box(0.11, 0.13, 0.05, r ? C.purple : C.teal, -0.8 + i * 0.2, 3.7 + r * 0.25, 0.66, 0.01); });
    b.part('Chassis', [0, 0, 0.4], () => { b.box(2, 2.1, 1.1, C.steelDark, 0, 1.25, 0, 0.04); b.box(1.86, 1.72, 0.06, C.ink, 0, 1.42, 0.55, 0.02); });
    b.part(`Line cards (${n} of 8)`, [0, 0, 2.4], () => { for (let i = 0; i < n; i++) { const x = -0.79 + i * 0.226; b.box(0.19, 1.62, 0.12, C.tealLight, x, 1.47, 0.6, 0.02); for (let k = 0; k < 5; k++) b.box(0.08, 0.1, 0.04, C.glow, x, 1.62 + k * 0.24, 0.67, 0.01, { glow: 0.8 }); b.box(0.13, 0.09, 0.05, C.coral, x, 2.9, 0.67, 0.01); } });
    b.part('Fan tray', [0, -0.5, 1.2], () => { b.box(2, 0.62, 1, C.steel, 0, 0.4, 0, 0.04); for (const x of [-0.6, 0, 0.6]) { b.ring(0.2, 0.045, C.ink, x, 0.71, 0.52); b.ball(0.08, C.ink, x, 0.71, 0.5, 1, 1, 0.5, 1); } });
    b.part('Yellow jumpers', [1.3, 0.6, 1.4], () => { for (let i = 0; i < n; i++) { const x = -0.79 + i * 0.226; b.wire([[x, 2.98, 0.72], [x * 0.9 + 0.1, 3.3, 0.98], [0.95, 3.35, 0.9], [1.0, 3.75, 0.72]], 0.026, C.yellow, 14); } });
  });

  def('apartment-box', 'Apartment fiber box', 'Goes on the wall your cable must reach. It answers “which side does this building get served from?”', null, (b) => {
    b.part('Building wall', [0, 0, -1], () => { b.box(5, 4.4, 0.5, C.slate, 0, 0, -0.3, 0.05); b.box(5, 0.5, 0.6, C.slateDark, 0, 0, -0.28, 0.05); b.pane(1.1, 1.3, 1.5, 2, -0.03); });
    b.part('Box', [0, 0, 0.6], () => { b.box(1.5, 1.9, 0.55, C.teal, -0.7, 1.35, 0.25, 0.1); b.box(1.3, 1.5, 0.06, C.tealDark, -0.7, 1.5, 0.54, 0.06); b.box(0.06, 0.34, 0.08, C.white, -0.22, 2.1, 0.58, 0.02); });
    b.part('Status light', [0, 0.6, 1.6], () => b.box(0.9, 0.13, 0.08, C.glow, -0.7, 2.98, 0.54, 0.04, { glow: 0.8 }));
    b.part('Entry pipe', [-1, 0, 0.9], () => { b.cyl(0.12, 0.12, 1.4, C.tealLight, -0.7, 0, 0.3, 10); b.box(0.42, 0.1, 0.2, C.steelDark, -0.7, 0.6, 0.24, 0.03); });
    b.part('Riser to the floors', [0.6, 1.2, 0.6], () => { b.cyl(0.1, 0.1, 1.2, C.tealLight, -0.35, 3.2, 0.2, 10); b.box(0.36, 0.1, 0.18, C.steelDark, -0.35, 3.8, 0.12, 0.03); });
    b.part('Ground', [0, -0.5, 0.4], () => b.box(5, 0.22, 2.4, C.plaza, 0, -0.22, 0.7, 0.1), true);
  }, { first: true });

  def('home-box', 'Home fiber box', 'The small box on a customer’s wall. It appears the day they’re installed.', null, (b) => {
    b.part('Siding', [0, 0, -0.8], () => { for (let i = 0; i < 8; i++) b.box(3.2, 0.34, 0.2, i % 2 ? C.cream : C.creamShade, 0, i * 0.34, -0.1 + (i % 2) * 0.015, 0.01); });
    b.part('Box', [0, 0, 0.3], () => b.box(1.15, 1.45, 0.4, C.slateLight, 0, 0.75, 0.2, 0.1));
    b.part('Cover', [0, 0, 1.3], () => { b.box(1.02, 1.3, 0.1, C.white, 0, 0.82, 0.43, 0.08); b.prof([[0.06, 0.6], [-0.25, 0.25], [-0.04, 0.25], [-0.13, 0], [0.23, 0.36], [0.01, 0.36], [0.18, 0.6]], 0.06, C.coral, 0, 1.15, 0.5, 0.005); b.box(0.12, 0.1, 0.05, C.glow, 0.36, 0.95, 0.49, 0.02, { glow: 0.9 }); });
    b.part('Drop line', [0.9, 0.6, 0.6], () => b.wire([[0.4, 2.7, 0.12], [0.42, 2.45, 0.2], [0.3, 2.2, 0.22]], 0.05, C.purple, 10));
    b.part('Lead inside', [-0.8, -0.3, 0.5], () => { b.wire([[-0.2, 0.76, 0.2], [-0.25, 0.5, 0.18], [-0.6, 0.42, 0.1]], 0.045, C.white, 10); b.cyl(0.1, 0.1, 0.06, C.steelDark, -0.62, 0.39, 0.02, 10).rotation.x = Math.PI / 2; });
  });
});
