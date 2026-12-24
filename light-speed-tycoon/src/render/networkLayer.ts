// Player-built plant. Overhead cable hangs on the poles it is really on, each
// with a purple collar; buried cable shows as a teal line along its curb, with
// a handhole at every corner. Where the two meet, the cable runs down (or up)
// the corner pole. Cabinets stand on their corner; crews (CrewLayer) work on
// whatever is under construction; symbols (pins) mark work, cabinets and
// trouble at any zoom.
//
// Live cable is most of the geometry in a built-out town, so it is rebuilt
// only when the set of live spans changes: an order, a permit or a cabinet
// coming through leaves it alone. Live cable that reaches the CO but lies
// beyond every cabinet's reach is greyed: it lights nothing. A span out of
// service hangs down in red, pulsing. An overhead span being rebuilt
// underground shows the planned bore dashed along the other curb.
//
// StormLayer shades the areas of recent storms, fading by age.

import * as THREE from 'three';
import { CABINET_CONSTRUCT_DAYS, STORM_SHOW_DAYS } from '../sim/balance';
import { getFeed } from '../sim/feed';
import type { Feed } from '../sim/feed';
import { segmentsAtNode } from '../sim/streets';
import type { CableSpan, Cabinet, CabinetId, City, GameState, NodeId, ParcelId, ServiceSnapshot, Storm } from '../sim/types';
import { buildingPlans } from './buildings';
import { CableSoup, cablePath, cut, dashed, recolor } from './cables';
import type { P3 } from './cables';
import { LEVEL, segmentLine } from './cityLayer';
import { CrewLayer, jobProgress } from './crewLayer';
import type { Job } from './crewLayer';
import { kitGeometry } from './kit';
import { cableMaterial, ink, solid } from './materials';
import type { View } from './parcelLayer';
import type { Pin, PinStage } from './pins';
import { CO_SCALE, FIBER_H, PX_PER_M, boreLine, cabinetSpot, plantOf, polesAlong } from './plant';
import type { Spot } from './plant';
import { InstancePool, placement } from './pool';
import { Soup } from './soup';
import type { Theme } from './theme';

/** Where a cabinet stands. */
export function cabinetCenter(city: City, node: NodeId, theme: Theme): Spot {
  return cabinetSpot(city, node, theme);
}

/** How long a newly active cabinet's glow pulses before it settles. */
export const GLOW_PULSE_MS = 4000;
const GLOW_STEADY_ALPHA = 0.45;
/** Height of a cabinet's top, where its symbol points (world px). */
const CABINET_TOP = 2.7 * PX_PER_M;
const CABINET_SCALE = 0.95 * PX_PER_M;

const coDistance = new WeakMap<City, Float64Array>();

/** Each node's distance along streets from the central office: work starts at a street's nearer end. */
function distanceFromCo(city: City): Float64Array {
  let dist = coDistance.get(city);
  if (dist) return dist;
  dist = new Float64Array(city.nodes.length).fill(Infinity);
  dist[city.coNode] = 0;
  let frontier = [city.coNode];
  while (frontier.length > 0) {
    const next = new Set<NodeId>();
    for (const node of frontier) {
      for (const id of segmentsAtNode(city, node)) {
        const seg = city.segments[id];
        if (!seg) continue;
        const other = seg.a === node ? seg.b : seg.a;
        const d = (dist[node] ?? Infinity) + seg.lengthFt;
        if (d < (dist[other] ?? Infinity)) {
          dist[other] = d;
          next.add(other);
        }
      }
    }
    frontier = [...next];
  }
  coDistance.set(city, dist);
  return dist;
}

