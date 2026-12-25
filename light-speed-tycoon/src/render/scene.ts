// The map in 3D: a model town on a table. Scene owns every layer (ground and
// roads, lots and buildings, trees and poles, the player's plant and crews,
// storms, street overlays, tool marks, symbols), brings them up to date with
// the game state, and picks how much detail to show where the camera is:
// full models up close, simple stand-ins from afar, nothing out of view.
//
// Each layer is rebuilt only when the state it shows changes. Panning and
// zooming within the area already loaded only move the camera; leaving it (or
// zooming far enough to change what is worth showing) loads the next one.
// Shadows are drawn once per change, not per frame.

import * as THREE from 'three';
import { getService } from '../sim/network';
import { rivalReader } from '../sim/rivals';
import { accountUnits } from '../sim/sales';
import type { City, ExposureBand, GameState, ParcelId, ServiceSnapshot } from '../sim/types';
import type { Bounds, Camera, Point } from './camera';
import { LEVEL, addCostOverlay, addExposureOverlay, addRock, boardBounds, buildGround, townBounds } from './cityLayer';
import type { CostOverlayMode } from './cityLayer';
import { CO_WALL, buildCentralOffice, coFootprint, disposeCentralOffice } from './coLayer';
import { ink, solid } from './materials';
import { NetworkLayer, StormLayer } from './networkLayer';
import { OverlayLayer } from './overlay';
import type { OverlaySpec } from './overlay';
import { ParcelLayer } from './parcelLayer';
import type { View } from './parcelLayer';
import { PinLayer } from './pins';
import type { Pin } from './pins';
import { townPoles } from './plant';
import { Soup } from './soup';
import type { Theme } from './theme';
import { TreeLayer } from './treeLayer';

const ANIM_FRAME_MS = 33;
/** Screen px per world px at which things turn from stand-ins into full models. */
const FULL_SCALE = 1.35;
/** From this zoom each street under construction has its own symbol, and homes show their drops. */
const CLOSE_UP_SCALE = 1.1;
/** How much of a view beyond its edges is loaded, as a fraction of it. */
const MARGIN = 0.3;

/**
 * Debug/test read-out of what the map shows (window.__lst.stats() spreads it).
 * e2e tests rely on passedLots counting every lot drawn as passed or subscribed.
 */
export interface SceneStats {
  /** Lots drawn passed or subscribed. */
  passedLots: number;
  /** Lots drawn in the subscriber look. */
  subscribedLots: number;
  liveSpans: number;
  liveRedraws: number;
  /** Live spans greyed: connected to the CO but out of every cabinet's reach. */
  dimSpans: number;
  /** Cabinets ringed as full (turning signups away). */
  fullCabinets: number;
  /** The $/ft overlay's mode, or null when it is off. */
  costOverlay: CostOverlayMode | null;
  /** Round 4b: streets the storm-exposure overlay shows in each band, or null when it is off. */
  exposureOverlay: Record<ExposureBand, number> | null;
  /** Whether roofs show who chose whom. */
  providerView: boolean;
  /** The strong rock texture is showing (underground tool). */
  rockEmphasis: boolean;
  /** Live spans drawn out of service (storm or dig-in damage). */
  outageSpans: number;
  /** Aerial spans drawn being rebuilt underground. */
  rebuildSpans: number;
  /** Recent storms whose area the map shows (STORM_SHOW_DAYS). */
  stormsShown: number;
}

/** The area around the camera that is loaded, and how closely each part of it is seen. */
class LoadedView implements View {
  private readonly quad: readonly Point[];
  readonly scale: number;
  /** Screen scale over the ground as 1 / (a + b x + c y), copied from the camera so it can move on. */
  private readonly depth: { a: number; b: number; c: number };

