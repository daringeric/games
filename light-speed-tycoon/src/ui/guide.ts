// How to play: the pop-up that opens the first time somebody plays, and again
// from the menu ("How to play") or a step card's "Show me how". One page a
// step, in the order things have to happen, each with a picture of the real
// map (scripts/guide-pictures.mjs takes them), what to do, and what has to be
// there first. Every figure comes from the game's own constants, so the guide
// cannot drift from the rules.
//
// GUIDE_PAGES is plain data and unit-tested; Guide draws it in a sheet.

import type { Hold } from './book';
import {
  AERIAL_COST_PER_FT,
  CABINET_COST,
  CABINET_REACH_FT,
  CPP_TARGET,
  INCUMBENT_DOWN_MBPS,
  INCUMBENT_PRICE,
  INSOLVENCY_GRACE_MONTHS,
  INTERNET_INCLUDED_MBPS,
  OLT_CARD_COST,
  OLT_PORTS_PER_CARD,
  OLT_START_PON_PORTS,
  PERMIT_DAYS_MAX,
  PERMIT_DAYS_MIN,
  SPLITTER_COST,
  SPLIT_RATIO,
  UNDERGROUND_COST_PER_FT,
} from '../sim/balance';
import { formatGbps } from '../sim/internet';
import './guide.css';
import cablePicture from '../assets/guide/cable.webp?url';
import cabinetPicture from '../assets/guide/cabinet.webp?url';
import crewPicture from '../assets/guide/crew.webp?url';
import growPicture from '../assets/guide/grow.webp?url';
import homesPicture from '../assets/guide/homes.webp?url';
import { CAST, faceEl } from './cast';
import type { CastId, Mood } from './cast';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, icon } from './dom';
import { formatMoney, formatNumber } from './format';
import { pic } from './glance';
import { annotateTerms, closeTermPopover } from './glossary';
import { ICONS } from './icons';
import type { PictureId } from './pictures';
import { toy } from './toys';
import type { ToyId } from './toys';

export type GuidePageId = 'idea' | 'cable' | 'cabinet' | 'play' | 'homes' | 'money' | 'win' | 'grow' | 'team';

/** Words on a picture, at a place on it (percent from the left and the top). */
export interface GuideSpot {
  x: number;
  y: number;
  text: string;
  /** Under the place, pointing up (default: above it, pointing down). */
  below?: boolean;
}

/** One thing on a page: what it looks like in the game, its name and what it does. */
export interface GuideItem {
  look: { pic: PictureId } | { tool: string } | { toy: ToyId } | { face: CastId; mood: Mood } | { speed: string };
  name: string;
  text: string;
}

export interface GuidePage {
  id: GuidePageId;
  /** In the list of steps. */
  name: string;
  title: string;
  /** What has to be there before this step; null on the pages that are not steps. */
  first: string | null;
  text: string;
  picture?: { src: string; alt: string; spots: GuideSpot[] };
  /** Or somebody who has something to say about it. */
  speaker?: { face: CastId; mood: Mood; says: string };
  items: GuideItem[];
  /** Laid out as a chain with arrows (the first page). */
  chain?: boolean;
  /** One more line under it all. */
  note?: string;
}

const weeks = (days: number) => Math.round(days / 7);

/** How the player points, and where the tools and the window buttons are for this screen (`hold`: an open folding screen, book.ts). */
export interface GuideFor {
  touch: boolean;
  narrow: boolean;
  hold?: Hold | null;
}

