// The Construction window: what the crews are on, what broke over the last
// year, and what to do about it. Gus plans which overhead streets to bury for
// the money the player sets, each street because it costs more to keep fixing
// than to bury once, and one button orders the lot as a single job. Under it,
// every neighborhood with how often it goes down; one tap plans for that one
// alone. A plan of the town shows cable on poles, buried cable and the streets
// in the plan.
//
// Opened from the top bar or from Gus. The clock runs behind it: rows are
// updated in place, so a click or a scroll is never lost. Checking every
// street takes a while in a big town (reliability.ts), so it is spread over
// frames; until it is done the rest of the window is there.

import { formatMonth } from '../sim/calendar';
import { areaReliability, buryPlan, knownReliability, reliabilitySteps, townReliability } from '../sim/reliability';
import type { BuryPlan, Reliability, ReliabilityFigures } from '../sim/reliability';
import type { CabinetId, City, GameState, SegmentId } from '../sim/types';
import { CAST, faceEl } from './cast';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { areaRows, breakRows, cheapestBury, constructionSays, daysOut, jobRows, keepCash, payback, planEffect, planStreets, repairMonths, roughMoney } from './construction';
import type { AreaRow, JobRow, MonthBar } from './construction';
import './construction.css';
import { el, setText } from './dom';
import { formatMoney, formatNumber, plural } from './format';
import { capEl, cashMeterEl, factEl, flagEl, pic } from './glance';
import { annotateTerms, closeTermPopover } from './glossary';
import { ideaBudget } from './ideas';
import type { WorkRef } from './jobWatch';
import { ignoreOpeningTap } from './mapPanel';
import { cabinetLetter } from './office';
import type { Toasts } from './overlays';
import type { GameSession } from './session';
import { SpendSlider } from './spendSlider';
import { refusalNews } from './tapFlag';
import { streetsPath, svg, titleIn, townViewBox } from './townMap';

/** Time a frame may spend checking streets, ms. */
const CHECK_MS = 6;
/** Rows before "Show all". */
const JOBS_SHOWN = 4;
const BREAKS_SHOWN = 3;
const STREETS_SHOWN = 4;

export interface ConstructionLinks {
  /** Close the window and go to a job, or to a street. */
  watch(part: WorkRef): void;
  street(segment: SegmentId): void;
}

/** A row that is updated in place. */
interface RowDom<T> {
  root: HTMLElement;
  update(row: T): void;
}

interface Dom {
  face: HTMLElement;
  says: HTMLElement;
  top: HTMLElement;
  jobsHead: HTMLElement;
  noJobs: HTMLElement;
  jobs: HTMLElement;
  moreJobs: HTMLButtonElement;
  facts: HTMLElement;
  bars: HTMLElement;
  breaks: HTMLElement;
  bury: HTMLElement;
  where: HTMLElement;
  slider: SpendSlider;
  plan: HTMLElement;
  order: HTMLButtonElement;
  streets: HTMLElement;
  map: RiskMap;
  areas: HTMLElement;
  areasBox: HTMLElement;
}

export class ConstructionPanel {
  private sheet: Sheet | null = null;
  private dom: Dom | null = null;
  private risk: Reliability | null = null;
  private steps: Generator<undefined, Reliability> | null = null;
  private seen = { state: null as GameState | null, revision: -1 };
  private readonly drawn = new Map<HTMLElement, string>();
  private readonly rows = new Map<HTMLElement, Map<string, RowDom<never>>>();
  /** Plan for this neighborhood alone; null: the whole town. */
  private only: CabinetId | null = null;
  private allJobs = false;
  private allBreaks = false;
  private allStreets = false;
  /** The order the neighborhoods are listed in, so a row never moves under the pointer. */
  private order: CabinetId[] = [];

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly links: ConstructionLinks,
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  open(): void {
    if (!this.isOpen) this.build();
  }

  /** Every frame, from main.ts: checks streets a few at a time, and follows the game. */
  update(session: GameSession): void {
    if (!this.isOpen || !this.dom) return;
    const checked = this.check();
    if (!checked && session.state === this.seen.state && session.revision === this.seen.revision) return;
    this.refresh();
  }

