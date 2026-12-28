// The faces under the top bar. First one per thing that needs the player now
// (events.ts alertsOf): a face, a picture, a count and what it is about; a tap
// goes to the place, and further taps step through the others. Then everybody
// else, in the same order every time: the ones with something to suggest
// (suggestions.ts) with a few words and a dot until it has been read, the rest
// as a face that can still be asked. A tap opens what they say (sayCard.ts);
// Juno's, with nothing new, their card about where to build next. On a phone
// they stand down the left edge with their words underneath: the alerts, Juno,
// the first one or two with something new, and a face for the whole team, whose
// card has everybody.

import { book } from './book';
import { CAST, faceEl } from './cast';
import type { CastId } from './cast';
import { screenH, screenW } from './screen';
import { toy } from './toys';
import { el } from './dom';
import { alertsOf } from './events';
import type { Alert, AlertKey } from './events';
import { dealsEl } from './dealBox';
import { pic } from './glance';
import { SayCard } from './sayCard';
import type { GameSession } from './session';
import { ALERT_SAYS, NEW_HOMES_KEY, SAY_ORDER, statusOf, suggestionSteps } from './suggestions';
import type { Suggestion, SuggestionButton } from './suggestions';
import { trackSwitchEl } from './trackSwitch';
import { hasAuto, onAuto, seenTo } from '../sim/tracks';
import type { AdviceAction, CabinetId, GameState, Track } from '../sim/types';

export interface AlertTrayDeps {
  go(action: AdviceAction): void;
  /** Juno's face: where to build next. */
  ideas(): void;
  /** A button on what one of them says. */
  act(suggestion: Suggestion, button: SuggestionButton): void;
  /** "Dismiss". */
  later(suggestion: Suggestion): void;
  /** Put one of them on auto, or back hands-on. */
  setTrack(who: CastId, track: Track): void;
  /** Answer the cable company's deal around this cabinet with a retention offer. */
  sendOffer(cabinet: CabinetId): void;
  /** What one of them says opened. */
  opened(): void;
}

/** Quiet time after a command before the suggestions are worked out again, ms: a drag sends several. */
const SETTLE_MS = 350;
/** Time a frame may spend working them out, ms: small steps go together, a big one alone. */
const WORK_MS = 4;
/** New suggestions with words on a phone, besides Juno: one at a time. */
const PHONE_NEWS = 1;
/** What the column of faces leaves free on a phone (the bars above and below), and what one takes, px. */
const PHONE_BARS = 360;
const PHONE_FACE = 92;

/** A window lower than this has the tools and the report beside the row, not under it, px. */
const LOW = 760;

/** How many faces have their words beside them, alerts included, in a window of this size: Juno, and one with something new. */
export function wordsAt(width: number, height: number): number {
  return width < 1100 && height < LOW ? 1 : 2;
}

/** How many new suggestions a phone has room for between the alerts, Juno and the team. */
export function newsAt(height: number, alerts: number): number {
  return Math.max(0, Math.min(PHONE_NEWS, Math.floor((height - PHONE_BARS) / PHONE_FACE) - alerts - 2));
}

const jobOf = (who: CastId, job = CAST[who].job) => `${CAST[who].name}, ${job.toLowerCase()}`;

/** What the face is about, and who it is. */
function wordsEl(text: string, who: CastId, job?: string): HTMLElement {
  return el('span', { class: 'bubble-words', attrs: { 'aria-hidden': 'true' } }, [el('b', { text }), el('small', { text: jobOf(who, job) })]);
}

/** Juno's button. */
const IDEAS_TEXT = 'Where to build next';

interface Face {
  button: HTMLButtonElement;
  /** What it was last drawn from. */
  key: string;
}

