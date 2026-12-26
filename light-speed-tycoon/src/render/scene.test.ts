// The map scene as real three.js objects (no renderer: nothing is drawn to a
// screen, but every layer builds its geometry). Checks what the map shows, not
// how it looks.

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { applyCommand, newGame, runDays } from '../sim/game';
import { getService } from '../sim/network';
import { makeGridCity } from '../sim/testing/fixtures';
import type { GameState, ParcelId, RivalId } from '../sim/types';
import { generateCity } from '../sim/citygen';
import { cityExposure, exposureBand } from '../sim/weather';
import { Camera } from './camera';
import { addExposureOverlay, costOverlayThresholds, EXPOSURE_BANDS, exposureBands, overlayBand } from './cityLayer';
import { OverlayLayer } from './overlay';
import type { OverlaySpec } from './overlay';
import { buildingPlans } from './buildings';
import { CableSoup } from './cables';
import { ParcelLayer } from './parcelLayer';
import { linear, Soup } from './soup';
import { buildingStandin } from './standins';
import { Scene } from './scene';
import { toyTown } from './theme';
import { STORM_SHOW_DAYS } from '../sim/balance';
import { stormFade, stormsToShow } from './networkLayer';
import type { NetworkLayer } from './networkLayer';

function scene(): Scene {
  return new Scene(new THREE.Group(), toyTown);
}

/** How the first cabinet's symbol shows: 'live', or 'dark' when no light reaches it. */
function cabinetStage(s: Scene): string | undefined {
  return (s as unknown as { network: NetworkLayer }).network.pins(false).find((p) => p.kind === 'cabinet')?.stage;
}

/** A camera over the town, as the app opens it. */
function overlook(s: Scene, state: GameState, scale?: number): Camera {
  const camera = new Camera();
  camera.setViewport(1280, 720);
  camera.setBounds(s.bounds(state.city));
  camera.fit({ top: 0, right: 0, bottom: 0, left: 0 }, s.townBounds(state.city));
  if (scale !== undefined) camera.zoomAt(640, 360, scale / camera.scale);
  s.applyCamera(camera);
  return camera;
}

/** Grid town (segments 0..8 run east-west, four homes fronting each of 0..5) with segment 0 cabled and lit. */
function litGame(): GameState {
  const state = newGame(7, { city: makeGridCity() });
  applyCommand(state, { type: 'placeCabinet', node: 0 });
  applyCommand(state, { type: 'layCable', segments: [0], method: 'underground' });
  return state;
}

/** Whether some corner of the geometry has this colour. */
function hasColor(g: THREE.BufferGeometry, hex: string): boolean {
  const [r, gr, b] = linear(hex);
  const c = g.getAttribute('color');
  for (let i = 0; i < c.count; i++) if (Math.abs(c.getX(i) - r) + Math.abs(c.getY(i) - gr) + Math.abs(c.getZ(i) - b) < 1e-4) return true;
  return false;
}

