// Juno's card: one idea at a time (ideas.ts), drawn on the map as they talk:
// purple where cable goes overhead, teal where it goes underground, the
// cabinet where it stands. The card has the cost per home, the streets in
// building order, what it takes, and two buttons: the next idea, or build
// this one. Hovering or tapping a street on the card shows that street.

import type { OverlaySpec } from '../render/overlay';
import type { SegmentId } from '../sim/types';
import { METHOD_PIC } from './cardGlance';
import { faceEl } from './cast';
import { el, icon } from './dom';
import { formatFeet, formatMoney, formatNumber } from './format';
import { capEl, cashMeterEl, costMeterEl, factEl, flagEl, pic } from './glance';
import { ICONS } from './icons';
import { buildIdeas } from './ideas';
import type { Idea, IdeaStep } from './ideas';
import type { Toasts } from './overlays';
import type { GameSession } from './session';

/** Streets listed before "+N more": fewer on a phone, where the map above needs the room. */
const stepsShown = () => (window.innerWidth <= 880 ? 3 : 5);

export interface IdeasPanelDeps {
  /** Draw this on the map (null: nothing). */
  show(overlay: OverlaySpec | null): void;
  /** Bring these streets into view. */
  frame(segments: readonly SegmentId[]): void;
  /** Put the map in the hands of the inspect tool, so the plan shows. */
  onOpen(): void;
}