  /** Work on the street check for a moment; true when there is a new answer. */
  private check(): boolean {
    const { state } = this.session;
    const known = knownReliability(state);
    if (known) {
      this.steps = null;
      if (known === this.risk) return false;
      this.risk = known;
      return true;
    }
    // Another game or town: the old answer is about other streets.
    if (this.risk && state !== this.seen.state) this.risk = null;
    this.steps ??= reliabilitySteps(state);
    const until = performance.now() + CHECK_MS;
    do {
      const step = this.steps.next();
      if (!step.done) continue;
      this.steps = null;
      this.risk = step.value;
      return true;
    } while (performance.now() < until);
    return false;
  }

  private build(): void {
    const sheet = openSheet({
      title: titleIn(this.session.state, 'Construction'),
      className: 'works',
      page: 'crews',
      onClose: () => {
        if (this.sheet !== sheet) return;
        closeTermPopover();
        this.sheet = null;
        this.dom = null;
        this.steps = null;
        this.drawn.clear();
        this.rows.clear();
      },
    });
    this.sheet = sheet;
    this.only = null;
    this.allJobs = this.allBreaks = this.allStreets = false;
    this.order = [];
    this.risk = knownReliability(this.session.state);
    sheet.dialog.dataset['testid'] = 'construction';
    ignoreOpeningTap(sheet.dialog)();

    const section = (name: string, cls: string, head: (Node | string)[], ...children: Node[]) => el('section', { class: `works-box ${cls}`, attrs: { 'aria-label': name } }, [el('h3', {}, head), ...children]);
    const face = el('span', { class: 'host-face' });
    const says = el('p', { class: 'host-says', attrs: { 'data-testid': 'works-says' } });
    const jobsHead = el('span');
    const noJobs = el('p', { class: 'works-words', text: 'No jobs right now. New cable and cabinets show up here while my crews build them, and so do repairs.' });
    const jobs = el('ul', { class: 'works-jobs', attrs: { 'data-testid': 'works-jobs' } });
    const moreJobs = el('button', { class: 'btn works-more', attrs: { type: 'button' }, on: { click: () => { this.allJobs = !this.allJobs; this.refresh(); } } });
    const facts = el('div', { class: 'facts works-facts', attrs: { 'data-testid': 'works-year' } });
    const bars = el('div', { class: 'works-bars' });
    const breaks = el('div', { class: 'works-breaks' });
    const slider = new SpendSlider({ key: 'lst:gus-share', id: 'works', onMove: () => { this.allStreets = false; this.refresh(); } });
    const plan = el('div', { class: 'works-plan', attrs: { 'data-testid': 'works-plan' } });
    const streets = el('div', { class: 'works-plan', attrs: { 'data-testid': 'works-streets' } });
    const order = el('button', { class: 'btn btn-primary works-order', attrs: { type: 'button', 'data-testid': 'works-order' }, on: { click: () => this.bury() } });
    const where = el('div', { class: 'works-where' });
    const map = new RiskMap((id) => this.focus(id));
    const bury = el('div', { class: 'works-bury-plan' }, [
      el('p', { class: 'works-words' }, annotateTerms('Storms break the cable on poles. Buried cable costs more to put in, but it hardly ever breaks, and poles cost rent.')),
      where,
      slider.root,
      plan,
      order,
      streets,
    ]);
    const areas = el('ul', { class: 'works-areas', attrs: { 'data-testid': 'works-areas' } });
    const areasBox = section('Neighborhoods', 'works-hoods', [pic('house'), 'How each neighborhood holds up'], el('p', { class: 'works-words', text: 'What to expect in an average year, from the storms this town gets and the cable each one hangs on. Calm years cost less, stormy ones far more.' }), areas);
    const top = el('div', { class: 'works-top' }, [
      section('Happening now', 'works-now', [pic('crew'), jobsHead], noJobs, jobs, moreJobs),
      section('The last twelve months', 'works-year', [pic('wrench'), 'Repairs, last 12 months'], el('div', { class: 'works-year-figures' }, [facts, bars]), breaks),
    ]);
    sheet.body.append(
      el('div', { class: 'host' }, [face, el('div', { class: 'host-bubble' }, [says, capEl(`${CAST.crew.name}, ${CAST.crew.job.toLowerCase()}`)])]),
      top,
      section('Worth burying', 'works-bury', [pic('digger'), 'Worth burying'], el('div', { class: 'works-split' }, [bury, map.root])),
      areasBox,
    );
    this.dom = { face, says, top, jobsHead, noJobs, jobs, moreJobs, facts, bars, breaks, bury, where, slider, plan, order, streets, map, areas, areasBox };
    this.refresh();
  }

