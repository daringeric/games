// Juno's card: one idea at a time (ideas.ts), drawn on the map as they talk:
// purple where cable goes overhead, teal where it goes underground, the
// cabinet where it stands. The card has the cost per home, the streets in
// building order, what it takes, and two buttons: the next idea, or build
// this one. Hovering or tapping a street on the card shows that street. The
// "Spend up to" slider says how much of the cash they may plan with: the plan
// grows and shrinks with it, on the card and on the map. Under it, every area
// being built with how much of it is done now and after the plan; a tap on one
// plans for that area alone. "Plan", or picking a drawing tool, takes every
// idea to the planning table (planner.ts), to change by hand.

import type { OverlaySpec } from '../render/overlay';
import { cornerName } from '../sim/streets';
import type { NodeId, SegmentId } from '../sim/types';
import { book } from './book';
import { METHOD_PIC } from './cardGlance';
import { faceEl } from './cast';
import { el, icon } from './dom';
import { formatFeet, formatMoney, formatNumber } from './format';
import { capEl, cashMeterEl, costMeterEl, factEl, flagEl, pic } from './glance';
import type { Flag } from './glance';
import { ICONS } from './icons';
import { buildIdeas, cashToKeep, ideaBudget, percentOf, trackAreas } from './ideas';
import type { AreaProgress, Idea, IdeaArea, IdeaStep, TrackedArea } from './ideas';
import type { Toasts } from './overlays';
import { screenH, screenW } from './screen';
import type { GameSession } from './session';
import { SpendSlider } from './spendSlider';
import type { ToolId } from './tools';
import { trackSwitchEl } from './trackSwitch';

/** Streets listed before "+N more": fewer on a phone, where the map above needs the room, and on a low window. */
const stepsShown = () => (screenW() <= 880 || screenH() <= 860 ? 3 : 5);
/** Areas listed before "+N areas", those of the plan first. */
const areasShown = () => (screenW() <= 880 || screenH() <= 860 ? 3 : 4);

/** While the slider moves, a new plan at most this often. */
const RETHINK_MS = 140;

export interface IdeasPanelDeps {
  /** Draw this on the map (null: nothing). */
  show(overlay: OverlaySpec | null): void;
  /** Bring these streets into view. */
  frame(segments: readonly SegmentId[]): void;
  /** Put the map in the hands of the inspect tool, so the plan shows. */
  onOpen(): void;
  /** Put these plans on the planning table, `at` in front, to change by hand (with `tool` in hand). */
  edit(ideas: readonly Idea[], at: number, tool?: ToolId): void;
}