export class IdeasPanel {
  readonly root: HTMLElement;
  private readonly body = el('div', { class: 'ideas-body' });
  private ideas: Idea[] = [];
  private at = 0;
  private allSteps = false;
  /** What the ideas were worked out for: the network, and the cash when it changes what is affordable. */
  private key = '';

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly deps: IdeasPanelDeps,
  ) {
    this.root = el('aside', { class: 'ideas-card pill-card', attrs: { 'aria-label': 'Where to build next', 'data-testid': 'ideas-card', hidden: '' } }, [
      this.body,
      el('button', { class: 'btn ideas-close', html: ICONS.close, attrs: { type: 'button', 'aria-label': 'Close' }, on: { click: () => this.close() } }),
    ]);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(): void {
    this.deps.onOpen();
    this.root.hidden = false;
    this.at = 0;
    this.think();
    this.draw(true);
  }

  close(): boolean {
    if (this.root.hidden) return false;
    this.root.hidden = true;
    this.deps.show(null);
    return true;
  }

  /** While open: rethink once the network, or what the cash covers, has changed. */
  update(): void {
    if (this.root.hidden) return;
    if (this.keyNow() === this.key) return;
    const node = this.ideas[this.at]?.node;
    this.think();
    const same = this.ideas.findIndex((i) => i.node === node);
    this.at = Math.max(0, same);
    this.draw(false);
  }

  private keyNow(): string {
    const { state } = this.session;
    const month = Math.floor(state.day / 30);
    // Which of the ideas on the table the cash covers, and roughly how much there is.
    return `${state.seed}|${state.network.version}|${month}|${this.ideas.map((i) => Number(i.cost <= state.finance.cash)).join('')}|${Math.round(state.finance.cash / 25_000)}`;
  }

  private think(): void {
    this.ideas = buildIdeas(this.session.state);
    this.key = this.keyNow();
  }

  private draw(frame: boolean): void {
    const idea = this.ideas[this.at];
    if (!idea) {
      this.body.replaceChildren(el('header', { class: 'ideas-head' }, [faceEl('engineer', 'thinking', 'face-big'), el('p', { class: 'ideas-say', text: 'Nothing good left nearby.' })]));
      this.deps.show(null);
      return;
    }
    const good = idea.band === 'green';
    const steps = this.allSteps ? idea.steps : idea.steps.slice(0, stepsShown());
    const more = idea.steps.length - steps.length;
    const { needs } = idea;
    this.body.replaceChildren(
      el('header', { class: 'ideas-head' }, [
        faceEl('engineer', !idea.ok ? 'thinking' : good ? 'delighted' : 'explaining', 'face-big'),
        el('div', {}, [
          el('p', { class: 'ideas-say', text: say(idea) }),
        ]),
      ]),
      el('div', { class: 'facts ideas-gain' }, [
        factEl({ pic: 'house', value: `+${formatNumber(idea.homes)}`, cap: 'homes passed', label: 'homes passed' }),
        factEl({ pic: 'join', value: `~${formatNumber(idea.customers)}`, cap: 'customers in time', label: 'customers in time' }),
      ]),
      costMeterEl(idea.cpp, idea.band),
      cashMeterEl(this.session.state.finance.cash, idea.cashAfter),
      el('ol', { class: 'ideas-steps', attrs: { 'aria-label': 'Streets to build' } }, [
        ...steps.map((s) => this.stepEl(s, idea)),
        ...(more > 0 || this.allSteps
          ? [
              el('li', {}, [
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
              ]),
            ]
          : []),
      ]),
      el('div', { class: 'facts ideas-needs', attrs: { 'aria-label': 'What it takes' } }, [
        factEl({ pic: 'coin', value: formatMoney(idea.cost), cap: 'total cost', label: 'to build it all' }),
        idea.kind === 'cabinet' ? factEl({ pic: 'cabinet', value: '1', cap: 'cabinet', label: 'cabinet' }) : null,
        needs.aerialFt > 0 ? factEl({ pic: 'air', value: formatFeet(needs.aerialFt), cap: 'aerial cable', label: 'of aerial cable' }) : null,
        needs.poles > 0 ? factEl({ pic: 'pole', value: formatNumber(needs.poles), cap: 'poles to rent', label: 'poles to rent' }) : null,
        needs.undergroundFt > 0 ? factEl({ pic: 'ground', value: formatFeet(needs.undergroundFt), cap: 'underground cable', label: 'of underground cable' }) : null,
        factEl({ pic: 'calendar', value: `≤${formatNumber(needs.days)}`, cap: 'days to build', label: 'days at most, permits included' }),
      ]),
      ...(idea.problems.length > 0 ? [el('ul', { class: 'flags' }, idea.problems.map(flagEl))] : []),
      el('div', { class: 'ideas-actions' }, [
        this.ideas.length > 1
          ? el('button', { class: 'btn ideas-next', attrs: { type: 'button', 'data-testid': 'ideas-next', 'aria-label': `Next idea (${this.at + 1} of ${this.ideas.length})` }, on: { click: () => this.next() } }, [
              el('span', { class: 'ideas-dots', attrs: { 'aria-hidden': 'true' } }, this.ideas.map((_, i) => el('i', { class: i === this.at ? 'on' : '' }))),
              'Next',
            ])
          : null,
        el('button', { class: 'btn btn-primary ideas-build', attrs: { type: 'button', 'data-testid': 'ideas-build', ...(idea.ok ? {} : { disabled: '' }) }, on: { click: () => this.build(idea) } }, [icon(ICONS.crew), 'Build this']),
      ]),
    );
    this.deps.show(overlayOf(idea));
    if (frame) this.deps.frame([...idea.aerial, ...idea.underground, ...idea.lit]);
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
    this.toasts.show(`Ordered: ${formatNumber(idea.homes)} homes for ${formatMoney(spent)}`, true, 'order', { who: 'engineer', mood: 'delighted', pic: 'cone', text: `Ordered: ${formatMoney(spent)}` });
    this.close();
  }
}

/** At most a handful of words: the picture on the map says the rest. */
function say(idea: Idea): string {
  if (idea.kind === 'streets') return idea.ok ? 'Fill in these streets!' : 'These streets, once we can.';
  if (!idea.ok) return 'Save up for this one.';
  return idea.band === 'green' ? 'Build here next!' : 'This could work.';
}

function overlayOf(idea: Idea): OverlaySpec {
  return {
    build: { aerial: idea.aerial, underground: idea.underground, ok: true },
    ...(idea.kind === 'cabinet' ? { cabinet: { node: idea.node, ok: true } } : { ring: { node: idea.node, tone: 'cabinet' as const } }),
  };
}

function highlight(step: IdeaStep): Pick<OverlaySpec, 'reach'> {
  return { reach: step.segments.map((id) => ({ id, t: 0, lit: true, elsewhere: false })) };
}