  /** Replace what `node` holds only when `value`, all it is drawn from, changed. */
  private draw(node: HTMLElement, value: unknown, build: () => Node[]): void {
    const key = JSON.stringify(value);
    if (this.drawn.get(node) === key) return;
    this.drawn.set(node, key);
    node.replaceChildren(...build());
  }

  /** Keep `list` in step with `items`, one row each, reusing the rows already there. */
  private list<T>(list: HTMLElement, items: readonly T[], keyOf: (item: T) => string, make: (item: T) => RowDom<T>): void {
    const rows = (this.rows.get(list) ?? new Map<string, RowDom<never>>()) as unknown as Map<string, RowDom<T>>;
    this.rows.set(list, rows as unknown as Map<string, RowDom<never>>);
    const keys = new Set(items.map(keyOf));
    for (const [key, row] of rows) {
      if (keys.has(key)) continue;
      row.root.remove();
      rows.delete(key);
    }
    items.forEach((item, i) => {
      let row = rows.get(keyOf(item));
      if (!row) rows.set(keyOf(item), (row = make(item)));
      row.update(item);
      if (list.children[i] !== row.root) list.insertBefore(row.root, list.children[i] ?? null);
    });
  }

  private refresh(): void {
    const { dom, risk } = this;
    if (!dom) return;
    const { state } = this.session;
    this.seen = { state, revision: this.session.revision };
    const town = risk && townReliability(state, risk);
    const areas = risk ? areaRows(state, areaReliability(state, risk), risk) : [];
    if (!areas.some((a) => a.id === this.only)) this.only = null;
    const budget = ideaBudget(state.finance.cash, dom.slider.share);
    const plan = risk && buryPlan(state, risk, budget, this.only ?? undefined);

    const jobs = jobRows(state);
    const says = constructionSays(state, jobs, town, plan);
    this.draw(dom.face, says.mood, () => [faceEl('crew', says.mood, 'face-lg')]);
    setText(dom.says, says.text);
    this.drawJobs(dom, jobs);
    this.drawYear(dom, state, town);
    this.drawPlan(dom, state, risk, town, areas.find((a) => a.id === this.only) ?? null, plan, budget);
    this.drawAreas(dom, areas);
    dom.map.draw(state, this.order, areas, plan?.streets.map((s) => s.segment) ?? [], this.only);
  }

  private drawJobs(dom: Dom, jobs: readonly JobRow[]): void {
    setText(dom.jobsHead, jobs.length === 0 ? 'Happening now' : `Happening now: ${plural(jobs.length, 'job')}`);
    dom.top.classList.toggle('is-quiet', jobs.length === 0);
    dom.noJobs.hidden = jobs.length > 0;
    dom.jobs.hidden = jobs.length === 0;
    this.list(dom.jobs, this.allJobs ? jobs : jobs.slice(0, JOBS_SHOWN), (j) => j.key, () => this.jobDom());
    dom.moreJobs.hidden = jobs.length <= JOBS_SHOWN;
    setText(dom.moreJobs, this.allJobs ? 'Show fewer' : `Show all ${formatNumber(jobs.length)}`);
  }

  private jobDom(): RowDom<JobRow> {
    let row: JobRow | null = null;
    const picture = el('span', { class: 'works-job-pic' });
    const what = el('b');
    const where = el('span', { class: 'works-job-where' });
    const note = el('small', { class: 'works-job-note' });
    const when = el('span', { class: 'works-job-when num' });
    const fill = el('i');
    const show = el('button', {
      class: 'btn works-show',
      attrs: { type: 'button' },
      on: {
        click: () => {
          if (!row) return;
          const { show: to } = row;
          this.sheet?.aside();
          if ('part' in to) this.links.watch(to.part);
          else this.links.street(to.segment);
        },
      },
    }, [pic('pin'), 'Show']);
    const root = el('li', { class: 'works-job' }, [picture, el('span', { class: 'works-job-words' }, [what, where, note]), el('span', { class: 'works-job-far' }, [when, el('span', { class: 'works-job-bar', attrs: { 'aria-hidden': 'true' } }, [fill])]), show]);
    return {
      root,
      update: (next) => {
        if (next.pic !== row?.pic) picture.replaceChildren(pic(next.pic));
        row = next;
        setText(what, next.what);
        setText(where, next.where);
        setText(note, next.note);
        note.hidden = next.note === '';
        setText(when, next.when);
        root.className = `works-job tone-${next.tone}`;
        fill.style.width = `${Math.round((next.done ?? 0) * 100)}%`;
        show.setAttribute('aria-label', `Show ${next.where}`);
      },
    };
  }