export class AlertTray {
  readonly root: HTMLElement;
  /** What the character last tapped says. */
  readonly card: SayCard;
  readonly ideasButton: HTMLButtonElement;
  private readonly list = el('div', { class: 'tray-alerts' });
  private readonly people = el('div', { class: 'tray-people' });
  private readonly faces = new Map<CastId, Face>();
  /** Phones: everybody else, behind one face. */
  private readonly team = el('button', { class: 'bubble bubble-team', attrs: { type: 'button', 'aria-haspopup': 'dialog', 'aria-label': 'Ask your team', 'data-testid': 'team-button' }, on: { click: () => this.askTeam() } });
  private teamKey = '';
  /** Who has no face of their own on a phone now. */
  private behind: CastId[] = [];
  private readonly shown = new Map<AlertKey, { button: HTMLButtonElement; key: string }>();
  private readonly step = new Map<AlertKey, number>();
  private alerts: Alert[] = [];
  private said = new Map<CastId, Suggestion>();
  /** Suggestions opened once: no dot. */
  private readonly read = new Set<string>();
  private state: GameState | null = null;
  private seen: { revision: number; state: GameState | null; size: string } = { revision: -1, state: null, size: '' };
  /** What the suggestions were worked out from, when that last changed, and the work under way. */
  private work = { key: '', state: null as GameState | null, since: 0, steps: null as ReturnType<typeof suggestionSteps> | null };

  constructor(private readonly deps: AlertTrayDeps) {
    for (const who of SAY_ORDER) {
      const button = el('button', { class: 'bubble', attrs: { type: 'button', 'aria-haspopup': 'dialog', 'data-say': who }, on: { click: () => this.ask(who) } });
      this.faces.set(who, { button, key: '' });
      this.people.append(button);
    }
    this.people.append(this.team);
    this.ideasButton = this.faces.get('engineer')!.button;
    this.ideasButton.dataset.testid = 'ideas-button';
    this.root = el('aside', { class: 'tray', attrs: { 'aria-label': 'Your people' } }, [this.list, this.people]);
    this.card = new SayCard({
      act: (suggestion, button) => {
        this.card.close();
        deps.act(suggestion, button);
      },
      later: (suggestion) => {
        this.card.close();
        this.said.delete(suggestion.who);
        deps.later(suggestion);
        this.draw();
      },
      ask: (who) => this.ask(who),
      deals: (who) => (who === 'accountant' ? dealsEl(this.state!, (cabinet) => this.sendOffer(cabinet)) : null),
      track: (who) => (hasAuto(who) ? trackSwitchEl(this.state!, who, (track) => this.setTrack(who, track)) : null),
    });
  }

  /** Whether an alert is standing in the tray. */
  has(key: AlertKey): boolean {
    return this.shown.has(key);
  }

  update(session: GameSession): void {
    this.think(session);
    const size = `${screenW()}x${screenH()}`;
    if (session.revision === this.seen.revision && session.state === this.seen.state && size === this.seen.size) return;
    this.seen = { revision: session.revision, state: session.state, size };
    this.state = session.state;
    this.alerts = alertsOf(session.state);
    const live = new Set(this.alerts.map((a) => a.key));
    for (const [key, { button }] of this.shown) {
      if (live.has(key)) continue;
      button.remove();
      this.shown.delete(key);
      this.step.delete(key);
    }
    this.alerts.forEach((alert, i) => {
      const key = `${alert.text}|${alert.count}|${alert.tone}|${alert.detail}`;
      const known = this.shown.get(alert.key);
      const button = known?.button ?? el('button', { class: 'bubble', attrs: { type: 'button', 'data-alert': alert.key }, on: { click: () => this.open(alert.key) } });
      if (known?.key !== key) {
        button.className = `bubble is-${alert.tone}`;
        button.title = `${alert.text}. ${alert.detail}${alert.go.length > 1 ? ' Click again to see the next one.' : ''}`;
        button.setAttribute('aria-label', `${alert.text}${alert.count > 1 ? ` (${alert.count})` : ''}. ${alert.detail}`);
        button.replaceChildren(
          el('span', { class: 'bubble-face' }, [faceEl(alert.who, alert.mood), pic(alert.pic, 'bubble-badge'), alert.count > 1 ? el('b', { class: 'bubble-count num', text: String(alert.count) }) : null]),
          wordsEl(alert.text, alert.who),
        );
        this.shown.set(alert.key, { button, key });
      }
      if (this.list.children[i] !== button) this.list.insertBefore(button, this.list.children[i] ?? null);
    });
    this.draw();
  }

