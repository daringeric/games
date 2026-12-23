// Glances: the small visual pieces every card, bubble and panel is built
// from, so what is happening reads from pictures, colours and gauges first.
// The models are plain data (unit-testable); the *El functions draw them.
//
// Rules of the house: a picture says what it is about, a number says how
// much, colour says good, careful or bad, and a short caption names it. No
// picture stands alone: not everyone reads the same thing into a little
// house. (A flag is at most FLAG_WORDS words.) A fact also carries its whole
// label for screen readers and as a tooltip.

import { CPP_AMBER_MULTIPLIER, CPP_TARGET } from '../sim/balance';
import type { CppBand } from '../sim/types';
import { el } from './dom';
import { formatMoney, formatNumber } from './format';
import { PICTURES } from './pictures';
import type { PictureId } from './pictures';

export type GlanceTone = 'good' | 'warn' | 'bad' | 'plain';

/** The longest a flag may be. */
export const FLAG_WORDS = 4;

/** The longest a caption may be. */
export const CAP_WORDS = 3;

/** A picture, a number, and the few words under it that name it. `label` says it in full for screen readers and the tooltip. */
export interface Fact {
  pic: PictureId;
  value: string;
  /** What the number is, at most CAP_WORDS words: "customers", "cost per home". */
  cap: string;
  label: string;
  tone?: GlanceTone;
}

/** A picture and at most FLAG_WORDS words: something to know before acting. `detail` is the whole story (tooltip, screen readers). */
export interface Flag {
  pic: PictureId;
  text: string;
  tone: GlanceTone;
  detail?: string;
}

export type Meter =
  /** Cost per home passed on a green / amber / red track. */
  | { kind: 'cost'; cpp: number | null; band: CppBand | null }
  /** Cash before and after paying for something. */
  | { kind: 'cash'; before: number; after: number }
  /** Ports in use of a cabinet's, and how many there would be. */
  | { kind: 'ports'; used: number; capacity: number; after?: number }
  /** The CO's PON ports as a grid of dots. */
  | { kind: 'dots'; used: number; total: number; adding?: number }
  /** Two choices side by side, shorter is better (dollars per foot by method). */
  | { kind: 'compare'; unit: string; options: { pic: PictureId; label: string; value: number | null; text: string; none?: string }[] };