  private drawYear(dom: Dom, state: GameState, town: ReliabilityFigures | null): void {
    const past = town ?? { fixes: 0, repairs: 0, daysOut: null };
    this.draw(dom.facts, [past.fixes, past.repairs, past.daysOut, town === null], () => [
      factEl({ pic: 'coin', value: formatMoney(past.repairs), cap: 'spent on repairs', label: 'spent on repairs over the last 12 months' }),
      factEl({ pic: 'wrench', value: formatNumber(past.fixes), cap: past.fixes === 1 ? 'time cable broke' : 'times cable broke', label: 'breaks repaired over the last 12 months' }),
      past.daysOut === null ? null : factEl({ pic: 'noLink', value: daysOut(past.daysOut), cap: 'offline, per customer', label: 'without internet for the average customer over the last 12 months', ...(past.daysOut >= 1 ? { tone: 'warn' as const } : {}) }),
    ].filter((n) => n !== null));
    const bars = repairMonths(state);
    dom.bars.hidden = past.repairs === 0;
    this.draw(dom.bars, bars, () => [barsEl(bars)]);
    const breaks = breakRows(state);
    const shown = this.allBreaks ? breaks : breaks.slice(0, BREAKS_SHOWN);
    this.draw(dom.breaks, [shown, breaks.length], () => [
      breaks.length === 0
        ? el('p', { class: 'works-words', text: 'Nothing has broken in the last two years.' })
        : el('ul', {}, shown.map((b) => el('li', {}, [pic(b.pic), el('span', { class: 'works-break-words' }, [el('b', { text: b.where }), el('small', { text: `${b.word}, ${b.when}` })]), el('span', { class: 'num', text: formatMoney(b.cost) })]))),
      ...(breaks.length > BREAKS_SHOWN ? [el('button', { class: 'btn works-more', text: this.allBreaks ? 'Show fewer' : `Show all ${formatNumber(breaks.length)}`, attrs: { type: 'button' }, on: { click: () => { this.allBreaks = !this.allBreaks; this.refresh(); } } })] : []),
    ]);
  }