export function guidePages(by: GuideFor): GuidePage[] {
  const click = by.touch ? 'Tap' : 'Click';
  const where = by.narrow ? 'at the bottom of the screen' : 'on the left of the screen';
  const buttons = by.hold === 'side' ? 'on the right' : by.hold === 'upright' ? 'at the bottom' : 'in the top bar';
  const team = by.hold ? 'at the bottom of the map' : by.narrow ? 'on the left' : 'under the top bar';
  return [
    {
      id: 'idea',
      name: 'How it works',
      title: 'Bring fast internet to a town',
      first: null,
      text: 'You run a new fiber company. Light travels from your central office (the CO) to people’s homes, and homes that buy from you pay every month. Light the whole town, then sell the company: that’s how you win. It takes these, in this order:',
      chain: true,
      items: [
        { look: { pic: 'co' }, name: 'CO', text: 'Already built' },
        { look: { pic: 'ground' }, name: 'Cable', text: 'Runs from the CO' },
        { look: { pic: 'cabinet' }, name: 'Cabinet', text: 'Splits the light' },
        { look: { pic: 'digger' }, name: 'Crew', text: 'Builds it' },
        { look: { pic: 'house' }, name: 'Homes', text: 'Can buy' },
        { look: { pic: 'houseCustomer' }, name: 'Customers', text: 'Pay each month' },
      ],
      note: `Leave one out and the homes after it stay dark. ${click} any underlined fiber term to see what it means.`,
    },
    {
      id: 'cable',
      name: 'Run cable',
      title: 'Run cable out from the CO',
      first: 'Nothing. Your CO is already in town.',
      text: `Pick a cable tool ${where}. ${click} the CO, then the corner where the cable should end. You see the price before you pay.`,
      picture: { src: cablePicture, alt: 'Cable planned along a street from the central office', spots: [
        { x: 32, y: 45, text: `1. ${click} the CO` },
        { x: 54.4, y: 52, text: `2. ${click} the end`, below: true },
      ] },
      items: [
        { look: { tool: 'aerial' }, name: 'Aerial cable', text: `About ${formatMoney(AERIAL_COST_PER_FT)} a foot and quick to build. Needs poles (plus make-ready), and storms can bring it down.` },
        { look: { tool: 'underground' }, name: 'Underground cable', text: `About ${formatMoney(UNDERGROUND_COST_PER_FT)} a foot via underground bore. It’s slower and costs more through rock, but it’s safe from storms.` },
      ],
    },
    {
      id: 'cabinet',
      name: 'Add a cabinet',
      title: 'Put a cabinet on your cable',
      first: 'Cable that runs all the way back to the CO.',
      text: `Cable by itself doesn’t light any homes. A cabinet lights the homes along your cable, up to ${formatNumber(CABINET_REACH_FT)} ft away. The map shows which ones before you pay.`,
      picture: { src: cabinetPicture, alt: 'A cabinet about to be placed, with the streets it will light', spots: [
        { x: 50.8, y: 38, text: 'Cabinet goes here' },
        { x: 40, y: 68, text: 'Green: streets it can reach', below: true },
      ] },
      items: [
        { look: { tool: 'cabinet' }, name: 'Cabinet', text: `About ${formatMoney(CABINET_COST + SPLITTER_COST)}. Serves ${SPLIT_RATIO} customers to start with.` },
        { look: { pic: 'splitter' }, name: 'More customers?', text: `${click} it with the Cabinet tool to add a splitter: ${SPLIT_RATIO} more, for ${formatMoney(SPLITTER_COST)}.` },
      ],
    },
    {
      id: 'play',
      name: 'Start the clock',
      title: 'Press 1x so it gets built',
      first: 'Cable and a cabinet, ordered.',
      speaker: { face: 'crew', mood: 'delighted', says: 'Hit 1x and we’ll dig right in. Boring work, literally!' },
      text: 'The game starts paused, and nothing gets built while it is. Once the clock runs, every job goes through three stages:',
      picture: { src: crewPicture, alt: 'Two crews digging cable into a street', spots: [
        { x: 36, y: 36, text: 'Crews at work' },
        { x: 81, y: 53, text: 'Dashes: still to build', below: true },
      ] },
      items: [
        { look: { pic: 'clock' }, name: '1. Permit', text: `The city takes ${weeks(PERMIT_DAYS_MIN)} to ${weeks(PERMIT_DAYS_MAX)} weeks to approve a cable permit.` },
        { look: { pic: 'digger' }, name: '2. Crew', text: 'Gus’s crew hangs or digs in the cable.' },
        { look: { pic: 'check' }, name: '3. Done', text: 'The street lights up once its cable and cabinet are both finished.' },
      ],
    },
    {
      id: 'homes',
      name: 'Homes sign up',
      title: 'Homes light up, then sign up',
      first: 'Finished cable and a finished cabinet.',
      speaker: { face: 'care', mood: 'delighted', says: 'Once a street lights up, happy neighbors spread the buzz at light speed!' },
      text: 'Look at the roofs. Homes join over the coming months, not all at once, and some wait to see what their neighbors say.',
      picture: { src: homesPicture, alt: 'Streets with gray, amber and red roofs', spots: [
        { x: 28.5, y: 42, text: 'Can buy' },
        { x: 50.6, y: 76, text: 'Customer', below: true },
        { x: 80, y: 63, text: 'No fiber yet', below: true },
      ] },
      items: [
        { look: { pic: 'houseNone' }, name: 'Gray', text: 'No fiber here yet.' },
        { look: { pic: 'house' }, name: 'Amber', text: 'Can buy from you: a passing on your network.' },
        { look: { pic: 'houseCustomer' }, name: 'Red', text: 'Your customer.' },
      ],
    },
    {
      id: 'money',
      name: 'Mind the money',
      title: 'Customers pay you every month',
      first: 'Customers.',
      speaker: { face: 'accountant', mood: 'explaining', says: 'Fill the streets you’ve lit before lighting more. Empty cable makes zero cents!' },
      text: 'Building costs a lot at once; customer bills come in slowly. Each month end you see where the money went, and your next step.',
      items: [
        { look: { pic: 'people' }, name: 'Money in', text: 'What your customers pay every month.' },
        { look: { pic: 'wrench' }, name: 'Money out', text: 'Building, crews, pole rent, internet circuits, repairs and loan payments.' },
        { look: { toy: 'bank' }, name: 'Bank', text: 'Borrow to build faster, and pay it back every month.' },
        { look: { pic: 'warn' }, name: 'Stay above $0', text: `${INSOLVENCY_GRACE_MONTHS} month ends in a row below it and the company closes.` },
      ],
    },
    {
      id: 'win',
      name: 'Win customers',
      title: 'Win homes from the cable company',
      first: 'Homes that can buy (amber roofs).',
      speaker: { face: 'rival', mood: 'delighted', says: 'Everyone here already pays me. Good luck coaxing them off copper!' },
      text: `Most homes already pay the cable company ${formatMoney(INCUMBENT_PRICE)} a month for ${INCUMBENT_DOWN_MBPS} Mbps. Give them a reason to switch. These buttons are ${buttons}:`,
      items: [
        { look: { toy: 'tag' }, name: 'Pricing', text: 'Set plans and prices. Lower prices win more homes, earning less each.' },
        { look: { toy: 'customers' }, name: 'Customers', text: 'Who is happy, your support, and why others stay away.' },
        { look: { toy: 'megaphone' }, name: 'Marketing', text: 'Set a budget. Belle spends it.' },
        { look: { toy: 'trophy' }, name: 'Milestones', text: 'Your goal, and who gets what.' },
        { look: { toy: 'town' }, name: 'Towns', text: 'Make money, then open a second one.' },
      ],
    },
    {
      id: 'grow',
      name: 'Build more',
      title: 'Then build the next block',
      first: 'Cash to build with.',
      text: `Aim for ${formatMoney(CPP_TARGET)} or less for each home you pass. Short streets with lots of homes are the best buys.`,
      picture: { src: growPicture, alt: 'The next streets to build, drawn on the map', spots: [{ x: 50.5, y: 77, text: 'Juno’s next street', below: true }] },
      items: [
        { look: { face: 'engineer', mood: 'delighted' }, name: 'Ask Juno', text: 'Your engineer finds the best streets for the money you want to spend, and can order them for you.' },
        { look: { pic: 'co' }, name: 'CO ports', text: `Every splitter uses one of your ${OLT_START_PON_PORTS} PON ports. Open CO ${buttons} to add ${OLT_PORTS_PER_CARD} more for ${formatMoney(OLT_CARD_COST)}.` },
        { look: { pic: 'globe' }, name: 'Internet', text: `Your CO starts with ${formatGbps(INTERNET_INCLUDED_MBPS)}. Rent more there before it fills up, or evenings get slow.` },
      ],
    },
    {
      id: 'team',
      name: 'Your team',
      title: 'Meet your team',
      first: null,
      speaker: { face: 'engineer', mood: 'delighted', says: 'I’ve got the map, Gus has shovels, Penny watches cash. Let’s shed light!' },
      text: `They stand ${team}. ${click} a face to hear what it has to say. A red dot means something new.`,
      items: [
        { look: { face: 'engineer', mood: 'friendly' }, name: 'Juno', text: 'Bright routes, blueprints, and full cabinets.' },
        { look: { face: 'accountant', mood: 'friendly' }, name: 'Penny', text: 'Tracks every cent and monthly books.' },
        { look: { face: 'banker', mood: 'friendly' }, name: 'Sterling', text: 'Loans, limits, and hard-won approval.' },
        { look: { face: 'crew', mood: 'friendly' }, name: 'Gus', text: 'Jobs, repairs, and boring work, literally.' },
        { look: { face: 'care', mood: 'friendly' }, name: 'Belle', text: 'Keeps folks smiling and phones ringing.' },
        { look: { face: 'investor', mood: 'friendly' }, name: 'Preston', text: 'Backs your growth and eyes the exit.' },
        { look: { face: 'rival', mood: 'friendly' }, name: 'Rex', text: 'The cable boss. Not on your side!' },
      ],
    },
  ];
}

