// Tool palette: vertical on the left, a bottom bar at phone width. After the
// tools come the view switches (not tools): the $/ft cost overlay, (round
// 4b) the storm-exposure overlay and, where there is room, whose customer
// each home is (Customers opens it too). MapControls shows one at a time:
// switching one on switches the others off. On an open folding screen
// (book.ts) and on phones the three stand behind one button, Views. Between the
// tools and the views, Plan opens the planning table (planner.ts).

import { el, icon } from './dom';
import { ICONS } from './icons';
import type { ToolId } from './tools';

interface ToolInfo {
  id: ToolId;
  key: string;
  /** On the button: one word, and the rest of it where there is room. */
  name: string;
  more?: string;
  label: string;
  tip: string;
}

export const TOOLS: readonly ToolInfo[] = [
  { id: 'inspect', key: 'I', name: 'Inspect', label: 'Inspect', tip: 'Inspect: hover anything for details, drag to pan. Click the CO or a cabinet to upgrade it' },
  { id: 'aerial', key: 'A', name: 'Aerial', more: ' cable', label: 'Aerial cable', tip: 'Aerial cable: cheap and quick to build, needs poles. Click corner to corner, or drag along streets' },
  { id: 'underground', key: 'U', name: 'Underground', more: ' cable', label: 'Underground cable', tip: 'Underground cable: costs more, no poles needed. Click corner to corner, or drag along streets' },
  { id: 'cabinet', key: 'C', name: 'Cabinet', label: 'Cabinet', tip: 'Cabinet: splits light out to the streets around it. Click one to add a splitter' },
  { id: 'remove', key: 'X', name: 'Remove', label: 'Remove', tip: 'Remove: cancel cable or a cabinet (refunded while permitting)' },
];

/** What a tool button shows: its picture, its name and its key. */
function face(image: string, name: string, more: string, key: string): HTMLElement[] {
  return [
    icon(image),
    el('span', { class: 'tool-name', attrs: { 'aria-hidden': 'true' } }, [name, more ? el('span', { class: 'tool-more', text: more }) : null]),
    el('kbd', { text: key, attrs: { 'aria-hidden': 'true' } }),
  ];
}

export const OVERLAY_KEY = 'O';
/** Round 4b: the storm-exposure overlay's key. */
export const EXPOSURE_KEY = 'E';
/** The view of who every home chose. */
export const PROVIDERS_KEY = 'R';
/** The planning table. */
export const PLAN_KEY = 'P';

export class Toolbar {
  readonly root: HTMLElement;
  /** The $/ft cost overlay switch. */
  readonly overlayButton: HTMLButtonElement;
  /** Round 4b: the storm-exposure overlay switch. */
  readonly exposureButton: HTMLButtonElement;
  /** The switch for who every home chose. */
  readonly providersButton: HTMLButtonElement;
  /** Opens the planning table, where the tools draw for free. */
  readonly planButton: HTMLButtonElement;
  /** Open folding screens and phones: the three switches behind one button. */
  readonly viewsButton: HTMLButtonElement;
  private readonly buttons = new Map<ToolId, HTMLButtonElement>();

