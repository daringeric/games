// Watching a job: the camera flies down to a crew and stays with it, the clock
// slows so a street takes about WATCH_SECONDS_PER_STREET to build, and a card
// says what is going on. Permits go by at the player's own speed. When the
// order is done the card says what it lit. Leaving (Stop, Esc, zooming back out
// to the town or moving the map away) gives the clock back at once.
//
// Started from the HUD's "in progress" chip, or by clicking a work symbol.

import type { Camera } from '../render/camera';
import { ordersOf } from '../render/networkLayer';
import { CABINET_CONSTRUCT_DAYS } from '../sim/balance';
import { getService } from '../sim/network';
import type { GameState, SegmentId } from '../sim/types';
import { el, setText } from './dom';
import { formatNumber } from './format';
import { ICONS } from './icons';
import type { GameSession } from './session';
import { CREW_SCALE, TOWN_BELOW, glideMs } from './viewControls';

/** How long one street's construction takes while watched, at 1x. */
export const WATCH_SECONDS_PER_STREET = 15;
/** How long the card stays to say the job is done. */
export const WATCH_DONE_MS = 7000;

export type WorkKind = 'aerial' | 'underground' | 'rebuild' | 'cabinet';

/** One street's cable, or a cabinet, on its way to being live. */
export interface WorkRef {
  /** `span` covers new cable; `rebuild` an overhead span going underground. */
  kind: 'span' | 'rebuild' | 'cabinet';
  id: number;
}

/** Things ordered together: what the player watches as one job. */
export interface WorkOrder {
  kind: WorkKind;
  parts: WorkRef[];
}

interface PartStatus {
  stage: 'permit' | 'build' | 'live' | 'gone';
  daysLeft: number;
  constructDays: number;
}

/** Every job under way, oldest first. */
export function openOrders(state: GameState): WorkOrder[] {
  const orders: WorkOrder[] = [];
  for (const spans of ordersOf(state.network.spans)) {
    if (spans.some((s) => s.stage !== 'live')) {
      orders.push({ kind: spans[0]?.method ?? 'aerial', parts: spans.map((s) => ({ kind: 'span', id: s.id })) });
    }
  }
  // Streets sent underground the same day are one job (burySpans).
  const buried = new Map<number, WorkRef[]>();
  for (const s of state.network.spans) {
    if (!s.conversion) continue;
    const parts = buried.get(s.conversion.orderedDay);
    if (parts) parts.push({ kind: 'rebuild', id: s.id });
    else buried.set(s.conversion.orderedDay, [{ kind: 'rebuild', id: s.id }]);
  }
  for (const [, parts] of [...buried].sort(([a], [b]) => a - b)) orders.push({ kind: 'rebuild', parts });
  for (const c of state.network.cabinets) if (c.stage !== 'live') orders.push({ kind: 'cabinet', parts: [{ kind: 'cabinet', id: c.id }] });
  return orders;
}

export function partStatus(state: GameState, part: WorkRef): PartStatus {
  const gone: PartStatus = { stage: 'gone', daysLeft: 0, constructDays: 1 };
  if (part.kind === 'cabinet') {
    const c = state.network.cabinets.find((x) => x.id === part.id);
    return c ? { stage: stageOf(c.stage), daysLeft: c.stageDaysLeft, constructDays: CABINET_CONSTRUCT_DAYS } : gone;
  }
  const s = state.network.spans.find((x) => x.id === part.id);
  if (!s) return gone;
  if (part.kind === 'span') return { stage: stageOf(s.stage), daysLeft: s.stageDaysLeft, constructDays: s.constructDays };
  if (!s.conversion) return { ...gone, stage: s.method === 'underground' ? 'live' : 'gone' };
  return { stage: stageOf(s.conversion.stage), daysLeft: s.conversion.stageDaysLeft, constructDays: s.conversion.constructDays };
}

function stageOf(stage: 'permitting' | 'constructing' | 'live'): PartStatus['stage'] {
  return stage === 'permitting' ? 'permit' : stage === 'constructing' ? 'build' : 'live';
}

/**
 * The part of a job to look at: the one already being watched while its crew
 * works, else the crew nearest to finishing (so the others' endings follow),
 * else the permit due first. Null when nothing is left to do.
 */
export function pickPart(state: GameState, order: WorkOrder, current: WorkRef | null): WorkRef | null {
  let best: WorkRef | null = null;
  let bestKey = Infinity;
  for (const part of order.parts) {
    const s = partStatus(state, part);
    if (s.stage !== 'build' && s.stage !== 'permit') continue;
    const isCurrent = current !== null && part.id === current.id && part.kind === current.kind;
    const key = (s.stage === 'build' ? 0 : 100_000) + (isCurrent ? 0 : 1 + s.daysLeft);
    if (key < bestKey) {
      best = part;
      bestKey = key;
    }
  }
  return best;
}