  /**
   * Work out what everyone has to say, a step a frame, when it may have
   * changed: another game or town at once, a month's close or a command after a
   * moment. What was said stays up meanwhile.
   */
  private think(session: GameSession): void {
    const { state } = session;
    const other = state !== this.work.state;
    const key = `${state.town}|${state.finance.reports.length}|${session.edits}|${state.gameOver !== null}`;
    const now = performance.now();
    if (other || key !== this.work.key) {
      const moved = other || !this.work.key.startsWith(`${state.town}|`);
      if (moved) {
        this.said = new Map();
        this.card.close();
        this.draw();
      }
      if (other) this.read.clear();
      this.work = { key, state, since: moved ? now - SETTLE_MS : now, steps: null };
      return;
    }
    if (this.work.since === Infinity || now - this.work.since < SETTLE_MS) return;
    this.work.steps ??= suggestionSteps(state);
    let step = this.work.steps.next();
    while (!step.done && performance.now() - now < WORK_MS) step = this.work.steps.next();
    if (!step.done) return;
    this.work.since = Infinity;
    this.work.steps = null;
    this.said = step.value;
    const { showing } = this.card;
    // What an open card says may have changed (a price, or the matter is settled).
    if (showing?.key) {
      const next = this.said.get(showing.who);
      if (next?.key === showing.key) this.card.show(next, this.faces.get(showing.who)!.button);
    }
    this.draw();
  }

  /** The retention offer from Penny's card: the card stays, and says it was sent. */
  private sendOffer(cabinet: CabinetId): void {
    const { state } = this;
    if (!state) return;
    this.deps.sendOffer(cabinet);
    this.card.show(this.answerOf(state, 'accountant'), this.faces.get('accountant')!.button);
    this.card.root.focus({ preventScroll: true });
  }

  /** The switch on an open card: what it says next goes with the new track. */
  private setTrack(who: CastId, track: Track): void {
    const { state } = this;
    if (!state) return;
    this.deps.setTrack(who, track);
    this.card.show(this.answerOf(state, who), this.faces.get(who)!.button);
    this.card.root.querySelector<HTMLElement>(`[data-track="${track}"]`)?.focus({ preventScroll: true });
    this.draw();
  }

  /** What `who` says when asked: their suggestion, else how things are going. */
  private answerOf(state: GameState, who: CastId): Suggestion {
    return this.sayOf(who) ?? statusOf(state, who);
  }

  /** What `who` has to say, unless it is something they see to themselves on auto. */
  private sayOf(who: CastId): Suggestion | undefined {
    const said = this.unsaid(who);
    return said && this.state && (said.key === null || !seenTo(this.state, said.key)) ? said : undefined;
  }

  /** What `who` has to say that no alert of theirs says already. */
  private unsaid(who: CastId): Suggestion | undefined {
    const said = this.said.get(who);
    return said && this.alerts.some(({ key, who: from }) => from === who && ALERT_SAYS[key] !== undefined && said.key?.startsWith(ALERT_SAYS[key])) ? undefined : said;
  }

  /** Something new from `who` that has not been opened yet. */
  private isNew(who: CastId): boolean {
    const said = this.sayOf(who);
    return said !== undefined && !this.read.has(`${said.key}|${said.text}`);
  }

