// The planning table: Juno's suggestions and the player's own drawing on one
// board. Every plan on it has a letter (Juno's), or is "Yours"; switching keeps
// what was changed on each. The usual tools draw on the plan in front, for
// free, and the card keeps the totals: cost, homes passed, cost per home, days
// and cash left. "Go here" and a tap on the map: Juno plans that place. When a
// change leaves out homes that Juno's plan reached, Juno says so, and has a way
// to get them back; more notes (planNotes.ts) come when asked for, numbered on
// the map and on the card, each to accept or ignore. Build orders all of the
// plan in front, or, when the cash is short, the first stage. Each town keeps
// its plans on this device until they are built or cleared. Juno's notice about
// new homes opens here too: every area circled on the map (newHomes.ts), and a
// tap on one zooms in and puts Juno's plan for it on the table.

import type { OverlaySpec } from '../render/overlay';
import { dateOf } from '../sim/calendar';
import { parcelsServedBy } from '../sim/streets';
import type { CableMethod, Command, CommandResult, GameState, NodeId, ParcelId, SegmentId } from '../sim/types';
import { book } from './book';
import { faceEl } from './cast';
import type { Mood } from './cast';
import { el, icon } from './dom';
import { MONTH_NAMES, formatMoney, formatNumber } from './format';
import { bandTone, capEl, cashMeterEl, costMeterEl, factEl, flagEl, pic } from './glance';
import type { Flag } from './glance';
import { ICONS } from './icons';
import { buildIdeas, ideaBudget, unitsOn } from './ideas';
import type { Idea } from './ideas';
import { NEW_HOMES_DAYS, newHomesAreas, planForArea, townSoon } from './newHomes';
import type { NewHomesArea } from './newHomes';
import type { Toasts } from './overlays';
import { EMPTY_DRAFT, commandsOf, draftOf, edited, fromGhost, isEmpty, nextStage, penciledIn, pruned, totalsOf, worthOf } from './planDraft';
import type { Draft, Edit, PlanTotals, Stage, Worth } from './planDraft';
import { MAX_NOTES, junoNotes, missNote } from './planNotes';
import type { PlanNote } from './planNotes';
import type { GameSession } from './session';
import type { CardModel, ToolId, ToolView } from './tools';

const STORE_KEY = 'lst:plans';
/** Strokes that can be taken back. */
const UNDO_MAX = 60;
/** After a stroke, the notes and the first stage are worked out once the pencil rests. */
const REST_MS = 160;
/** The player's own plan, among Juno's lettered ones. */
const YOURS = 'Yours';

export interface PlannerDeps {
  /** Clear the map for drawing: other cards go, and the tool is picked. */
  onOpen(tool: ToolId): void;
  onClose(): void;
  /** Put this tool in the player's hand. */
  pick(tool: ToolId): void;
  /** The share of the cash Juno may plan with (the slider on Juno's card). */
  share(): number;
  /** The Plan button: lit while the table is open, marked while a plan waits. */
  mark(open: boolean, waiting: boolean): void;
  frame(segments: readonly SegmentId[], circles?: readonly { x: number; y: number; radius: number }[]): void;
  /** Put Juno's notice about new homes away for a few months. */
  dismissHomes(): void;
  /** Juno's card about where to build next. */
  ideas(): void;
  /** A map point (grid units) in CSS client pixels. */
  project(x: number, y: number): { x: number; y: number };
}

/** One plan on the table. */
interface Plan {
  /** A letter for one of Juno's, or YOURS. */
  name: string;
  draft: Draft;
  /** The plan it is held against: Juno's as first drawn, or the one the player turned away from. */
  from: Draft | null;
  fromName: string;
  undo: Pick<Plan, 'draft' | 'from' | 'fromName'>[];
  /** Notes not to bring up again. */
  ignored: Set<string>;
  /** Stages built so far. */
  built: number;
  /** The player changed something: Juno never replaces it. */
  touched: boolean;
  /** Homes that are up by this day count in it already: a plan for new homes. */
  until?: number;
}

interface Table {
  plans: Plan[];
  at: number;
  /** The network they were last checked against. */
  version: number;
  /** When Juno last thought of the ones nobody touched. */
  thought: string;
}

/** A draft in storage. */
interface StoredDraft {
  aerial: number[];
  underground: number[];
  cabinets: number[];
}

interface StoredPlan extends StoredDraft {
  name: string;
  from: StoredDraft | null;
  fromName: string;
  built: number;
  touched: boolean;
  until?: number;
}

/** What one town's plans look like in storage. */
interface Stored {
  seed: number;
  town: number;
  company: string;
  day: number;
  at: number;
  plans: StoredPlan[];
}

const newPlan = (name: string, draft: Draft = EMPTY_DRAFT, from: Draft | null = null, fromName = name): Plan => ({ name, draft, from, fromName, undo: [], ignored: new Set(), built: 0, touched: false });

