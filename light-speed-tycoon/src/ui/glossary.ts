// Field glossary: real fiber-ISP terms, explained in one friendly line by
// Gus (field crew) or Juno (network engineer). Inline occurrences stay compact
// (zero extra visible words on first view) and open a small popover on click
// or tap; the Rate card also lists every term in its Field glossary section.

import { OLT_PORTS_PER_CARD, SPLIT_RATIO } from '../sim/balance';
import { CAST, faceEl } from './cast';
import type { CastId } from './cast';
import { el } from './dom';
import { formatNumber } from './format';
import './glossary.css';
import { screenH, screenW } from './screen';

export type TelecomTermId =
  | 'co'
  | 'circuit'
  | 'exchange'
  | 'olt'
  | 'pon'
  | 'splitter'
  | 'strand'
  | 'makeReady'
  | 'bore'
  | 'drop'
  | 'demarc'
  | 'passing'
  | 'osp';

export interface TelecomTerm {
  id: TelecomTermId;
  /** Full name shown in the glossary and popover header. */
  term: string;
  /** Category tag in the Rate card's Field glossary. */
  group: string;
  /** Crew member who explains it. */
  who: Extract<CastId, 'engineer' | 'crew'>;
  /** One crisp plain-English sentence. */
  plain: string;
}

export const TELECOM_TERMS: readonly TelecomTerm[] = [
  {
    id: 'co',
    term: 'CO (Central Office)',
    group: 'Hub',
    who: 'engineer',
    plain: 'Network HQ, where internet rolls into town and we send laser light racing down your fiber.',
  },
  {
    id: 'circuit',
    term: 'Circuit',
    group: 'Hub',
    who: 'engineer',
    plain: 'A line you rent from a provider to carry your town’s internet out to the exchange. The bigger it is, the more people can stream at once.',
  },
  {
    id: 'exchange',
    term: 'Exchange',
    group: 'Hub',
    who: 'engineer',
    plain: 'The building where the area’s networks meet. Your circuits join your CO to the rest of the internet there.',
  },
  {
    id: 'olt',
    term: 'OLT (Optical Line Terminal)',
    group: 'Hub',
    who: 'engineer',
    plain: `The laser rack inside your CO that lights the town. Each line card adds ${formatNumber(OLT_PORTS_PER_CARD)} more PON ports.`,
  },
  {
    id: 'pon',
    term: 'PON port',
    group: 'Hub',
    who: 'engineer',
    plain: 'Passive Optical Network port on your OLT. Each port sends light to one cabinet splitter.',
  },
  {
    id: 'splitter',
    term: 'Splitter',
    group: 'Street',
    who: 'engineer',
    plain: `A tiny glass prism inside a street cabinet that splits one PON port ${formatNumber(SPLIT_RATIO)} ways. Talk about light work.`,
  },
  {
    id: 'strand',
    term: 'Aerial strand',
    group: 'Cable',
    who: 'crew',
    plain: 'Steel wire strung pole-to-pole that carries your fiber. Fast to hang, though it’s just hanging in there when storms hit.',
  },
  {
    id: 'makeReady',
    term: 'Make-ready',
    group: 'Cable',
    who: 'crew',
    plain: 'Utility crews shifting power and cable wires so we stay poles apart. This clears safe room before we hang fiber.',
  },
  {
    id: 'bore',
    term: 'Underground bore',
    group: 'Cable',
    who: 'crew',
    plain: 'Directional drilling that threads conduit under streets and lawns. Boring work, literally, and pricier, but storms can’t touch it.',
  },
  {
    id: 'drop',
    term: 'Drop & ONT',
    group: 'Home',
    who: 'crew',
    plain: 'The thin fiber line we drop by from the street to the building (drop) and the Optical Network Terminal box inside (ONT).',
  },
  {
    id: 'demarc',
    term: 'Demarc',
    group: 'Home',
    who: 'crew',
    plain: 'Demarcation point: the weatherproof box on the street-facing wall where my outside fiber draws the line and hands off inside.',
  },
  {
    id: 'passing',
    term: 'Passing',
    group: 'Network',
    who: 'engineer',
    plain: 'Any home, apartment, or shop our live fiber runs past, lit up and ready to make a connection.',
  },
  {
    id: 'osp',
    term: 'OSP (Outside Plant)',
    group: 'Network',
    who: 'crew',
    plain: 'My favorite kind of plant: all the physical cable, cabinets, and splitters out in the streets between the CO and homes.',
  },
];

const BY_ID: Readonly<Record<TelecomTermId, TelecomTerm>> = Object.fromEntries(TELECOM_TERMS.map((t) => [t.id, t])) as Record<TelecomTermId, TelecomTerm>;

export function telecomTerm(id: TelecomTermId): TelecomTerm {
  return BY_ID[id];
}

