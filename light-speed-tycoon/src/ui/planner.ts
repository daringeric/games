// The planning table: the player sketches cable and cabinets on the map for
// free (the usual tools, but nothing is ordered), and this card keeps the
// totals: cost, homes passed, cost per home, days and cash left. Undo takes
// back the last stroke. Juno's notes (planNotes.ts) are numbered on the map
// and on the card, each to accept or ignore. Build orders all of it, or, when
// the cash is short, the first stage; the rest stays penciled in. Each town
// keeps its draft on this device until it is built or cleared.

import type { OverlaySpec } from '../render/overlay';
import { parcelsServedBy } from '../sim/streets';
import type { Command, CommandResult, GameState, NodeId, ParcelId, SegmentId } from '../sim/types';
import { book } from './book';
import { faceEl } from './cast';
import type { Mood } from './cast';
import { el, icon } from './dom';
import { formatMoney, formatNumber } from './format';
import { bandTone, capEl, cashMeterEl, costMeterEl, factEl, flagEl, pic } from './glance';
import type { Flag } from './glance';
import { ICONS } from './icons';
import { buildIdeas, ideaBudget, unitsOn } from './ideas';
import type { Toasts } from './overlays';
import { EMPTY_DRAFT, commandsOf, draftOf, edited, fromGhost, isEmpty, nextStage, penciledIn, pruned, totalsOf } from './planDraft';
import type { Draft, Edit, PlanTotals, Stage } from './planDraft';
import { junoNotes } from './planNotes';
import type { PlanNote } from './planNotes';
import type { GameSession } from './session';
import type { CardModel, ToolId, ToolView } from './tools';

const STORE_KEY = 'lst:plans';
/** Strokes that can be taken back. */
const UNDO_MAX = 60;
/** After a stroke, the notes and the first stage are worked out once the pencil rests. */
const REST_MS = 160;
/** What Juno plans with when asked to start, as on their own card at first. */
const START_SHARE = 0.5;

export interface PlannerDeps {
  /** Clear the map for drawing: other cards go, and the tool is picked. */
  onOpen(tool: ToolId): void;
  onClose(): void;
  /** The Plan button: lit while the table is open, marked while a plan waits. */
  mark(open: boolean, waiting: boolean): void;
  frame(segments: readonly SegmentId[]): void;
  /** A map point (grid units) in CSS client pixels. */
  project(x: number, y: number): { x: number; y: number };
}

interface Table {
  draft: Draft;
  undo: Draft[];
  ignored: Set<string>;
  /** Stages built so far. */
  built: number;
  /** The network it was last checked against. */
  version: number;
}