/** sRGB hex -> [r, g, b] in 0..255. */
function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hue([r, g, b]: [number, number, number]): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast of `color` laid at `alpha` over `under`, against `under`. */
function washContrast(color: string, alpha: number, under: string): number {
  const c = rgb(color);
  const u = rgb(under);
  const mixed = c.map((v, i) => alpha * v + (1 - alpha) * (u[i] as number)) as [number, number, number];
  const [hi, lo] = [luminance(u), luminance(mixed)].sort((a, b) => b - a) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe('cabinet coverage colours', () => {
  const { coverage, road, lot } = toyTown;

  it('belong to the Toy Town teal family of the CO and cabinets, not a saturated blue', () => {
    for (const color of [coverage.reach, coverage.litToday, coverage.litGlow, toyTown.cabinet.body]) {
      const h = hue(rgb(color));
      expect(h, color).toBeGreaterThanOrEqual(160);
      expect(h, color).toBeLessThanOrEqual(185);
    }
  });

  it('read over the cream roads and the pale lawns, even at the faintest reach band', () => {
    for (const under of [road.fill, lot.lawn]) {
      expect(washContrast(coverage.reach, coverage.reachAlphaFar, under), under).toBeGreaterThanOrEqual(1.2);
      expect(washContrast(coverage.reach, coverage.reachAlphaNear, under), under).toBeGreaterThanOrEqual(2);
      // Streets a cabinet would light today stand out from the reach shading.
      expect(washContrast(coverage.litToday, coverage.litTodayAlpha, under), under).toBeGreaterThan(washContrast(coverage.reach, coverage.reachAlphaNear, under));
    }
  });
});

describe('building looks', () => {
  it('roofs a customer in red, a passed building in amber and the rest in grey, whichever building it is', () => {
    const RED = '#E8553A';
    const AMBER = '#F6B93B';
    for (const id of ['cottage', 'ranch', 'two-story', 'corner-shop', 'diner', 'walk-up', 'mid-rise', 'tower'] as const) {
      expect(hasColor(buildingStandin(id, 'subscribed', 'some'), RED), id).toBe(true);
      expect(hasColor(buildingStandin(id, 'passed', 'none'), RED), id).toBe(false);
      expect(hasColor(buildingStandin(id, 'passed', 'none'), AMBER), id).toBe(true);
      expect(hasColor(buildingStandin(id, 'unserved', 'none'), AMBER), id).toBe(false);
    }
  });

  it('lights windows in an apartment building for its subscribing units, and none in a passed one', () => {
    const LIT = '#FFD15C';
    expect(hasColor(buildingStandin('mid-rise', 'subscribed', 'some'), LIT)).toBe(true);
    expect(hasColor(buildingStandin('mid-rise', 'passed', 'none'), LIT)).toBe(false);
  });

  it('shows full models near, stand-ins farther off and nothing out of view', () => {
    const city = makeGridCity();
    const layer = new ParcelLayer(toyTown);
    layer.setCity(city);
    layer.sync(0, new Set());
    const total = (kind: string) => Object.entries(layer.modelCounts()).reduce((n, [key, count]) => n + (key.startsWith(kind) ? count : 0), 0);
    const standing = [...layer.standing()].length;
    expect(standing).toBe(city.parcels.length);
    const middle = city.width / 2 * toyTown.cell;
    layer.show({ detail: (x) => (x < middle ? 'full' : 'standin') });
    expect(total('full')).toBeGreaterThan(0);
    expect(total('full') + total('standin')).toBe(standing);
    layer.show({ detail: (x) => (x < middle ? 'standin' : null) });
    expect(total('full')).toBe(0);
    expect(total('standin')).toBeLessThan(standing);
  });

  it('shows a home about to join the town as a building site, then as a house', () => {
    const city = makeGridCity();
    const id = 3;
    const joins = makeGridCity().parcels.map((p) => (p.id === id ? { ...p, appearsDay: 30 } : p));
    const layer = new ParcelLayer(toyTown);
    layer.setCity({ ...city, parcels: joins });
    layer.sync(0, new Set());
    layer.show({ detail: () => 'standin' });
    expect(layer.lookOf(id)).toBeNull();
    expect(layer.modelCounts()['site|Framing|unserved|none']).toBe(1);
    layer.sync(30, new Set());
    layer.show({ detail: () => 'standin' });
    expect(layer.lookOf(id)).toBe('unserved');
    expect(layer.modelCounts()['site|Framing|unserved|none'] ?? 0).toBe(0);
  });
});

describe('Scene', () => {
  it('draws lit homes as passed and live cable once the network lights a street', () => {
    const state = litGame();
    const s = scene();
    s.sync(state);
    expect(s.stats()).toMatchObject({ passedLots: 0, liveSpans: 0 });

    runDays(state, 120);
    s.sync(state);
    const passed = getService(state).passedParcels.length;
    expect(passed).toBe(4);
    expect(s.stats()).toMatchObject({ passedLots: passed, liveSpans: 1 });
  });

  it('redraws live cable only when the set of live spans changes', () => {
    const state = litGame();
    runDays(state, 120);
    const s = scene();
    s.sync(state);
    const { liveRedraws } = s.stats();

    // Orders and permits bump network.version but leave the live cable alone.
    applyCommand(state, { type: 'placeCabinet', node: 5 });
    applyCommand(state, { type: 'layCable', segments: [1], method: 'aerial' });
    s.sync(state);
    expect(s.stats()).toMatchObject({ liveSpans: 1, liveRedraws });
    while (state.network.spans[1]!.stage === 'permitting') runDays(state, 1);
    s.sync(state);
    expect(s.stats()).toMatchObject({ liveSpans: 1, liveRedraws });

    // A span going live redraws it.
    while (state.network.spans[1]!.stage !== 'live') runDays(state, 1);
    s.sync(state);
    expect(s.stats()).toMatchObject({ liveSpans: 2, liveRedraws: liveRedraws + 1 });

    // So does another game, even one with no live cable at all.
    s.sync(newGame(9, { city: makeGridCity() }));
    expect(s.stats()).toMatchObject({ liveSpans: 0, liveRedraws: liveRedraws + 2 });
  });

  it('redraws live cable for another game whose live spans have the same ids', () => {
    const first = litGame();
    runDays(first, 120);
    // Same ids, different street: segment 9 runs south from the CO.
    const second = newGame(8, { city: makeGridCity() });
    applyCommand(second, { type: 'placeCabinet', node: 0 });
    applyCommand(second, { type: 'layCable', segments: [9], method: 'underground' });
    runDays(second, 120);
    const live = (g: GameState) => g.network.spans.filter((sp) => sp.stage === 'live').map((sp) => sp.id);
    expect(live(second)).toEqual(live(first));

    const s = scene();
    s.sync(first);
    const { liveRedraws } = s.stats();
    s.sync(second);
    expect(s.stats()).toMatchObject({ liveSpans: 1, liveRedraws: liveRedraws + 1 });
  });

  it('frees the old central office when the city changes', () => {
    const s = scene();
    s.sync(newGame(1, { city: makeGridCity() }));
    const disposed: THREE.BufferGeometry[] = [];
    const before = new Set<THREE.Object3D>();
    s.world.traverse((o) => {
      before.add(o);
      if (o instanceof THREE.Mesh) o.geometry.addEventListener('dispose', () => disposed.push(o.geometry as THREE.BufferGeometry));
    });
    s.sync(newGame(2, { city: makeGridCity({ cols: 4 }) }));
    const kept: THREE.Object3D[] = [];
    s.world.traverse((o) => void (before.has(o) && kept.push(o)));
    // The office's island and building made way for new ones, and the island's own shape was freed.
    expect(kept.length).toBeLessThan(before.size);
    expect(disposed.length).toBeGreaterThan(0);
  });

  it('rebuilds the whole map for a good game after a city that fails to build', () => {
    const state = litGame();
    runDays(state, 120);
    const s = scene();
    s.sync(state);
    const before = s.stats();
    expect(before.passedLots).toBe(4);

    // Too big for the per-cell buffers: building it throws partway through.
    const huge = newGame(3, { city: { ...makeGridCity(), width: Number.MAX_SAFE_INTEGER } });
    expect(() => s.sync(huge)).toThrow(RangeError);

    s.sync(state);
    expect(s.stats()).toMatchObject({ passedLots: before.passedLots, liveSpans: before.liveSpans });
  });

  it('draws subscribers, counting their lots as passed too', () => {
    const state = litGame();
    state.sales.marketingPerMonth = 20_000;
    runDays(state, 120);
    for (let i = 0; i < 40 && state.sales.accounts.length === 0; i++) runDays(state, 10);
    expect(state.sales.accounts.length).toBeGreaterThan(0);
    const s = scene();
    s.sync(state);
    const passed = getService(state).passedParcels;
    const subscribed = state.sales.accounts.map((a) => a.parcel);
    expect(s.stats().subscribedLots).toBe(subscribed.length);
    // Every subscriber's lot is lit, so passedLots still counts each passed lot exactly once.
    expect(subscribed.every((p) => passed.includes(p))).toBe(true);
    expect(s.stats().passedLots).toBe(passed.length);
  });

  it('keeps subscriber looks current while one game state plays on (the app mutates it in place)', () => {
    const state = litGame();
    state.sales.marketingPerMonth = 20_000;
    const s = scene();
    s.sync(state);
    expect(s.stats().subscribedLots).toBe(0);
    let subscribed = 0;
    for (let day = 0; day < 900 && subscribed < 2; day++) {
      runDays(state, 1);
      s.sync(state);
      subscribed = new Set(state.sales.accounts.map((a) => a.parcel)).size;
      expect(s.stats().subscribedLots, `day ${state.day}`).toBe(subscribed);
    }
    expect(subscribed).toBeGreaterThan(0);
  });

  it('rings full cabinets, redrawing when the full list changes even if the network did not', () => {
    const state = litGame();
    const s = scene();
    s.sync(state);
    s.takeDirty();
    expect(s.stats().fullCabinets).toBe(0);
    state.sales.fullCabinets = [state.network.cabinets[0]!.id];
    s.sync(state);
    expect(s.takeDirty()).toBe(true);
    expect(s.stats().fullCabinets).toBe(1);
    s.sync(state);
    expect(s.takeDirty()).toBe(false);
    state.sales.fullCabinets = [];
    s.sync(state);
    expect(s.stats().fullCabinets).toBe(0);
  });

  it('washes out live cable that reaches the CO but no cabinet', () => {
    // 1st St runs eight blocks of 240 ft east of the CO: the last block starts beyond the reach.
    const state = newGame(7, { city: makeGridCity({ cols: 8 }) });
    applyCommand(state, { type: 'placeCabinet', node: 0 });
    applyCommand(state, { type: 'layCable', segments: [0, 1, 2, 3, 4, 5, 6, 7], method: 'underground' });
    runDays(state, 150);
    const service = getService(state);
    expect(service.connectedSegments.size).toBe(8);
    expect(service.litSegments.has(7)).toBe(false);
    const s = scene();
    s.sync(state);
    expect(s.stats()).toMatchObject({ liveSpans: 8, dimSpans: 8 - service.litSegments.size });
    expect(s.stats().dimSpans).toBeGreaterThan(0);
  });

  it('keeps the feeder from the CO to a far cabinet lit, so a glowing street never looks cut off', () => {
    // Twelve blocks of 240 ft east of the CO, and the only cabinet at the far end.
    const state = newGame(7, { city: makeGridCity({ cols: 12 }) });
    applyCommand(state, { type: 'placeCabinet', node: 12 });
    applyCommand(state, { type: 'layCable', segments: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], method: 'underground' });
    runDays(state, 200);
    expect(getService(state).activeCabinets.size).toBe(1);
    expect(getService(state).litSegments.has(0)).toBe(false);
    const s = scene();
    s.sync(state);
    expect(s.stats()).toMatchObject({ liveSpans: 12, dimSpans: 0 });
  });

  it('winds cable to face outward, so its top shows and buried cable is not a hollow trough', () => {
    for (const path of [[{ x: 0, y: 0, h: 5 }, { x: 40, y: 0, h: 5 }], [{ x: 0, y: 0, h: 5 }, { x: 0, y: 40, h: 5 }], [{ x: 0, y: 0, h: 0 }, { x: 0, y: 0, h: 20 }]]) {
      const soup = new CableSoup();
      soup.tube(path, '#123456', 1, false);
      const g = soup.geometry();
      const at = (name: string, i: number) => new THREE.Vector3().fromBufferAttribute(g.getAttribute(name) as THREE.BufferAttribute, i);
      const index = g.getIndex()!;
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => index.getX(i + k)) as [number, number, number];
        // As the cable material places it, with a radius of 1.
        const p = (v: number) => at('position', v).add(at('side', v));
        const face = p(b).sub(p(a)).cross(p(c).sub(p(a)));
        expect(face.dot(at('side', a).add(at('side', b)).add(at('side', c)))).toBeGreaterThan(0);
      }
    }
  });

  it('greys live cable that never reaches the CO, and shows its cabinet dark', () => {
    const state = newGame(7, { city: makeGridCity({ cols: 8 }) });
    applyCommand(state, { type: 'placeCabinet', node: 4 });
    applyCommand(state, { type: 'layCable', segments: [3, 4], method: 'underground' });
    runDays(state, 200);
    const s = scene();
    s.sync(state);
    expect(s.stats()).toMatchObject({ liveSpans: 2, dimSpans: 2, passedLots: 0 });
    expect(cabinetStage(s)).toBe('dark');
  });

  it('turns the lights out past a break: cable, cabinet and buildings', () => {
    const state = newGame(7, { city: makeGridCity({ cols: 12 }) });
    applyCommand(state, { type: 'placeCabinet', node: 12 });
    applyCommand(state, { type: 'layCable', segments: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], method: 'underground' });
    runDays(state, 200);
    const s = scene();
    s.sync(state);
    s.takeDirty();
    state.network.spans[2]!.outage = { cause: 'digIn', storm: null, startDay: state.day, daysLeft: 3, repairCost: 1_000 };
    state.network.version++;
    s.sync(state);
    expect(s.takeDirty()).toBe(true);
    // The whole feed hangs on that one span: nothing carries light until it is repaired.
    expect(s.stats()).toMatchObject({ outageSpans: 1, dimSpans: 12 });
    expect(cabinetStage(s)).toBe('dark');
    state.network.spans[2]!.outage = null;
    state.network.version++;
    s.sync(state);
    expect(s.stats().dimSpans).toBe(0);
    expect(cabinetStage(s)).toBe('live');
  });

  it('toggles the rock texture and the cost overlay, drawing a frame only on a change', () => {
    const state = newGame(7, { city: makeGridCity({ rock: true }) });
    const s = scene();
    s.sync(state);
    s.takeDirty();
    s.setRockEmphasis(true);
    expect(s.takeDirty()).toBe(true);
    s.setRockEmphasis(true);
    expect(s.takeDirty()).toBe(false);
    expect(s.stats().rockEmphasis).toBe(true);

    expect(s.stats().costOverlay).toBeNull();
    s.setCostOverlay('aerial');
    expect(s.takeDirty()).toBe(true);
    s.setCostOverlay('aerial');
    expect(s.takeDirty()).toBe(false);
    s.setCostOverlay('cheapest');
    expect(s.takeDirty()).toBe(true);
    expect(s.stats().costOverlay).toBe('cheapest');
    s.setCostOverlay(null);
    expect(s.takeDirty()).toBe(true);
    expect(s.stats()).toMatchObject({ costOverlay: null });
    // A new city keeps the overlay choice.
    s.setCostOverlay('underground');
    s.sync(newGame(8, { city: makeGridCity({ cols: 4 }) }));
    expect(s.stats().costOverlay).toBe('underground');
  });

  it('skips an unchanged overlay spec without comparing it', () => {
    const state = litGame();
    const s = scene();
    s.sync(state);
    const spec: OverlaySpec = { snap: 1, path: { segments: [0], fresh: [0], method: 'underground', ok: true } };
    s.setOverlay(spec);
    expect(s.takeDirty()).toBe(true);
    s.setOverlay(spec);
    expect(s.takeDirty()).toBe(false);
    // An equal spec in a new object draws nothing new either.
    s.setOverlay({ ...spec });
    expect(s.takeDirty()).toBe(false);
    s.setOverlay({ ...spec, snap: 2 });
    expect(s.takeDirty()).toBe(true);
  });
});