function plantGeometry(key: string): THREE.BufferGeometry {
  const [detail, model] = key.split('|') as [string, string];
  if (detail === 'full') {
    switch (model) {
      case 'collar':
        return kitGeometry('fiber-pole', undefined, { only: ['Purple collar and clamp'] });
      case 'lid':
        return kitGeometry('handhole', 'Closed', { only: ['Teal lid'] });
      case 'marker':
        return kitGeometry('marker-post', undefined, { only: ['Post', 'White band'] });
      case 'permit':
        return kitGeometry('permit-board', 'Waiting');
      default:
        return kitGeometry('cabinet', model);
    }
  }
  const s = new Soup();
  switch (model) {
    case 'collar':
      s.cyl(0.62, 0.62, 1.7, '#8B6CFF', 0, 5.8, 0, 6);
      break;
    case 'lid':
      s.box(2.4, 0.3, 1.9, '#0E7A6D', 0, 0, 0);
      break;
    case 'marker':
      s.box(0.4, 2, 0.4, '#F59E0B', 0, 0, 0);
      break;
    case 'permit':
      s.box(2.3, 2, 0.3, '#FFFFFF', 0, 1, 0);
      break;
    default:
      s.box(3, 0.24, 2.1, '#D5D8D6', 0, 0, 0);
      s.box(2.1, 2.4, 1.2, model === 'No signal' ? '#93ABA7' : '#0E7A6D', 0, 0.24, 0, model === 'No signal' ? '#D3DEDB' : '#5FCDBF');
  }
  return s.geometry();
}

interface LiveRange {
  span: CableSpan;
  start: number;
  end: number;
}

/** How much thicker the trunk (CO to cabinets) is drawn than the cable along the streets it serves. */
const TRUNK_THICK = 1.6;

export class NetworkLayer {
  readonly group = new THREE.Group();
  readonly crews: CrewLayer;
  private readonly cableLook = cableMaterial();
  private readonly downLook = cableMaterial(false);
  private readonly live: THREE.Mesh;
  /** Links at corners (risers, cabinet and CO tails) and dashed plans: rebuilt with the network. */
  private readonly links: THREE.Mesh;
  private readonly down: THREE.Mesh;
  private readonly drops: THREE.Mesh;
  private readonly glow: THREE.Mesh;
  private readonly glowLook = ink.clone();
  private readonly pool = new InstancePool(plantGeometry, solid);
  private ranges: LiveRange[] = [];
  private items: { model: string; x: number; y: number; matrix: Float32Array }[] = [];
  /** When each active cabinet was first seen active (performance.now ms), for this game. */
  private activeSince = new Map<number, number>();
  private game: GameState | null = null;
  private town = -1;
  private service: ServiceSnapshot | null = null;
  /** Which cable carries light today, and the cabinets an outage has darkened. */
  private feed: Feed | null = null;
  private full: ReadonlySet<CabinetId> = new Set();
  /** The glow pulses until this time; afterwards it is drawn steady once and left alone. */
  private pulseUntil = -Infinity;
  private glowSettled = true;
  /** Ids of the live spans `live` shows, or null when it must be rebuilt. */
  private liveKey: string | null = null;
  private dropsStale = true;
  /** Live spans shown, and how many times the live cable has been rebuilt (debug and test read-outs). */
  liveSpans = 0;
  liveRedraws = 0;
  /** Live spans greyed (no light doing work on them: spare, not joined to the CO, or past a break), and cabinets ringed as full. */
  dimSpans = 0;
  fullRings = 0;
  /** Live spans shown out of service, and aerial spans shown being rebuilt underground. */
  outageSpans = 0;
  rebuildSpans = 0;

  constructor(private readonly theme: Theme) {
    const mesh = (material: THREE.Material) => {
      const m = new THREE.Mesh(new THREE.BufferGeometry(), material);
      m.frustumCulled = false;
      m.visible = false;
      this.group.add(m);
      return m;
    };
    this.crews = new CrewLayer(theme, this.cableLook.material);
    this.live = mesh(this.cableLook.material);
    this.links = mesh(this.cableLook.material);
    this.drops = mesh(this.cableLook.material);
    this.down = mesh(this.downLook.material);
    this.glow = mesh(this.glowLook);
    this.group.add(this.pool.group, this.crews.group);
  }