export class Planner {
  readonly root: HTMLElement;
  /** The numbers on the map. */
  readonly pins = el('div', { class: 'plan-pins' });
  private readonly body = el('div', { class: 'plan-body' });
  private tables = new Map<string, Table>();
  private totals: PlanTotals | null = null;
  private stage: Stage | null = null;
  /** The stage and the notes are for an older draft. */
  private resting = 0;
  private asked = false;
  private notes: PlanNote[] = [];
  private at = 0;
  private key = '';
  private grounds: { state: GameState; draft: Draft; key: string; of: Map<ToolId, GameState> } | null = null;
  private lastView: { view: ToolView; tool: ToolId; look: OverlaySpec; out: ToolView } | null = null;
  private look: OverlaySpec = {};
  /** "Go here" was pressed: the next tap on the map says where. */
  private pointing = false;
  /** Bring the plan into view once the card has its full height. */
  private framing = false;
  /** Said once, about what was just asked for. */
  private remark: { text: string; mood: Mood } | null = null;
  /** Juno's notice about new homes: the areas, the one picked (null: all of them, to pick from) and the plan laid for it. */
  private homes: { areas: NewHomesArea[]; at: number | null; laid: Plan | null } | null = null;
  private rings: HTMLElement[] = [];
  /** What each plan is worth, while the town stays the same. */
  private worths = new WeakMap<Draft, Worth>();

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly deps: PlannerDeps,
  ) {
    this.root = el('aside', { class: 'plan-card pill-card', attrs: { 'aria-label': 'Your plan', 'data-testid': 'plan-card', hidden: '' } }, [
      this.body,
      el('button', { class: 'btn ideas-close', html: ICONS.close, attrs: { type: 'button', 'aria-label': 'Close the plan' }, on: { click: () => this.close() } }),
    ]);
    book.watch(() => {
      if (this.isOpen && book.page === null) this.turn();
    });
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      if ((e.target as HTMLElement | null)?.matches?.('input, textarea')) return;
      e.preventDefault();
      this.undo();
    });
  }

  private turn(): void {
    book.turnTo('draw', () => this.close());
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  /** Open the table as it was left; `tool`: with this in hand. The clock waits while it is open (session.windowOpen). */
  open(tool?: ToolId): void {
    if (this.session.isOver) return;
    this.root.hidden = false;
    this.homes = null;
    this.asked = this.pointing = false;
    this.remark = null;
    this.at = 0;
    const { table } = this;
    // Juno's plans from another day: thought through again, but for those the player changed.
    if (table.plans.some((p) => !p.touched && p.from) && table.thought !== this.thoughtNow()) this.lay(this.think(), 0, !this.plan.touched);
    this.deps.onOpen(tool ?? (isEmpty(this.plan.draft) ? 'aerial' : 'inspect'));
    this.turn();
    this.refresh();
    this.show();
  }

  /** Open it with Juno's suggestions on it, `at` in front. */
  openIdeas(ideas: readonly Idea[], at: number, tool?: ToolId): void {
    if (this.session.isOver) return;
    this.lay(ideas, at);
    this.open(tool);
  }

  /** Open it on every area where new homes are on the way. */
  openNewHomes(): void {
    if (this.session.isOver) return;
    const areas = newHomesAreas(this.session.state);
    if (areas.length === 0) {
      this.open();
      return;
    }
    this.root.hidden = false;
    this.asked = this.pointing = false;
    this.remark = null;
    this.at = 0;
    this.homes = { areas, at: null, laid: null };
    this.deps.onOpen('inspect');
    this.turn();
    this.refresh();
    this.show();
  }

  close(): boolean {
    if (this.root.hidden) return false;
    this.root.hidden = true;
    this.homes = null;
    this.pointing = false;
    this.pins.replaceChildren();
    book.leave('draw');
    this.deps.onClose();
    this.mark();
    return true;
  }

  // -------------------------------------------------------------------------
  // The draft
  // -------------------------------------------------------------------------

  /** The table of the town in view. */
  private get table(): Table {
    const { state } = this.session;
    const id = `${state.seed}:${state.town}:${state.company.name}`;
    let table = this.tables.get(id);
    if (!table) this.tables.set(id, (table = this.load(state)));
    if (table.version === state.network.version) return table;
    table.version = state.network.version;
    for (const plan of table.plans) {
      if (plan.from) plan.from = pruned(state, plan.from);
      const draft = pruned(state, plan.draft);
      if (draft === plan.draft) continue;
      // What was built since cannot be undone here either.
      plan.draft = draft;
      plan.undo = [];
    }
    return table;
  }

  /** The plan in front. */
  private get plan(): Plan {
    const { table } = this;
    return table.plans[table.at] ?? table.plans[0]!;
  }

  /** Another game: whatever this device remembers of it is read again. */
  reset(): void {
    this.close();
    this.tables = new Map();
    this.mark();
  }

  private load(state: GameState): Table {
    const table: Table = { plans: [newPlan(YOURS)], at: 0, version: -1, thought: '' };
    const kept = readPlans().find((p) => p.seed === state.seed && p.town === state.town && p.company === state.company.name);
    // Drawn later than today: another game of the same town.
    if (!kept || kept.day > state.day || kept.plans.length === 0) return table;
    table.plans = kept.plans.map((p) => ({ ...newPlan(p.name, fromStored(p), p.from && fromStored(p.from), p.fromName), built: p.built, touched: p.touched, ...(Number.isInteger(p.until) ? { until: p.until } : {}) }));
    table.at = Math.min(Math.max(0, kept.at), table.plans.length - 1);
    return table;
  }

  private store(): void {
    const { state } = this.session;
    const { seed, town } = state;
    const company = state.company.name;
    const others = readPlans().filter((p) => p.seed === seed && p.company === company && p.town !== town);
    const { plans, at } = this.table;
    const kept = plans.map((p): StoredPlan => ({ ...toStored(p.draft), name: p.name, from: p.from && toStored(p.from), fromName: p.fromName, built: p.built, touched: p.touched, ...(p.until === undefined ? {} : { until: p.until }) }));
    writePlans(plans.every((p) => isEmpty(p.draft)) ? others : [...others, { seed, town, company, day: state.day, at, plans: kept }]);
  }

  /** The town a plan is for: as it stands, or with the new homes it is about. */
  private townOf(plan: Plan = this.plan): GameState {
    const { state } = this.session;
    return plan.until === undefined ? state : townSoon(state, plan.until);
  }

  /** Whether the card and the map show all the areas with new homes, none picked yet. */
  private get choosing(): boolean {
    return this.homes !== null && this.homes.at === null;
  }

  /** Juno's plans for the town as it stands. */
  private think(): Idea[] {
    const { state } = this.session;
    return buildIdeas(state, { budget: ideaBudget(state.finance.cash, this.deps.share()) });
  }

  private thoughtNow(): string {
    const { state } = this.session;
    return `${state.network.version}|${state.day}`;
  }

  /** Put Juno's `ideas` on the table beside what the player changed, `at` (or, without `front`, the plan that was there) in front. */
  private lay(ideas: readonly Idea[], at: number, front = true): void {
    const { table, plan } = this;
    const mine = table.plans.filter((p) => p.touched && !isEmpty(p.draft));
    const taken = new Set(mine.map((p) => p.name));
    const laid = ideas.map((idea) => {
      const draft = draftOf(idea);
      // The same suggestion again: as the player left it.
      const had = mine.find((p) => p.from && p.fromName === p.name && sameDraft(p.from, draft));
      if (had) return had;
      const name = letterBeside(taken);
      taken.add(name);
      return newPlan(name, draft, draft);
    });
    const all = [...new Set([...mine, ...laid])].sort((a, b) => Number(b.name === YOURS) - Number(a.name === YOURS) || a.name.localeCompare(b.name));
    if (all.length === 0) return;
    const inFront = front || !all.includes(plan) ? (laid[at] ?? all[0]!) : plan;
    table.plans = all;
    table.at = all.indexOf(inFront);
    table.thought = this.thoughtNow();
    this.store();
  }

  /** One stroke: the plan becomes `next`, and Undo brings back what was there. */
  private change(next: Draft, { from, fromName }: Pick<Plan, 'from' | 'fromName'> = this.plan): void {
    const { plan } = this;
    plan.undo = [...plan.undo.slice(1 - UNDO_MAX), { draft: plan.draft, from: plan.from, fromName: plan.fromName }];
    Object.assign(plan, { draft: next, from, fromName, touched: true });
    if (isEmpty(next)) plan.built = 0;
    this.remark = null;
    this.store();
    this.refresh();
  }

  private edit(edit: Edit): void {
    this.change(edited(this.plan.draft, edit));
  }

  private undo(): void {
    const { plan } = this;
    const before = plan.undo.pop();
    if (!before) return;
    Object.assign(plan, before);
    this.remark = null;
    this.store();
    this.refresh();
  }

  /** The map on the plan in front. */
  private show(): void {
    this.framing = this.resting !== 0;
    if (this.framing) return;
    const { homes, plan } = this;
    const area = homes && homes.at !== null && homes.laid === plan ? homes.areas[homes.at] : undefined;
    // An area with new homes: close in on it, with what else its plan lights, not all the way to the CO.
    const streets = homes && this.choosing ? homes.areas.flatMap((a) => a.segments) : area ? [...area.segments, ...this.worth(plan).lit] : [...plan.draft.cable.keys()];
    if (streets.length > 0) this.deps.frame(streets, homes && this.choosing ? homes.areas : area ? [area] : []);
  }

  // -------------------------------------------------------------------------
  // For the map (mapControls.ts)
  // -------------------------------------------------------------------------

  /** The town as `tool` should see it: with the draft penciled in, and money for anything. */
  ground(tool: ToolId): GameState {
    const { state } = this.session;
    if (tool === 'inspect') return state;
    const { draft } = this.plan;
    const key = `${state.network.version}|${state.day}`;
    if (this.grounds?.state !== state || this.grounds.draft !== draft || this.grounds.key !== key) this.grounds = { state, draft, key, of: new Map() };
    let ground = this.grounds.of.get(tool);
    if (!ground) {
      // Drawing over a street with the other cable switches it, where it can be.
      const switches = [...draft.cable].filter(([id, method]) => (tool === 'underground' ? method === 'aerial' : tool === 'aerial' && method === 'underground' && state.city.segments[id]?.hasPoles)).map(([id]) => id);
      ground = penciledIn(this.townOf(), edited(draft, { erase: switches }), tool === 'remove');
      this.grounds.of.set(tool, ground);
    }
    return ground;
  }

  /** A tool's order, penciled in instead. */
  readonly dispatch = (cmd: Command): CommandResult => {
    const { state } = this.session;
    const { draft } = this.plan;
    const done = (edit: Edit): CommandResult => {
      this.edit(edit);
      return { ok: true, cost: 0 };
    };
    switch (cmd.type) {
      case 'layCable': {
        const cabled = new Set(state.network.spans.map((s) => s.segment));
        return done({ lay: cmd.segments.filter((id) => !cabled.has(id) && draft.cable.get(id) !== cmd.method).map((id) => [id, cmd.method] as const) });
      }
      case 'placeCabinet':
        return done({ place: [cmd.node] });
      case 'removeSpan': {
        const segment = fromGhost(cmd.span);
        return segment === null ? { ok: false, reason: 'Only the plan can be erased here' } : done({ erase: [segment] });
      }
      case 'removeCabinet': {
        const node = fromGhost(cmd.cabinet);
        return node === null ? { ok: false, reason: 'Only the plan can be erased here' } : done({ take: [node] });
      }
      case 'addSplitter':
        return { ok: false, reason: 'There is already a cabinet here' };
      default:
        return { ok: false, reason: 'Not while planning' };
    }
  };

  /** The place for "Go here", when it was asked for. */
  tap(x: number, y: number): boolean {
    if (this.homes && this.choosing) {
      const off = (a: NewHomesArea) => Math.hypot(a.x - x, a.y - y) / a.radius;
      const near = this.homes.areas.reduce((a, b) => (off(b) < off(a) ? b : a));
      if (off(near) > 1) return false;
      this.pickArea(this.homes.areas.indexOf(near));
      return true;
    }
    if (!this.pointing) return false;
    this.pointing = false;
    const { state } = this.session;
    const { plan } = this;
    const far = (n: { x: number; y: number }) => (n.x - x) ** 2 + (n.y - y) ** 2;
    const corner = state.city.nodes.reduce((a, b) => (far(b) < far(a) ? b : a));
    const [idea] = buildIdeas(state, { budget: ideaBudget(state.finance.cash, this.deps.share()), count: 1, at: corner.id });
    if (!idea) {
      this.remark = { text: 'Nothing to light there.', mood: 'thinking' };
      this.draw();
      return true;
    }
    const { table } = this;
    const draft = draftOf(idea);
    const used = !isEmpty(plan.draft);
    const next = newPlan(letterBeside(new Set(table.plans.map((p) => p.name))), draft, used ? plan.draft : draft);
    // Held against the plan the player turned away from: Juno says who it leaves out.
    if (used) next.fromName = plan.name;
    next.touched = true;
    table.plans = [...table.plans.filter((p) => !isEmpty(p.draft)), next];
    this.bring(next);
    return true;
  }

  /** The tool's view with the draft under it, its card without what only an order has. */
  view(view: ToolView, tool: ToolId): ToolView {
    // Drawing without picking an area: the usual table.
    if (this.choosing && tool !== 'inspect') {
      this.homes = null;
      this.refresh();
    }
    // Another tool in hand: no longer pointing at a place.
    if (this.pointing && tool !== 'inspect') {
      this.pointing = false;
      this.draw();
    }
    const last = this.lastView;
    if (last && last.view === view && last.tool === tool && last.look === this.look) return last.out;
    const { overlay } = view;
    const served = [...(this.look.served ?? []), ...(overlay.served ?? [])];
    const out: ToolView = { overlay: { ...this.look, ...overlay, ...(served.length > 0 ? { served } : {}) }, card: planningCard(view.card, tool) };
    this.lastView = { view, tool, look: this.look, out };
    return out;
  }

  // -------------------------------------------------------------------------
  // The card
  // -------------------------------------------------------------------------

  private mark(): void {
    this.deps.mark(this.isOpen, !isEmpty(this.plan.draft));
  }

  private keyNow(): string {
    const { state } = this.session;
    return `${state.seed}|${state.town}|${state.network.version}|${Math.floor(state.day / 30)}|${Math.round(state.finance.cash / 1_000)}`;
  }

  /** Every frame. */
  update(): void {
    if (!this.isOpen) return;
    if (this.keyNow() !== this.key) this.refresh();
    this.placePins();
  }

  /** The totals at once; the notes and the stage when the pencil rests. */
  private refresh(): void {
    const state = this.townOf();
    this.mark();
    if (!this.isOpen) return;
    if (this.key !== this.keyNow()) this.worths = new WeakMap();
    this.key = this.keyNow();
    const { draft } = this.plan;
    this.totals = isEmpty(draft) || this.choosing ? null : totalsOf(state, draft);
    this.notes = [];
    this.stage = null;
    window.clearTimeout(this.resting);
    this.resting = 0;
    const { totals } = this;
    if (totals && (this.asked || this.changed || totals.cashAfter < totals.keep || totals.full)) {
      this.resting = window.setTimeout(() => {
        this.resting = 0;
        if (this.isOpen) this.rested();
      }, REST_MS);
    }
    this.draw();
  }

  private rested(): void {
    const state = this.townOf();
    const { draft, ignored, from, fromName } = this.plan;
    if (this.totals) this.stage = nextStage(state, draft, this.totals);
    const miss = from && this.changed && !ignored.has('miss') ? missNote(state, draft, from, fromName === YOURS ? 'Your plan' : `Plan ${fromName}`) : null;
    const asked = this.asked ? junoNotes(state, draft, ignored) : [];
    // What it cannot work without comes first, then who is left out.
    const first = asked.filter((n) => n.kind === 'link' || n.kind === 'cabinet');
    const about = new Set(miss ? [...miss.segments, ...(miss.edit.lay ?? []).map(([id]) => id)] : []);
    const rest = asked.filter((n) => !first.includes(n) && !n.segments.some((id) => about.has(id)));
    this.notes = [...first, ...(miss ? [miss] : []), ...rest].slice(0, MAX_NOTES);
    this.at = Math.min(this.at, Math.max(0, this.notes.length - 1));
    this.draw();
    if (this.framing) this.show();
  }

  /** Whether the plan in front is another one than the plan it is held against. */
  private get changed(): boolean {
    const { from, draft } = this.plan;
    return from !== null && from !== draft && !sameDraft(from, draft);
  }

  private worth(plan: Plan, draft: Draft = plan.draft): Worth {
    let worth = this.worths.get(draft);
    if (!worth) this.worths.set(draft, (worth = worthOf(this.townOf(plan), draft)));
    return worth;
  }

  private draw(): void {
    if (this.homes && this.choosing) {
      this.look = {};
      this.body.replaceChildren(...this.homesEl(this.homes.areas));
      this.drawPins();
      return;
    }
    const state = this.townOf();
    const { draft, undo } = this.plan;
    const { totals } = this;
    const note = this.notes[this.at];
    this.look = this.lookOf(state, draft, totals, note);
    const { text, mood } = this.says(totals);
    const flags = totals ? flagsOf(this.session.state, state, totals, this.stage, this.resting !== 0) : [];
    this.body.replaceChildren(
      el('header', { class: 'ideas-head' }, [faceEl('engineer', mood, 'face-big'), el('p', { class: 'ideas-say', text, attrs: { 'aria-live': 'polite' } }), this.notes.length > 1 ? this.tabsEl() : null]),
      ...(totals || this.homes || this.table.plans.some((p) => !isEmpty(p.draft)) ? [this.plansEl()] : []),
      ...(totals ? this.totalsEl(state, totals, flags) : [stepsEl()]),
      ...(note ? [this.noteEl(note)] : []),
      this.actionsEl(totals, undo.length > 0),
    );
    this.drawPins();
  }

  private says(totals: PlanTotals | null): { text: string; mood: Mood } {
    if (this.pointing) return { text: 'Tap the map. I’ll plan there!', mood: 'explaining' };
    if (this.remark) return this.remark;
    if (!totals) return { text: 'Maps are rolled out!', mood: 'delighted' };
    if (this.notes.length === 1 && this.notes[0]!.kind === 'miss') return { text: 'But these homes stay dark!', mood: 'worried' };
    if (this.notes.length > 0) return { text: this.notes.length === 1 ? 'One bright idea:' : 'My notes:', mood: 'explaining' };
    if (this.asked && this.resting !== 0) return { text: 'Shedding some light…', mood: 'thinking' };
    if (this.asked && totals.homes > 0) return { text: 'All green lights!', mood: 'delighted' };
    if (totals.homes === 0) {
      if (totals.loose.cabinets.length + totals.loose.segments.length > 0) return { text: 'Cable it to the CO.', mood: 'explaining' };
      return { text: 'Now add a cabinet.', mood: 'explaining' };
    }
    const { plan } = this;
    if (plan.from && plan.fromName === plan.name) {
      if (!this.changed) return { text: `Plan ${plan.name}. Change anything!`, mood: 'friendly' };
      const mine = this.worth(plan, plan.from);
      if (totals.homes >= mine.homes && totals.cost <= mine.cost) return { text: 'You beat my blueprint!', mood: 'delighted' };
    }
    if (totals.band === 'green') return { text: 'Now that’s a bright idea!', mood: 'delighted' };
    return totals.band === 'amber' ? { text: 'A grounded plan. Notes?', mood: 'friendly' } : { text: 'Pricey. Want my notes?', mood: 'thinking' };
  }

  /** Every plan on the table, to move between, and a way to more of Juno's. */
  private plansEl(): HTMLElement {
    const { table, plan } = this;
    const drawn = table.plans.filter((p) => !isEmpty(p.draft) || p === plan);
    const tile = (p: Plan) => {
      const { cost, homes } = this.worth(p);
      const each = homes > 0 ? formatMoney(cost / homes) : '–';
      const changed = p.touched && p.fromName === p.name && p.name !== YOURS;
      const label = `${p.name === YOURS ? 'Your own plan' : `Plan ${p.name}`}${changed ? ', changed by you' : ''}: ${formatNumber(homes)} homes, ${each} each`;
      return el('button', { class: `btn plan-tile${changed ? ' is-changed' : ''}`, attrs: { type: 'button', 'aria-label': label, title: label, 'aria-pressed': String(p === plan), 'data-testid': 'plan-tile' }, on: { click: () => this.bring(p) } }, [el('b', { text: p.name }), el('small', { class: 'num', text: each })]);
    };
    const { homes } = this;
    const lettered = drawn.some((p) => p.name !== YOURS);
    return el('div', { class: 'plan-tiles', attrs: { role: 'group', 'aria-label': 'Plans' } }, [
      homes && el('button', { class: 'btn plan-tile', attrs: { type: 'button', 'aria-label': 'Back to all the new homes', 'data-testid': 'plan-homes' }, on: { click: () => this.allAreas() } }, [pic('house'), el('small', { text: 'New homes' })]),
      ...drawn.map(tile),
      lettered ? null : el('button', { class: 'btn plan-tile', attrs: { type: 'button', 'aria-label': 'See Juno’s ideas beside yours', 'data-testid': 'plan-more' }, on: { click: () => this.letJunoStart() } }, [icon(ICONS.bulb), el('small', { text: 'Juno’s' })]),
      el('button', { class: 'btn plan-tile plan-here', attrs: { type: 'button', 'aria-label': 'Go here: tap a place on the map for Juno to plan', 'aria-pressed': String(this.pointing), 'data-testid': 'plan-here' }, on: { click: () => this.point() } }, [pic('pin'), el('small', { text: 'Go here' })]),
    ]);
  }

  /** All the areas with new homes, to pick one: the same numbers as on the map. */
  private homesEl(areas: readonly NewHomesArea[]): HTMLElement[] {
    const homes = areas.reduce((n, a) => n + a.homes, 0);
    const when = (day: number) => MONTH_NAMES[dateOf(day).month - 1] ?? '';
    return [
      el('header', { class: 'ideas-head' }, [faceEl('engineer', 'explaining', 'face-big'), el('p', { class: 'ideas-say', text: `${formatNumber(homes)} new homes are coming! Pick a spot.`, attrs: { 'aria-live': 'polite' } })]),
      el(
        'ul',
        { class: 'plan-areas', attrs: { 'data-testid': 'plan-areas' } },
        areas.map((a, i) =>
          el('li', {}, [
            el('button', { class: 'btn plan-area', attrs: { type: 'button', 'data-testid': 'plan-area' }, on: { click: () => this.pickArea(i) } }, [
              el('span', { class: 'plan-number num', text: String(i + 1), attrs: { 'aria-hidden': 'true' } }),
              el('span', { class: 'plan-area-name' }, [el('b', { text: `${formatNumber(a.homes)} homes` }), ' ', el('small', { text: a.name })]),
              ' ',
              el('small', { class: 'plan-area-when', text: `from ${when(a.day)}` }),
            ]),
          ]),
        ),
      ),
      el('div', { class: 'plan-actions' }, [
        el('div', { class: 'plan-tools' }, [
          el('button', { class: 'btn plan-small plan-dismiss', text: 'Dismiss', attrs: { type: 'button', title: 'Hide this for a few months', 'data-testid': 'plan-dismiss' }, on: { click: () => this.dismiss() } }),
          el('button', { class: 'btn plan-small', attrs: { type: 'button', 'data-testid': 'plan-other' }, on: { click: () => this.deps.ideas() } }, [icon(ICONS.bulb), el('span', { text: 'Other ideas' })]),
        ]),
      ]),
    ];
  }

  private totalsEl(state: GameState, t: PlanTotals, flags: readonly Flag[]): HTMLElement[] {
    const each = t.cpp === null ? '–' : formatMoney(t.cpp);
    return [
      el('div', { class: 'facts plan-totals', attrs: { 'data-testid': 'plan-totals' } }, [
        factEl({ pic: 'coin', value: formatMoney(t.cost), cap: 'total cost', label: 'to build it all' }),
        factEl({ pic: 'house', value: `+${formatNumber(t.homes)}`, cap: 'homes passed', label: 'homes passed' }),
        factEl({ pic: 'calendar', value: `≤${formatNumber(t.days)}`, cap: 'days to build', label: 'days at most, permits included' }),
        // On a phone these two stand in for the gauges.
        el('span', { class: 'plan-short' }, [factEl({ pic: 'tag', value: each, cap: 'per home', label: 'per home passed', tone: bandTone(t.band) })]),
      ]),
      el('div', { class: 'plan-gauges' }, [costMeterEl(t.cpp, t.band), cashMeterEl(state.finance.cash, t.cashAfter)]),
      ...(flags.length > 0 ? [el('ul', { class: 'flags' }, flags.map(flagEl))] : []),
    ];
  }

  /** The notes by number, as they stand on the map. */
  private tabsEl(): HTMLElement {
    return el(
      'div',
      { class: 'plan-note-tabs', attrs: { role: 'group', 'aria-label': 'Notes' } },
      this.notes.map((n, i) => el('button', { class: 'plan-number num', text: String(i + 1), attrs: { type: 'button', 'aria-label': `Note ${i + 1}: ${n.text}`, 'aria-pressed': String(i === this.at) }, on: { click: () => this.pick(i, true) } })),
    );
  }

  private noteEl(note: PlanNote): HTMLElement {
    const signed = (n: number, text: string) => `${n < 0 ? '−' : '+'}${text}`;
    return el('section', { class: `plan-note is-${note.kind}`, attrs: { 'aria-label': 'Juno’s notes', 'data-testid': 'plan-note', 'data-kind': note.kind } }, [
      el('p', { class: 'plan-note-text' }, [pic(note.pic), el('b', { text: note.text })]),
      el('p', { class: 'plan-note-why', text: note.why }),
      el('div', { class: 'plan-note-end' }, [
        el('span', { class: 'plan-note-facts' }, [
          el('span', { class: 'stack' }, [el('b', { class: 'num', text: note.homes === 0 ? 'same' : signed(note.homes, formatNumber(Math.abs(note.homes))) }), ' ', capEl('homes')]),
          el('span', { class: 'stack' }, [el('b', { class: 'num', text: note.cost === 0 ? 'same' : signed(note.cost, formatMoney(Math.abs(note.cost))) }), ' ', capEl('cost')]),
        ]),
        el('button', { class: 'btn plan-ignore', text: 'Ignore', attrs: { type: 'button', 'data-testid': 'plan-ignore' }, on: { click: () => this.ignore(note) } }),
        el('button', { class: 'btn plan-accept', attrs: { type: 'button', 'data-testid': 'plan-accept' }, on: { click: () => this.edit(note.edit) } }, [icon(ICONS.check), 'Do it']),
      ]),
    ]);
  }

  private actionsEl(totals: PlanTotals | null, canUndo: boolean): HTMLElement {
    const small = (name: string, svg: string, enabled: boolean, id: string, label: string, press: () => void) =>
      el('button', { class: 'btn plan-small', attrs: { type: 'button', 'aria-label': label, 'data-testid': id, ...(enabled ? {} : { disabled: '' }) }, on: { click: press } }, [icon(svg), el('span', { text: name })]);
    const tools = [
      totals || canUndo ? small('Undo', ICONS.undo, canUndo, 'plan-undo', 'Undo the last change', () => this.undo()) : null,
      totals && small('Clear', ICONS.remove, true, 'plan-clear', 'Clear the plan (Undo brings it back)', () => this.change(EMPTY_DRAFT, { from: null, fromName: this.plan.name })),
      totals && this.notes.length > 0
        ? small('Hide', ICONS.bulb, true, 'plan-hide', 'Hide Juno’s notes', () => this.hush())
        : totals
          ? small('Ask Juno', ICONS.bulb, !this.asked || this.resting === 0, 'plan-ask', 'Ask Juno for notes', () => this.ask())
          : small('See Juno’s ideas', ICONS.bulb, true, 'plan-start', 'See Juno’s ideas on the table', () => this.letJunoStart()),
      totals || this.table.plans.length > 1 ? null : small('Go here', ICONS.pin, true, 'plan-here', 'Go here: tap a place on the map for Juno to plan', () => this.point()),
    ];
    return el('div', { class: 'plan-actions' }, [el('div', { class: 'plan-tools' }, tools), ...(totals ? [el('div', { class: 'plan-builds' }, this.buildsEl(totals))] : [])]);
  }

  /** All of it when the cash covers it; the first stage when it does not, or when it would leave too little. */
  private buildsEl(t: PlanTotals): HTMLElement[] {
    const { stage } = this;
    const button = (text: string, detail: string, main: boolean, enabled: boolean, id: string, draft: Draft | null) =>
      el(
        'button',
        { class: `btn plan-build${main ? ' is-main' : ''}`, attrs: { type: 'button', 'data-testid': id, ...(enabled ? {} : { disabled: '' }) }, on: { click: () => draft && this.build(draft) } },
        [el('b', { text }), el('small', { class: 'num', text: detail })],
      );
    const covered = t.cashAfter >= 0 && !t.full;
    const works = t.homes > 0 && t.noPoles.length === 0;
    const all = button('Build all', formatMoney(t.cost), !stage, covered && works, 'plan-build', this.plan.draft);
    if (!stage) return [all];
    const first = button(`Build stage ${this.plan.built + 1}`, `${formatMoney(stage.cost)}, ${formatNumber(stage.homes)} homes`, true, works, 'plan-stage', stage.draft);
    return covered ? [all, first] : [first];
  }

  // -------------------------------------------------------------------------
  // What the buttons do
  // -------------------------------------------------------------------------

  private ask(): void {
    this.asked = true;
    this.at = 0;
    this.remark = null;
    this.plan.ignored = new Set();
    this.refresh();
  }

  /** The notes put away, all still there for the next ask: the Build button is back on a small screen. */
  private hush(): void {
    this.asked = false;
    if (this.notes.some((n) => n.kind === 'miss')) this.plan.ignored.add('miss');
    this.refresh();
  }

  /** Another plan in front; this one stays as it is. */
  private bring(plan: Plan): void {
    const { table } = this;
    table.at = Math.max(0, table.plans.indexOf(plan));
    this.asked = this.pointing = false;
    this.remark = null;
    this.at = 0;
    this.store();
    this.refresh();
    this.show();
  }

  /** One area with new homes: zoom in, with Juno's plan for it on the table. */
  private pickArea(at: number): void {
    const { homes, table } = this;
    const area = homes?.areas[at];
    if (!homes || !area) return;
    const { state } = this.session;
    const draft = planForArea(state, area, ideaBudget(state.finance.cash, this.deps.share()));
    if (!draft) {
      this.deps.frame(area.segments);
      this.toasts.show('No way to cable that spot yet.', false, 'say', { who: 'engineer', mood: 'thinking', pic: 'stop', text: 'No way to cable it yet' });
      return;
    }
    this.dropLaid();
    // The same plan as last time: as the player left it.
    let plan = table.plans.find((p) => p.until !== undefined && p.from && sameDraft(p.from, draft));
    if (!plan) {
      table.plans = table.plans.filter((p) => !isEmpty(p.draft));
      plan = { ...newPlan(letterBeside(new Set(table.plans.map((p) => p.name))), draft, draft), until: state.day + NEW_HOMES_DAYS };
      table.plans.push(plan);
    }
    this.homes = { ...homes, at, laid: plan };
    this.bring(plan);
    if (!plan.touched) {
      this.remark = { text: `${formatNumber(area.homes)} homes coming. Here’s my plan!`, mood: 'delighted' };
      this.draw();
    }
  }

  /** The plan for the area looked at last goes, unless the player changed it. */
  private dropLaid(): void {
    const { homes, table, plan } = this;
    if (!homes?.laid || homes.laid.touched) return;
    table.plans = table.plans.filter((p) => p !== homes.laid);
    if (table.plans.length === 0) table.plans = [newPlan(YOURS)];
    table.at = Math.max(0, table.plans.indexOf(plan));
    homes.laid = null;
  }

  /** Back to every area. */
  private allAreas(): void {
    this.dropLaid();
    this.store();
    const areas = newHomesAreas(this.session.state);
    this.homes = areas.length > 0 ? { areas, at: null, laid: null } : null;
    this.asked = this.pointing = false;
    this.remark = null;
    this.deps.pick('inspect');
    this.refresh();
    this.show();
  }

  private dismiss(): void {
    this.close();
    this.deps.dismissHomes();
  }

  /** Wait for a tap on the map (or, pressed again, not). */
  private point(): void {
    this.pointing = !this.pointing;
    this.remark = null;
    if (this.pointing) this.deps.pick('inspect');
    this.draw();
  }

  private pick(at: number, look: boolean): void {
    this.at = at;
    this.draw();
    const note = this.notes[at];
    if (!note || !look) return;
    const { city } = this.session.state;
    this.deps.frame(note.segments.length > 0 ? note.segments : city.segments.filter((s) => s.a === note.node || s.b === note.node).map((s) => s.id));
  }

  private ignore(note: PlanNote): void {
    this.plan.ignored.add(note.key);
    this.rested();
  }

  private letJunoStart(): void {
    const ideas = this.think();
    if (ideas.length === 0) {
      this.remark = { text: 'Out of bright spots here.', mood: 'thinking' };
      this.draw();
      return;
    }
    this.lay(ideas, 0);
    this.deps.pick('inspect');
    this.bring(this.plan);
  }

  private build(part: Draft): void {
    const { session, plan } = this;
    const whole = part === plan.draft;
    const { homes } = totalsOf(this.townOf(), part);
    let spent = 0;
    for (const command of commandsOf(session.state, part)) {
      const result = session.dispatch(command);
      if (!result.ok) {
        this.toasts.show(result.reason, false, 'order');
        this.store();
        this.refresh();
        return;
      }
      spent += result.cost;
    }
    this.toasts.show(`${whole ? 'Blueprints locked!' : 'Breaking ground!'} Ordered ${formatNumber(homes)} homes for ${formatMoney(spent)}. Gus’s crew is up!`, true, 'order', {
      who: 'engineer',
      mood: 'delighted',
      pic: 'cone',
      text: `Plan’s rolling: ${formatMoney(spent)}`,
    });
    // The table drops what now stands; whatever is left stays penciled in.
    this.asked = false;
    const { table } = this;
    plan.built++;
    // Partly built, it is the player's plan now.
    plan.touched = true;
    const over = isEmpty(plan.draft);
    // Juno's other plans were for the town before this: only what the player changed stays.
    table.plans = table.plans.filter((p) => (p === plan ? !over : p.touched && !isEmpty(p.draft)));
    if (table.plans.length === 0) table.plans = [newPlan(YOURS)];
    table.at = Math.max(0, table.plans.indexOf(plan));
    this.store();
    if (over) this.close();
    else this.refresh();
  }

  // -------------------------------------------------------------------------
  // The map
  // -------------------------------------------------------------------------

  private lookOf(state: GameState, draft: Draft, totals: PlanTotals | null, note: PlanNote | undefined): OverlaySpec {
    const by = (method: string) => [...draft.cable].filter(([, m]) => m === method).map(([id]) => id);
    const served: ParcelId[] = [];
    for (const id of totals?.lit ?? []) for (const parcel of parcelsServedBy(state.city, id)) if ((state.city.parcels[parcel]?.appearsDay ?? Infinity) <= state.day) served.push(parcel);
    return {
      build: { aerial: by('aerial'), underground: by('underground'), cabinets: draft.cabinets, ok: true },
      ...(served.length > 0 ? { served } : {}),
      ...(note && note.segments.length > 0 ? { reach: note.segments.map((id) => ({ id, t: 0, lit: true, elsewhere: note.kind === 'miss' })) } : {}),
      ...(note && note.node !== null ? { snap: note.node } : {}),
    };
  }

  private drawPins(): void {
    this.pins.replaceChildren(
      ...this.notes.map((note, i) =>
        el('button', { class: 'plan-pin plan-number num', text: String(i + 1), attrs: { type: 'button', 'aria-label': `Note ${i + 1} on the map: ${note.text}`, 'aria-pressed': String(i === this.at) }, on: { click: () => this.pick(i, false) } }),
      ),
      ...(this.rings = (this.homes?.areas ?? []).map((area, i) => this.ringEl(area, i))),
    );
    this.placePins();
  }

  /** The circle around an area with new homes; while picking, its label is a button too (and so is all of it: tap). */
  private ringEl(area: NewHomesArea, i: number): HTMLElement {
    const picked = this.homes?.at === i;
    const label = this.choosing
      ? el('button', { class: 'plan-ring-label', attrs: { type: 'button', 'aria-label': `Plan for ${formatNumber(area.homes)} new homes near ${area.name}`, 'data-testid': 'plan-ring' }, on: { click: () => this.pickArea(i) } }, [el('span', { class: 'plan-number num', text: String(i + 1) }), el('b', { class: 'num', text: formatNumber(area.homes) }), pic('house')])
      : null;
    return el('div', { class: `plan-ring${picked ? ' is-picked' : ''}` }, [label]);
  }

  private placePins(): void {
    const { city } = this.session.state;
    const corner = (node: NodeId) => city.nodes[node]!;
    this.notes.forEach((note, i) => {
      const pin = this.pins.children[i] as HTMLElement | undefined;
      if (!pin) return;
      const s = city.segments[note.segments[Math.floor(note.segments.length / 2)] ?? -1];
      const at = s ? { x: (corner(s.a).x + corner(s.b).x) / 2, y: (corner(s.a).y + corner(s.b).y) / 2 } : corner(note.node!);
      const p = this.deps.project(at.x, at.y);
      const place = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
      if (pin.style.transform !== place) pin.style.transform = place;
    });
    this.rings.forEach((ring, i) => {
      const area = this.homes?.areas[i];
      if (!area) return;
      const p = this.deps.project(area.x, area.y);
      const edge = this.deps.project(area.x + area.radius, area.y);
      // Never too small to see, or to tap.
      const r = Math.max(24, Math.round(Math.hypot(edge.x - p.x, edge.y - p.y)));
      const place = `translate(${Math.round(p.x) - r}px, ${Math.round(p.y) - r}px)`;
      if (ring.style.transform === place && ring.style.width === `${2 * r}px`) return;
      ring.style.transform = place;
      ring.style.width = ring.style.height = `${2 * r}px`;
    });
  }
}