/** Set once the guide has been seen, so it opens by itself only the first time. */
export const GUIDE_KEY = 'lst:guide';

/** ?guide=1 on a debug page shows the first-time guide, which debug pages otherwise skip. */
export function showsFirstGuide(search: string, seen: boolean): boolean {
  const params = new URLSearchParams(search);
  return params.get('debug') === '1' ? params.get('guide') === '1' : !seen;
}

export function guideSeen(): boolean {
  try {
    return window.localStorage.getItem(GUIDE_KEY) !== null;
  } catch {
    // No storage: better to stay quiet than to open on every visit.
    return true;
  }
}

function markSeen(): void {
  try {
    window.localStorage.setItem(GUIDE_KEY, '1');
  } catch {
    // It will open again next time.
  }
}

function lookEl(look: GuideItem['look']): HTMLElement {
  if ('pic' in look) return pic(look.pic);
  if ('tool' in look) return el('span', { class: `guide-tool tool-${look.tool}` }, [icon(ICONS[look.tool as 'aerial' | 'underground' | 'cabinet'])]);
  if ('toy' in look) return toy(look.toy);
  if ('speed' in look) return el('b', { class: 'guide-tool', text: look.speed });
  return faceEl(look.face, look.mood);
}

export interface GuideDeps {
  pointing(): GuideFor;
  /** The clock stops while the guide is up. */
  onOpen(): void;
  onClose(): void;
}