describe('ParcelLayer', () => {
  // 36 x 4 cells: three chunks side by side.
  const city = makeGridCity({ cols: 6, blockW: 6 });
  const westHome = city.parcels.find((p) => p.x === 1 && p.y === 0)!.id;
  const eastHome = city.parcels.find((p) => p.x === 34 && p.y === 0)!.id;
  const eastMdu = (() => {
    const p = city.parcels.find((q) => q.x === 33 && q.y === 0)!;
    p.kind = 'mdu';
    p.units = 12;
    return p.id;
  })();

  it('changes looks without touching the lots, and tells when there is something new to show', () => {
    const layer = new ParcelLayer(toyTown);
    layer.setCity(city);
    const passed = new Set<ParcelId>([westHome, eastHome, eastMdu]);
    expect(layer.sync(0, passed)).toBe(true);
    const base = layer.chunkRedraws;
    expect(layer.passedLots).toBe(3);
    expect(layer.subscribedLots).toBe(0);
    expect(layer.lookOf(westHome)).toBe('passed');

    expect(layer.sync(0, passed, new Map([[westHome, 1]]))).toBe(true);
    expect(layer.lookOf(westHome)).toBe('subscribed');
    expect(layer.lookOf(eastHome)).toBe('passed');
    expect(layer.subscribedLots).toBe(1);
    expect(layer.passedLots).toBe(3);

    // Same subscriptions: nothing new to show.
    expect(layer.sync(0, passed, new Map([[westHome, 1]]))).toBe(false);

    // An apartment building shows some of its windows lit, then all of them.
    expect(layer.sync(0, passed, new Map([[westHome, 1], [eastMdu, 3]]))).toBe(true);
    expect(layer.sync(0, passed, new Map([[westHome, 1], [eastMdu, 4]]))).toBe(false);
    expect(layer.sync(0, passed, new Map([[westHome, 1], [eastMdu, 12]]))).toBe(true);
    expect(layer.subscribedLots).toBe(2);

    // A subscriber whose street went dark this very day still draws (and counts) as one.
    expect(layer.sync(0, new Set([eastHome]), new Map([[westHome, 1]]))).toBe(true);
    expect(layer.subscribedLots).toBe(1);
    expect(layer.passedLots).toBe(2);
    // The ground under them never had to be redone.
    expect(layer.chunkRedraws).toBe(base);
  });

  it('shows who the homes that are not yours chose: a hint on the grey ones, all of them in the view for it', () => {
    const layer = new ParcelLayer(toyTown);
    layer.setCity(city);
    const passed = new Set<ParcelId>([westHome]);
    const yours = new Map([[eastMdu, 12]]);
    const chose = (id: ParcelId): RivalId => (id === westHome || id === eastHome || id === eastMdu ? 'wireless' : 'cable');
    const hinted = { of: (p: { id: ParcelId }) => chose(p.id), all: false };
    expect(layer.sync(0, passed, yours, undefined, hinted)).toBe(true);
    const cableHome = city.parcels.find((p) => chose(p.id) === 'cable')!.id;
    // Your own colors stay as they are; cable is the grey that every home starts as.
    expect(layer.paintOf(eastHome)).toBe('wireless?');
    for (const id of [westHome, eastMdu, cableHome]) expect(layer.paintOf(id)).toBe('');
    expect(layer.sync(0, passed, yours, undefined, hinted)).toBe(false);

    expect(layer.sync(0, passed, yours, undefined, { ...hinted, all: true })).toBe(true);
    expect([westHome, eastHome, cableHome].map((id) => layer.paintOf(id))).toEqual(['wireless', 'wireless', 'cable']);
    expect(layer.paintOf(eastMdu)).toBe('');
    // The figures of who is reached and who is a customer do not change with the paint.
    expect([layer.passedLots, layer.subscribedLots]).toEqual([2, 1]);
    // A building that goes over to another company repaints alone.
    expect(layer.sync(0, passed, yours, undefined, { of: (p) => (p.id === eastHome ? 'satellite' : chose(p.id)), all: true })).toBe(true);
    expect(layer.paintOf(eastHome)).toBe('satellite');
  });

  it('draws every roof in a company\'s color without a crash, near and far', () => {
    for (const all of [false, true]) {
      const s = scene();
      const state = litGame();
      s.setProviderView(all);
      for (const day of [0, 365 * 5, 365 * 9]) {
        state.day = day;
        s.sync(state);
        for (const scale of [0.4, 4]) overlook(s, state, scale);
      }
      expect(s.stats().providerView).toBe(all);
    }
  });
});