/** How much slower the calendar runs while a part is watched. */
export function watchPace(status: PartStatus): number {
  return status.stage === 'build' ? Math.min(1, status.constructDays / WATCH_SECONDS_PER_STREET) : 1;
}

const KIND_LABEL: Record<WorkKind, string> = {
  aerial: 'Aerial cable',
  underground: 'Underground cable',
  rebuild: 'Moving underground',
  cabinet: 'New cabinet',
};

export interface JobWatchDeps {
  camera: Camera;
  session: GameSession;
  /** The ground point (world px) where a part's crew is, or where it will work. */
  workAt(part: WorkRef): { x: number; y: number } | null;
  /** The middle of the free map area, in canvas pixels. */
  focus(): { x: number; y: number };
}

export class JobWatch {
  readonly root: HTMLElement;
  private readonly title = el('p', { class: 'watch-title', attrs: { 'data-testid': 'watch-title' } });
  private readonly status = el('p', { class: 'watch-status', attrs: { 'data-testid': 'watch-status' } });
  private readonly bar = el('span', { class: 'watch-bar-fill' });
  private readonly play: HTMLButtonElement;
  private readonly recentre: HTMLButtonElement;
  private readonly next: HTMLButtonElement;
  private order: WorkOrder | null = null;
  private part: WorkRef | null = null;
  /** Flying to the crew: zoom and place are not the player's yet. */
  private arriving = false;
  private doneUntil: number | null = null;

  constructor(private readonly deps: JobWatchDeps) {
    const button = (label: string, cls: string, click: () => void) =>
      el('button', { class: `btn watch-button ${cls}`, text: label, attrs: { type: 'button' }, on: { click } });
    this.play = button('Play', 'watch-play', () => deps.session.setSpeed(1));
    this.recentre = button('Back to the crew', 'watch-recentre', () => this.fly());
    this.next = button('Next job', 'watch-next', () => this.watchNext());
    this.next.dataset['testid'] = 'watch-next';
    this.root = el('aside', { class: 'watch-card pill-card', attrs: { 'aria-label': 'Watching a job', 'data-testid': 'watch-card', hidden: '' } }, [
      el('div', { class: 'watch-words' }, [this.title, this.status, el('span', { class: 'watch-bar', attrs: { 'aria-hidden': 'true' } }, [this.bar])]),
      this.play,
      this.recentre,
      this.next,
      el('button', {
        class: 'btn watch-stop',
        html: ICONS.close,
        attrs: { type: 'button', 'aria-label': 'Stop watching (Esc)', title: 'Stop watching (Esc)' },
        on: { click: () => this.stop() },
      }),
    ]);
  }

  get active(): boolean {
    return this.order !== null;
  }

  /** Watch the job a part belongs to; false if it is not under way. */
  watch(part: WorkRef): boolean {
    const order = openOrders(this.deps.session.state).find((o) => o.parts.some((p) => p.kind === part.kind && p.id === part.id));
    if (!order) return false;
    this.begin(order, part);
    return true;
  }

  /** Watch the next job under way after the one on show (a crew at work before one waiting on a permit); false when there is none. */
  watchNext(): boolean {
    const state = this.deps.session.state;
    const orders = openOrders(state);
    const working = (o: WorkOrder) => o.parts.some((p) => partStatus(state, p).stage === 'build');
    orders.sort((a, b) => Number(working(b)) - Number(working(a)));
    const first = this.order?.parts[0];
    const at = first ? orders.findIndex((o) => o.parts.some((p) => p.kind === first.kind && p.id === first.id)) : -1;
    const order = orders[(at + 1) % Math.max(1, orders.length)];
    if (!order) return false;
    this.begin(order, null);
    return true;
  }

  private begin(order: WorkOrder, part: WorkRef | null): void {
    this.order = order;
    this.part = pickPart(this.deps.session.state, order, part);
    this.doneUntil = null;
    this.root.hidden = false;
    this.fly();
  }

  /** Stop watching: the clock runs at the player's speed again and the map stays where it is. */
  stop(): boolean {
    if (!this.order) return false;
    this.order = null;
    this.part = null;
    this.doneUntil = null;
    this.arriving = false;
    this.deps.session.pace = 1;
    this.deps.camera.unfollow();
    this.root.hidden = true;
    return true;
  }

