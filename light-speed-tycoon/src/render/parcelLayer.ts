// Lots and buildings. The ground of the lots (lawns, plazas, walks, parking)
// is one flat mesh per spatial chunk, rebuilt only when a lot appears there.
// The buildings stand on them as copies of the kit's models: the full model
// where the camera is close, a simple stand-in further away, nothing outside
// the area around the view (Scene picks that area: View).
//
// A roof (or awning, or parapet) carries the service state: grey not passed,
// amber passed, coral subscribed; an apartment building lights windows for
// the units that subscribe. Every building faces the one street that serves
// it. A home about to join the town shows as a building site.

import * as THREE from 'three';
import type { City, Parcel, ParcelId, SegmentId } from '../sim/types';
import { LEVEL } from './cityLayer';
import { buildingPlans } from './buildings';
import type { BuildingId, BuildingPlan } from './buildings';
import { hashInt, lotFrame } from './geometry';
import { kitGeometry } from './kit';
import { solid } from './materials';
import { PX_PER_M } from './plant';
import { InstancePool, placement } from './pool';
import { Soup } from './soup';
import { buildingStandin } from './standins';
import type { Fill, Tone } from './standins';
import type { Theme } from './theme';

/** Chunk edge in cells. */
const CHUNK = 16;
/** Days before a home joins the town that its lot shows framing, and foundations before that. */
const FRAMING_DAYS = 45;
const FOUNDATION_DAYS = 100;

/**
 * How a lot is shown: 'subscribed' when it has an account (subscribed units >
 * 0), else 'passed' when lit, else 'unserved'.
 */
export type ParcelLook = Tone;

/** Which things the camera is near enough to show at all, and in full. */
export interface View {
  /** 'full' model, simple 'standin', or null for out of view. */
  detail(x: number, y: number): 'full' | 'standin' | null;
}

interface Chunk {
  mesh: THREE.Mesh | null;
  parcels: Parcel[];
  appeared: number;
}

const KIT_STATE: Record<Tone, string> = { unserved: 'Not passed', passed: 'Passed', subscribed: 'Customer' };
const FILL_STATE: Record<Fill, string> = { none: 'Passed', some: 'Some customers', all: 'Every unit' };
const APARTMENTS: ReadonlySet<BuildingId> = new Set(['walk-up', 'mid-rise', 'tower']);

/** Buildings without service are all grey; a touch of colour keeps a street of them from looking stamped. */
const TINTS: readonly (readonly [number, number, number])[] = [
  [1, 1, 1],
  [0.93, 0.98, 1.06],
  [1.05, 0.97, 0.9],
  [0.95, 1.02, 0.94],
  [1.06, 1.04, 0.97],
];

/** Buildings an outage leaves without light: their colours, with the lights out. */
const LIGHTS_OUT: readonly [number, number, number] = [0.5, 0.5, 0.62];

const NO_SEGMENTS: ReadonlySet<SegmentId> = new Set();
const NO_SUBSCRIBERS: ReadonlyMap<ParcelId, number> = new Map();

/** The pool's key for a building: detail, model, look and lit windows. */
function modelKey(detail: 'full' | 'standin', id: BuildingId, look: ParcelLook, fill: Fill): string {
  return `${detail}|${id}|${look}|${APARTMENTS.has(id) ? fill : 'none'}`;
}

function modelGeometry(key: string): THREE.BufferGeometry {
  const [detail, id, look, fill] = key.split('|') as [string, string, Tone, Fill];
  if (detail === 'site') return kitGeometry('house-frame', id);
  if (detail === 'standin') return buildingStandin(id as BuildingId, look, fill);
  const state = APARTMENTS.has(id as BuildingId) && look === 'subscribed' ? FILL_STATE[fill] : KIT_STATE[look];
  return kitGeometry(id, state);
}