  constructor(
    camera: Camera,
    private readonly fullScale: number,
  ) {
    this.scale = camera.scale;
    const corners = camera.viewCorners();
    const cx = corners.reduce((s, p) => s + p.x, 0) / 4;
    const cy = corners.reduce((s, p) => s + p.y, 0) / 4;
    const k = 1 + 2 * MARGIN;
    this.quad = corners.map((p) => ({ x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k }));
    const at = (x: number, y: number) => 1 / camera.scaleAt(x, y);
    const o = at(camera.x, camera.y);
    this.depth = { a: 0, b: (at(camera.x + 10, camera.y) - o) / 10, c: (at(camera.x, camera.y + 10) - o) / 10 };
    this.depth.a = o - this.depth.b * camera.x - this.depth.c * camera.y;
  }

  private inside(x: number, y: number): boolean {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = this.quad[i] as Point;
      const b = this.quad[(i + 1) % 4] as Point;
      const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
      if (cross === 0) continue;
      if (sign === 0) sign = Math.sign(cross);
      else if (Math.sign(cross) !== sign) return false;
    }
    return true;
  }

  detail(x: number, y: number): 'full' | 'standin' | null {
    if (!this.inside(x, y)) return null;
    const inverse = this.depth.a + this.depth.b * x + this.depth.c * y;
    return inverse > 0 && 1 / inverse >= this.fullScale ? 'full' : 'standin';
  }

  /** Whether the camera still sees only what is loaded, at about the same size. */
  covers(camera: Camera): boolean {
    const zoom = camera.scale / this.scale;
    return zoom > 0.78 && zoom < 1.28 && camera.viewCorners().every((p) => this.inside(p.x, p.y));
  }

  /** The loaded ground as a box. */
  box(): { x0: number; y0: number; x1: number; y1: number } {
    const xs = this.quad.map((p) => p.x);
    const ys = this.quad.map((p) => p.y);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }
}

/** Where the sun stands: south-west, so the fronts that face the camera are lit and shadows fall away from it. */
const SUN = new THREE.Vector3(-0.62, 1.15, 0.5).normalize();

/** How high the line from `above` (100 px up) down to `ground` enters a box of height `top` standing on `r`; 0 if it misses. */
function entryHeight(r: { x: number; y: number; w: number; h: number }, top: number, ground: Point, above: Point): number {
  // Along the line at height h: ground + (above - ground) * h / 100.
  let lo = 0;
  let hi = top;
  for (const [g, d, a, b] of [
    [ground.x, (above.x - ground.x) / 100, r.x, r.x + r.w],
    [ground.y, (above.y - ground.y) / 100, r.y, r.y + r.h],
  ] as const) {
    if (Math.abs(d) < 1e-6) {
      if (g < a || g > b) return 0;
      continue;
    }
    const h0 = (a - g) / d;
    const h1 = (b - g) / d;
    lo = Math.max(lo, Math.min(h0, h1));
    hi = Math.min(hi, Math.max(h0, h1));
  }
  return hi > lo ? hi : 0;
}

export class Scene {
  /** Everything on the map, for the stage it is added to. */
  readonly world = new THREE.Group();
  private readonly sun = new THREE.DirectionalLight('#FFF4E0', 1.75);
  private readonly ground = new THREE.Mesh(new THREE.BufferGeometry(), solid);
  private readonly poles = new THREE.Mesh(new THREE.BufferGeometry(), ink);
  private polesCity: City | null = null;
  private readonly rockStrong = new THREE.Mesh(new THREE.BufferGeometry(), ink);
  private rockStrongCity: City | null = null;
  private readonly cost = new THREE.Mesh(new THREE.BufferGeometry(), ink);
  private costMode: CostOverlayMode | null = null;
  private costDrawn: { city: City; mode: CostOverlayMode } | null = null;
  private readonly exposure = new THREE.Mesh(new THREE.BufferGeometry(), ink);
  private exposureOn = false;
  /** Roofs in the colors of who chose whom, and whether that has yet to be drawn. */
  private providersOn = false;
  private providersStale = false;
  private exposureDrawn: { city: City; bands: Record<ExposureBand, number> } | null = null;
  private readonly parcels: ParcelLayer;
  private readonly trees: TreeLayer;
  private readonly network: NetworkLayer;
  private readonly storms: StormLayer;
  private readonly overlay: OverlayLayer;
  private readonly pins: PinLayer;
  private co: THREE.Group | null = null;
  private city: City | null = null;
  private state: GameState | null = null;
  private service: ServiceSnapshot | null = null;
  private networkVersion = -1;
  private fullKey = '';
  /** Subscribed units per parcel, recomputed when the state or the day changes. */
  private subscribers: { state: GameState; day: number; units: Map<ParcelId, number> } | null = null;
  /** Something changed since the last frame was drawn; and something that casts a shadow did. */
  private dirty = true;
  private shadowsDirty = true;
  private lastAnimMs = -Infinity;
  private camKey = '';
  private camera: Camera | null = null;
  private view: LoadedView | null = null;
  /** What the loaded view shows is out of date: load it again at the next frame. */
  private stale = true;
  private pinsStale = true;
  /** Lower on slow devices: full models only this close. */
  private fullScale = FULL_SCALE;