describe('what the pointer means on a map that stands up', () => {
  it('takes a tall building\'s roof for that building, and open street for the ground', () => {
    const city = makeGridCity({ cols: 8, blockW: 6, parcelKinds: (p) => (p.id === 5 ? { kind: 'mdu', units: 40 } : undefined) });
    const state = newGame(7, { city });
    const s = scene();
    s.sync(state);
    const camera = overlook(s, state, 2);
    const plan = buildingPlans(city, toyTown)[5]!;
    camera.centerOn(plan.x, plan.y);
    s.applyCamera(camera);
    const roof = camera.worldToScreen(plan.x, plan.y, plan.height - 1);
    const at = s.standingAt(roof.x, roof.y)!;
    expect(at.x).toBeCloseTo(plan.lot.x + plan.lot.w / 2);
    expect(at.y).toBeCloseTo(plan.lot.y + plan.lot.h / 2);
    // The ground behind that same screen point is somewhere else altogether.
    const ground = camera.screenToWorld(roof.x, roof.y);
    expect(Math.hypot(ground.x - plan.x, ground.y - plan.y)).toBeGreaterThan(5);
    const corner = city.nodes[1]!;
    const street = camera.worldToScreen((corner.x + 1) * toyTown.cell, (corner.y) * toyTown.cell);
    const hit = s.standingAt(street.x, street.y);
    if (hit) expect(hit).not.toEqual(at);
  });

  it('shows a symbol for work under way that can be clicked to watch it', () => {
    const state = litGame();
    const s = scene();
    s.sync(state);
    const camera = overlook(s, state, 2);
    const span = state.network.spans[0]!;
    const at = s.workAt({ kind: 'span', id: span.id })!;
    expect(at).not.toBeNull();
    camera.centerOn(at.x, at.y);
    s.applyCamera(camera);
    const tip = camera.worldToScreen(at.x, at.y);
    // The symbol's head floats over its tip.
    const found = [20, 30, 40, 50].map((up) => s.pinAt(tip.x, tip.y - up)?.work).find((w) => w !== undefined);
    expect(found).toEqual({ kind: 'span', id: span.id });
  });

  it('moves the crew along its street as the day passes, drawing a frame only when it moves', () => {
    const state = litGame();
    while (state.network.spans[0]!.stage === 'permitting') runDays(state, 1);
    state.network.spans[0]!.constructDays = 4;
    state.network.spans[0]!.stageDaysLeft = 4;
    state.network.version++;
    const s = scene();
    s.sync(state, 0);
    overlook(s, state, 2);
    const work = { kind: 'span', id: state.network.spans[0]!.id } as const;
    const start = { ...s.workAt(work)! };
    s.takeDirty();
    s.animate(1e9, 0.5);
    expect(s.takeDirty()).toBe(true);
    const later = s.workAt(work)!;
    expect(Math.hypot(later.x - start.x, later.y - start.y)).toBeGreaterThan(1);
    // Paused: the same moment of the day, so nothing to draw.
    s.animate(1e9 + 100, 0.5);
    expect(s.takeDirty()).toBe(false);
  });
});

