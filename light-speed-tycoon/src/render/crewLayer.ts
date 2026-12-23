// Crews at work. Every span under construction grows from the end nearer the
// central office, at the pace the calendar runs: a bucket truck follows the
// cable it hangs from pole to pole, or a drill rig bores from its pit along
// the curb. A repair truck stands by a span that is down, and a cabinet being
// set hangs over its pad.
//
// Progress comes from the day and the fraction of it that has passed, so a
// paused game stands still and costs no frames.

import * as THREE from 'three';
import type { CableMethod, City, SegmentId } from '../sim/types';
import { CableSoup, cablePath, cut, dashed } from './cables';
import type { P3 } from './cables';
import { kitGeometry } from './kit';
import { solid } from './materials';
import type { View } from './parcelLayer';
import { PX_PER_M, polesAlong } from './plant';
import { InstancePool, placement } from './pool';
import type { Theme } from './theme';

/** The bucket truck's boom turns about this point (metres from the truck's middle, along it)... */
const BOOM_X = -1.5;
/** ...and holds its bucket this far out. */
const BOOM_REACH = 3.2;
/** The truck keeps this far (metres) out from the poles, in its lane. */
const LANE = 2.1;
const BODY = ['Frame and wheels', 'Cab', 'Tool body', 'Beacon'] as const;
const BOOM = ['Turntable', 'Lower boom', 'Upper boom', 'Bucket and lineworker'] as const;
/** Crews stand a little larger than life, so they read among the houses. */
const CREW_SCALE = PX_PER_M * 1.12;

/** One span (or an overhead span's underground rebuild) with a crew on it. */
export interface Job {
  key: string;
  segment: SegmentId;
  method: CableMethod;
  /** Work starts at the segment's node b instead of a. */
  fromB: boolean;
  constructDays: number;
  stageDaysLeft: number;
}

/** How far along a job is (0..1), `fraction` of today gone. */
export function jobProgress(job: Pick<Job, 'constructDays' | 'stageDaysLeft'>, fraction: number): number {
  const days = Math.max(1, job.constructDays);
  return Math.max(0, Math.min(1, (days - job.stageDaysLeft + fraction) / days));
}

function crewGeometry(key: string): THREE.BufferGeometry {
  switch (key) {
    case 'truck':
      return kitGeometry('bucket-truck', 'Boom up', { only: BODY });
    case 'boom':
      return kitGeometry('bucket-truck', 'Boom up', { only: BOOM, origin: [BOOM_X, 0, 0] });
    case 'reel':
      return kitGeometry('reel-trailer', 'Overhead cable', { without: ['Cable tail'] });
    case 'rig':
      return kitGeometry('drill-rig');
    case 'pit':
      return kitGeometry('bore-pit', 'Digging', { only: ['Dirt pile', 'Barrier'] });
    case 'walker':
      return kitGeometry('crew', 'Splicer');
    case 'cones':
      return kitGeometry('work-zone', undefined, { only: ['Cones'] });
    case 'collar':
      return kitGeometry('fiber-pole', undefined, { only: ['Purple collar and clamp'] });
    default:
      return kitGeometry('repair-truck', 'On site');
  }
}

export class CrewLayer {
  readonly group = new THREE.Group();
  /** The cable under construction. */
  private readonly cable: THREE.Mesh;
  private readonly pool = new InstancePool(crewGeometry, solid, { cast: false, receive: true });
  private jobs: { job: Job; path: P3[]; eastWest: boolean }[] = [];
  private repairs: { at: P3; turn: number }[] = [];
  private city: City | null = null;
  private view: View | null = null;
  private fraction = 0;
  private drawn = '';

  constructor(
    private readonly theme: Theme,
    cableMaterial: THREE.Material,
  ) {
    this.cable = new THREE.Mesh(new THREE.BufferGeometry(), cableMaterial);
    this.cable.frustumCulled = false;
    this.group.add(this.cable, this.pool.group);
  }

  /** The jobs under way and the spans being repaired. */
  setJobs(city: City, jobs: readonly Job[], repairs: readonly { segment: SegmentId; method: CableMethod }[]): void {
    this.city = city;
    const eastWest = (id: SegmentId) => {
      const seg = city.segments[id];
      return seg !== undefined && city.nodes[seg.a]?.y === city.nodes[seg.b]?.y;
    };
    this.jobs = jobs.map((job) => {
      const path = cablePath(city, job.segment, job.method, this.theme);
      return { job, path: job.fromB ? path.reverse() : path, eastWest: eastWest(job.segment) };
    });
    this.repairs = repairs.map((r) => {
      const path = cablePath(city, r.segment, r.method, this.theme);
      const mid = path[Math.floor(path.length / 2)] ?? { x: 0, y: 0, h: 0 };
      const ew = eastWest(r.segment);
      // In the lane beside the cable: poles stand on the south and east curbs, buried cable runs by the north and west ones.
      const out = LANE * PX_PER_M * (r.method === 'aerial' ? -1 : 1);
      return { at: { x: mid.x + (ew ? 0 : out), y: mid.y + (ew ? out : 0), h: 0 }, turn: ew ? 0 : Math.PI / 2 };
    });
    this.drawn = '';
    this.draw();
  }