  /** All of them: words for the first few with something new, as many as fit. */
  private draw(): void {
    const over = this.state?.gameOver !== null;
    const busy = new Set(this.alerts.map((a) => a.who));
    // On an open folding screen the faces share the bottom edge: Juno's words, and the alerts'.
    let room = book.hold ? 0 : wordsAt(screenW(), screenH()) - this.alerts.length;
    const phoneRoom = newsAt(screenH(), this.alerts.length);
    // Preston's money for another town is about the whole company: it goes before the others' news.
    const deal = !busy.has('investor') && this.sayOf('investor')?.key === 'say:raise';
    let news = deal && phoneRoom > 0 ? 1 : 0;
    this.behind = [];
    // Juno's words are always there, so they count first.
    const { state } = this;
    const auto = (who: CastId) => state !== null && onAuto(state, who);
    room--;
    const dealWords = deal && room > 0;
    if (dealWords) room--;
    for (const who of SAY_ORDER) {
      const face = this.faces.get(who)!;
      const juno = who === 'engineer';
      const said = this.sayOf(who);
      // Somebody with an alert up is already there; Juno's own button stays, for where to build next.
      const hidden = over || (!juno && busy.has(who));
      const first = juno || (who === 'investor' && dealWords);
      const words = first || (!hidden && said !== undefined && room > 0);
      if (!first && words) room--;
      const fresh = !hidden && this.isNew(who);
      const counted = juno || (who === 'investor' && deal && phoneRoom > 0);
      const onPhone = counted || (!hidden && said !== undefined && news < phoneRoom);
      if (!counted && onPhone) news++;
      if (!onPhone) this.behind.push(who);
      const mood = said?.mood ?? 'friendly';
      const text = said?.text ?? (juno ? IDEAS_TEXT : '');
      const key = [hidden, words, fresh, onPhone, mood, text, said?.job, auto(who)].join('|');
      if (key === face.key) continue;
      face.key = key;
      const { button } = face;
      button.hidden = hidden;
      button.className = ['bubble', juno ? 'bubble-ideas' : '', words ? '' : 'is-quiet', onPhone ? '' : 'is-extra'].filter(Boolean).join(' ');
      const { name } = CAST[who];
      const job = said?.job ?? CAST[who].job;
      button.setAttribute('aria-label', `${name}, ${job.toLowerCase()}${auto(who) ? ', on auto' : ''}${text ? `: ${text}` : ''}`);
      button.title = text || jobOf(who, said?.job);
      button.replaceChildren(
        el('span', { class: 'bubble-face' }, [faceEl(who, mood), juno && !said && !auto(who) ? toy('bulb', 'bubble-badge') : null, auto(who) ? el('i', { class: 'bubble-auto', text: 'Auto', attrs: { 'aria-hidden': 'true' } }) : null, fresh ? el('i', { class: 'bubble-new' }) : null]),
        ...(text ? [wordsEl(text, who, said?.job)] : []),
      );
    }
    this.team.hidden = over;
    const waiting = this.behind.some((who) => this.isNew(who));
    const key = `${this.behind.slice(0, 3).join()}|${waiting}`;
    if (key === this.teamKey) return;
    this.teamKey = key;
    this.team.replaceChildren(
      el('span', { class: 'bubble-face' }, [...this.behind.slice(0, 3).map((who) => faceEl(who)), waiting ? el('i', { class: 'bubble-new' }) : null]),
      el('span', { class: 'bubble-words', attrs: { 'aria-hidden': 'true' } }, [el('b', { text: 'Your team' })]),
    );
  }

  /** A tap on the team: whoever has something new and no face of their own there, else the first of them. */
  private askTeam(): void {
    const who = this.behind.find((w) => this.isNew(w)) ?? this.behind[0] ?? 'care';
    if (this.card.showing) this.card.close();
    else this.ask(who);
  }

  /** A tap on a face: what they have to say, or how things are going. */
  private ask(who: CastId): void {
    const { state } = this;
    if (!state) return;
    const face = this.faces.get(who)!;
    const said = this.answerOf(state, who);
    if (this.card.showing?.who === who) {
      this.card.close();
      return;
    }
    if (said.key === null && who === 'engineer') {
      // Nothing new: straight to the streets worth building.
      this.card.close();
      this.deps.ideas();
      return;
    }
    if (said.key !== null) this.read.add(`${said.key}|${said.text}`);
    if (said.key === NEW_HOMES_KEY) {
      // One screen says it, shows where and plans it.
      this.card.close();
      this.deps.act(said, said.buttons[0]!);
      this.draw();
      return;
    }
    this.deps.opened();
    this.card.show(said, face.button);
    this.draw();
  }

  private open(key: AlertKey): void {
    // The deal, the offer that answers it and its button are on Penny's card.
    if (key === 'cableDeal') {
      this.ask('accountant');
      return;
    }
    const go = this.alerts.find((a) => a.key === key)?.go ?? [];
    const at = (this.step.get(key) ?? -1) + 1;
    const action = go[at % go.length];
    if (!action) return;
    this.step.set(key, at % go.length);
    this.card.close();
    this.deps.go(action);
  }
}