describe('OverlayLayer', () => {
  it('redraws the cabinet coverage context only when the coverage changes', () => {
    const city = makeGridCity();
    const layer = new OverlayLayer(toyTown);
    const coverage = [{ cabinet: 1, lit: [0], reach: [0, 1, 9] }];
    expect(layer.draw(city, { coverage, snap: 1 })).toBe(true);
    const redraws = layer.contextRedraws;
    // The pointer moves: the hover marks redraw, the coverage doesn't.
    expect(layer.draw(city, { coverage, snap: 2, reach: [{ id: 3, t: 0.2, elsewhere: false, lit: false }] })).toBe(true);
    expect(layer.contextRedraws).toBe(redraws);
    expect(layer.draw(city, { coverage: [{ cabinet: 1, lit: [0, 1], reach: [0, 1, 9] }], snap: 2 })).toBe(true);
    expect(layer.contextRedraws).toBe(redraws + 1);
    expect(layer.draw(city, { snap: 2 })).toBe(true);
    expect(layer.contextRedraws).toBe(redraws + 2);
  });

  it('draws building tells for a planned route without throwing on unknown ids', () => {
    const city = makeGridCity();
    const layer = new OverlayLayer(toyTown);
    expect(layer.draw(city, { served: [0, 2, 999], wrongSide: [1, 999], serving: 0, ring: { node: 5, tone: 'remove' } })).toBe(true);
  });
});