  private drawPlan(dom: Dom, state: GameState, risk: Reliability | null, town: ReliabilityFigures | null, picked: AreaRow | null, plan: BuryPlan | null, budget: number): void {
    const area = picked?.id;
    const cheapest = risk && !plan ? cheapestBury(state, risk, area) : null;
    const worth = plan !== null || cheapest !== null;
    dom.slider.root.hidden = !worth;
    dom.slider.draw(budget);
    const name = picked?.name ?? null;
    dom.where.hidden = name === null;
    this.draw(dom.where, name, () => (name === null ? [] : [pic('pin'), el('span', {}, ['Only around ', el('b', { text: name })]), el('button', { class: 'btn works-whole', text: 'Whole town', attrs: { type: 'button' }, on: { click: () => this.focus(null) } })]));
    dom.order.hidden = dom.streets.hidden = !plan;
    if (!risk) {
      this.draw(dom.plan, 'checking', () => [el('p', { class: 'works-words', text: state.network.spans.length === 0 ? 'There is no cable to bury yet.' : 'Checking every street…' })]);
      return;
    }
    if (!plan) {
      const none = cheapest === null;
      this.draw(dom.plan, ['none', cheapest, state.network.spans.length === 0], () => [
        none
          ? state.network.spans.length === 0
            ? el('p', { class: 'works-words', text: 'There is no cable to bury yet.' })
            : el('p', { class: 'works-fine' }, [pic('check'), el('span', { text: 'Nothing here is worth burying. Digging would cost more than ten years of repairs.' })])
          : el('ul', { class: 'flags' }, [flagEl({ pic: 'cash', text: `The first one takes ${formatMoney(cheapest)}`, tone: 'warn', detail: 'Plan with more of your cash, or wait until there is more' })]),
      ]);
      return;
    }
    setText(dom.order, `Bury ${plural(plan.streets.length, 'block')} for ${formatMoney(plan.cost)}`);
    const streets = planStreets(state, plan);
    const { cash } = state.finance;
    const keep = keepCash(state);
    const tight = cash - plan.cost < keep;
    const figures = picked?.figures ?? town;
    const effect = figures && planEffect(risk, figures, plan, area);
    this.draw(dom.plan, [plan.streets.length, plan.cost, Math.round(plan.saves), tight && keep, cash, effect && [effect.repairs.map(Math.round), effect.days?.map((d) => d.toFixed(2))]], () => [
        el('div', { class: 'facts works-gain' }, [
          factEl({ pic: 'coin', value: formatMoney(plan.cost), cap: `to bury ${plural(plan.streets.length, 'block')}`, label: 'in one job, permit and planning included' }),
          factEl({ pic: 'cash', value: `~${roughMoney(plan.saves)}`, cap: 'saved a year', label: 'saved a year on repairs, pole rent and customers who would leave', tone: 'good' }),
          factEl({ pic: 'calendar', value: payback(plan.years), cap: 'to pay for itself', label: 'until it has paid for itself' }),
        ]),
        ...(effect
          ? [
              el('dl', { class: 'works-effect' }, [
                ...changeEl('Repairs in an average year', `~${roughMoney(effect.repairs[0])}`, `~${roughMoney(effect.repairs[1])}`),
                ...(effect.days ? changeEl('Offline in an average year, per customer', daysOut(effect.days[0]), daysOut(effect.days[1])) : []),
              ]),
            ]
          : []),
        cashMeterEl(cash, cash - plan.cost),
        ...(tight ? [el('ul', { class: 'flags' }, [flagEl({ pic: 'warn', text: `Too tight: keep ${formatMoney(keep)}`, tone: 'bad', detail: 'Keep that much for this month’s costs and the next loan payment' })])] : []),
    ]);
    this.draw(dom.streets, [streets, plan.more, this.allStreets], () => {
      const shown = this.allStreets ? streets : streets.slice(0, STREETS_SHOWN);
      return [
        el('ul', { class: 'works-streets' }, shown.map((s) => el('li', {}, [el('b', {}, [s.name, s.segments.length > 1 ? el('small', { text: `, ${plural(s.segments.length, 'block')}` }) : '']), el('span', { class: 'num', text: formatMoney(s.cost) }), el('p', { class: 'works-words', text: s.why })]))),
        ...(streets.length > STREETS_SHOWN ? [el('button', { class: 'btn works-more', text: this.allStreets ? 'Show fewer' : `Show all ${plural(streets.length, 'street')}`, attrs: { type: 'button' }, on: { click: () => { this.allStreets = !this.allStreets; this.refresh(); } } })] : []),
        ...(plan.more > 0 ? [el('p', { class: 'works-words', text: `${plural(plan.more, 'more block')} would pay off too, with more to spend.` })] : []),
      ];
    });
  }

  private drawAreas(dom: Dom, rows: readonly AreaRow[]): void {
    dom.areasBox.hidden = rows.length === 0;
    const byId = new Map(rows.map((r) => [r.id, r]));
    this.order = [...this.order.filter((id) => byId.has(id)), ...rows.filter((r) => !this.order.includes(r.id)).map((r) => r.id)];
    this.list(dom.areas, this.order.flatMap((id) => byId.get(id) ?? []), (r) => String(r.id), (r) => this.areaDom(r.id));
  }