  sync(state: GameState, service: ServiceSnapshot, now = performance.now()): void {
    const { city, network } = state;
    if (state !== this.game || state.town !== this.town) {
      // Cabinet and span ids restart in another game, and another town has its own.
      this.game = state;
      this.town = state.town;
      this.activeSince.clear();
      this.liveKey = null;
    }
    this.service = service;
    const feed = getFeed(state);
    this.feed = feed;
    this.full = new Set(state.sales?.fullCabinets ?? []);
    this.dropsStale = true;

    const live = network.spans.filter((s) => s.stage === 'live');
    // A span's segment never changes and its method only when an underground
    // rebuild finishes, so its id and method stand for its drawing; the trunk
    // from the CO to the cabinets is drawn thicker.
    const liveKey = live.map((s) => `${s.method === 'aerial' ? s.id : -s.id}${feed.trunk.has(s.segment) ? 't' : ''}`).join(',');
    if (liveKey !== this.liveKey) {
      this.liveKey = liveKey;
      this.liveRedraws++;
      this.liveSpans = live.length;
      const soup = new CableSoup();
      this.ranges = live.map((span) => {
        const start = soup.vertices;
        soup.tube(cablePath(city, span.segment, span.method, this.theme), this.theme.cable[span.method].tube, (span.method === 'underground' ? 1.2 : 1) * (feed.trunk.has(span.segment) ? TRUNK_THICK : 1));
        return { span, start, end: soup.vertices };
      });
      this.replace(this.live, soup.vertices > 0 ? soup.geometry() : null);
    }
    this.paintLive(feed);
    this.drawDown(city, live);
    this.drawLinks(city, state, live);
    this.standPlant(city, state, live);
    this.glowCabinets(city, state, service, now);
    this.crews.setJobs(
      city,
      this.jobsOf(city, network.spans),
      live.filter((s) => s.outage).map((s) => ({ segment: s.segment, method: s.method })),
    );
  }

  private replace(mesh: THREE.Mesh, geometry: THREE.BufferGeometry | null): void {
    mesh.geometry.dispose();
    mesh.geometry = geometry ?? new THREE.BufferGeometry();
    mesh.visible = geometry !== null;
  }

  /** Colour the cable the light runs through, from the CO outward; grey the rest, and hide what hangs down instead. */
  private paintLive(feed: Feed): void {
    this.dimSpans = 0;
    this.outageSpans = 0;
    this.rebuildSpans = 0;
    const { cable } = this.theme;
    for (const r of this.ranges) {
      const { span } = r;
      const dim = !feed.carrying.has(span.segment);
      if (dim) this.dimSpans++;
      if (span.outage) this.outageSpans++;
      if (span.conversion) this.rebuildSpans++;
      recolor(this.live.geometry, r.start, r.end, dim ? cable.dim.color : cable[span.method].tube, span.outage ? 0 : 1);
    }
  }