describe('cost overlay bands', () => {
  // One 600 ft street, re-dressed per case: poles, rock.
  const base = makeGridCity({ blockW: 10 }).segments[0]!;
  const street = (hasPoles: boolean, rock: boolean) => ({ ...base, hasPoles, rock });

  it('tells aerial, soil bores and rock apart in every mode', () => {
    const { green, amber } = costOverlayThresholds();
    expect(green).toBeLessThan(amber);
    expect(overlayBand(street(true, false), 'aerial')).toBe('green');
    expect(overlayBand(street(true, true), 'aerial')).toBe('green');
    expect(overlayBand(street(false, false), 'aerial')).toBeNull();
    expect(overlayBand(street(true, false), 'underground')).toBe('amber');
    expect(overlayBand(street(true, true), 'underground')).toBe('red');
    // The cheaper buildable method: aerial where poled, else the bore.
    expect(overlayBand(street(true, true), 'cheapest')).toBe('green');
    expect(overlayBand(street(false, false), 'cheapest')).toBe('amber');
    expect(overlayBand(street(false, true), 'cheapest')).toBe('red');
  });
});

describe('storms and outages on the map', () => {
  /** litGame with its span live (and aerial), on a day well into the game. */
  function liveGame(): GameState {
    const state = litGame();
    runDays(state, 120);
    state.network.spans[0]!.method = 'aerial';
    state.network.version++;
    return state;
  }

  it('draws a span out of service broken, and pulses it without redrawing the cable', () => {
    const state = liveGame();
    const s = scene();
    s.sync(state);
    const { liveRedraws } = s.stats();
    expect(s.stats()).toMatchObject({ outageSpans: 0 });
    // Let the new cabinet's glow settle: an idle map draws nothing.
    const t0 = 1e9;
    s.animate(t0);
    s.takeDirty();
    s.animate(t0 + 100);
    expect(s.takeDirty()).toBe(false);

    state.network.spans[0]!.outage = { cause: 'storm', storm: null, startDay: state.day, daysLeft: 3, repairCost: 1_000 };
    state.network.version++;
    s.sync(state);
    expect(s.stats()).toMatchObject({ outageSpans: 1, liveSpans: 1, liveRedraws });
    s.takeDirty();
    // The pulse: frames move, the cable is not redrawn.
    s.animate(t0 + 200);
    expect(s.takeDirty()).toBe(true);
    s.animate(t0 + 300);
    expect(s.takeDirty()).toBe(true);
    expect(s.stats().liveRedraws).toBe(liveRedraws);

    // Repaired: no broken span, and nothing left to animate.
    state.network.spans[0]!.outage = null;
    state.network.version++;
    s.sync(state);
    expect(s.stats().outageSpans).toBe(0);
    s.takeDirty();
    s.animate(t0 + 400);
    expect(s.takeDirty()).toBe(false);
  });

  it('marks an underground rebuild, and redraws the cable once the span is underground', () => {
    const state = liveGame();
    const s = scene();
    s.sync(state);
    const { liveRedraws } = s.stats();
    const span = state.network.spans[0]!;
    span.conversion = { stage: 'permitting', stageDaysLeft: 5, constructDays: 2, cost: 0, orderedDay: state.day };
    state.network.version++;
    s.sync(state);
    expect(s.stats()).toMatchObject({ rebuildSpans: 1, liveRedraws });
    span.conversion.stage = 'constructing';
    state.network.version++;
    s.sync(state);
    expect(s.stats().rebuildSpans).toBe(1);
    // Done: the same span id, now underground.
    span.conversion = null;
    span.method = 'underground';
    state.network.version++;
    s.sync(state);
    expect(s.stats()).toMatchObject({ rebuildSpans: 0, liveSpans: 1, liveRedraws: liveRedraws + 1 });
  });

  it('shows the clouds of recent storms, fading, redrawn only on a new storm or a new day', () => {
    const state = liveGame();
    const s = scene();
    s.sync(state);
    expect(s.stats().stormsShown).toBe(0);
    s.takeDirty();
    const storm = (id: number, day: number) => ({ id, day, x: 4, y: 2, radius: 9, severity: 2, spans: [], repairCost: 0 });
    state.weather.storms = [storm(1, state.day - STORM_SHOW_DAYS), storm(2, state.day - 1)];
    state.weather.nextStormId = 3;
    s.sync(state);
    expect(s.takeDirty()).toBe(true);
    expect(s.stats().stormsShown).toBe(1);
    expect(stormsToShow(state).map((x) => x.id)).toEqual([2]);
    s.sync(state);
    expect(s.takeDirty()).toBe(false);

    // Another storm today.
    state.weather.storms.push(storm(3, state.day));
    state.weather.nextStormId = 4;
    s.sync(state);
    expect(s.takeDirty()).toBe(true);
    expect(s.stats().stormsShown).toBe(2);
    // A day later both fade a step: redrawn.
    state.day++;
    s.sync(state);
    expect(s.takeDirty()).toBe(true);
    // Long after, none.
    state.day += STORM_SHOW_DAYS;
    s.sync(state);
    expect(s.stats().stormsShown).toBe(0);
  });

  it('fades a storm from full strength the day it hits to nothing at STORM_SHOW_DAYS', () => {
    expect(stormFade(0)).toBe(1);
    expect(stormFade(STORM_SHOW_DAYS / 2)).toBeCloseTo(0.5);
    expect(stormFade(STORM_SHOW_DAYS)).toBe(0);
    expect(stormFade(STORM_SHOW_DAYS * 3)).toBe(0);
  });
});