export class ParcelLayer {
  readonly group = new THREE.Group();
  private readonly ground = new THREE.Group();
  private readonly pool = new InstancePool(modelGeometry, solid, undefined, true);
  private chunks: Chunk[] = [];
  private city: City | null = null;
  private plans: readonly (BuildingPlan | null)[] = [];
  private matrices: (Float32Array | null)[] = [];
  /** What each parcel shows now; null before it appears. */
  private looks: (ParcelLook | null)[] = [];
  private fills: Fill[] = [];
  /** Streets an outage has darkened: their passed and subscribed buildings show with the lights out. */
  private dark: ReadonlySet<SegmentId> = NO_SEGMENTS;
  private sites = new Map<ParcelId, 'Framing' | 'Foundation'>();
  private lookKey = '';
  /** How many times a chunk's lots were rebuilt (a test read-out: only chunks where a lot appeared are). */
  chunkRedraws = 0;
  /** Lots shown passed or subscribed, and those in the subscriber look (debug and test read-outs). */
  passedLots = 0;
  subscribedLots = 0;

  constructor(private readonly theme: Theme) {
    this.group.add(this.ground, this.pool.group);
  }

  setCity(city: City): void {
    for (const chunk of this.chunks) chunk.mesh?.geometry.dispose();
    this.ground.clear();
    this.chunks = [];
    this.city = city;
    this.plans = buildingPlans(city, this.theme);
    this.matrices = this.plans.map((p) => (p ? placement(p.x, p.y, p.turn, p.scale) : null));
    this.looks = city.parcels.map(() => null);
    this.fills = city.parcels.map(() => 'none');
    this.sites.clear();
    this.lookKey = '';
    const cols = Math.ceil(city.width / CHUNK);
    const rows = Math.ceil(city.height / CHUNK);
    const byChunk: Parcel[][] = Array.from({ length: cols * rows }, () => []);
    for (const p of city.parcels) {
      const i = Math.min(rows - 1, Math.floor(p.y / CHUNK)) * cols + Math.min(cols - 1, Math.floor(p.x / CHUNK));
      byChunk[i]?.push(p);
    }
    for (const parcels of byChunk) if (parcels.length > 0) this.chunks.push({ mesh: null, parcels, appeared: 0 });
  }

  /**
   * Bring every lot's look up to date; true if any changed. `subscribers` maps
   * a parcel to its subscribed units (parcels without an account are absent);
   * `dark` holds the streets with no light today.
   * The buildings themselves refresh on the next show().
   */
  sync(day: number, passed: ReadonlySet<ParcelId>, subscribers: ReadonlyMap<ParcelId, number> = NO_SUBSCRIBERS, dark: ReadonlySet<SegmentId> = NO_SEGMENTS): boolean {
    const { city } = this;
    if (!city) return false;
    let hash = 0;
    this.dark = dark;
    this.passedLots = 0;
    this.subscribedLots = 0;
    this.sites.clear();
    for (const p of city.parcels) {
      if (!this.plans[p.id]) continue;
      if (p.appearsDay > day) {
        const wait = p.appearsDay - day;
        if (p.kind === 'home' && wait <= FOUNDATION_DAYS) {
          const stage = wait <= FRAMING_DAYS ? 'Framing' : 'Foundation';
          this.sites.set(p.id, stage);
          hash = (hash + hashInt(p.id * 31 + (stage === 'Framing' ? 7 : 11))) >>> 0;
        }
        this.looks[p.id] = null;
        continue;
      }
      const units = subscribers.get(p.id) ?? 0;
      const look: ParcelLook = units > 0 ? 'subscribed' : passed.has(p.id) ? 'passed' : 'unserved';
      const fill: Fill = units <= 0 ? 'none' : units >= p.units * 0.9 ? 'all' : 'some';
      this.looks[p.id] = look;
      this.fills[p.id] = fill;
      if (look !== 'unserved') this.passedLots++;
      if (look === 'subscribed') this.subscribedLots++;
      hash = (hash + hashInt(p.id * 4099 + (look === 'unserved' ? 1 : look === 'passed' ? 2 : 3) + (fill === 'all' ? 8 : 0) + (dark.has(p.segment) ? 16 : 0))) >>> 0;
    }
    for (const chunk of this.chunks) {
      const appeared = chunk.parcels.reduce((n, p) => n + (p.appearsDay <= day ? 1 : 0), 0);
      if (chunk.mesh && appeared === chunk.appeared) continue;
      chunk.appeared = appeared;
      this.rebuildGround(chunk, day);
    }
    const key = `${hash}:${this.chunkRedraws}`;
    if (key === this.lookKey) return false;
    this.lookKey = key;
    return true;
  }