  get active(): boolean {
    return this.jobs.length > 0;
  }

  /** Where each job's crew is, and how far along it is. */
  heads(): { job: Job; at: P3; done: number }[] {
    return this.jobs.map(({ job, path }) => {
      const done = jobProgress(job, this.fraction);
      const built = cut(path, 0, Math.max(0.001, done));
      return { job, at: built[built.length - 1] ?? path[0] ?? { x: 0, y: 0, h: 0 }, done };
    });
  }

  show(view: View): void {
    this.view = view;
    this.drawn = '';
    this.draw();
  }

  /** Where in the day the next setJobs() finds the crews. */
  setFraction(fraction: number): void {
    this.fraction = fraction;
  }

  /** Move the crews to a point in the day; false when nothing moved. */
  animate(fraction: number): boolean {
    if (this.jobs.length === 0 || fraction === this.fraction) return false;
    this.fraction = fraction;
    return this.draw();
  }

  private draw(): boolean {
    const key = this.jobs.map(({ job }) => jobProgress(job, this.fraction).toFixed(4)).join(',');
    if (key === this.drawn && key !== '') return false;
    this.drawn = key;
    const { constructing, aerial, underground } = this.theme.cable;
    const soup = new CableSoup();
    this.pool.begin();
    for (const { job, path, eastWest } of this.jobs) {
      const done = jobProgress(job, this.fraction);
      const built = cut(path, 0, done);
      const style = job.method === 'aerial' ? aerial : underground;
      if (built.length > 1) soup.tube(built, constructing.tube, 1.15);
      for (const d of dashed(cut(path, done, 1), 5, 5)) soup.tube(d, style.highlight, 0.6);
      const head = built[built.length - 1] ?? path[0];
      const next = path[path.length - 1];
      if (head && next) this.placeCrew(job, path, head, eastWest, done);
    }
    for (const r of this.repairs) if (this.view?.detail(r.at.x, r.at.y) === 'full') this.pool.add('repair', placement(r.at.x, r.at.y, r.turn, CREW_SCALE));
    this.pool.end();
    this.cable.geometry.dispose();
    this.cable.geometry = soup.geometry();
    this.cable.visible = soup.vertices > 0;
    return true;
  }

  /** Stand the crew where the cable has got to. */
  private placeCrew(job: Job, path: readonly P3[], head: P3, eastWest: boolean, done: number): void {
    const start = path[0] as P3;
    const end = path[path.length - 1] as P3;
    if (this.view?.detail(head.x, head.y) !== 'full' && this.view?.detail(start.x, start.y) !== 'full') return;
    const len = Math.hypot(end.x - start.x, end.y - start.y) || 1;
    const dir = { x: (end.x - start.x) / len, y: (end.y - start.y) / len };
    const facing = Math.atan2(-dir.y, dir.x);
    const S = CREW_SCALE;
    if (job.method === 'aerial') {
      // Poles stand on the south and east curbs: that is where the bucket reaches.
      const out = eastWest ? { x: 0, y: 1 } : { x: 1, y: 0 };
      const ahead = Math.sqrt(BOOM_REACH ** 2 - LANE ** 2);
      const boom = { x: dir.x * ahead + out.x * LANE, y: dir.y * ahead + out.y * LANE };
      const pivot = { x: head.x - boom.x * S, y: head.y - boom.y * S };
      this.pool.add('truck', placement(pivot.x - dir.x * BOOM_X * S, pivot.y - dir.y * BOOM_X * S, facing, S));
      this.pool.add('boom', placement(pivot.x, pivot.y, Math.atan2(-boom.y, boom.x), S));
      const cone = { x: pivot.x - dir.x * 5.2 * S, y: pivot.y - dir.y * 5.2 * S };
      this.pool.add('cones', placement(cone.x, cone.y, facing, S));
      if (this.city) {
        const poles = polesAlong(this.city, job.segment, this.theme);
        const order = job.fromB ? [...poles].reverse() : poles;
        order.forEach((p, k) => {
          if (k / Math.max(1, order.length - 1) <= done + 1e-6) this.pool.add('collar', placement(p.x, p.y, eastWest ? Math.PI : -Math.PI / 2, PX_PER_M * 1.35, 0, PX_PER_M));
        });
      }
      return;
    }
    // The rig sits back from its pit at the start; a locator walks above the drill head.
    this.pool.add('rig', placement(start.x + dir.x * 1.5 * S, start.y + dir.y * 1.5 * S, facing, S));
    this.pool.add('pit', placement(start.x + dir.x * 6 * S, start.y + dir.y * 6 * S, facing, S * 0.8));
    const reach = Math.max(8 * S, done * len);
    const lane = eastWest ? { x: 0, y: 1.3 * S } : { x: 1.3 * S, y: 0 };
    this.pool.add('walker', placement(start.x + dir.x * reach + lane.x, start.y + dir.y * reach + lane.y, facing + Math.PI / 2, S));
  }
}