  private areaDom(id: CabinetId): RowDom<AreaRow> {
    const letter = el('span', { class: 'office-letter', attrs: { 'aria-hidden': 'true' } });
    const name = el('h4');
    const word = el('span');
    const facts = el('div', { class: 'facts works-area-facts' });
    const past = el('p', { class: 'works-words' });
    const verdict = el('p', { class: 'works-words works-verdict' });
    const button = el('button', { class: 'btn works-focus', attrs: { type: 'button' }, on: { click: () => this.focus(this.only === id ? null : id, true) } });
    const root = el('li', { class: 'works-area', attrs: { 'data-cabinet': String(id) } }, [letter, el('div', { class: 'office-about' }, [name, word]), facts, past, verdict, button]);
    return {
      root,
      update: (row) => {
        const { figures: f, plan } = row;
        letter.className = `office-letter tone-${row.tone}`;
        setText(letter, cabinetLetter(this.order.indexOf(id)));
        setText(name, row.name);
        word.className = `office-need tone-${row.tone}`;
        setText(word, row.word);
        this.draw(facts, [roughMoney(f.expectedRepairs), f.expectedDaysOut === null ? null : daysOut(f.expectedDaysOut), f.overhead, f.streets], () => [
          factEl({ pic: 'wrench', value: `~${roughMoney(f.expectedRepairs)}`, cap: 'repairs a year', label: 'of repairs to expect in a year' }),
          ...(f.expectedDaysOut === null ? [] : [factEl({ pic: 'noLink', value: daysOut(f.expectedDaysOut), cap: 'offline a year', label: 'without internet to expect in a year, per customer' })]),
          factEl({ pic: 'pole', value: `${formatNumber(f.overhead)} of ${formatNumber(f.streets)}`, cap: 'blocks on poles', label: 'blocks of cable on poles' }),
        ]);
        setText(past, f.fixes === 0 ? 'Nothing broke here in the last 12 months.' : `Last 12 months: ${plural(f.fixes, 'repair')}, ${formatMoney(f.repairs)}.`);
        setText(verdict, plan ? `Burying ${plural(plan.streets.length, 'block')} costs ${formatMoney(plan.cost)} and pays for itself in ${payback(plan.years)}.` : f.overhead === 0 ? 'All buried already.' : 'Fine as it is: digging would cost more than it saves.');
        button.hidden = plan === null;
        const picked = this.only === id;
        setText(button, picked ? 'Whole town' : 'Plan this area');
        button.setAttribute('aria-label', picked ? 'Plan for the whole town' : `Plan for ${row.name}`);
        root.classList.toggle('is-picked', picked);
      },
    };
  }

  /** Plan for one neighborhood, or (null) for the whole town; `show` brings the plan into view. */
  private focus(id: CabinetId | null, show = false): void {
    this.only = this.only === id ? null : id;
    this.allStreets = false;
    this.refresh();
    if (show) this.dom?.bury.closest('.works-box')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  private bury(): void {
    const { state } = this.session;
    const plan = this.risk && this.dom && buryPlan(state, this.risk, ideaBudget(state.finance.cash, this.dom.slider.share), this.only ?? undefined);
    if (!plan) return;
    const result = this.session.dispatch({ type: 'burySpans', spans: plan.streets.map((s) => s.span) });
    if (result.ok) this.toasts.show(`Crews will bury ${plural(plan.streets.length, 'block')} for ${formatMoney(result.cost)}`, true, undefined, { who: 'crew', mood: 'delighted', pic: 'digger', text: 'We dig as soon as the permit is in' });
    else this.toasts.show(result.reason, false, undefined, refusalNews(result.reason, 'crew'));
    this.refresh();
  }
}

/** "Repairs a year: $83,000 → $39,000" */
function changeEl(name: string, from: string, to: string): Node[] {
  return [el('dt', { text: name }), el('dd', {}, [el('span', { text: from }), el('span', { class: 'works-arrow', text: ' → ' }), el('b', { text: to })])];
}

/** Repair dollars month by month: a bar each, the dearest with its figure. */
function barsEl(bars: readonly MonthBar[]): HTMLElement {
  const most = Math.max(1, ...bars.map((b) => b.cost));
  const top = bars.findIndex((b) => b.cost === most);
  const label = `Repairs by month: ${bars.filter((b) => b.cost > 0).map((b) => `${formatMonth(b.year, b.month)} ${formatMoney(b.cost)}`).join(', ') || 'none'}`;
  return el('div', { class: 'works-months', attrs: { role: 'img', 'aria-label': label } }, bars.map((b, i) => {
    const month = formatMonth(b.year, b.month);
    return el('span', { attrs: { title: `${month}: ${b.cost > 0 ? formatMoney(b.cost) : 'no repairs'}` } }, [
      i === top && b.cost > 0 ? el('small', { class: 'num works-months-top', text: formatMoney(b.cost) }) : null,
      el('i', { attrs: { style: `height:${b.cost > 0 ? Math.max(4, (b.cost / most) * 100).toFixed(0) : 0}%` } }),
      el('small', { text: month.charAt(0) }),
    ]);
  }));
}

/**
 * The town from above: cable on poles, buried cable, the streets in the plan,
 * and every neighborhood's cabinet as its letter in the list. A picture of
 * what the window says in words, so screen readers skip it.
 */
class RiskMap {
  readonly root = el('figure', { class: 'works-map office-plan', attrs: { 'data-testid': 'works-map', 'aria-hidden': 'true' } });
  private city: City | null = null;
  private readonly paths = { poles: svg('path', { class: 'risk-poles' }), buried: svg('path', { class: 'plan-cable' }), digging: svg('path', { class: 'risk-digging' }), edge: svg('path', { class: 'risk-plan-edge' }), plan: svg('path', { class: 'risk-plan' }) };
  private readonly dots = svg('g', {});
  private key = '';