describe('storm-exposure overlay (round 4b)', () => {
  it('colors every street by its exposure band, light to dark, exposed drawn last', () => {
    const city = generateCity(2027);
    const bands = exposureBands(city);
    const exposure = cityExposure(city);
    expect(bands).toEqual(city.segments.map((s) => exposureBand(exposure[s.id]!)));
    const soup = new Soup();
    const counts = addExposureOverlay(soup, city, toyTown);
    for (const band of EXPOSURE_BANDS) expect(counts[band], band).toBe(bands.filter((b) => b === band).length);
    expect(counts.sheltered + counts.moderate + counts.exposed).toBe(city.segments.length);
    // A generated town has all three bands, each above the one before.
    expect(counts.sheltered).toBeGreaterThan(0);
    expect(counts.exposed).toBeGreaterThan(0);
    const g = soup.geometry(true);
    const color = g.getAttribute('color');
    const height = g.getAttribute('position');
    const heightOf = (hex: string) => {
      const [red] = linear(hex);
      for (let i = 0; i < color.count; i++) if (Math.abs(color.getX(i) - red) < 1e-4) return height.getY(i);
      return NaN;
    };
    const levels = EXPOSURE_BANDS.map((band) => heightOf(toyTown.exposureOverlay.band[band]));
    expect(levels[0]).toBeLessThan(levels[1]!);
    expect(levels[1]).toBeLessThan(levels[2]!);
  });

  it('uses band colours that darken with exposure and read over the cream roads and the grass', () => {
    const { band } = toyTown.exposureOverlay;
    const lum = (c: string) => luminance(rgb(c));
    expect(lum(band.sheltered)).toBeGreaterThan(lum(band.moderate));
    expect(lum(band.moderate)).toBeGreaterThan(lum(band.exposed));
    for (const under of [toyTown.road.fill, toyTown.board.grass]) {
      for (const color of Object.values(band)) expect(washContrast(color, toyTown.exposureOverlay.alpha, under), `${color} on ${under}`).toBeGreaterThanOrEqual(1.3);
    }
    // Not the cost overlay's colours: the two overlays never read alike.
    for (const color of Object.values(band)) expect(Object.values(toyTown.cpp).map((c) => c.toUpperCase())).not.toContain(color.toUpperCase());
  });

  it('toggles on the scene, drawing a frame only on a change, and redraws for a new city', () => {
    const state = newGame(7, { city: makeGridCity() });
    const s = scene();
    s.sync(state);
    s.takeDirty();
    expect(s.stats().exposureOverlay).toBeNull();
    s.setExposureOverlay(true);
    expect(s.takeDirty()).toBe(true);
    s.setExposureOverlay(true);
    expect(s.takeDirty()).toBe(false);
    const counts = s.stats().exposureOverlay!;
    const bands = exposureBands(state.city);
    for (const band of EXPOSURE_BANDS) expect(counts[band]).toBe(bands.filter((b) => b === band).length);
    s.setExposureOverlay(false);
    expect(s.takeDirty()).toBe(true);
    expect(s.stats().exposureOverlay).toBeNull();
    // A new city keeps the choice and draws its own streets.
    s.setExposureOverlay(true);
    const other = newGame(8, { city: makeGridCity({ cols: 4 }) });
    s.sync(other);
    const drawn = s.stats().exposureOverlay!;
    expect(drawn.sheltered + drawn.moderate + drawn.exposed).toBe(other.city.segments.length);
    // The cost overlay is a separate layer: the scene shows whatever it is told (MapControls keeps them apart).
    s.setCostOverlay('cheapest');
    expect(s.stats()).toMatchObject({ costOverlay: 'cheapest' });
  });
});