/** The way in, until something is drawn. */
function stepsEl(): HTMLElement {
  const steps = ['Draw cable, or start from my ideas', 'Change anything you like', 'Ask me for notes, then build'];
  return el('div', { class: 'plan-empty' }, [
    el('ol', { class: 'plan-steps' }, steps.map((text, i) => el('li', {}, [el('span', { class: 'num ideas-part-n', text: String(i + 1), attrs: { 'aria-hidden': 'true' } }), el('span', { text })]))),
    el('p', { class: 'plan-free' }, [pic('check'), 'Free until you build']),
  ]);
}

/** A guess is given in round thousands. */
const roundUp = (dollars: number) => Math.ceil(dollars / 1_000) * 1_000;

/** `town`: the town the plan is for, with the homes that are coming. */
function flagsOf(state: GameState, town: GameState, t: PlanTotals, stage: Stage | null, resting: boolean): Flag[] {
  const flags: Flag[] = [];
  if (t.noPoles.length > 0) flags.push({ pic: 'noPoles', text: 'No poles there', tone: 'bad', detail: 'Part of the aerial cable is on a street without poles' });
  if (t.loose.cabinets.length + t.loose.segments.length > 0) flags.push({ pic: 'noLink', text: 'No link to CO', tone: 'bad', detail: 'Part of the plan has no cable back to the CO, so it would stay dark' });
  if (t.full) flags.push({ pic: 'dots', text: 'CO is full', tone: 'bad', detail: 'The CO cannot hold line cards for this many cabinets' });
  const dark = t.dark.reduce((n, id) => n + unitsOn(town, id), 0);
  const coming = town === state ? 0 : t.lit.reduce((n, id) => n + unitsOn(town, id) - unitsOn(state, id), 0);
  if (coming > 0) flags.push({ pic: 'house', text: `${formatNumber(coming)} still going up`, tone: 'plain', detail: `${formatNumber(coming)} of these homes are not up yet. They count here already` });
  if (dark > 0 && t.homes > 0) flags.push({ pic: 'houseNone', text: `${formatNumber(dark)} homes stay dark`, tone: 'warn', detail: `${formatNumber(dark)} homes along this cable are too far from a cabinet` });
  if (t.cards > 0) flags.push({ pic: 'dots', text: `+${t.cards} line ${t.cards === 1 ? 'card' : 'cards'}`, tone: 'plain', detail: 'The CO needs more ports for these cabinets; the price is in the total' });
  if (t.cashAfter < 0 && !stage && !resting && t.homes > 0) flags.push({ pic: 'cash', text: `${formatMoney(-t.cashAfter)} short`, tone: 'bad', detail: 'The cash does not cover even a first stage of this plan yet' });
  if (t.cashAfter >= 0 && t.cashAfter < t.keep) flags.push({ pic: 'warn', text: `Too tight: keep ${formatMoney(roundUp(t.keep))}`, tone: 'bad', detail: `You need about ${formatMoney(roundUp(t.keep))} left to hook up homes and pay the bills until these customers pay for it` });
  return flags;
}