export interface Glance {
  pic: PictureId;
  /** What it is, small: a street, a corner, "Aerial cable". */
  name: string;
  /** The one figure or word that matters. */
  big: string;
  tone?: GlanceTone;
  facts?: Fact[];
  meters?: Meter[];
  flags?: Flag[];
  /** What a tap, click or release does now, in a word or two. */
  act?: { pic: PictureId; text: string };
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

const BAND_TONE: Record<CppBand, GlanceTone> = { green: 'good', amber: 'warn', red: 'bad' };

export function bandTone(band: CppBand | null): GlanceTone {
  return band ? BAND_TONE[band] : 'plain';
}

/** Where a cost per home sits on the gauge (0..1), and where its green and amber stretches end. The track ends at twice the target. */
export function costGauge(cpp: number): { at: number; green: number; amber: number } {
  const end = 2 * CPP_TARGET;
  return { at: Math.max(0, Math.min(1, cpp / end)), green: CPP_TARGET / end, amber: (CPP_TARGET * CPP_AMBER_MULTIPLIER) / end };
}

/** Pictures and a few words for a refusal the sim gives in a sentence (a refusal with no short form keeps its sentence). */
export function shortProblem(reason: string): Flag {
  const flag = (pic: PictureId, text: string): Flag => ({ pic, text, tone: 'bad', detail: reason });
  const cash = /^Not enough cash: need \$([\d,]+), have (-?)\$([\d,]+)/.exec(reason) ?? /^Not enough cash: .*costs \$([\d,]+), you have (-?)\$([\d,]+)/.exec(reason);
  if (cash) {
    const n = (s: string | undefined) => Number((s ?? '0').replaceAll(',', ''));
    return flag('cash', `${formatMoney(n(cash[1]) - (cash[2] ? -1 : 1) * n(cash[3]))} short`);
  }
  if (reason.startsWith('Not enough cash')) return flag('cash', 'Not enough cash');
  if (reason.startsWith('No poles')) return flag('noPoles', 'No poles here');
  if (reason.startsWith('Every selected street already')) return flag('check', 'Already has cable');
  if (reason.startsWith('No street route')) return flag('stop', 'No way through');
  if (reason.startsWith('There is already a cabinet')) return flag('cabinet', 'Cabinet already here');
  if (/PON port/.test(reason)) return flag('dots', 'CO is full');
  if (/the most it holds/.test(reason)) return flag('cabinetFull', 'No room for more');
  if (/chassis is full/.test(reason)) return flag('dots', 'No room for more');
  if (/campaign is already running/.test(reason)) return flag('megaphone', 'Already running');
  if (/campaign ran there recently/.test(reason)) return flag('clock', 'Needs a rest');
  if (/already underground/.test(reason)) return flag('ground', 'Already underground');
  if (/already being rebuilt/.test(reason)) return flag('digger', 'Already digging');
  if (/still being built/.test(reason)) return flag('cone', 'Still being built');
  return flag('stop', reason);
}

/** Every word a glance shows (not its hidden labels), for tests that keep cards short. */
export function glanceWords(g: Glance): string[] {
  const text = [g.name, g.big, ...(g.facts ?? []).flatMap((f) => [f.value, f.cap]), ...(g.flags ?? []).map((f) => f.text), g.act?.text ?? ''];
  for (const m of g.meters ?? []) if (m.kind === 'compare') text.push(...m.options.map((o) => (o.value === null ? (o.none ?? '') : o.text)));
  return text.join(' ').split(/\s+/).filter((w) => /[a-z]{2,}/i.test(w));
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** A picture; decorative unless given a `label`. */
export function pic(id: PictureId, cls = 'pic', label?: string): HTMLElement {
  return el('span', { class: cls === 'pic' ? 'pic' : `pic ${cls}`, html: PICTURES[id], attrs: label ? { role: 'img', 'aria-label': label, title: label } : { 'aria-hidden': 'true' } });
}

const hidden = (text: string) => el('span', { class: 'visually-hidden', text });
const toneClass = (tone: GlanceTone | undefined) => (tone && tone !== 'plain' ? ` is-${tone}` : '');

/** A caption: seen, not read out (whatever carries it has its whole label for screen readers). */
export const capEl = (text: string): HTMLElement => el('small', { class: 'cap', text, attrs: { 'aria-hidden': 'true' } });

/** A figure over its caption. */
export const stackEl = (figure: HTMLElement, cap: string): HTMLElement => el('span', { class: 'stack' }, [figure, ' ', capEl(cap)]);

export function factEl(f: Fact): HTMLElement {
  return el('span', { class: `fact${toneClass(f.tone)}`, attrs: { title: f.label } }, [pic(f.pic), stackEl(el('b', { class: 'num', text: f.value }), f.cap), hidden(` ${f.label}`)]);
}

export function flagEl(f: Flag): HTMLElement {
  return el('li', { class: `flag${toneClass(f.tone)}`, attrs: f.detail ? { title: f.detail } : {} }, [
    pic(f.pic),
    el('span', { text: f.text }),
    f.detail && f.detail !== f.text ? hidden(`: ${f.detail}`) : null,
  ]);
}

/** A gauge under the words that name it. */
const named = (cap: string, track: (HTMLElement | null)[]): HTMLElement => el('div', { class: 'meter-named' }, [capEl(cap), el('div', { class: 'meter-track' }, track)]);

function bar(cls: string, share: number, at = 0): HTMLElement {
  const pct = (n: number) => `${(Math.max(0, Math.min(1, n)) * 100).toFixed(1)}%`;
  return el('i', { class: cls, attrs: { style: `left:${pct(at)};width:${pct(share)}` } });
}

/** Cost per home: the pointer on the green / amber / red track, and the figure. */
export function costMeterEl(cpp: number | null, band: CppBand | null): HTMLElement {
  if (cpp === null) {
    return el('div', { class: 'meter meter-cost is-empty' }, [pic('houseNone'), named('cost per home', []), el('b', { class: 'num', text: '–' }), hidden(' No homes along it')]);
  }
  const { at, green, amber } = costGauge(cpp);
  const label = `${formatMoney(cpp)} per home passed; the target is ${formatMoney(CPP_TARGET)}`;
  return el('div', { class: `meter meter-cost${toneClass(bandTone(band))}`, attrs: { title: label } }, [
    pic('house'),
    named('cost per home', [
      bar('zone zone-good', green),
      bar('zone zone-warn', amber - green, green),
      bar('zone zone-bad', 1 - amber, amber),
      el('i', { class: 'needle', attrs: { style: `left:${(at * 100).toFixed(1)}%` } }),
    ]),
    el('b', { class: 'num', text: formatMoney(cpp) }),
    hidden(` ${label}`),
  ]);
}

/** Cash before and after: what stays solid, what goes hatched; red once it would be short. */
export function cashMeterEl(before: number, after: number): HTMLElement {
  const left = before > 0 ? Math.max(0, after) / before : 0;
  const short = after < 0;
  const label = short ? `${formatMoney(-after)} more cash needed` : `${formatMoney(after)} cash left after this`;
  return el('div', { class: `meter meter-cash${short ? ' is-bad' : left < 0.25 ? ' is-warn' : ''}`, attrs: { title: label } }, [
    pic('cash'),
    named(short ? 'cash short' : 'cash left', [bar('spend', 1), bar('keep', left)]),
    el('b', { class: 'num', text: formatMoney(after) }),
    hidden(` ${label}`),
  ]);
}

export function portsMeterEl(used: number, capacity: number, after?: number): HTMLElement {
  const total = Math.max(1, after ?? capacity);
  const share = capacity > 0 ? used / capacity : 1;
  const label = `${formatNumber(used)} of ${formatNumber(capacity)} customer ports used${after === undefined ? '' : `, ${formatNumber(after)} after this`}`;
  return el('div', { class: `meter meter-ports${share >= 1 ? ' is-bad' : share >= 0.9 ? ' is-warn' : ''}`, attrs: { title: label } }, [
    pic('people'),
    named(after === undefined ? 'customers' : 'room for customers', [bar('room', capacity / total), after === undefined ? null : bar('adding', (after - capacity) / total, capacity / total), bar('used', used / total)]),
    el('b', { class: 'num', text: after === undefined ? `${formatNumber(used)}/${formatNumber(capacity)}` : `${formatNumber(capacity)} → ${formatNumber(after)}` }),
    hidden(` ${label}`),
  ]);
}

/** Ports as dots: filled in use, outlined free; `adding` shows what a purchase would bring. */
export function dotsEl(used: number, total: number, adding = 0): HTMLElement {
  const share = total > 0 ? used / total : 1;
  const label = `${formatNumber(used)} of ${formatNumber(total)} ports in use at the CO`;
  const dots = Array.from({ length: total + adding }, (_, i) => el('i', { class: i < used ? 'on' : i < total ? '' : 'new' }));
  return el('div', { class: `dots${share >= 1 ? ' is-bad' : share >= 0.75 ? ' is-warn' : ''}`, attrs: { role: 'img', 'aria-label': label, title: label } }, dots);
}

/** A share as a ring, the figure in the middle. */
export function ringEl(share: number, cap: string, label: string): HTMLElement {
  const pct = Math.round(Math.max(0, Math.min(1, share)) * 100);
  return el('span', { class: 'ring-fact' }, [el('span', { class: 'ring', attrs: { role: 'img', 'aria-label': label, title: label, style: `--share:${pct}%` } }, [el('b', { class: 'num', text: `${pct}%` })]), capEl(cap)]);
}

/** Options side by side as bars, the cheapest marked with a tick. */
export function compareEl(m: Extract<Meter, { kind: 'compare' }>): HTMLElement {
  const values = m.options.flatMap((o) => (o.value === null ? [] : [o.value]));
  const most = Math.max(1, ...values);
  const best = values.length > 1 ? Math.min(...values) : null;
  return el(
    'div',
    { class: 'compare' },
    m.options.map((o) =>
      el('div', { class: `compare-row${o.value !== null && o.value === best ? ' is-best' : ''}`, attrs: { title: `${o.label}: ${o.value === null ? (o.none ?? 'not possible') : `${o.text} ${m.unit}`}` } }, [
        pic(o.pic),
        o.value === null ? el('div', { class: 'meter-named compare-none' }, [capEl(o.label), el('span', { text: o.none ?? '–' })]) : named(o.label, [bar('used', o.value / most)]),
        o.value === null ? null : el('b', { class: 'num', text: o.text }),
        hidden(` ${m.unit}, ${o.label}`),
        o.value !== null && o.value === best ? pic('check', 'pic-small', 'Cheapest') : null,
      ]),
    ),
  );
}

export function meterEl(m: Meter): HTMLElement {
  switch (m.kind) {
    case 'cost':
      return costMeterEl(m.cpp, m.band);
    case 'cash':
      return cashMeterEl(m.before, m.after);
    case 'ports':
      return portsMeterEl(m.used, m.capacity, m.after);
    case 'dots':
      return dotsEl(m.used, m.total, m.adding);
    case 'compare':
      return compareEl(m);
  }
}

export function glanceEl(g: Glance): HTMLElement {
  return el('div', { class: 'glance' }, [
    el('header', { class: 'glance-head' }, [
      pic(g.pic, 'pic-big'),
      el('div', {}, [el('h3', { text: g.name }), el('p', { class: `glance-big num${toneClass(g.tone)}`, text: g.big })]),
    ]),
    g.facts && g.facts.length > 0 ? el('div', { class: 'facts' }, g.facts.map(factEl)) : null,
    ...(g.meters ?? []).map(meterEl),
    g.flags && g.flags.length > 0 ? el('ul', { class: 'flags' }, g.flags.map(flagEl)) : null,
    g.act ? el('p', { class: 'glance-act' }, [pic(g.act.pic), el('span', { text: g.act.text })]) : null,
  ]);
}

// ---------------------------------------------------------------------------
// Panels
// ---------------------------------------------------------------------------

const EXPLAIN_KEY = 'lst:explain';

/**
 * The "?" beside a panel's close button: shows the sentences behind the
 * pictures (everything marked .words, read out by screen readers either way)
 * and remembers it for every panel.
 */
export function addExplain(sheet: { readonly dialog: HTMLElement }): void {
  let on = false;
  try {
    on = localStorage.getItem(EXPLAIN_KEY) === '1';
  } catch {
    // Storage blocked: start with the pictures.
  }
  const button = el('button', { class: 'btn icon-btn explain-button', text: '?', attrs: { type: 'button', 'aria-label': 'Explain in words', title: 'Explain in words' } });
  const show = () => {
    sheet.dialog.classList.toggle('with-words', on);
    button.setAttribute('aria-pressed', String(on));
  };
  button.addEventListener('click', () => {
    on = !on;
    try {
      if (on) localStorage.setItem(EXPLAIN_KEY, '1');
      else localStorage.removeItem(EXPLAIN_KEY);
    } catch {
      // As above.
    }
    show();
  });
  sheet.dialog.querySelector('.sheet-close')?.before(button);
  show();
}
