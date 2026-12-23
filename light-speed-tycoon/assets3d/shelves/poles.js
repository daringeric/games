// Poles and overhead cable: which pole a cable is on, and what state it is in.
createKit.shelf('poles', ({ def, C, POLE_H, FIBER_Y, poleShaft, powerTop, clampAt, strand, groundBlock, sagPoints, boltPts }) => {
  def('utility-pole', 'Utility pole', 'The town’s own pole, with only power on it. Stands at the curb, ready to rent.', ['Power only', 'With transformer'], (b, st) => {
    b.turf(); poleShaft(b); powerTop(b);
    if (st === 'With transformer') b.part('Transformer', [1.6, 0, 0.4], () => {
      b.cyl(0.46, 0.46, 1.25, C.steel, 0.68, 7.35, 0, 16); b.cyl(0.5, 0.46, 0.14, C.steelDark, 0.68, 8.6, 0, 16);
      for (const z of [-0.18, 0.18]) b.cyl(0.05, 0.08, 0.35, C.slateDark, 0.68, 8.7, z, 8);
      b.box(0.34, 0.18, 0.3, C.steelDark, 0.26, 7.8, 0, 0.03);
    });
  }, { first: true });

  def('crowded-pole', 'Crowded pole', 'Old lines hang where yours has to go. Someone must move them first: that is make-ready, and it costs you time and $450 a pole.', null, (b) => {
    b.turf(); poleShaft(b); powerTop(b);
    b.part('Old phone and TV lines', [0, 0, 2.2], () => {
      for (const [y, z, r] of [[6.75, 0.42, 0.13], [6.3, 0.5, 0.1], [5.85, 0.42, 0.16]]) for (const s of [1, -1]) b.wire([[0, y, z], [s * 1.9, y - 0.24, z + 0.05], [s * 4, y - 0.42, z]], r, y > 6.5 ? C.steelDark : C.black, 8);
      b.cyl(0.24, 0.24, 0.8, C.black, 1.5, 5.25, 0.45, 12).rotation.z = 0;
      b.ring(0.42, 0.05, C.black, -0.55, 5.35, 0.5, [0, 0.2, 0]);
    });
    b.part('Make-ready tag', [1.4, 0.2, 1.2], () => {
      b.cyl(0.315, 0.315, 0.34, C.orange, 0, 3.1, 0, 14);
      b.box(0.62, 0.8, 0.08, C.orange, 0, 3.6, 0.36, 0.06);
      b.box(0.42, 0.09, 0.04, C.white, 0, 4.1, 0.41, 0.01); b.box(0.42, 0.09, 0.04, C.white, 0, 3.88, 0.41, 0.01);
      b.rod([0.1, 3.15, 0.3], [0.45, 2.35, 0.5], 0.05, C.orange); b.rod([-0.05, 3.15, 0.3], [-0.2, 2.2, 0.55], 0.05, C.orange);
    });
  }, { first: true });

  def('fiber-pole', 'Your pole', 'The purple collar says your fiber is on this one. Count the collars and you can trace the whole route.', null, (b) => {
    b.turf(); poleShaft(b); powerTop(b);
    b.part('Purple collar and clamp', [0, 0, 1.3], () => clampAt(b));
    b.part('Your fiber', [0, 0, 2.8], () => { for (const s of [1, -1]) b.wire([[0, FIBER_Y, 0.62], [s * 2, FIBER_Y - 0.2, 0.62], [s * 4.2, FIBER_Y - 0.34, 0.62]], 0.13, C.purple, 8); });
  }, { first: true });

  def('corner-pole', 'Corner pole', 'Where the route turns or ends. The yellow-sleeved guy wire holds the pull, so a corner reads at a glance.', null, (b) => {
    b.part('Ground', [0, -0.5, 0], () => b.cyl(4.6, 4.6, 0.22, C.grass, 0, -0.22, 0, 36), true);
    poleShaft(b);
    b.part('Purple collar and clamp', [0, 1.6, 0], () => { clampAt(b); b.box(0.42, 0.22, 0.26, C.steel, 0.5, FIBER_Y - 0.1, 0, 0.03); });
    b.part('Fiber, both ways', [1.4, 0.8, -1.4], () => {
      b.wire([[0.45, FIBER_Y, 0], [2.6, FIBER_Y - 0.2, 0], [5, FIBER_Y - 0.35, 0]], 0.13, C.purple, 8);
      b.wire([[0, FIBER_Y, -0.3], [0, FIBER_Y - 0.2, -2.6], [0, FIBER_Y - 0.35, -5]], 0.13, C.purple, 8);
    });
    b.part('Guy wire', [-1.2, 0, 1.2], () => {
      b.rod([-0.2, FIBER_Y + 0.2, 0.2], [-2.75, 0.1, 2.75], 0.055, C.steelDark);
      b.rod([-1.7, 2.85, 1.7], [-2.62, 0.42, 2.62], 0.16, C.yellow, 8);
      b.cyl(0.14, 0.24, 0.34, C.steelDark, -2.76, 0, 2.76, 10);
    });
  }, { first: true });

  def('riser-pole', 'Riser pole', 'Your cable comes down this pole and goes underground. Marks the exact spot where purple turns to teal.', null, (b) => {
    groundBlock(b, 7, 3.4, 2, C.grass, 0.28, -0.75);
    poleShaft(b);
    b.part('Purple collar and clamp', [0, 1.4, 0], () => clampAt(b));
    b.part('Overhead fiber', [-1.6, 1.4, 0.6], () => b.wire([[0.05, FIBER_Y, 0.62], [-1.6, FIBER_Y - 0.15, 0.62], [-3.6, FIBER_Y - 0.28, 0.62]], 0.13, C.purple, 8));
    b.part('Riser guard', [0, 0, 1.6], () => {
      b.wire([[0.05, FIBER_Y - 0.02, 0.62], [0.12, FIBER_Y - 0.5, 0.58], [0.05, FIBER_Y - 1.1, 0.44], [0, FIBER_Y - 1.6, 0.44]], 0.13, C.purple, 10);
      b.cyl(0.21, 0.21, 5, C.tealLight, 0, 0.02, 0.46, 10);
      for (const y of [0.9, 2.5, 4.3]) b.box(0.62, 0.14, 0.24, C.steelDark, 0, y, 0.44, 0.03);
    });
    b.part('Buried conduit', [1.4, 0, 1.6], () => b.wire([[0, 0.1, 0.5], [0.02, -0.4, 0.9], [0.2, -0.95, 1.02], [1, -1.4, 1.02], [2.2, -1.5, 1.02], [3.5, -1.5, 1.02]], 0.19, C.teal, 26));
  }, { first: true });

  def('fiber-span', 'Fiber span', 'Cable from pole to pole at the curb, with a real sag. This replaces the line down the middle of the road.', ['Live', 'Being built', 'Down'], (b, st) => {
    const X = 7;
    b.part('Ground strip', [0, -0.6, 0], () => b.box(17, 0.22, 3, C.grass, 0, -0.22, 0, 0.6), true);
    b.part('Poles', [0, 0, 0], () => { for (const s of [1, -1]) { b.cyl(0.21, 0.32, 8.6, C.wood, s * X, 0, 0, 12); b.cyl(0.25, 0.25, 0.1, C.woodDark, s * X, 8.6, 0, 12); } });
    b.part('Collars', [0, 0, 1], () => { for (const s of [1, -1]) b.sub(s * X, 0, 0, null, () => clampAt(b)); });
    if (st === 'Down') {
      b.part('Fallen fiber', [0, 0, 2.2], () => {
        b.wire([[-X, FIBER_Y, 0.62], [-X + 1.4, 3.4, 0.8], [-X + 2.4, 0.3, 1], [-2.2, 0.12, 0.6], [-1.1, 0.12, 1.1]], 0.1, C.purple, 26);
        b.wire([[X, FIBER_Y, 0.62], [X - 1.1, 3.6, 0.7], [X - 2.2, 0.3, 0.4], [2.6, 0.12, 0.9], [1.3, 0.12, 0.5]], 0.1, C.purple, 26);
      });
      b.part('Break markers', [0, 1.6, 1], () => {
        for (const x of [-1.1, 1.3]) b.ball(0.2, C.red, x, 0.16, x < 0 ? 1.1 : 0.5, 1, 1, 1, 1);
        b.prof(boltPts(2), 0.4, C.red, 0, 1.5, 0.5, 0.06);
      });
    } else {
      const col = st === 'Live' ? C.purple : C.orange;
      b.part('Steel strand', [0, 0, 2.2], () => strand(b, -X, X, FIBER_Y + 0.14, FIBER_Y + 0.14, 0.95, C.steelDark, 0.62, 0.05));
      b.part(st === 'Live' ? 'Fiber cable' : 'Fiber cable, half lashed', [0, 0, 3.4], () => {
        if (st === 'Live') strand(b, -X, X, FIBER_Y, FIBER_Y, 0.95, col, 0.62, 0.11);
        else { const p = sagPoints([-X, FIBER_Y, 0.62], [X, FIBER_Y, 0.62], 0.95, 12); b.wire(p.slice(0, 8), 0.11, col, 14); }
      });
      b.part(st === 'Live' ? 'Lashing' : 'Lashing machine', [0, 0.3, 4.4], () => {
        const p = sagPoints([-X, FIBER_Y + 0.05, 0.62], [X, FIBER_Y + 0.05, 0.62], 0.95, 14);
        if (st === 'Live') for (let i = 1; i < 14; i++) b.ring(0.15, 0.03, C.purpleLight, ...p[i], [0, Math.PI / 2, 0]);
        else { const q = p[8]; b.cyl(0.3, 0.3, 0.9, C.orange, q[0], q[1], q[2], 12).rotation.z = Math.PI / 2; b.cyl(0.12, 0.12, 1.4, C.ink, q[0] + 0.2, q[1], q[2], 8).rotation.z = Math.PI / 2; b.rod([q[0], q[1] - 0.3, q[2]], [q[0] - 1.4, 0.2, 1.3], 0.03, C.ink); }
      });
    }
  }, { first: true });

  def('splice-loop', 'Splice case and spare loop', 'The black case joins two cables; the loop is spare slack for the next repair. A close-up piece that hangs on the span.', null, (b) => {
    b.part('Steel strand', [0, 1, 0], () => b.rod([-3.4, 2, 0], [3.4, 2, 0], 0.045, C.steelDark));
    b.part('Fiber cable', [0, 0.35, 0], () => { b.rod([-3.4, 1.88, 0], [-2.5, 1.88, 0], 0.075, C.purple); b.rod([2.6, 1.88, 0], [3.4, 1.88, 0], 0.075, C.purple); });
    b.part('Splice case', [-0.8, -0.5, 0.6], () => {
      const m = b.cyl(0.36, 0.36, 1.7, C.black, -0.75, 1.5, 0, 16); m.rotation.z = Math.PI / 2;
      for (const x of [-2.4, -1.6, -0.85]) { const r = b.cyl(0.4, 0.4, 0.12, C.ink, x, 1.5, 0, 16); r.rotation.z = Math.PI / 2; }
      for (const x of [-2.1, -1.1]) b.box(0.08, 0.42, 0.08, C.steel, x, 1.72, 0, 0.02);
      b.wire([[-2.5, 1.88, 0], [-2.75, 1.7, 0], [-2.5, 1.5, 0]], 0.075, C.purple, 8);
    });
    b.part('Slack brackets', [0.9, 0, -0.9], () => { for (const [x, s] of [[0.25, 1], [2.35, -1]]) { b.ring(0.52, 0.06, C.steel, x, 1.42, -0.05, [0, 0, s > 0 ? 1.57 : -1.57], Math.PI); b.box(0.09, 0.62, 0.12, C.steel, x, 1.4, -0.05, 0.02); } });
    b.part('Spare loop', [0.9, -0.5, 0.9], () => {
      for (const k of [0, 0.13]) {
        const pts = []; for (let i = 0; i <= 22; i++) { const a = (i / 22) * Math.PI * 2; pts.push([1.3 + Math.sign(Math.cos(a)) * 1.02 + Math.cos(a) * 0.52, 1.42 + Math.sin(a) * (0.5 - k), 0.05 + k]); }
        b.wire(pts, 0.07, C.purple, 60);
      }
      b.wire([[-0.75, 1.5, 0], [-0.3, 1.6, 0.05], [0.4, 1.9, 0.08]], 0.075, C.purple, 10); b.wire([[2.2, 1.92, 0.08], [2.4, 1.9, 0.04], [2.6, 1.88, 0]], 0.075, C.purple, 6);
    });
  });

  def('house-drop', 'House drop', 'The last thin line from the street to one home. No drop, no customer.', ['From the pole', 'Buried'], (b, st) => {
    const buried = st === 'Buried', H = 3.3;
    if (buried) groundBlock(b, 13, 5, 1.4, C.lawn); else b.part('Ground strip', [0, -0.6, 0], () => b.box(13, 0.22, 5, C.lawn, 0, -0.22, 0, 0.6), true);
    b.part('Corner of the house', [1, 0, 0], () => {
      b.box(4, H, 3, C.cream, 4, 0, -0.6, 0.06); b.box(4.06, 0.3, 3.06, C.concreteDark, 4, 0, -0.6, 0.06);
      b.gable(3, 4, 1.7, C.coral, C.cream, 4, H - 0.05, -0.6, 0.35);
      b.pane(1.1, 1.2, 5, 1.2, 0.92); b.box(4.3, 0.08, 0.08, C.white, 4, H - 0.12, 0.94, 0.02);
    });
    b.part('Home fiber box', [0, 0, 1.2], () => { b.box(0.62, 0.8, 0.26, C.slateLight, 2.8, 1.2, 1.02, 0.05); b.box(0.16, 0.12, 0.06, C.glow, 2.96, 1.34, 1.16, 0.02, { glow: 0.8 }); });
    if (!buried) {
      b.part('Pole and collar', [-0.8, 0, 0], () => b.sub(-5.2, 0, 0.6, null, () => { b.cyl(0.21, 0.32, 7.9, C.wood, 0, 0, 0, 12); clampAt(b); b.box(0.5, 0.7, 0.42, C.black, 0.5, 5.4, 0.1, 0.08); }));
      b.part('Drop line', [0, 1.4, 0.6], () => { b.sag([-4.6, 5.7, 0.7], [2.8, 3.05, 1.1], 0.55, 0.07, C.purple); b.rod([2.8, 3.07, 1.1], [2.8, 1.95, 1.1], 0.07, C.purple); });
    } else {
      b.part('Handhole at the street', [-0.8, 0.5, 0], () => { b.box(1.7, 0.14, 1.5, C.teal, -4.9, 0, 1.3, 0.1); b.box(1.3, 0.04, 1.1, C.tealLight, -4.9, 0.13, 1.3, 0.08); });
      b.part('Buried drop', [0, 0, 1.6], () => b.wire([[-4.9, -0.15, 2.5], [-4.7, -0.7, 2.54], [-3.8, -0.95, 2.55], [1.4, -0.95, 2.55], [2.5, -0.75, 2.54], [2.8, -0.1, 2.5], [2.8, 0.12, 2.1], [2.8, 0.3, 1.2], [2.8, 1.2, 1.12]], 0.12, C.tealLight, 60));
    }
  }, { first: true });

  def('broken-pole', 'Storm-broken pole', 'Snapped, line on the ground, sparks. Shows which pole took the hit, not just that a street is out.', null, (b) => {
    b.part('Ground', [0, -0.6, 0], () => b.cyl(5, 5, 0.22, C.grass, 0.4, -0.22, 0, 36), true);
    b.part('Stump', [0, 0, 0], () => { b.cyl(0.23, 0.27, 2.5, C.wood, 0, 0, 0, 12); for (const [x, z, h] of [[0.08, 0.05, 0.75], [-0.1, -0.05, 0.5], [0, 0.12, 0.6], [0.05, -0.13, 0.4]]) b.cyl(0.01, 0.09, h, C.plank, x, 2.45, z, 5); });
    b.part('Fallen top', [1.4, 0.9, 0], () => b.sub(0.1, 2.35, 0, [0, 0.12, -1.95], () => {
      b.cyl(0.15, 0.22, 5.6, C.wood, 0, 0.1, 0, 12); b.box(0.2, 0.22, 2.4, C.woodDark, 0, 5, 0, 0.04);
      for (const z of [-0.95, 0.4, 0.95]) b.cyl(0.13, 0.1, 0.3, C.slateDark, 0, 5.2, z, 8);
      b.cyl(0.29, 0.29, 0.5, C.purple, 0, 2.7, 0, 14);
    }));
    b.part('Downed fiber', [0, 0, 2], () => { b.wire([[-4.2, 0.12, 0.8], [-2, 0.12, 1.7], [0, 0.14, 1.1], [1.6, 0.9, 0.5], [2.6, 1.3, 0.3]], 0.1, C.purple, 28); b.wire([[2.6, 1.3, 0.3], [3.4, 0.5, 1.1], [3.9, 0.12, 2]], 0.1, C.purple, 12); });
    b.part('Sparks', [0, 2, 0.6], () => { for (const [x, y, z, s] of [[-0.1, 3.5, 0.2, 0.9], [0.7, 3.4, 0.5, 0.6], [-0.75, 3.1, 0.2, 0.6]]) b.prof(boltPts(s), 0.16, C.yellow, x, y, z, 0.02, { glow: 0.5 }); });
    b.part('Red tag', [-1.2, 0, 1], () => { b.box(0.62, 0.78, 0.08, C.red, 0, 1.2, 0.32, 0.06); b.box(0.12, 0.3, 0.05, C.white, 0, 1.55, 0.37, 0.02); b.box(0.12, 0.1, 0.05, C.white, 0, 1.36, 0.37, 0.02); });
  }, { first: true });
});