  constructor(
    stage: THREE.Object3D,
    private readonly theme: Theme,
  ) {
    this.parcels = new ParcelLayer(theme);
    this.trees = new TreeLayer(theme);
    this.network = new NetworkLayer(theme);
    this.storms = new StormLayer(theme);
    this.overlay = new OverlayLayer(theme);
    this.pins = new PinLayer(theme);
    this.ground.receiveShadow = true;
    for (const [mesh, order] of [
      [this.rockStrong, 1],
      [this.cost, 1],
      [this.exposure, 1],
      [this.poles, 2],
    ] as const) {
      mesh.visible = false;
      mesh.renderOrder = order;
    }
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;
    this.sun.shadow.intensity = 0.55;
    this.world.add(
      new THREE.HemisphereLight('#FFFFFF', '#E9DCC6', 1.7),
      this.sun,
      this.sun.target,
      this.ground,
      this.rockStrong,
      this.cost,
      this.exposure,
      this.poles,
      this.parcels.group,
      this.trees.group,
      this.network.group,
      this.storms.group,
      this.overlay.group,
      this.pins.group,
    );
    stage.add(this.world);
  }

  /** World bounds of the whole board, which the camera keeps in view. */
  bounds(city: City): Bounds {
    return boardBounds(city, this.theme);
  }

  /** World bounds of the built-up town, which the opening view frames. */
  townBounds(city: City): Bounds {
    return townBounds(city, this.theme);
  }

  /**
   * Bring every layer up to date with the state (`fraction` of today gone);
   * cheap when nothing changed. Throws if the city can't be built; syncing a
   * good state afterwards rebuilds the map from scratch.
   */
  sync(state: GameState, fraction = 0): void {
    if (state.city !== this.city || state !== this.state) {
      // A new city, or a loaded game that can reuse version numbers: redraw everything.
      if (state.city !== this.city) this.setCity(state.city);
      this.state = state;
      this.service = null;
      this.networkVersion = -1;
      this.fullKey = '';
    }
    const service = getService(state);
    const subscribers = this.subscribedUnits(state);
    if (service !== this.service || subscribers.changed || this.providersStale) {
      this.providersStale = false;
      this.service = service;
      if (this.parcels.sync(state.day, new Set(service.passedParcels), subscribers.units, service.interruptedSegments, { of: rivalReader(state), all: this.providersOn })) {
        this.network.subscribersChanged();
        this.reload();
      }
    }
    const fullKey = state.sales.fullCabinets.join(',');
    if (state.network.version !== this.networkVersion || fullKey !== this.fullKey) {
      this.networkVersion = state.network.version;
      this.fullKey = fullKey;
      this.network.crews.setFraction(fraction);
      this.network.sync(state, service);
      this.pinsStale = true;
      this.reload();
    }
    if (this.storms.sync(state)) {
      this.pinsStale = true;
      this.dirty = true;
    }
  }

  /** What stands on the map changed: show it afresh at the next frame. */
  private reload(): void {
    this.stale = true;
    this.dirty = true;
  }