/** What one town's draft looks like in storage. */
interface Stored {
  seed: number;
  town: number;
  company: string;
  day: number;
  aerial: number[];
  underground: number[];
  cabinets: number[];
  built: number;
}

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

  /** Open the table, with `start` on it when given (Juno's plan, to change by hand). */
  open(start?: Draft): void {
    if (this.session.isOver) return;
    // Time to think: the clock waits, and goes on as it was afterwards.
    this.session.interrupt();
    this.root.hidden = false;
    this.asked = false;
    this.at = 0;
    if (start) this.change(start);
    this.deps.onOpen(isEmpty(this.table.draft) ? 'aerial' : 'inspect');
    this.turn();
    this.refresh();
    const streets = [...this.table.draft.cable.keys()];
    if (streets.length > 0) this.deps.frame(streets);
  }

  close(): boolean {
    if (this.root.hidden) return false;
    this.root.hidden = true;
    this.pins.replaceChildren();
    book.leave('draw');
    this.deps.onClose();
    this.session.resume();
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
    const draft = pruned(state, table.draft);
    if (draft !== table.draft) {
      // What was built since cannot be undone here either.
      table.draft = draft;
      table.undo = [];
    }
    return table;
  }

  /** Another game: whatever this device remembers of it is read again. */
  reset(): void {
    this.close();
    this.tables = new Map();
    this.mark();
  }

  private load(state: GameState): Table {
    const table: Table = { draft: EMPTY_DRAFT, undo: [], ignored: new Set(), built: 0, version: -1 };
    const kept = readPlans().find((p) => p.seed === state.seed && p.town === state.town && p.company === state.company.name);
    // Drawn later than today: another game of the same town.
    if (!kept || kept.day > state.day) return table;
    table.draft = edited(EMPTY_DRAFT, { lay: [...kept.aerial.map((id) => [id, 'aerial'] as const), ...kept.underground.map((id) => [id, 'underground'] as const)], place: kept.cabinets });
    table.built = kept.built;
    return table;
  }

  private store(): void {
    const { state } = this.session;
    const { draft, built } = this.table;
    const { seed, town } = state;
    const company = state.company.name;
    const others = readPlans().filter((p) => p.seed === seed && p.company === company && p.town !== town);
    const by = (method: string) => [...draft.cable].filter(([, m]) => m === method).map(([id]) => id);
    writePlans(isEmpty(draft) ? others : [...others, { seed, town, company, day: state.day, aerial: by('aerial'), underground: by('underground'), cabinets: [...draft.cabinets], built }]);
  }

  /** One stroke: the draft becomes `next`, and Undo brings back what was there. */
  private change(next: Draft): void {
    const { table } = this;
    table.undo = [...table.undo.slice(1 - UNDO_MAX), table.draft];
    table.draft = next;
    if (isEmpty(next)) table.built = 0;
    this.store();
    this.refresh();
  }

  private edit(edit: Edit): void {
    this.change(edited(this.table.draft, edit));
  }

  private undo(): void {
    const { table } = this;
    const before = table.undo.pop();
    if (!before) return;
    table.draft = before;
    this.store();
    this.refresh();
  }

  // -------------------------------------------------------------------------
  // For the map (mapControls.ts)
  // -------------------------------------------------------------------------

  /** The town as `tool` should see it: with the draft penciled in, and money for anything. */
  ground(tool: ToolId): GameState {
    const { state } = this.session;
    if (tool === 'inspect') return state;
    const { draft } = this.table;
    const key = `${state.network.version}|${state.day}`;
    if (this.grounds?.state !== state || this.grounds.draft !== draft || this.grounds.key !== key) this.grounds = { state, draft, key, of: new Map() };
    let ground = this.grounds.of.get(tool);
    if (!ground) {
      // Drawing over a street with the other cable switches it, where it can be.
      const switches = [...draft.cable].filter(([id, method]) => (tool === 'underground' ? method === 'aerial' : tool === 'aerial' && method === 'underground' && state.city.segments[id]?.hasPoles)).map(([id]) => id);
      ground = penciledIn(state, edited(draft, { erase: switches }), tool === 'remove');
      this.grounds.of.set(tool, ground);
    }
    return ground;
  }

  /** A tool's order, penciled in instead. */
  readonly dispatch = (cmd: Command): CommandResult => {
    const { state } = this.session;
    const { draft } = this.table;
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

  /** The tool's view with the draft under it, its card without what only an order has. */
  view(view: ToolView, tool: ToolId): ToolView {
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
    this.deps.mark(this.isOpen, !isEmpty(this.table.draft));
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
    const { state } = this.session;
    this.mark();
    if (!this.isOpen) return;
    this.key = this.keyNow();
    const { draft } = this.table;
    this.totals = isEmpty(draft) ? null : totalsOf(state, draft);
    this.notes = [];
    this.stage = null;
    window.clearTimeout(this.resting);
    this.resting = 0;
    const { totals } = this;
    if (totals && (this.asked || totals.cashAfter < totals.keep || totals.full)) {
      this.resting = window.setTimeout(() => {
        this.resting = 0;
        if (this.isOpen) this.rested();
      }, REST_MS);
    }
    this.draw();
  }

  private rested(): void {
    const { state } = this.session;
    const { draft, ignored } = this.table;
    if (this.totals) this.stage = nextStage(state, draft, this.totals);
    if (this.asked) this.notes = junoNotes(state, draft, ignored);
    this.at = Math.min(this.at, Math.max(0, this.notes.length - 1));
    this.draw();
  }

  private draw(): void {
    const { state } = this.session;
    const { draft, undo } = this.table;
    const { totals } = this;
    const note = this.notes[this.at];
    this.look = this.lookOf(state, draft, totals, note);
    const { text, mood } = this.says(totals);
    const flags = totals ? flagsOf(state, totals, this.stage, this.resting !== 0) : [];
    this.body.replaceChildren(
      el('header', { class: 'ideas-head' }, [faceEl('engineer', mood, 'face-big'), el('p', { class: 'ideas-say', text, attrs: { 'aria-live': 'polite' } }), note ? this.tabsEl() : null]),
      ...(totals ? this.totalsEl(state, totals, flags) : [stepsEl()]),
      ...(note ? [this.noteEl(note)] : []),
      this.actionsEl(totals, undo.length > 0),
    );
    this.drawPins();
  }

  private says(totals: PlanTotals | null): { text: string; mood: Mood } {
    if (!totals) return { text: 'Maps are rolled out!', mood: 'delighted' };
    if (this.notes.length > 0) return { text: this.notes.length === 1 ? 'One bright idea:' : 'My notes:', mood: 'explaining' };
    if (this.asked && this.resting !== 0) return { text: 'Shedding some light…', mood: 'thinking' };
    if (this.asked && totals.homes > 0) return { text: 'All green lights!', mood: 'delighted' };
    if (totals.homes === 0) {
      if (totals.loose.cabinets.length + totals.loose.segments.length > 0) return { text: 'Cable it to the CO.', mood: 'explaining' };
      return { text: 'Now add a cabinet.', mood: 'explaining' };
    }
    if (totals.band === 'green') return { text: 'Now that’s a bright idea!', mood: 'delighted' };
    return totals.band === 'amber' ? { text: 'A grounded plan. Notes?', mood: 'friendly' } : { text: 'Pricey. Want my notes?', mood: 'thinking' };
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
      totals && small('Clear', ICONS.remove, true, 'plan-clear', 'Clear the plan (Undo brings it back)', () => this.change(EMPTY_DRAFT)),
      totals && this.notes.length > 0
        ? small('Hide', ICONS.bulb, true, 'plan-hide', 'Hide Juno’s notes', () => this.hush())
        : totals
          ? small('Ask Juno', ICONS.bulb, !this.asked || this.resting === 0, 'plan-ask', 'Ask Juno for notes', () => this.ask())
          : small('Let Juno start', ICONS.bulb, true, 'plan-start', 'Let Juno start the plan', () => this.letJunoStart()),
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
    const all = button('Build all', formatMoney(t.cost), !stage, covered && works, 'plan-build', this.table.draft);
    if (!stage) return [all];
    const first = button(`Build stage ${this.table.built + 1}`, `${formatMoney(stage.cost)}, ${formatNumber(stage.homes)} homes`, true, works, 'plan-stage', stage.draft);
    return covered ? [all, first] : [first];
  }

  // -------------------------------------------------------------------------
  // What the buttons do
  // -------------------------------------------------------------------------

  private ask(): void {
    this.asked = true;
    this.at = 0;
    this.table.ignored = new Set();
    this.refresh();
  }

  /** The notes put away, all still there for the next ask: the Build button is back on a small screen. */
  private hush(): void {
    this.asked = false;
    this.refresh();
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
    this.table.ignored.add(note.key);
    this.rested();
  }

  private letJunoStart(): void {
    const { state } = this.session;
    const [idea] = buildIdeas(state, { budget: ideaBudget(state.finance.cash, START_SHARE), count: 1 });
    if (!idea) {
      this.toasts.show('Out of bright spots here.', false, 'say', { who: 'engineer', mood: 'thinking', pic: 'house', text: 'Out of bright spots here' });
      return;
    }
    this.change(draftOf(idea));
    this.deps.frame([...idea.aerial, ...idea.underground, ...idea.lit]);
  }

  private build(part: Draft): void {
    const { session, table } = this;
    const whole = part === table.draft;
    const { homes } = totalsOf(session.state, part);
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
    const left = this.table;
    left.built = isEmpty(left.draft) ? 0 : left.built + 1;
    this.store();
    if (isEmpty(left.draft)) this.close();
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
      ...(note && note.segments.length > 0 ? { reach: note.segments.map((id) => ({ id, t: 0, lit: true, elsewhere: false })) } : {}),
      ...(note && note.node !== null ? { snap: note.node } : {}),
    };
  }

  private drawPins(): void {
    this.pins.replaceChildren(
      ...this.notes.map((note, i) =>
        el('button', { class: 'plan-pin plan-number num', text: String(i + 1), attrs: { type: 'button', 'aria-label': `Note ${i + 1} on the map: ${note.text}`, 'aria-pressed': String(i === this.at) }, on: { click: () => this.pick(i, false) } }),
      ),
    );
    this.placePins();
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
  }
}

