// The faces under the top bar: one per thing that needs the player
// (events.ts alertsOf), and Juno the engineer, who always has an idea about
// where to build next. A face, a picture, a count, what it is about in a few
// words and who is saying it; the rest is the tooltip. A tap goes to the
// place, and further taps step through the others. On a phone they stand down
// the left edge with their words underneath.

import { CAST, faceEl } from './cast';
import type { CastId } from './cast';
import { toy } from './toys';
import { el } from './dom';
import { alertsOf } from './events';
import type { Alert, AlertKey } from './events';
import { pic } from './glance';
import type { GameSession } from './session';
import type { AdviceAction, GameState } from '../sim/types';

export interface AlertTrayDeps {
  go(action: AdviceAction): void;
  /** Juno's face: where to build next. */
  ideas(): void;
}

/** What the face is about, and who it is. */
function wordsEl(text: string, who: CastId): HTMLElement {
  return el('span', { class: 'bubble-words', attrs: { 'aria-hidden': 'true' } }, [el('b', { text }), el('small', { text: `${CAST[who].name}, ${CAST[who].job.toLowerCase()}` })]);
}

/** Juno's button. */
const IDEAS_TEXT = 'Where to build next';

export class AlertTray {
  readonly root: HTMLElement;
  readonly ideasButton: HTMLButtonElement;
  private readonly list = el('div', { class: 'tray-alerts' });
  private readonly shown = new Map<AlertKey, { button: HTMLButtonElement; key: string }>();
  private readonly step = new Map<AlertKey, number>();
  private alerts: Alert[] = [];
  private seen: { revision: number; state: GameState | null } = { revision: -1, state: null };

  constructor(private readonly deps: AlertTrayDeps) {
    this.ideasButton = el(
      'button',
      {
        class: 'bubble bubble-ideas',
        attrs: { type: 'button', 'aria-label': 'Juno, your engineer: where to build next', title: 'See the best streets to build next', 'aria-haspopup': 'dialog', 'data-testid': 'ideas-button' },
        on: { click: () => deps.ideas() },
      },
      [el('span', { class: 'bubble-face' }, [faceEl('engineer', 'friendly'), toy('bulb', 'bubble-badge')]), wordsEl(IDEAS_TEXT, 'engineer')],
    );
    this.root = el('aside', { class: 'tray', attrs: { 'aria-label': 'Needs you' } }, [this.list, this.ideasButton]);
  }

  /** Whether an alert is standing in the tray. */
  has(key: AlertKey): boolean {
    return this.shown.has(key);
  }

  update(session: GameSession): void {
    if (session.revision === this.seen.revision && session.state === this.seen.state) return;
    this.seen = { revision: session.revision, state: session.state };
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
        button.title = `${alert.text}. ${alert.detail}`;
        button.setAttribute('aria-label', `${alert.text}${alert.count > 1 ? ` (${alert.count})` : ''}. ${alert.detail}`);
        button.replaceChildren(
          el('span', { class: 'bubble-face' }, [faceEl(alert.who, alert.mood), pic(alert.pic, 'bubble-badge'), alert.count > 1 ? el('b', { class: 'bubble-count num', text: String(alert.count) }) : null]),
          wordsEl(alert.text, alert.who),
        );
        this.shown.set(alert.key, { button, key });
      }
      if (this.list.children[i] !== button) this.list.insertBefore(button, this.list.children[i] ?? null);
    });
  }

  private open(key: AlertKey): void {
    const go = this.alerts.find((a) => a.key === key)?.go ?? [];
    const at = (this.step.get(key) ?? -1) + 1;
    const action = go[at % go.length];
    if (!action) return;
    this.step.set(key, at % go.length);
    this.deps.go(action);
  }
}