/** Matching patterns for inline annotation (longest / most specific phrases first). */
const PATTERNS: ReadonlyArray<{ id: TelecomTermId; re: RegExp }> = [
  { id: 'bore', re: /\b(?:underground )?bore\b/i },
  { id: 'strand', re: /\baerial strand(?: and lash)?\b/i },
  { id: 'makeReady', re: /\bmake-ready\b/i },
  { id: 'pon', re: /\bPON ports?\b/i },
  { id: 'exchange', re: /\bexchange\b/i },
  { id: 'circuit', re: /\bcircuits?\b/i },
  { id: 'olt', re: /\bOLT\b/ },
  { id: 'splitter', re: /\bsplitters?\b/i },
  { id: 'demarc', re: /\bdemarc\b/i },
  { id: 'drop', re: /\bONT\b|\bdrop lines?\b/i },
  { id: 'osp', re: /\boutside-plant\b|\bOSP\b/i },
  { id: 'passing', re: /\bpassings?\b/i },
  { id: 'co', re: /\bCO\b|\b[Cc]entral office\b/ },
];

// One floating popover at a time, mounted on document.body so sheets never clip it.
let openPopover: { root: HTMLElement; trigger: HTMLButtonElement; cleanup: () => void } | null = null;

/** Close any open telecom-term popover. */
export function closeTermPopover(): void {
  if (!openPopover) return;
  const current = openPopover;
  openPopover = null;
  current.cleanup();
  current.trigger.setAttribute('aria-expanded', 'false');
  current.root.remove();
}

function showTermPopover(trigger: HTMLButtonElement, entry: TelecomTerm): void {
  if (openPopover?.trigger === trigger) {
    closeTermPopover();
    return;
  }
  closeTermPopover();
  const id = `term-pop-${entry.id}`;
  const who = CAST[entry.who];
  const root = el('div', { class: 'term-popover', attrs: { id, role: 'tooltip' } }, [
    faceEl(entry.who, 'explaining'),
    el('div', { class: 'term-popover-body' }, [
      el('div', { class: 'term-popover-head' }, [el('b', { text: entry.term }), el('span', { class: 'term-popover-who', text: `${who.name}, ${who.job.toLowerCase()}` })]),
      el('p', { text: entry.plain }),
    ]),
  ]);
  const host = trigger.closest('dialog') ?? document.body;
  host.append(root);
  trigger.setAttribute('aria-expanded', 'true');
  trigger.setAttribute('aria-describedby', id);

  const place = () => {
    const r = trigger.getBoundingClientRect();
    // Some browsers measure `fixed` from the panel it is in, not from the window.
    root.style.left = root.style.top = '0px';
    const origin = root.getBoundingClientRect();
    const w = root.offsetWidth;
    const h = root.offsetHeight;
    const margin = 10;
    const left = Math.max(margin, Math.min(screenW() - w - margin, r.left + r.width / 2 - w / 2));
    const above = r.top - h - 8 >= margin;
    const top = above ? r.top - h - 8 : Math.min(screenH() - h - margin, r.bottom + 8);
    root.style.left = `${Math.round(left - origin.left)}px`;
    root.style.top = `${Math.round(Math.max(margin, top) - origin.top)}px`;
  };
  place();

  const onDown = (e: PointerEvent) => {
    const target = e.target as Node | null;
    if (target && (root.contains(target) || trigger.contains(target))) return;
    closeTermPopover();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeTermPopover();
      trigger.focus();
    }
  };
  const onCancel = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    closeTermPopover();
    trigger.focus();
  };
  const onDismiss = () => closeTermPopover();
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('keydown', onKey, true);
  host.addEventListener('cancel', onCancel, true);
  window.addEventListener('resize', onDismiss);
  window.addEventListener('scroll', onDismiss, true);
  openPopover = {
    root,
    trigger,
    cleanup: () => {
      trigger.removeAttribute('aria-describedby');
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      host.removeEventListener('cancel', onCancel, true);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('scroll', onDismiss, true);
    },
  };
}

/** An inline clickable/tappable telecom term with a hover tooltip and crew popover. */
export function termEl(id: TelecomTermId, label?: string): HTMLButtonElement {
  const entry = BY_ID[id];
  const button = el('button', {
    class: 'field-term',
    text: label ?? entry.term,
    attrs: {
      type: 'button',
      title: `${entry.term}: ${entry.plain}`,
      'aria-expanded': 'false',
      'data-term': id,
    },
  });
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    showTermPopover(button, entry);
  });
  return button;
}

/**
 * Turn known telecom terms inside `text` into inline interactive `termEl`
 * buttons (each term at most once per call, so a sentence never turns into a
 * sea of underlines). Pure text outside browser DOM tests still keeps the
 * exact same visible words.
 */
export function annotateTerms(text: string, allow?: readonly TelecomTermId[]): Array<string | HTMLElement> {
  const allowed = allow ? new Set(allow) : null;
  const used = new Set<TelecomTermId>();
  const parts: Array<string | HTMLElement> = [];
  let rest = text;
  while (rest.length > 0) {
    let best: { index: number; len: number; id: TelecomTermId } | null = null;
    for (const { id, re } of PATTERNS) {
      if (used.has(id) || (allowed && !allowed.has(id))) continue;
      const m = re.exec(rest);
      if (!m) continue;
      if (!best || m.index < best.index || (m.index === best.index && m[0].length > best.len)) {
        best = { index: m.index, len: m[0].length, id };
      }
    }
    if (!best) {
      parts.push(rest);
      break;
    }
    if (best.index > 0) parts.push(rest.slice(0, best.index));
    const matched = rest.slice(best.index, best.index + best.len);
    used.add(best.id);
    parts.push(termEl(best.id, matched));
    rest = rest.slice(best.index + best.len);
  }
  return parts;
}