export class IdeasPanel {
  readonly root: HTMLElement;
  private readonly head = el('header', { class: 'ideas-head' });
  /** Juno's switch between auto and hands-on. */
  private readonly track = el('div', { class: 'ideas-track' });
  private readonly plan = el('div', { class: 'ideas-plan' });
  private readonly spend = new SpendSlider({ key: 'lst:juno-share', id: 'ideas', onMove: (settled) => this.spendUpTo(settled) });
  private budget = 0;
  private rethink = 0;
  private ideas: Idea[] = [];
  private at = 0;
  private allSteps = false;
  private allAreas = false;
  private tracked: TrackedArea[] = [];
  /** The areas in the order last listed, for when one is picked. */
  private order: NodeId[] = [];
  /** The area the plan is for, once one is picked; null: wherever is best. */
  private only: NodeId | null = null;
  /** What the ideas were worked out for: the network, and the cash when it changes what is affordable. */
  private key = '';

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly deps: IdeasPanelDeps,
  ) {
    this.root = el('aside', { class: 'ideas-card pill-card', attrs: { 'aria-label': 'Where to build next', 'data-testid': 'ideas-card', hidden: '' } }, [
      el('div', { class: 'ideas-body' }, [this.head, this.track, this.spend.root, this.plan]),
      el('button', { class: 'btn ideas-close', html: ICONS.close, attrs: { type: 'button', 'aria-label': 'Close' }, on: { click: () => this.close() } }),
    ]);
    // Unfolding the screen turns an open card into a page.
    book.watch(() => {
      if (this.isOpen && book.page === null) this.turn();
    });
  }

  private turn(): void {
    book.turnTo('plan', () => this.close());
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** The share of the cash Juno may plan with. */
  get share(): number {
    return this.spend.share;
  }

  /** Draw on the plan shown, with `tool`; false when there is none. */
  sketch(tool: ToolId): boolean {
    if (!this.isOpen || !this.ideas[this.at]) return false;
    this.deps.edit(this.ideas, this.at, tool);
    return true;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    this.deps.onOpen();
    this.root.hidden = false;
    this.turn();
    this.at = 0;
    this.only = null;
    this.allAreas = this.allSteps = false;
    this.think();
    this.draw(true);
  }

  close(): boolean {
    if (this.root.hidden) return false;
    this.root.hidden = true;
    book.leave('plan');
    this.deps.show(null);
    return true;
  }

  /** While open: rethink once the network, or what the cash covers, has changed. */
  update(): void {
    if (this.root.hidden) return;
    if (this.keyNow() === this.key) return;
    this.thinkAgain(false);
  }

  /** Plan for one area alone, or (null) for wherever is best. */
  private focus(node: NodeId | null): void {
    this.only = node;
    this.at = 0;
    this.allSteps = false;
    this.think();
    this.draw(true);
  }

  /** Plan again, staying on the same place where it is still an idea. */
  private thinkAgain(frame: boolean, quick = false): void {
    const before = this.ideas[this.at];
    const streets = new Set(before?.lit);
    this.think(quick);
    const same = this.ideas.findIndex((i) => i.node === before?.node);
    const shared = this.ideas.map((i) => i.lit.filter((id) => streets.has(id)).length);
    this.at = same >= 0 ? same : Math.max(0, shared.indexOf(Math.max(...shared)));
    this.draw(frame);
  }

  /** The slider moved (`settled`: let go, so the map may move to the new plan). */
  private spendUpTo(settled: boolean): void {
    this.budget = ideaBudget(this.session.state.finance.cash, this.spend.share);
    this.spend.draw(this.budget);
    if (settled) {
      window.clearTimeout(this.rethink);
      this.rethink = 0;
      this.allSteps = false;
      this.thinkAgain(true);
    } else if (this.rethink === 0) {
      this.rethink = window.setTimeout(() => {
        this.rethink = 0;
        if (this.isOpen) this.thinkAgain(false, true);
      }, RETHINK_MS);
    }
  }

  private keyNow(): string {
    const { state } = this.session;
    const month = Math.floor(state.day / 30);
    // Which of the ideas on the table the cash covers, and roughly how much there is.
    return `${state.seed}|${state.town}|${state.network.version}|${month}|${this.ideas.map((i) => Number(i.cost <= state.finance.cash)).join('')}|${Math.round(state.finance.cash / 25_000)}`;
  }

  /** `quick`: while the slider moves, only the first idea (the others follow when it is let go). */
  private think(quick = false): void {
    const { state } = this.session;
    this.budget = ideaBudget(state.finance.cash, this.spend.share);
    this.tracked = trackAreas(state);
    this.ideas = buildIdeas(state, { budget: this.budget, at: this.only ?? undefined, ...(quick && this.at === 0 ? { count: 1 } : {}) });
    this.key = this.keyNow();
  }

  private drawTrack(): void {
    this.track.replaceChildren(
      trackSwitchEl(this.session.state, 'engineer', (track) => {
        this.session.dispatch({ type: 'setTrack', who: 'engineer', track });
        this.drawTrack();
        this.track.querySelector<HTMLElement>(`[data-track="${track}"]`)?.focus({ preventScroll: true });
      }),
    );
  }

  private draw(frame: boolean): void {
    this.drawTrack();
    const idea = this.ideas[this.at];
    // With too little cash for any good build there is nothing to scale: the card says how much is missing.
    this.spend.root.hidden = !this.ideas.some((i) => i.cashAfter >= 0);
    this.spend.draw(this.budget);
    if (!idea) {
      this.head.replaceChildren(faceEl('engineer', this.only === null ? 'thinking' : 'delighted', 'face-big'), el('p', { class: 'ideas-say', text: this.only === null ? 'Out of bright spots here.' : 'This neighborhood is lit!' }));
      this.plan.replaceChildren(...this.areasEl(null));
      this.deps.show(null);
      return;
    }
    const good = idea.band === 'green';
    const { needs } = idea;
    const keep = cashToKeep(this.session.state, idea);
    const tight = idea.ok && idea.cashAfter < keep;
    const notes: Flag[] = [
      ...idea.problems,
      ...(tight ? [{ pic: 'warn', text: `Too tight: keep ${formatMoney(roundUp(keep))}`, tone: 'bad', detail: `You need about ${formatMoney(roundUp(keep))} left to hook up homes and pay the bills until these customers pay for it` } as const] : []),
      ...(idea.spare ? [SPARE[idea.spare]] : []),
    ];
    this.head.replaceChildren(faceEl('engineer', tight ? 'worried' : !idea.ok || idea.over > 0 ? 'thinking' : good ? 'delighted' : 'explaining', 'face-big'), el('p', { class: 'ideas-say', text: say(idea, this.only !== null) }));
    this.plan.replaceChildren(
      ...(notes.length > 0 ? [el('ul', { class: 'flags' }, notes.map(flagEl))] : []),
      el('div', { class: 'facts ideas-gain' }, [
        factEl({ pic: 'coin', value: formatMoney(idea.cost), cap: 'total cost', label: 'to build it all' }),
        factEl({ pic: 'house', value: `+${formatNumber(idea.homes)}`, cap: 'homes passed', label: 'homes passed' }),
        factEl({ pic: 'join', value: `~${formatNumber(idea.customers)}`, cap: 'customers', label: 'customers in time' }),
      ]),
      ...this.areasEl(idea),
      costMeterEl(idea.cpp, idea.band),
      cashMeterEl(this.session.state.finance.cash, idea.cashAfter),
      ...this.stepsEl(idea),
      el('div', { class: 'facts ideas-needs', attrs: { 'aria-label': 'What it takes' } }, [
        idea.cabinets.length > 0 ? factEl({ pic: 'cabinet', value: String(idea.cabinets.length), cap: idea.cabinets.length === 1 ? 'cabinet' : 'cabinets', label: idea.cabinets.length === 1 ? 'cabinet' : 'cabinets' }) : null,
        needs.aerialFt > 0 ? factEl({ pic: 'air', value: formatFeet(needs.aerialFt), cap: 'aerial cable', label: 'of aerial cable' }) : null,
        needs.poles > 0 ? factEl({ pic: 'pole', value: formatNumber(needs.poles), cap: 'poles to rent', label: 'poles to rent' }) : null,
        needs.undergroundFt > 0 ? factEl({ pic: 'ground', value: formatFeet(needs.undergroundFt), cap: 'underground cable', label: 'of underground cable' }) : null,
        factEl({ pic: 'calendar', value: `≤${formatNumber(needs.days)}`, cap: 'days to build', label: 'days at most, permits included' }),
      ]),
      el('div', { class: 'ideas-actions' }, [
        this.ideas.length > 1
          ? el('button', { class: 'btn ideas-next', attrs: { type: 'button', 'data-testid': 'ideas-next', 'aria-label': `Next idea (${this.at + 1} of ${this.ideas.length})` }, on: { click: () => this.next() } }, [
              el('span', { class: 'ideas-dots', attrs: { 'aria-hidden': 'true' } }, this.ideas.map((_, i) => el('i', { class: i === this.at ? 'on' : '' }))),
              'Next',
            ])
          : null,
        el('button', { class: 'btn ideas-edit', attrs: { type: 'button', 'data-testid': 'ideas-edit', 'aria-label': 'Change this plan by hand' }, on: { click: () => this.deps.edit(this.ideas, this.at) } }, [icon(ICONS.plan), 'Plan']),
        el('button', { class: 'btn btn-primary ideas-build', attrs: { type: 'button', 'data-testid': 'ideas-build', ...(idea.ok ? {} : { disabled: '' }) }, on: { click: () => this.build(idea) } }, [icon(ICONS.crew), 'Build this']),
      ]),
    );
    this.deps.show(overlayOf(idea));
    if (frame) this.deps.frame([...idea.aerial, ...idea.underground, ...idea.lit]);
  }

  /** Every area in the plan, then the others being built: done, being built, and what the plan adds. */
  private areasEl(idea: Idea | null): HTMLElement[] {
    const { state } = this.session;
    const inPlan = new Set(idea?.areas.map((a) => a.node));
    const open = this.tracked.filter((t) => t.finish !== null && !inPlan.has(t.node));
    const done = this.tracked.filter((t) => t.finish === null && !inPlan.has(t.node)).length;
    const rows = [
      ...(idea?.areas ?? []).map((area) => this.areaEl(cornerName(state.city, area.node), area.node, area.now, area)),
      ...open.map((t) => this.areaEl(cornerName(state.city, t.node), t.node, t.now, t.finish!)),
    ];
    // A picked area stays where it was in the list.
    const nodes = [...inPlan, ...open.map((t) => t.node)];
    if (this.only === null) this.order = nodes;
    else {
      const place = (i: number) => (this.order.indexOf(nodes[i]!) + this.order.length + 1) % (this.order.length + 1);
      const sorted = rows.map((row, i) => ({ row, at: place(i) })).sort((a, b) => a.at - b.at);
      rows.splice(0, rows.length, ...sorted.map((x) => x.row));
    }
    if (rows.length === 0 && done === 0) return [];
    // Never the last of several hidden behind a button of its own size.
    const cut = this.allAreas || rows.length <= areasShown() + 1 ? rows.length : areasShown();
    return [
      el('section', { class: 'ideas-areas', attrs: { 'aria-label': 'Areas' } }, [
        el('header', {}, [
          el('h3', { text: 'Areas' }),
          this.only === null
            ? rows.length > 1
              ? el('small', { class: 'cap', text: 'pick one to plan it alone' })
              : null
            : el('button', { class: 'btn ideas-everywhere', text: 'All areas', attrs: { type: 'button', 'data-testid': 'ideas-everywhere' }, on: { click: () => this.focus(null) } }),
        ]),
        ...rows.slice(0, cut),
        rows.length > cut
          ? el('button', {
              class: 'ideas-more',
              text: `+${rows.length - cut} areas`,
              attrs: { type: 'button' },
              on: {
                click: () => {
                  this.allAreas = true;
                  this.draw(false);
                },
              },
            })
          : null,
        done > 0 ? el('p', { class: 'ideas-done' }, [pic('check'), `${done} ${done === 1 ? 'area' : 'areas'} complete`]) : null,
      ]),
    ];
  }

  private areaEl(name: string, node: NodeId, now: AreaProgress, plan: IdeaArea | { cost: number }): HTMLElement {
    const after = 'after' in plan ? plan.after : now;
    const share = (homes: number, of: AreaProgress) => `${Math.min(100, (homes / Math.max(1, of.homes)) * 100).toFixed(1)}%`;
    const [from, to] = [percentOf(now.lit, now.homes), percentOf(after.ordered, after.homes)];
    const cost = 'after' in plan ? plan.core + plan.streets : plan.cost;
    const what = 'after' in plan ? (plan.fresh ? `new: core ${formatMoney(plan.core)}, streets ${formatMoney(plan.streets)}` : `${formatMoney(cost)} of streets`) : `${formatMoney(cost)} to finish`;
    const building = now.ordered > now.lit ? 'being built' : '';
    const label = `${name}: ${from}% complete${building ? `, ${percentOf(now.ordered, now.homes)}% once built` : ''}${'after' in plan ? `, ${to}% with this plan` : ''}. ${what}`;
    return el(
      'button',
      {
        class: `ideas-area${'after' in plan ? ' is-planned' : ''}`,
        attrs: { type: 'button', 'aria-label': label, 'aria-pressed': String(this.only === node), title: label, 'data-testid': 'ideas-area' },
        on: { click: () => this.focus(this.only === node ? null : node) },
      },
      [
        el('span', { class: 'ideas-area-name', text: name }),
        el('b', { class: 'num ideas-area-share', text: from === to ? `${from}%` : `${from}% → ${to}%` }),
        el('span', { class: 'ideas-area-bar', attrs: { 'aria-hidden': 'true' } }, [
          el('i', { class: 'is-plan', attrs: { style: `width:${share(after.ordered, after)}` } }),
          el('i', { class: 'is-building', attrs: { style: `width:${share(now.ordered, now)}` } }),
          el('i', { class: 'is-lit', attrs: { style: `width:${share(now.lit, now)}` } }),
        ]),
        capEl([what, building].filter(Boolean).join(', ')),
      ],
    );
  }

  /** The work in order: the core, then the streets. */
  private stepsEl(idea: Idea): HTMLElement[] {
    const most = this.allSteps ? Number.POSITIVE_INFINITY : stepsShown();
    const [core, streets] = [idea.steps.filter((s) => s.core), idea.steps.filter((s) => !s.core)];
    const shown = [core.slice(0, most), streets.slice(0, most)] as const;
    const more = idea.steps.length - shown[0].length - shown[1].length;
    const first = [
      idea.cards > 0 ? `${idea.cards} line ${idea.cards === 1 ? 'card' : 'cards'}` : '',
      idea.cabinets.length === 1 ? 'cabinet' : `${idea.cabinets.length} cabinets`,
      core.length > 0 ? 'cable to the CO' : '',
    ].filter(Boolean);
    const heading = (n: string, text: string, cost: number, cap: string) =>
      el('header', { class: 'ideas-part' }, [el('span', { class: 'num ideas-part-n', text: n, attrs: { 'aria-hidden': 'true' } }), el('span', { class: 'stack' }, [el('b', { text }), ' ', capEl(cap)]), el('b', { class: 'num', text: formatMoney(cost) })]);
    const list = (steps: readonly IdeaStep[], name: string) => (steps.length > 0 ? [el('ol', { class: 'ideas-steps', attrs: { 'aria-label': name } }, steps.map((s) => this.stepEl(s, idea)))] : []);
    const hasCore = idea.core > 0;
    return [
      ...(hasCore ? [heading('1', 'First, the core', idea.core, first.join(' + ')), ...list(shown[0], 'The core')] : []),
      ...(streets.length > 0 ? [heading(hasCore ? '2' : '1', hasCore ? 'Then the streets' : 'More streets', idea.cost - idea.core, 'cheapest homes first'), ...list(shown[1], 'Streets')] : []),
      ...(more > 0 || (this.allSteps && idea.steps.length > stepsShown())
        ? [
            el('button', {
              class: 'ideas-more',
              text: this.allSteps ? 'Fewer' : `+${more} streets`,
              attrs: { type: 'button' },
              on: {
                click: () => {
                  this.allSteps = !this.allSteps;
                  this.draw(false);
                },
              },
            }),
          ]
        : []),
    ];
  }

  private stepEl(step: IdeaStep, idea: Idea): HTMLElement {
    const how = step.method;
    const point = (on: boolean) => this.deps.show(on ? { ...overlayOf(idea), ...highlight(step) } : overlayOf(idea));
    return el('li', {}, [
      el(
        'button',
        {
          class: `ideas-step is-${step.method}`,
          attrs: { type: 'button', 'aria-label': `${step.street}, ${how}, ${formatFeet(step.feet)}` },
          on: { mouseenter: () => point(true), mouseleave: () => point(false), focus: () => point(true), blur: () => point(false), click: () => this.deps.frame(step.segments) },
        },
        [
          pic(METHOD_PIC[step.method]),
          el('span', { class: 'ideas-street' }, [el('span', { text: step.street }), capEl([how, step.rock ? 'rock' : '', step.storms ? 'storms hit here' : ''].filter(Boolean).join(', '))]),
          step.rock ? pic('rock', 'pic-small') : null,
          step.storms ? pic('storm', 'pic-small') : null,
          el('b', { class: 'num', text: formatFeet(step.feet) }),
        ],
      ),
    ]);
  }

  private next(): void {
    this.at = (this.at + 1) % Math.max(1, this.ideas.length);
    this.allSteps = false;
    this.draw(true);
  }

  private build(idea: Idea): void {
    let spent = 0;
    for (const command of idea.commands) {
      const result = this.session.dispatch(command);
      if (!result.ok) {
        this.toasts.show(result.reason, false, 'order');
        this.update();
        return;
      }
      spent += result.cost;
    }
    this.toasts.show(`Blueprints locked! Ordered ${formatNumber(idea.homes)} homes for ${formatMoney(spent)}. Gus’s crew is up.`, true, 'order', { who: 'engineer', mood: 'delighted', pic: 'cone', text: `Plan’s rolling: ${formatMoney(spent)}` });
    this.close();
  }
}