/** A tool's card while planning: the same quote, with nothing about paying for it now. */
function planningCard(card: CardModel | null, tool: ToolId): CardModel | null {
  if (!card || tool === 'inspect') return card;
  if (tool === 'remove') {
    const what = card.title.startsWith('Remove cabinet') ? 'Cabinet' : (card.glance?.name ?? '');
    return { title: card.title.replace(/^Remove/, 'Erase'), tone: 'remove', rows: [], blockers: [], glance: { pic: 'trash', name: what, big: 'Erase', act: { pic: 'click', text: 'Click to erase' } } };
  }
  // A cabinet already on the plan (or in town): no splitters before it is built.
  if (tool === 'cabinet' && card.glance?.pic === 'splitter') return null;
  const words = (text: string) => text.replace('Tap again to', 'Tap to').replace(/\b(order|place)\b/, 'add');
  const { glance, credit: _credit, ...rest } = card;
  return {
    ...rest,
    rows: card.rows.filter((r) => !/^Cash/.test(r.label)),
    ...(card.hint ? { hint: words(card.hint) } : {}),
    // The plan's own totals are right beside it: here only this stroke's price and homes.
    ...(glance ? { glance: { ...glance, facts: (glance.facts ?? []).slice(0, 1), meters: (glance.meters ?? []).filter((m) => m.kind === 'cost' && m.cpp !== null), ...(glance.act ? { act: { ...glance.act, text: words(glance.act.text) } } : {}) } } : {}),
  };
}