  /** Spans out of service: overhead cable drooping to the ground, buried cable broken into dashes, both red. */
  private drawDown(city: City, live: readonly CableSpan[]): void {
    const soup = new CableSoup();
    const { cut } = this.theme.cable;
    for (const span of live) {
      if (!span.outage) continue;
      const path = cablePath(city, span.segment, span.method, this.theme);
      if (span.method === 'underground') {
        for (const d of dashed(path, cut.dash, cut.gap)) soup.tube(d, cut.burst, 1.2);
        continue;
      }
      const a = path[0] as P3;
      const b = path[path.length - 1] as P3;
      const poles = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 100));
      const steps = poles * 8;
      const sag = Array.from({ length: steps + 1 }, (_, i): P3 => {
        const t = i / steps;
        const u = (t * poles) % 1;
        // Down to the street between poles.
        const low = Math.min(1, 4 * u * (1 - u) * 1.35);
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, h: FIBER_H * (1 - low) + 1 * low };
      });
      soup.tube(sag, cut.burst, 1.2);
    }
    this.replace(this.down, soup.vertices > 0 ? soup.geometry() : null);
  }

  /**
   * What joins the runs up: a riser where overhead meets underground, the tail
   * into the central office, the tail to each live cabinet; and the plans of
   * spans waiting on a permit or being rebuilt underground, dashed.
   */
  private drawLinks(city: City, state: GameState, live: readonly CableSpan[]): void {
    const soup = new CableSoup();
    const { theme } = this;
    const { cable } = theme;
    const { corner, vault } = plantOf(city, theme);
    const methods = new Map<NodeId, { aerial: boolean; underground: boolean }>();
    for (const span of live) {
      const seg = city.segments[span.segment];
      for (const node of seg ? [seg.a, seg.b] : []) {
        const m = methods.get(node) ?? { aerial: false, underground: false };
        m[span.method] = true;
        methods.set(node, m);
      }
    }
    const G = 0.5;
    const riser = (p: Spot) => soup.tube([{ x: p.x - 1, y: p.y - 1, h: 0 }, { x: p.x - 1, y: p.y - 1, h: FIBER_H }], cable.aerial.tube);
    for (const [node, m] of methods) {
      const pole = corner[node];
      const pit = vault[node];
      if (!pole || !pit) continue;
      if (node === city.coNode) {
        const n = city.nodes[node];
        const x = (n?.x ?? 0) * theme.cell;
        const y = (n?.y ?? 0) * theme.cell;
        if (m.aerial) soup.tube([{ x: pole.x - 1, y: pole.y - 1, h: FIBER_H }, { x: x + 4.6 * CO_SCALE, y: y + 2.6 * CO_SCALE, h: 4.6 * CO_SCALE }], cable.aerial.tube);
        if (m.underground) soup.tube([{ x: pit.x, y: pit.y, h: G + 0.6 }, { x: x - 6.2 * CO_SCALE, y: y - 4.8 * CO_SCALE, h: G + 0.6 }], cable.underground.tube);
      } else if (m.aerial && m.underground) {
        riser(pole);
        soup.tube([{ x: pit.x, y: pit.y, h: G }, { x: pole.x - 1, y: pole.y - 1, h: G }], cable.underground.tube);
      }
    }
    for (const cab of state.network.cabinets) {
      const m = methods.get(cab.node);
      const pole = corner[cab.node];
      const pit = vault[cab.node];
      if (cab.stage !== 'live' || !m || !pole || !pit) continue;
      const at = cabinetSpot(city, cab.node, theme);
      if (m.underground) {
        soup.tube([{ x: pit.x, y: pit.y, h: G }, { x: at.x, y: pit.y, h: G }, { x: at.x, y: at.y, h: G }], cable.underground.tube, 0.8);
      } else {
        riser(pole);
        soup.tube([{ x: pole.x - 1, y: pole.y - 1, h: G }, { x: at.x, y: at.y, h: G }], cable.aerial.tube, 0.8);
      }
    }
    const { permitting, rebuild } = cable;
    for (const span of state.network.spans) {
      if (span.stage === 'permitting') {
        const path = cablePath(city, span.segment, span.method, theme);
        for (const d of dashed(path, permitting.dash, permitting.gap)) soup.tube(d, cable[span.method].highlight, 0.75);
      } else if (span.conversion?.stage === 'permitting') {
        for (const d of dashed(cablePath(city, span.segment, 'underground', theme), rebuild.dash, rebuild.gap)) soup.tube(d, cable.underground.highlight, 0.75);
      }
    }
    this.replace(this.links, soup.vertices > 0 ? soup.geometry() : null);
  }

  /** Collars, handholes, marker posts and cabinets, for show() to stand up. */
  private standPlant(city: City, state: GameState, live: readonly CableSpan[]): void {
    const { theme } = this;
    this.items = [];
    const seen = new Set<string>();
    const add = (model: string, x: number, y: number, turn: number, scale: number, up = scale) => {
      const key = `${model}|${x.toFixed(1)}|${y.toFixed(1)}`;
      if (seen.has(key)) return;
      seen.add(key);
      this.items.push({ model, x, y, matrix: placement(x, y, turn, scale, 0, up) });
    };
    for (const span of live) {
      const seg = city.segments[span.segment];
      if (!seg) continue;
      const eastWest = city.nodes[seg.a]?.y === city.nodes[seg.b]?.y;
      if (span.method === 'aerial') {
        // A little fatter than life: these say which poles carry your fiber.
        for (const p of polesAlong(city, seg.id, theme)) add('collar', p.x, p.y, eastWest ? Math.PI : -Math.PI / 2, PX_PER_M * 1.35, PX_PER_M);
        continue;
      }
      const line = boreLine(city, seg.id, theme);
      if (!line) continue;
      const [a, b] = line;
      for (const p of line) add('lid', p.x, p.y, 0, PX_PER_M * 1.2);
      const off = eastWest ? { x: 0, y: -1.6 } : { x: -1.6, y: 0 };
      add('marker', (a.x + b.x) / 2 + off.x, (a.y + b.y) / 2 + off.y, eastWest ? 0 : Math.PI / 2, PX_PER_M * 1.15);
    }
    this.fullRings = 0;
    for (const cab of state.network.cabinets) {
      const at = cabinetSpot(city, cab.node, theme);
      if (this.full.has(cab.id)) this.fullRings++;
      const model = cab.stage === 'permitting' ? 'permit' : cab.stage === 'constructing' ? 'Going in' : !this.isLit(cab.id) ? 'No signal' : this.full.has(cab.id) ? 'Full' : 'Live';
      add(model, at.x, at.y, 0, CABINET_SCALE);
    }
  }

  /** A soft pool of light under each active cabinet; it pulses when one has just come on. */
  private glowCabinets(city: City, state: GameState, service: ServiceSnapshot, now: number): void {
    for (const id of [...this.activeSince.keys()]) if (!service.activeCabinets.has(id) || !this.isLit(id)) this.activeSince.delete(id);
    const soup = new Soup();
    for (const cab of state.network.cabinets) {
      if (!this.isLit(cab.id)) continue;
      const at = cabinetSpot(city, cab.node, this.theme);
      soup.disc(at.x, at.y, 9, LEVEL.plan, this.theme.cabinet.glow, 0.45, 24);
      soup.disc(at.x, at.y, 6, LEVEL.plan + 0.05, this.theme.cabinet.glow, 0.7, 20);
      if (!this.activeSince.has(cab.id)) {
        this.activeSince.set(cab.id, now);
        this.pulseUntil = now + GLOW_PULSE_MS;
        this.glowSettled = false;
      }
    }
    this.replace(this.glow, soup.empty ? null : soup.geometry(true));
    this.glowLook.opacity = GLOW_STEADY_ALPHA;
  }

  /** Light reaches this cabinet from the CO today. */
  private isLit(cabinet: CabinetId): boolean {
    return (this.service?.activeCabinets.has(cabinet) ?? false) && !this.feed?.dark.has(cabinet);
  }

  private jobsOf(city: City, spans: readonly CableSpan[]): Job[] {
    const dist = distanceFromCo(city);
    const fromB = (segment: number) => {
      const seg = city.segments[segment];
      return seg !== undefined && (dist[seg.b] ?? Infinity) < (dist[seg.a] ?? Infinity);
    };
    const jobs: Job[] = [];
    for (const s of spans) {
      const base = { segment: s.segment, fromB: fromB(s.segment) };
      if (s.stage === 'constructing') jobs.push({ ...base, key: `span${s.id}`, method: s.method, constructDays: s.constructDays, stageDaysLeft: s.stageDaysLeft });
      else if (s.conversion?.stage === 'constructing') {
        jobs.push({ ...base, key: `rebuild${s.id}`, method: 'underground', constructDays: s.conversion.constructDays, stageDaysLeft: s.conversion.stageDaysLeft });
      }
    }
    return jobs;
  }

  /** Stand the plant up for a view; `closeUp` adds the drops to customers' homes. */
  show(view: View, closeUp: boolean): void {
    this.pool.begin();
    for (const it of this.items) {
      const detail = view.detail(it.x, it.y);
      if (detail) this.pool.add(`${detail}|${it.model}`, it.matrix);
    }
    this.pool.end();
    this.crews.show(view);
    if (closeUp && this.dropsStale) this.drawDrops();
    this.drops.visible = closeUp && !this.dropsStale;
  }

  /** The line from the street to every subscribed building. */
  private drawDrops(): void {
    const state = this.game;
    if (!state) return;
    this.dropsStale = false;
    const { city } = state;
    const soup = new CableSoup();
    const plans = buildingPlans(city, this.theme);
    const method = new Map(state.network.spans.filter((s) => s.stage === 'live').map((s) => [s.segment, s.method]));
    const wired = new Set<ParcelId>(state.sales?.accounts.map((a) => a.parcel) ?? []);
    for (const id of wired) {
      const p = city.parcels[id];
      const plan = plans[id];
      const how = p && method.get(p.segment);
      if (!p || !plan || !how) continue;
      const path = cablePath(city, p.segment, how, this.theme);
      const a = path[0];
      const b = path[path.length - 1];
      if (!a || !b) continue;
      const { eave } = plan;
      const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
      const t = Math.max(0.02, Math.min(0.98, ((eave.x - a.x) * (b.x - a.x) + (eave.y - a.y) * (b.y - a.y)) / len2));
      const from: P3 = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, h: how === 'aerial' ? FIBER_H - 1 : 0.4 };
      const to: P3 = how === 'aerial' ? eave : { x: eave.x, y: eave.y, h: 0.4 };
      const mid: P3 = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, h: (from.h + to.h) / 2 - (how === 'aerial' ? 1.6 : 0) };
      soup.tube([from, mid, to], this.theme.cable[how].highlight, 0.45, false);
    }
    this.replace(this.drops, soup.vertices > 0 ? soup.geometry() : null);
  }

  /** The set of subscribed buildings changed: redraw their drops when next close. */
  subscribersChanged(): void {
    this.dropsStale = true;
  }

  /** Cable radius for a zoom: true to life up close, never thinner than a readable line. */
  setScale(scale: number): void {
    this.cableLook.radius.value = Math.max(0.4, Math.min(8, 2.5 / scale));
    this.downLook.radius.value = this.cableLook.radius.value;
  }

  /** True while something on the map moves by itself (a cabinet that just lit up, a span out of service). Crews move with the calendar. */
  get animating(): boolean {
    return !this.glowSettled || this.outageSpans > 0;
  }

  /** Move the crews to `fraction` of the way through the day, and pulse what pulses; false when nothing moved. */
  animate(ms: number, fraction: number): boolean {
    let moved = this.crews.animate(fraction);
    if (this.outageSpans > 0) {
      const { pulseMs } = this.theme.cable.cut;
      const t = (ms % pulseMs) / pulseMs;
      (this.downLook.material as THREE.MeshBasicMaterial).color.setScalar(0.5 + 0.5 * (0.5 + 0.5 * Math.cos(t * Math.PI * 2)));
      moved = true;
    }
    if (!this.glowSettled) {
      if (ms < this.pulseUntil) {
        // Starts and ends at the steady alpha, so settling doesn't jump.
        const t = (this.pulseUntil - ms) / GLOW_PULSE_MS;
        this.glowLook.opacity = GLOW_STEADY_ALPHA + 0.4 * Math.sin(t * Math.PI * 3) * t;
      } else {
        this.glowLook.opacity = GLOW_STEADY_ALPHA;
        this.glowSettled = true;
      }
      moved = true;
    }
    return moved;
  }

  /**
   * The symbols to show. From high above, one per order (standing where its
   * crew is, its ring filling over the whole order); up close (`closeUp`),
   * one per street.
   */
  pins(closeUp: boolean): Pin[] {
    const state = this.game;
    if (!state) return [];
    const { city } = state;
    const pins: Pin[] = [];
    const size = closeUp ? 46 : 38;
    const heads = new Map(this.crews.heads().map((h) => [h.job.key, h]));
    const middle = (s: CableSpan, method = s.method): P3 => {
      const path = cablePath(city, s.segment, method, this.theme);
      return path[Math.floor((path.length - 1) / 2)] && path.length > 2
        ? (path[Math.floor(path.length / 2)] as P3)
        : { x: ((path[0]?.x ?? 0) + (path[1]?.x ?? 0)) / 2, y: ((path[0]?.y ?? 0) + (path[1]?.y ?? 0)) / 2, h: path[0]?.h ?? 0 };
    };
    /** Over the lineworker's head, not across the bucket. */
    const above = (at: P3, method: CableSpan['method']): P3 => (method === 'aerial' ? { ...at, h: at.h + 11 } : at);
    /** The nearest point to `at` on the middle of the span's street, clear of its corners. */
    const onStreet = (s: CableSpan, at: P3) => {
      const l = segmentLine(city, s.segment, this.theme);
      const len2 = (l.bx - l.ax) ** 2 + (l.by - l.ay) ** 2 || 1;
      const t = Math.max(0.4, Math.min(0.6, ((at.x - l.ax) * (l.bx - l.ax) + (at.y - l.ay) * (l.by - l.ay)) / len2));
      return { x: l.ax + (l.bx - l.ax) * t, y: l.ay + (l.by - l.ay) * t };
    };
    const kind = (method: CableSpan['method']) => (method === 'aerial' ? ('air' as const) : ('ground' as const));

    for (const job of ordersOf(state.network.spans)) {
      const open = job.filter((s) => s.stage !== 'live');
      if (open.length === 0) continue;
      const done = (s: CableSpan) => (s.stage === 'live' ? 1 : (heads.get(`span${s.id}`)?.done ?? 0));
      if (closeUp) {
        for (const s of open) {
          const head = heads.get(`span${s.id}`);
          const at = head ? above(head.at, s.method) : middle(s);
          pins.push({ kind: kind(s.method), stage: head ? 'build' : 'permit', at, pick: onStreet(s, at), work: { kind: 'span', id: s.id }, done: done(s), size });
        }
        continue;
      }
      const working = open.find((s) => heads.has(`span${s.id}`));
      const at = working ? (heads.get(`span${working.id}`)?.at ?? middle(working)) : middle(open[Math.floor(open.length / 2)] as CableSpan);
      const length = (s: CableSpan) => city.segments[s.segment]?.lengthFt ?? 0;
      const total = job.reduce((sum, s) => sum + length(s), 0) || 1;
      pins.push({
        kind: kind((working ?? open[0] as CableSpan).method),
        stage: working ? 'build' : 'permit',
        at,
        pick: onStreet(working ?? (open[Math.floor(open.length / 2)] as CableSpan), at),
        work: { kind: 'span', id: (working ?? (open[0] as CableSpan)).id },
        done: job.reduce((sum, s) => sum + done(s) * length(s), 0) / total,
        size,
      });
    }
    for (const s of state.network.spans) {
      if (s.outage) pins.push({ kind: kind(s.method), stage: 'down', at: middle(s), pick: onStreet(s, middle(s)), size });
      if (s.conversion) {
        const head = heads.get(`rebuild${s.id}`);
        const at = head?.at ?? middle(s, 'underground');
        pins.push({ kind: 'ground', stage: head ? 'build' : 'permit', at, pick: onStreet(s, at), work: { kind: 'rebuild', id: s.id }, done: head?.done ?? 0, size });
      }
    }
    for (const cab of state.network.cabinets) pins.push(this.cabinetPin(city, cab, closeUp));
    if (!closeUp) {
      const n = city.nodes[city.coNode];
      if (n) pins.push({ kind: 'co', stage: 'live', at: { x: n.x * this.theme.cell, y: n.y * this.theme.cell, h: 8 * CO_SCALE }, pick: this.nodeAt(city, n.id), size: 40 });
    }
    return pins;
  }

  private nodeAt(city: City, node: NodeId): { x: number; y: number } {
    const n = city.nodes[node];
    return { x: (n?.x ?? 0) * this.theme.cell, y: (n?.y ?? 0) * this.theme.cell };
  }

  /** The ground point where work is going on, or will: under its crew, or the middle of its street. */
  workAt(work: NonNullable<Pin['work']>): { x: number; y: number } | null {
    const state = this.game;
    if (!state) return null;
    if (work.kind === 'cabinet') {
      const cab = state.network.cabinets.find((c) => c.id === work.id);
      return cab ? cabinetSpot(state.city, cab.node, this.theme) : null;
    }
    const head = this.crews.heads().find((h) => h.job.key === `${work.kind}${work.id}`);
    if (head) return head.at;
    const span = state.network.spans.find((s) => s.id === work.id);
    if (!span) return null;
    const path = cablePath(state.city, span.segment, work.kind === 'rebuild' ? 'underground' : span.method, this.theme);
    return cut(path, 0, 0.5).at(-1) ?? null;
  }

  /** The corner of the cabinet standing at a ground point, or null. */
  cabinetAt(x: number, y: number): { x: number; y: number } | null {
    const state = this.game;
    if (!state) return null;
    for (const cab of state.network.cabinets) {
      const at = cabinetSpot(state.city, cab.node, this.theme);
      if (Math.abs(x - at.x) < 4.5 && Math.abs(y - at.y) < 6) return this.nodeAt(state.city, cab.node);
    }
    return null;
  }

  private cabinetPin(city: City, cab: Cabinet, closeUp: boolean): Pin {
    const at = cabinetSpot(city, cab.node, this.theme);
    const active = this.isLit(cab.id);
    const stage: PinStage = cab.stage === 'permitting' ? 'permit' : cab.stage === 'constructing' ? 'build' : active ? 'live' : 'dark';
    return {
      kind: 'cabinet',
      stage,
      at: { ...at, h: CABINET_TOP },
      pick: this.nodeAt(city, cab.node),
      ...(cab.stage === 'live' ? {} : { work: { kind: 'cabinet' as const, id: cab.id } }),
      done: jobProgress({ constructDays: CABINET_CONSTRUCT_DAYS, stageDaysLeft: cab.stageDaysLeft }, 0),
      count: cab.splitters,
      full: this.full.has(cab.id),
      size: closeUp ? 42 : 36,
    };
  }
}

