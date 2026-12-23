// A flag that opens: the Bank, the central office and a street's cable show a
// picture and a few words where they used to print a sentence, and a tap opens
// the sentence. Styles: bank.css.

import type { CastId } from './cast';
import { el, setText } from './dom';
import type { News } from './events';
import { pic, shortProblem } from './glance';
import type { Flag, GlanceTone } from './glance';

export const FLAG_TONES: readonly GlanceTone[] = ['good', 'warn', 'bad'];

/** A picture and a few words; a tap opens the whole sentence under them. Keeps its open state while its words change. */
export class TapFlag {
  readonly root: HTMLDetailsElement;
  /** The sentence, for more to go under it. */
  readonly body: HTMLElement;
  private readonly mark = el('span', { class: 'tap-mark' });
  private readonly words = el('span', { class: 'tap-words' });
  private readonly detail = el('p');
  private pic: string | null = null;

  constructor(testid: string, cls = '') {
    this.body = el('div', { class: 'tap-body' }, [this.detail]);
    this.root = el('details', { class: `tap-flag ${cls}`.trim(), attrs: { 'data-testid': testid, hidden: '' } }, [
      el('summary', {}, [this.mark, this.words, el('span', { class: 'tap-more', text: '?', attrs: { 'aria-hidden': 'true' } })]),
      this.body,
    ]);
  }

  set(flag: Flag | null, picture?: HTMLElement): void {
    if (this.root.hidden !== (flag === null)) this.root.hidden = flag === null;
    if (!flag) return;
    if (flag.pic !== this.pic) {
      this.pic = flag.pic;
      this.mark.replaceChildren(picture ?? pic(flag.pic));
    }
    setText(this.words, flag.text);
    setText(this.detail, flag.detail ?? flag.text);
    for (const t of FLAG_TONES) this.root.classList.toggle(`is-${t}`, flag.tone === t);
  }
}

/** Reasons and hints as one text: each ends with its full stop. */
export function sentences(parts: readonly string[]): string {
  return parts
    .filter((p) => p !== '')
    .map((p) => (/[.!?]$/.test(p) ? p : `${p}.`))
    .join(' ');
}

/** A refusal as news from `who`: what was wrong in a few words (the toast's message keeps the whole sentence). */
export function refusalNews(reason: string, who: CastId): News {
  const short = shortProblem(reason);
  const known = short.text !== reason;
  return { who, mood: 'worried', pic: known ? short.pic : 'stop', text: known ? short.text : 'Not possible now' };
}