const sameDraft = (a: Draft, b: Draft): boolean =>
  a.cable.size === b.cable.size && a.cabinets.length === b.cabinets.length && [...a.cable].every(([id, method]) => b.cable.get(id) === method) && a.cabinets.every((n) => b.cabinets.includes(n));

/** The first letter no plan has. */
function letterBeside(taken: ReadonlySet<string>): string {
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  return letters.find((l) => !taken.has(l)) ?? `Z${taken.size}`;
}

function toStored(draft: Draft): StoredDraft {
  const by = (method: CableMethod) => [...draft.cable].filter(([, m]) => m === method).map(([id]) => id);
  return { aerial: by('aerial'), underground: by('underground'), cabinets: [...draft.cabinets] };
}

const fromStored = (kept: StoredDraft): Draft => draftOf(kept);

function readPlans(): Stored[] {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]');
    const ids = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 0);
    const draft = (d: StoredDraft | null) => typeof d === 'object' && d !== null && ids(d.aerial) && ids(d.underground) && ids(d.cabinets);
    const plan = (p: StoredPlan) => draft(p) && typeof p.name === 'string' && typeof p.fromName === 'string' && Number.isInteger(p.built) && (p.from === null || draft(p.from));
    return Array.isArray(found) ? (found as Stored[]).filter((t) => typeof t === 'object' && t !== null && Array.isArray(t.plans) && t.plans.every(plan) && Number.isInteger(t.at) && typeof t.day === 'number') : [];
  } catch {
    return [];
  }
}

function writePlans(plans: readonly Stored[]): void {
  try {
    if (plans.length > 0) localStorage.setItem(STORE_KEY, JSON.stringify(plans));
    else localStorage.removeItem(STORE_KEY);
  } catch {
    // Storage blocked: the plan lasts as long as the page.
  }
}