/** Spans ordered together, in order: consecutive ids placed the same day by the same method. */
export function ordersOf(spans: readonly CableSpan[]): CableSpan[][] {
  const orders: CableSpan[][] = [];
  for (const span of spans) {
    const last = orders[orders.length - 1];
    const prev = last?.[last.length - 1];
    if (last && prev && prev.orderedDay === span.orderedDay && prev.method === span.method && span.id === prev.id + 1) last.push(span);
    else orders.push([span]);
  }
  return orders;
}

/** Storms the map shows today: those that hit within STORM_SHOW_DAYS days, oldest first. */
export function stormsToShow(state: GameState): Storm[] {
  return (state.weather?.storms ?? []).filter((s) => s.day <= state.day && state.day - s.day < STORM_SHOW_DAYS);
}

/** How strongly a storm `age` days old is drawn: 1 the day it hit, fading toward 0 at STORM_SHOW_DAYS. */
export function stormFade(age: number): number {
  return Math.max(0, Math.min(1, 1 - age / STORM_SHOW_DAYS));
}

/** The areas of recent storms: a shaded disc on the ground and a storm symbol at the middle, fading by age. */
export class StormLayer {
  readonly group = new THREE.Group();
  private readonly discs = new THREE.Mesh(new THREE.BufferGeometry(), ink);
  private key: string | null = null;
  private game: GameState | null = null;
  pins: Pin[] = [];
  /** Storms shown (debug and test read-out). */
  shown = 0;
  redraws = 0;