  constructor(private readonly pick: (id: CabinetId) => void) {}

  draw(state: GameState, order: readonly CabinetId[], rows: readonly AreaRow[], plan: readonly SegmentId[], picked: CabinetId | null): void {
    const { city, network } = state;
    if (city !== this.city) {
      this.city = city;
      this.key = '';
      const co = city.nodes[city.coNode] ?? { x: 0, y: 0 };
      const { poles, buried, digging, edge, plan: planned } = this.paths;
      const key = (cls: string, text: string) => el('span', {}, [el('i', { class: cls }), text]);
      this.root.replaceChildren(
        svg('svg', { viewBox: townViewBox(city) }, [
          svg('path', { class: 'plan-streets', d: streetsPath(city, city.segments.map((s) => s.id)) }),
          buried,
          poles,
          digging,
          edge,
          planned,
          svg('rect', { class: 'plan-co', x: String(co.x - 2.4), y: String(co.y - 2.4), width: '4.8', height: '4.8', rx: '1.3' }),
          Object.assign(svg('text', { class: 'plan-co-name', x: String(co.x), y: String(co.y + 0.85) }), { textContent: 'CO' }),
          this.dots,
        ]),
        el('figcaption', {}, [key('is-poles', 'on poles'), key('is-buried', 'buried'), key('is-plan', 'worth burying')]),
      );
    }
    const live = network.spans.filter((s) => s.stage === 'live');
    const of = (keep: (s: (typeof live)[number]) => boolean) => live.filter(keep).map((s) => s.segment);
    const letters = order.flatMap((id, i) => rows.filter((r) => r.id === id).map((r) => ({ id, i, tone: r.tone, name: r.name, word: r.word, at: city.nodes[network.cabinets.find((c) => c.id === id)?.node ?? -1] })));
    const key = JSON.stringify([network.version, plan, picked, letters.map((l) => [l.id, l.tone])]);
    if (key === this.key) return;
    this.key = key;
    const planPath = streetsPath(city, plan);
    this.paths.poles.setAttribute('d', streetsPath(city, of((s) => s.method === 'aerial' && s.conversion === null)));
    this.paths.buried.setAttribute('d', streetsPath(city, of((s) => s.method === 'underground')));
    this.paths.digging.setAttribute('d', streetsPath(city, of((s) => s.conversion !== null)));
    this.paths.edge.setAttribute('d', planPath);
    this.paths.plan.setAttribute('d', planPath);
    this.dots.replaceChildren(
      ...letters.flatMap(({ id, i, tone, name, word, at }) => {
        if (!at) return [];
        const dot = svg('g', { class: `plan-dot tone-${tone}${picked === id ? ' is-marked' : ''}` }, [
          Object.assign(svg('title', {}), { textContent: `${name}: ${word}` }),
          svg('circle', { cx: String(at.x), cy: String(at.y), r: '3' }),
          Object.assign(svg('text', { x: String(at.x), y: String(at.y + 1.25) }), { textContent: cabinetLetter(i) }),
        ]);
        dot.addEventListener('click', () => this.pick(id));
        return [dot];
      }),
    );
  }
}
