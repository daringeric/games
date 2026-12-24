// "Spend up to": how much of the cash a plan may use, on a slider with a
// button at each end. Juno's build card (ideasPanel.ts) and the Construction
// window (constructionPanel.ts) each have one; the share is kept between
// visits, each its own. The element stays in place while the plan around it is
// redrawn, so a drag is never cut short.

import { el } from './dom';
import { formatMoney } from './format';

const SHARE = { min: 10, max: 100, step: 5, first: 50, nudge: 10 };

export interface SpendSliderOptions {
  /** Where the share is kept (localStorage). */
  key: string;
  /** Test ids: `<id>-slider`, `<id>-less`, `<id>-more`, `<id>-budget`. */
  id: string;
  /** The share moved; `settled`: let go, or a button. */
  onMove(settled: boolean): void;
}

export class SpendSlider {
  readonly root: HTMLElement;
  private readonly slider: HTMLInputElement;
  private readonly amount: HTMLElement;
  private readonly cap = el('small', { class: 'cap' });
  private readonly less: HTMLButtonElement;
  private readonly more: HTMLButtonElement;
  private percent: number;

  constructor(private readonly options: SpendSliderOptions) {
    const { id } = options;
    this.percent = this.saved();
    this.amount = el('b', { class: 'num', attrs: { 'data-testid': `${id}-budget` } });
    this.slider = el('input', {
      class: 'ideas-slider',
      attrs: { type: 'range', min: String(SHARE.min), max: String(SHARE.max), step: String(SHARE.step), 'aria-label': 'Spend up to', 'data-testid': `${id}-slider` },
      on: { input: () => this.move(Number(this.slider.value), false), change: () => this.move(Number(this.slider.value), true) },
    });
    const nudge = (by: number, name: string, glyph: string, testid: string) =>
      el('button', { class: 'btn ideas-nudge', text: glyph, attrs: { type: 'button', 'aria-label': name, title: name, 'data-testid': testid }, on: { click: () => this.move(this.percent + by, true) } });
    this.less = nudge(-SHARE.nudge, 'Spend less', '−', `${id}-less`);
    this.more = nudge(SHARE.nudge, 'Spend more', '+', `${id}-more`);
    this.root = el('div', { class: 'ideas-spend', attrs: { role: 'group', 'aria-label': 'How much to spend' } }, [
      el('div', { class: 'ideas-spend-line' }, [el('span', { text: 'Spend up to' }), this.amount, this.cap]),
      el('div', { class: 'ideas-spend-line' }, [this.less, this.slider, this.more]),
    ]);
  }

  /** The share of the cash, 0.1 to 1. */
  get share(): number {
    return this.percent / 100;
  }

  /** Show the share, and what it comes to. */
  draw(budget: number): void {
    this.amount.textContent = formatMoney(budget);
    this.cap.textContent = this.percent === 100 ? 'all your cash' : `${this.percent}% of cash`;
    this.slider.value = String(this.percent);
    this.slider.style.setProperty('--fill', `${((this.percent - SHARE.min) / (SHARE.max - SHARE.min)) * 100}%`);
    this.slider.setAttribute('aria-valuetext', `${formatMoney(budget)}, ${this.cap.textContent}`);
    this.less.disabled = this.percent <= SHARE.min;
    this.more.disabled = this.percent >= SHARE.max;
  }

  private move(percent: number, settled: boolean): void {
    this.percent = Math.min(SHARE.max, Math.max(SHARE.min, percent));
    if (settled) {
      try {
        window.localStorage.setItem(this.options.key, String(this.percent));
      } catch {
        // Private browsing: it lasts for this visit.
      }
    }
    this.options.onMove(settled);
  }

  private saved(): number {
    try {
      const share = Number(window.localStorage.getItem(this.options.key) ?? SHARE.first);
      return share >= SHARE.min && share <= SHARE.max ? share : SHARE.first;
    } catch {
      return SHARE.first;
    }
  }
}