  private fly(): void {
    const { camera, focus, workAt } = this.deps;
    const at = this.part && workAt(this.part);
    if (!at) return;
    const f = focus();
    camera.glideTo(at.x, at.y, performance.now(), glideMs(1100), f.x, f.y, { scale: Math.max(camera.scale, CREW_SCALE) });
    camera.follow(at.x, at.y, f.x, f.y);
    this.arriving = true;
  }

  /** Every frame, before the camera moves. */
  update(now: number): void {
    const { order } = this;
    if (!order) return;
    const { camera, session, workAt, focus } = this.deps;
    const { state } = session;
    if (this.arriving && !camera.gliding) this.arriving = false;
    // Back out over the town: the player has left.
    if (!this.arriving && camera.scale < TOWN_BELOW) {
      this.stop();
      return;
    }

    const part = pickPart(state, order, this.part);
    if (!part) {
      this.finish(order, now);
      return;
    }
    this.part = part;
    const status = partStatus(state, part);
    session.pace = watchPace(status);
    const at = workAt(part);
    if (at && camera.following) {
      const f = focus();
      camera.follow(at.x, at.y, f.x, f.y);
    } else if (at && !this.arriving) {
      const p = camera.worldToScreen(at.x, at.y);
      if (p.x < 0 || p.y < 0 || p.x > camera.viewW || p.y > camera.viewH) {
        this.stop();
        return;
      }
    }
    this.say(order, part, status);
    this.play.hidden = session.chosen !== 0;
    this.recentre.hidden = camera.following;
    this.next.hidden = openOrders(state).length < 2;
  }

  private say(order: WorkOrder, part: WorkRef, status: PartStatus): void {
    const { session } = this.deps;
    setText(this.title, `${KIND_LABEL[order.kind]} · ${placeName(session.state, part)}`);
    const left = order.parts.filter((p) => partStatus(session.state, p).stage !== 'live').length;
    const streets = order.parts.length > 1 ? ` · ${formatNumber(left)} of ${formatNumber(order.parts.length)} streets to go` : '';
    const days = `${formatNumber(status.daysLeft)} ${status.daysLeft === 1 ? 'day' : 'days'}`;
    const done = Math.max(0, Math.min(1, (status.constructDays - status.daysLeft + session.dayFraction) / Math.max(1, status.constructDays)));
    if (status.stage === 'permit') setText(this.status, `Waiting on the permit: ${days} left${streets}`);
    else setText(this.status, `Crew at work${streets}`);
    this.bar.style.width = `${status.stage === 'build' ? Math.round(done * 1000) / 10 : 0}%`;
  }

  private finish(order: WorkOrder, now: number): void {
    const { session } = this.deps;
    session.pace = 1;
    if (this.doneUntil === null) {
      // Cancelled rather than built: nothing to announce.
      const live = order.parts.filter((p) => partStatus(session.state, p).stage === 'live');
      if (live.length === 0) {
        this.stop();
        return;
      }
      this.doneUntil = now + WATCH_DONE_MS;
      setText(this.status, doneLine(session.state, order));
      this.bar.style.width = '100%';
      this.recentre.hidden = true;
      this.play.hidden = true;
      this.next.hidden = openOrders(session.state).length === 0;
    } else if (now > this.doneUntil) {
      this.stop();
    }
  }
}

function placeName(state: GameState, part: WorkRef): string {
  if (part.kind === 'cabinet') {
    const node = state.network.cabinets.find((c) => c.id === part.id)?.node;
    const seg = node === undefined ? undefined : state.city.segments.find((s) => s.a === node || s.b === node);
    return seg?.name ?? 'Cabinet';
  }
  const span = state.network.spans.find((s) => s.id === part.id);
  return state.city.segments[span?.segment ?? -1]?.name ?? 'Cable';
}

/** What a finished job did for the business, in a line. */
export function doneLine(state: GameState, order: WorkOrder): string {
  const service = getService(state);
  if (order.kind === 'rebuild') return 'Done: this street is underground now, out of the wind';
  const segments = new Set<SegmentId>();
  for (const part of order.parts) {
    if (part.kind === 'cabinet') for (const s of service.cabinetCoverage.get(part.id)?.segments ?? []) segments.add(s);
    else {
      const segment = state.network.spans.find((s) => s.id === part.id)?.segment;
      if (segment !== undefined) segments.add(segment);
    }
  }
  let homes = 0;
  for (const id of service.passedParcels) {
    const parcel = state.city.parcels[id];
    if (parcel && segments.has(parcel.segment)) homes += parcel.units;
  }
  if (homes > 0) return `Live: ${formatNumber(homes)} ${homes === 1 ? 'home' : 'homes'} can sign up`;
  return order.kind === 'cabinet' ? 'Built, but no light yet: join it to the CO with cable' : 'Built, but no homes lit yet: they need a cabinet in reach';
}