  constructor(onPick: (tool: ToolId) => void, onToggleOverlay: () => void = () => {}, onToggleExposure: () => void = () => {}, onToggleProviders: () => void = () => {}, onTogglePlan: () => void = () => {}) {
    this.root = el('nav', { class: 'toolbar pill-card', attrs: { 'aria-label': 'Tools' } });
    for (const tool of TOOLS) {
      const button = el(
        'button',
        {
          class: `btn tool tool-${tool.id}`,
          attrs: {
            type: 'button',
            'aria-label': `${tool.label} (${tool.key})`,
            'aria-pressed': 'false',
            'aria-keyshortcuts': tool.key,
            'data-tip': `${tool.tip} (${tool.key})`,
            'data-tool': tool.id,
          },
          on: { click: () => onPick(tool.id) },
        },
        face(ICONS[tool.id], tool.name, tool.more ?? '', tool.key),
      );
      this.buttons.set(tool.id, button);
      this.root.append(button);
    }
    this.planButton = el(
      'button',
      {
        class: 'btn tool tool-plan',
        attrs: {
          type: 'button',
          'aria-label': `Plan (${PLAN_KEY})`,
          'aria-pressed': 'false',
          'aria-keyshortcuts': PLAN_KEY,
          'data-tip': `Plan: draw a whole network for free, see what it costs, then build it (${PLAN_KEY})`,
          'data-testid': 'plan-toggle',
        },
        on: { click: () => onTogglePlan() },
      },
      face(ICONS.plan, 'Plan', '', PLAN_KEY),
    );
    this.root.append(this.planButton);
    this.overlayButton = el(
      'button',
      {
        class: 'btn tool tool-overlay',
        attrs: {
          type: 'button',
          'aria-label': `Cost overlay (${OVERLAY_KEY})`,
          'aria-pressed': 'false',
          'aria-keyshortcuts': OVERLAY_KEY,
          'data-tip': `Cost overlay: color every street by what a foot of cable costs there (${OVERLAY_KEY})`,
          'data-testid': 'cost-overlay-toggle',
        },
        on: { click: () => onToggleOverlay() },
      },
      face(ICONS.layers, 'Costs', ' by street', OVERLAY_KEY),
    );
    this.exposureButton = el(
      'button',
      {
        class: 'btn tool tool-exposure',
        attrs: {
          type: 'button',
          'aria-label': `Storm exposure overlay (${EXPOSURE_KEY})`,
          'aria-pressed': 'false',
          'aria-keyshortcuts': EXPOSURE_KEY,
          'data-tip': `Storm exposure: color every street by how often storms hit it, sheltered to exposed (${EXPOSURE_KEY})`,
          'data-testid': 'exposure-overlay-toggle',
        },
        on: { click: () => onToggleExposure() },
      },
      face(ICONS.storm, 'Storms', ' by street', EXPOSURE_KEY),
    );
    this.providersButton = el(
      'button',
      {
        class: 'btn tool tool-providers',
        attrs: {
          type: 'button',
          'aria-label': `Who homes chose (${PROVIDERS_KEY})`,
          'aria-pressed': 'false',
          'aria-keyshortcuts': PROVIDERS_KEY,
          'data-tip': `Who homes chose: color every roof by the company they get internet from (${PROVIDERS_KEY})`,
          'data-testid': 'providers-toggle',
        },
        on: { click: () => onToggleProviders() },
      },
      face(ICONS.home, 'Rivals', ' by home', PROVIDERS_KEY),
    );
    // Everywhere else the list has no box of its own: its switches stand in the row with the tools.
    const views = el('div', { class: 'tool-views-list', attrs: { id: 'tool-views-list' }, on: { click: () => this.showViews(false) } }, [this.overlayButton, this.exposureButton, this.providersButton]);
    this.viewsButton = el(
      'button',
      {
        class: 'btn tool tool-views',
        attrs: {
          type: 'button',
          'aria-label': 'Views: costs, storms and rivals',
          'aria-pressed': 'false',
          'aria-expanded': 'false',
          'aria-controls': 'tool-views-list',
          'data-testid': 'views-toggle',
        },
        on: { click: () => this.showViews(!this.root.classList.contains('views-open')) },
      },
      face(ICONS.layers, 'Views', '', ''),
    );
    this.root.append(this.viewsButton, views);
  }

  /** Open or close the list of views (open folding screens). */
  showViews(open: boolean): void {
    this.root.classList.toggle('views-open', open);
    this.viewsButton.setAttribute('aria-expanded', String(open));
    if (open) document.addEventListener('pointerdown', this.pressElsewhere, true);
    else document.removeEventListener('pointerdown', this.pressElsewhere, true);
  }

  private readonly pressElsewhere = (e: Event) => {
    if (!(e.target instanceof Node && this.root.contains(e.target))) this.showViews(false);
  };

  private setView(button: HTMLButtonElement, on: boolean): void {
    button.setAttribute('aria-pressed', String(on));
    const any = [this.overlayButton, this.exposureButton, this.providersButton].some((b) => b.getAttribute('aria-pressed') === 'true');
    this.viewsButton.setAttribute('aria-pressed', String(any));
  }

  select(tool: ToolId): void {
    for (const [id, button] of this.buttons) button.setAttribute('aria-pressed', String(id === tool));
  }

  /** Show the planning table as open, or a plan as waiting on it. */
  setPlan(open: boolean, waiting: boolean): void {
    this.planButton.setAttribute('aria-pressed', String(open));
    this.planButton.classList.toggle('has-plan', waiting && !open);
  }

  /** Show the cost overlay switch as on or off. */
  setOverlay(on: boolean): void {
    this.setView(this.overlayButton, on);
  }

  /** Show the switch for who homes chose as on or off. */
  setProviderView(on: boolean): void {
    this.setView(this.providersButton, on);
  }

  /** Show the storm-exposure overlay switch as on or off. */
  setExposureOverlay(on: boolean): void {
    this.setView(this.exposureButton, on);
  }
}