export class Guide {
  private sheet: Sheet | null = null;
  private pages: GuidePage[] = [];
  private at = 0;
  private readonly rail = el('ol', { class: 'guide-rail' });
  private readonly page = el('div', { class: 'guide-page' });

  constructor(private readonly deps: GuideDeps) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    // The sheet reports its closing a moment after it is gone: a reload in between must not bring the guide back.
    if (this.isOpen) markSeen();
    this.sheet?.close();
  }

  open(at: GuidePageId = 'idea'): void {
    if (this.isOpen) return;
    this.pages = guidePages(this.deps.pointing());
    this.deps.onOpen();
    const sheet = openSheet({
      title: 'How to play',
      className: 'guide',
      // A stray click beside it should not cost a first-time player the guide.
      backdropCloses: false,
      onClose: () => {
        closeTermPopover();
        if (this.sheet === sheet) this.sheet = null;
        markSeen();
        this.deps.onClose();
      },
    });
    this.sheet = sheet;
    sheet.body.append(this.rail, this.page);
    sheet.dialog.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (step !== 0 && this.pages[this.at + step]) {
        e.preventDefault();
        this.show(this.at + step);
      }
    });
    this.show(Math.max(0, this.pages.findIndex((p) => p.id === at)), false);
    sheet.actions.querySelector<HTMLElement>('.guide-next')?.focus();
  }

  private show(at: number, focus = true): void {
    closeTermPopover();
    const { sheet, pages } = this;
    const page = pages[at];
    if (!sheet || !page) return;
    this.at = at;
    const last = at === pages.length - 1;
    this.rail.replaceChildren(
      ...pages.map((p, i) =>
        el('li', {}, [
          el('button', { class: `guide-stop${i < at ? ' is-done' : ''}`, attrs: { type: 'button', ...(i === at ? { 'aria-current': 'step' } : {}) }, on: { click: () => this.show(i) } }, [
            el('span', { class: 'guide-dot', text: p.first === null ? '' : String(this.stepOf(p)), attrs: { 'aria-hidden': 'true' } }),
            el('span', { class: 'guide-stop-name', text: p.name }),
          ]),
        ]),
      ),
    );
    this.rail.querySelector('[aria-current]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    const steps = pages.filter((p) => p.first !== null).length;
    const title = el('h3', { class: 'guide-title', text: page.title, attrs: { tabindex: '-1' } });
    this.page.dataset['page'] = page.id;
    this.page.replaceChildren(
      ...[
        page.picture
          ? el('figure', { class: 'guide-picture' }, [
              el('img', { attrs: { src: page.picture.src, alt: page.picture.alt, width: '1200', height: '600' } }),
              ...page.picture.spots.map((s) => el('span', { class: `guide-spot${s.below ? ' is-below' : ''}`, text: s.text, attrs: { style: `--x:${s.x};--y:${s.y}` } })),
            ])
          : null,
        page.speaker
          ? el('figure', { class: `guide-speaker is-${page.speaker.face}` }, [
              faceEl(page.speaker.face, page.speaker.mood),
              el('div', {}, [el('blockquote', { text: page.speaker.says }), el('figcaption', { text: `${CAST[page.speaker.face].name}, ${page.speaker.face === 'rival' ? 'the cable company' : 'your ' + CAST[page.speaker.face].job.toLowerCase()}` })]),
            ])
          : null,
        el('div', { class: 'guide-words' }, [
          page.first === null ? null : el('p', { class: 'guide-kicker', text: `Step ${this.stepOf(page)} of ${steps}` }),
          title,
          page.first === null ? null : el('p', { class: 'guide-first' }, [pic('check', 'pic-small'), el('span', {}, [el('b', { text: 'You need first: ' }), ...annotateTerms(page.first)])]),
          el('p', { class: 'guide-text' }, annotateTerms(page.text)),
        ]),
        el(
          'ul',
          { class: `guide-items${page.chain ? ' is-chain' : page.items.length > 3 ? ' is-pairs' : ''}` },
          page.items.map((item) => {
            const detail = 'face' in item.look && page.id === 'team' ? `${CAST[item.look.face].job}. ${item.text}` : item.text;
            return el('li', { class: 'guide-item' }, [lookEl(item.look), el('div', {}, [el('b', { text: item.name }), el('span', {}, annotateTerms(detail))])]);
          }),
        ),
        page.note ? el('p', { class: 'guide-note', text: page.note }) : null,
      ].filter((x) => x !== null),
    );
    sheet.body.scrollTop = 0;
    this.page.scrollTop = 0;
    sheet.actions.replaceChildren(
      ...[
        at > 0 ? el('button', { class: 'btn sheet-secondary guide-back', text: 'Back', attrs: { type: 'button' }, on: { click: () => this.show(at - 1) } }) : null,
        el('button', { class: 'btn sheet-primary guide-next', text: last ? 'Start building' : 'Next', attrs: { type: 'button' }, on: { click: () => (last ? this.close() : this.show(at + 1)) } }),
      ].filter((x) => x !== null),
    );
    if (focus) title.focus({ preventScroll: true });
  }

  /** Its number among the steps (the first and last pages are not steps). */
  private stepOf(page: GuidePage): number {
    return this.pages.filter((p) => p.first !== null).indexOf(page) + 1;
  }
}