  /** What a parcel shows now; null when it isn't there yet (or has no room to show). */
  lookOf(parcel: ParcelId): ParcelLook | null {
    return this.looks[parcel] ?? null;
  }

  /** The buildings standing now. */
  *standing(): Iterable<BuildingPlan> {
    for (const [i, plan] of this.plans.entries()) if (plan && this.looks[i]) yield plan;
  }

  /** Stand the buildings up for a view. */
  show(view: View): void {
    const { pool, plans } = this;
    pool.begin();
    for (const [i, plan] of plans.entries()) {
      const matrix = this.matrices[i];
      if (!plan || !matrix) continue;
      const look = this.looks[i];
      const site = look ? null : this.sites.get(i);
      if (!look && !site) continue;
      const detail = view.detail(plan.x, plan.y);
      if (!detail) continue;
      const segment = this.city?.parcels[i]?.segment;
      const out = segment !== undefined && this.dark.has(segment);
      if (look) pool.add(modelKey(detail, plan.id, look, this.fills[i] ?? 'none'), matrix, look === 'unserved' ? TINTS[hashInt(i * 13 + 3) % TINTS.length] : out ? LIGHTS_OUT : undefined);
      else if (site) pool.add(`site|${site}|unserved|none`, matrix);
    }
    pool.end();
  }

  /** Copies of each model shown now (a test read-out). */
  modelCounts(): Record<string, number> {
    return this.pool.counts();
  }

  private rebuildGround(chunk: Chunk, day: number): void {
    const soup = new Soup();
    for (const p of chunk.parcels) {
      const plan = this.plans[p.id];
      if (plan && p.appearsDay <= day) addLot(soup, p, plan, this.theme);
    }
    this.chunkRedraws++;
    const geometry = soup.geometry();
    if (chunk.mesh) {
      chunk.mesh.geometry.dispose();
      chunk.mesh.geometry = geometry;
      return;
    }
    chunk.mesh = new THREE.Mesh(geometry, solid);
    chunk.mesh.receiveShadow = true;
    this.ground.add(chunk.mesh);
  }
}

/** One lot's ground: lawn or plaza, the front walk out to its serving curb, a driveway or parking stripes. */
function addLot(soup: Soup, p: Parcel, plan: BuildingPlan, theme: Theme): void {
  const { lot, side } = plan;
  const home = p.kind === 'home';
  soup.roundRect(lot, theme.lot.radius * 0.6, LEVEL.lot, home ? theme.lot.lawn : theme.lot.plaza, 1, 2);
  soup.rect(plan.walk, LEVEL.walk, home ? theme.house.path : '#F7F1E4');
  if (home) return;
  // Parking stripes on whatever the building leaves free beside it.
  const f = lotFrame(lot, side);
  const bay = 2.7 * PX_PER_M;
  const deep = 4.6 * PX_PER_M;
  const horizontal = side === 'top' || side === 'bottom';
  const [b0, b1] = horizontal ? [plan.box.x - lot.x, plan.box.x + plan.box.w - lot.x] : [plan.box.y - lot.y, plan.box.y + plan.box.h - lot.y];
  for (const [from, to] of [[2, b0 - 2], [b1 + 2, f.front - 2]] as const) {
    if (to - from < bay || f.depth < deep + 6) continue;
    const bays = Math.floor((to - from) / bay);
    for (const v of f.depth > 2.6 * deep ? [4, f.depth - deep - 3] : [4]) {
      for (let i = 0; i <= bays; i++) soup.rect(f.toWorld(from + i * bay, v, 0.5, deep), LEVEL.walk, theme.lot.parkingLine);
    }
  }
}