/** A guess is given in round thousands. */
const roundUp = (dollars: number) => Math.ceil(dollars / 1_000) * 1_000;

/** Why the plan stops short of what it may spend. */
const SPARE: Record<NonNullable<Idea['spare']>, Flag> = {
  places: { pic: 'house', text: 'No more good spots nearby', tone: 'plain' },
  ports: { pic: 'dots', text: 'CO is full: no room for more', tone: 'warn' },
};

/** At most a handful of words: the picture on the map says the rest. */
function say(idea: Idea, alone: boolean): string {
  if (idea.over > 0) return alone ? 'The least we can build here.' : 'The smallest good build.';
  if (alone && idea.ok) return idea.areas[0]!.after.ordered >= idea.areas[0]!.after.homes ? 'This finishes the area!' : 'Next for this area!';
  if (idea.ok && idea.areas.length > 1) return `Build these ${idea.areas.length} areas!`;
  if (idea.kind === 'streets') return idea.ok ? 'Light work: finish these!' : 'These streets, once we can.';
  if (!idea.ok) return 'Penciled in. Save up!';
  return idea.band === 'green' ? 'Bright idea: build here!' : 'A grounded backup plan.';
}

function overlayOf(idea: Idea): OverlaySpec {
  return {
    build: { aerial: idea.aerial, underground: idea.underground, cabinets: idea.cabinets, ok: true },
    ...(idea.cabinets.length === 0 ? { ring: { node: idea.node, tone: 'cabinet' as const } } : {}),
  };
}

function highlight(step: IdeaStep): Pick<OverlaySpec, 'reach'> {
  return { reach: step.segments.map((id) => ({ id, t: 0, lit: true, elsewhere: false })) };
}