/** The way in, until something is drawn. */
function stepsEl(): HTMLElement {
  const steps = ['Draw cable out from the CO', 'Put a cabinet near homes', 'Ask Juno, then build'];
  return el('div', { class: 'plan-empty' }, [
    el('ol', { class: 'plan-steps' }, steps.map((text, i) => el('li', {}, [el('span', { class: 'num ideas-part-n', text: String(i + 1), attrs: { 'aria-hidden': 'true' } }), el('span', { text })]))),
    el('p', { class: 'plan-free' }, [pic('check'), 'Free until you build']),
  ]);
}

/** A guess is given in round thousands. */
const roundUp = (dollars: number) => Math.ceil(dollars / 1_000) * 1_000;

function flagsOf(state: GameState, t: PlanTotals, stage: Stage | null, resting: boolean): Flag[] {
  const flags: Flag[] = [];
  if (t.noPoles.length > 0) flags.push({ pic: 'noPoles', text: 'No poles there', tone: 'bad', detail: 'Part of the aerial cable is on a street without poles' });
  if (t.loose.cabinets.length + t.loose.segments.length > 0) flags.push({ pic: 'noLink', text: 'No link to CO', tone: 'bad', detail: 'Part of the plan has no cable back to the CO, so it would stay dark' });
  if (t.full) flags.push({ pic: 'dots', text: 'CO is full', tone: 'bad', detail: 'The CO cannot hold line cards for this many cabinets' });
  const dark = t.dark.reduce((n, id) => n + unitsOn(state, id), 0);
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

function readPlans(): Stored[] {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]');
    const ids = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 0);
    return Array.isArray(found) ? (found as Stored[]).filter((p) => typeof p === 'object' && p !== null && ids(p.aerial) && ids(p.underground) && ids(p.cabinets) && Number.isInteger(p.built) && typeof p.day === 'number') : [];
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