  constructor(private readonly theme: Theme) {
    this.discs.renderOrder = 1;
    this.group.add(this.discs);
  }

  /** Bring the shading up to date; true when anything was redrawn. */
  sync(state: GameState): boolean {
    const storms = stormsToShow(state);
    const key = `${state.town}|${storms.map((s) => `${s.id}:${state.day - s.day}`).join(',')}`;
    if (state === this.game && key === this.key) return false;
    this.game = state;
    this.key = key;
    this.redraws++;
    const { cell, storm } = this.theme;
    const soup = new Soup();
    this.pins = storms.map((s, i) => {
      const fade = stormFade(state.day - s.day);
      const x = s.x * cell;
      const y = s.y * cell;
      const r = Math.max(1, s.radius) * cell;
      soup.disc(x, y, r, LEVEL.shade + i * 0.05, storm.cloud, storm.alpha * fade, 64);
      soup.ring(x, y, r, 5, LEVEL.shade + i * 0.05 + 0.02, storm.rim, storm.rimAlpha * fade, 64);
      return { kind: 'storm', stage: 'live', at: { x, y, h: 0 }, size: 44, alpha: Math.max(0.35, fade) };
    });
    this.discs.geometry.dispose();
    this.discs.geometry = soup.geometry(true);
    this.discs.visible = storms.length > 0;
    this.shown = storms.length;
    return true;
  }
}