  /** Subscribed units per parcel (from Sales.accounts), recomputed once per state and day. */
  private subscribedUnits(state: GameState): { units: ReadonlyMap<ParcelId, number>; changed: boolean } {
    const cached = this.subscribers;
    if (cached && cached.state === state && cached.day === state.day) return { units: cached.units, changed: false };
    const units = new Map<ParcelId, number>();
    for (const account of state.sales.accounts) units.set(account.parcel, accountUnits(account));
    this.subscribers = { state, day: state.day, units };
    return { units, changed: true };
  }

  /**
   * Move the crews to `fraction` of the way through today and advance the
   * map's small animations, at most ~30 times a second.
   */
  animate(ms: number, fraction = 0): void {
    if ((!this.network.animating && !this.network.crews.active) || ms - this.lastAnimMs < ANIM_FRAME_MS) return;
    if (!this.network.animate(ms, fraction)) return;
    this.lastAnimMs = ms;
    if (this.network.crews.active) this.refreshPins();
    this.dirty = true;
  }

  /** Follow the camera, loading what has come into view. */
  applyCamera(camera: Camera): void {
    const key = `${camera.scale}|${camera.x}|${camera.y}|${camera.turn}|${camera.viewW}x${camera.viewH}`;
    if (key !== this.camKey) {
      const turned = this.camera === null || !this.camKey.includes(`|${camera.turn}|`);
      const wasClose = this.closeUp;
      this.camKey = key;
      this.camera = camera;
      this.network.setScale(camera.scale);
      if (this.overlay.setScale(camera.scale)) this.pinsStale = true;
      this.pins.setViewport(camera.viewW, camera.viewH);
      if (turned || this.closeUp !== wasClose) this.pinsStale = true;
      if (!this.view?.covers(camera)) this.stale = true;
      this.dirty = true;
    }
    if (this.stale) this.load(camera);
    if (this.pinsStale) this.refreshPins();
  }

  private get closeUp(): boolean {
    return (this.camera?.scale ?? 0) >= CLOSE_UP_SCALE;
  }

  /** Stand up everything in and around the view, and aim the sun's shadows at it. */
  private load(camera: Camera): void {
    this.stale = false;
    const view = new LoadedView(camera, this.fullScale);
    this.view = view;
    const close = camera.scale >= CLOSE_UP_SCALE;
    this.parcels.show(view);
    this.trees.show(view);
    this.trees.showWires(close);
    this.network.show(view, close);
    this.aimSun(view);
    this.shadowsDirty = true;
    this.dirty = true;
  }

  /** Fit the shadow camera around the loaded part of the board. */
  private aimSun(view: LoadedView): void {
    const board = this.city ? boardBounds(this.city, this.theme) : { x: 0, y: 0, w: 1, h: 1 };
    const b = view.box();
    const x0 = Math.max(b.x0, board.x);
    const x1 = Math.max(x0 + 1, Math.min(b.x1, board.x + board.w));
    const y0 = Math.max(b.y0, board.y);
    const y1 = Math.max(y0 + 1, Math.min(b.y1, board.y + board.h));
    const target = this.sun.target.position.set((x0 + x1) / 2, 0, (y0 + y1) / 2);
    const reach = Math.hypot(x1 - x0, y1 - y0) / 2 + 80;
    this.sun.position.copy(target).addScaledVector(SUN, reach + 200);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
    const cam = this.sun.shadow.camera;
    cam.up.set(0, 0, -1);
    cam.position.copy(this.sun.position);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    // The loaded corners, on the ground and at rooftop height, in the sun's own frame.
    const box = new THREE.Box3();
    const inverse = cam.matrixWorld.clone().invert();
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const h of [0, 90]) box.expandByPoint(new THREE.Vector3(x, h, y).applyMatrix4(inverse));
    cam.left = box.min.x - 4;
    cam.right = box.max.x + 4;
    cam.bottom = box.min.y - 4;
    cam.top = box.max.y + 4;
    cam.near = 1;
    cam.far = 2 * reach + 400;
    cam.updateProjectionMatrix();
  }

  private refreshPins(): void {
    this.pinsStale = false;
    const pins = [...this.storms.pins, ...this.network.pins(this.closeUp), ...this.overlay.pins];
    if (this.pins.set(pins, this.camera?.turn ?? 0)) this.dirty = true;
  }

  /** The symbol whose head is under a screen point, or null. */
  pinAt(sx: number, sy: number): Pin | null {
    return this.camera ? this.pins.hit(this.camera, sx, sy) : null;
  }

  /** The ground point (world px) of some work under way: where its crew is, or will be. */
  workAt(work: NonNullable<Pin['work']>): Point | null {
    return this.network.workAt(work);
  }

  /**
   * What stands under a screen point, as the ground point (world px) that
   * means the same thing to the tools: a cabinet's corner, or the middle of a
   * building whose walls or roof are there. Null for open ground. From high
   * above only apartment buildings count, so streets stay easy to hit.
   */
  standingAt(sx: number, sy: number): Point | null {
    const { camera, city } = this;
    if (!camera || !city) return null;
    const ground = camera.screenToWorld(sx, sy);
    const cabinet = this.closeUp ? this.network.cabinetAt(ground.x, ground.y) : null;
    if (cabinet) return cabinet;
    // The line of sight comes down from the camera's side: the first building it enters is the one seen.
    const above = camera.screenToWorld(sx, sy, 100);
    let best: { x: number; y: number } | null = null;
    let highest = 0.5;
    const co = city.nodes[city.coNode];
    if (co && this.closeUp) {
      highest = Math.max(highest, entryHeight(coFootprint(city, this.theme), CO_WALL, ground, above));
      if (highest > 0.5) best = { x: co.x * this.theme.cell, y: co.y * this.theme.cell };
    }
    for (const plan of this.parcels.standing()) {
      if (!this.closeUp && plan.height < 30) continue;
      const h = entryHeight(plan.box, plan.height, ground, above);
      if (h > highest) {
        highest = h;
        best = { x: plan.lot.x + plan.lot.w / 2, y: plan.lot.y + plan.lot.h / 2 };
      }
    }
    return best;
  }

  /** Show less on a slow device (MapView's quality steps): full models only closer up. */
  setQuality(quality: 0 | 1 | 2): void {
    this.fullScale = FULL_SCALE * (1 + quality * 0.5);
    this.reload();
  }

  /** Mark the streets with utility poles (while the overhead tool is active). Drawn on first use per city. */
  setPoleOverlay(visible: boolean): void {
    if (visible && this.city && this.polesCity !== this.city) {
      const soup = new Soup();
      const { tube, highlight } = this.theme.cable.aerial;
      for (const p of townPoles(this.city, this.theme)) {
        soup.disc(p.x, p.y, 4.4, LEVEL.shade, highlight, 0.9, 12);
        soup.disc(p.x, p.y, 2.4, LEVEL.shade + 0.05, tube, 1, 10);
      }
      this.fill(this.poles, soup);
      this.polesCity = this.city;
    }
    this.toggle(this.poles, visible);
  }

  /** Show the strong rock texture (while the underground tool is active). Drawn on first use per city. */
  setRockEmphasis(on: boolean): void {
    if (on && this.city && this.rockStrongCity !== this.city) {
      const soup = new Soup();
      addRock(soup, this.city, this.theme, true);
      this.fill(this.rockStrong, soup);
      this.rockStrongCity = this.city;
    }
    this.toggle(this.rockStrong, on);
  }

  private fill(mesh: THREE.Mesh, soup: Soup): void {
    mesh.geometry.dispose();
    mesh.geometry = soup.geometry(true);
    if (mesh.visible) this.dirty = true;
  }

  private toggle(mesh: THREE.Mesh, on: boolean): void {
    if (mesh.visible === on) return;
    mesh.visible = on;
    this.dirty = true;
  }

  /** Color every street by its $/ft band for a method (or the cheaper buildable one); null hides the overlay. */
  setCostOverlay(mode: CostOverlayMode | null): void {
    this.costMode = mode;
    this.refreshCostOverlay();
  }

  private refreshCostOverlay(): void {
    const mode = this.costMode;
    const city = this.city;
    if (mode && city && (this.costDrawn?.city !== city || this.costDrawn.mode !== mode)) {
      const soup = new Soup();
      addCostOverlay(soup, city, this.theme, mode);
      this.fill(this.cost, soup);
      this.costDrawn = { city, mode };
    }
    this.toggle(this.cost, mode !== null && city !== null);
  }

  /** Color every street by its storm-exposure band (weather.exposureBand), or hide the overlay. Drawn on first use per city. */
  setExposureOverlay(on: boolean): void {
    this.exposureOn = on;
    this.refreshExposureOverlay();
  }

  /** Color every roof that is not yours by the company the home chose (rivals.ts), or go back to the ordinary map. */
  setProviderView(on: boolean): void {
    if (this.providersOn === on) return;
    this.providersOn = on;
    this.providersStale = true;
  }

  private refreshExposureOverlay(): void {
    const city = this.city;
    if (this.exposureOn && city && this.exposureDrawn?.city !== city) {
      const soup = new Soup();
      this.exposureDrawn = { city, bands: addExposureOverlay(soup, city, this.theme) };
      this.fill(this.exposure, soup);
    }
    this.toggle(this.exposure, this.exposureOn && city !== null);
  }

  setOverlay(spec: OverlaySpec): void {
    if (this.city && this.overlay.draw(this.city, spec)) {
      this.pinsStale = true;
      this.dirty = true;
      if (this.camera) this.refreshPins();
    }
  }

  /** What the map currently shows, for debugging and tests. */
  stats(): SceneStats {
    return {
      passedLots: this.parcels.passedLots,
      subscribedLots: this.parcels.subscribedLots,
      liveSpans: this.network.liveSpans,
      liveRedraws: this.network.liveRedraws,
      dimSpans: this.network.dimSpans,
      fullCabinets: this.network.fullRings,
      costOverlay: this.cost.visible ? this.costMode : null,
      exposureOverlay: this.exposure.visible && this.exposureDrawn ? { ...this.exposureDrawn.bands } : null,
      providerView: this.providersOn,
      rockEmphasis: this.rockStrong.visible,
      outageSpans: this.network.outageSpans,
      rebuildSpans: this.network.rebuildSpans,
      stormsShown: this.storms.shown,
    };
  }

  /** Whether the frame needs drawing; clears the flag. An idle map costs no GPU time. */
  takeDirty(): boolean {
    const dirty = this.dirty;
    this.dirty = false;
    return dirty;
  }

  /** Whether the shadows need drawing with the next frame; clears the flag. */
  takeShadowsDirty(): boolean {
    const dirty = this.shadowsDirty;
    this.shadowsDirty = false;
    return dirty;
  }

  /** Draw everything again (after the graphics context was lost and restored). */
  invalidate(): void {
    this.dirty = true;
    this.shadowsDirty = true;
  }

  private setCity(city: City): void {
    // Set only once the city is fully built, so one that fails midway is rebuilt
    // from scratch rather than left half drawn.
    this.city = null;
    const ground = buildGround(city, this.theme);
    this.ground.geometry.dispose();
    this.ground.geometry = ground;
    this.parcels.setCity(city);
    this.trees.setCity(city);
    this.polesCity = null;
    this.rockStrongCity = null;
    this.costDrawn = null;
    this.exposureDrawn = null;
    if (this.co) {
      this.world.remove(this.co);
      disposeCentralOffice(this.co);
      this.co = null;
    }
    this.co = buildCentralOffice(city, this.theme);
    this.world.add(this.co);
    this.overlay.draw(city, {});
    this.city = city;
    // Redrawn for the new streets now if they are showing, else on first use.
    if (this.poles.visible) this.setPoleOverlay(true);
    if (this.rockStrong.visible) this.setRockEmphasis(true);
    this.refreshCostOverlay();
    this.refreshExposureOverlay();
    this.pinsStale = true;
    this.reload();
  }
}
