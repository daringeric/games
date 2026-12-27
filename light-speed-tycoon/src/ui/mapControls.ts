// Everything the player does on the map: the tool palette, pointer and
// keyboard input routed to tools (clicks, taps and drag-to-draw), the tool
// overlay and the floating quote card, the $/ft cost overlay and its legend,
// the storm-exposure overlay and its legend (round 4b), the view of who every
// home chose and its legend, and the span panel. One of the three shows at a
// time: switching one on (button or key: O for cost, E for exposure, R for
// rivals) switches the others off, legend included. main.ts builds one MapControls, appends
// its toolbar and card, and calls update() every frame; it never reaches into
// the tools itself. Panels of our own (the span panel, the legend) are mounted
// here, next to the map canvas; a click on the CO or a cabinet is passed on
// (deps.office). Esc or a right-click closes it, and a map press closes the span panel
// (a press on another span shows that one instead).
//
// Owner: ui-map workstream. main.ts is owned by the ui-economy workstream and
// only uses the public members below.

import type { Camera } from '../render/camera';
import { costOverlayThresholds, EXPOSURE_BANDS } from '../render/cityLayer';
import type { CostOverlayMode } from '../render/cityLayer';
import type { OverlaySpec } from '../render/overlay';
import type { Pin } from '../render/pins';
import type { Scene } from '../render/scene';
import type { Theme } from '../render/theme';
import { homesByProvider } from '../sim/rivals';
import type { CabinetId, Command, CommandResult, ExposureBand, GameState } from '../sim/types';
import { book, openMap } from './book';
import { el, icon } from './dom';
import { FloatingCard } from './floatingCard';
import { formatPerFt } from './format';
import { ICONS } from './icons';
import { Input } from './input';
import { screenH, screenW } from './screen';
import { SpanPanel } from './spanPanel';
import type { Toasts } from './overlays';
import { providerKey, providerRows } from './providers';
import type { GameSession } from './session';
import { Toolbar } from './toolbar';
import { ToolController, problemNews } from './tools';
import type { ToolId, ToolOutcome, ToolView } from './tools';

export interface MapControlsDeps {
  canvas: HTMLCanvasElement;
  camera: Camera;
  theme: Theme;
  scene: Scene;
  session: GameSession;
  toasts: Toasts;
  /** Watch the work a symbol stands for being built (the inspect tool, on a click). */
  watch?(work: NonNullable<Pin['work']>): boolean;
  /** The CO was clicked, or one cabinet: its window, or the cabinet's card on the map. */
  office?(cabinet?: CabinetId): void;
  /** The map was clicked somewhere else. */
  elsewhere?(): void;
  /** Stop watching (or put the engineer's card away); false when there was nothing to put away. */
  stopWatching?(): boolean;
  /** The Plan button or the P key. */
  togglePlan?(): void;
  /** A drawing tool was picked: true when that starts drawing on the engineer's plan instead. */
  sketch?(tool: ToolId): boolean;
}

/** The planning table (planner.ts) while it is open: the tools see its town and draw on it, and nothing is ordered. */
export interface DrawingBoard {
  ground(tool: ToolId): GameState;
  dispatch(cmd: Command): CommandResult;
  view(view: ToolView, tool: ToolId): ToolView;
  /** The map was tapped with no tool in hand (grid units); true when the table was waiting for a place. */
  tap(x: number, y: number): boolean;
}

/** The game menu as far as map input needs it: Esc and a map press close it first. */
export interface MenuLike {
  readonly isOpen: boolean;
  close(): void;
}

/** The storm-exposure legend's line per band: what it means and where it tends to be. */
export const EXPOSURE_LEGEND: Record<ExposureBand, string> = {
  sheltered: 'sheltered · fewer storms',
  moderate: 'moderate',
  exposed: 'exposed · tree-lined, rural, wooded, town edge',
};

const MODE_LABEL: Record<CostOverlayMode, string> = {
  aerial: 'aerial',
  underground: 'underground',
  cheapest: 'cheaper method per street',
};

type LegendBand = 'green' | 'amber' | 'red' | 'none';

/** The cost legend's rows that a mode can color: aerial never bores, and only aerial can be unbuildable (no poles). */
const LEGEND_ROWS: Record<CostOverlayMode, readonly LegendBand[]> = {
  aerial: ['green', 'none'],
  underground: ['amber', 'red'],
  cheapest: ['green', 'amber', 'red'],
};

export class MapControls {
  /** Tool palette (with the cost overlay switch); main.ts places its root in the page. */
  readonly toolbar: Toolbar;
  /** Floating quote/inspect card; main.ts places its root in the page. */
  readonly card = new FloatingCard();
  /** The span panel (opened by clicking a live span with the inspect tool); mounted next to the map by MapControls. */
  readonly span: SpanPanel;
  /** Legend of the $/ft cost overlay; mounted next to the map by MapControls. */
  readonly legend: HTMLElement;
  /** Round 4b: legend of the storm-exposure overlay (sheltered / moderate / exposed); mounted next to the map. */
  readonly exposureLegend: HTMLElement;
  /** Legend of the view of who every home chose, with how many; mounted next to the map. */
  readonly providerLegend: HTMLElement;
  private readonly legendMode: HTMLElement;
  private readonly tools = new ToolController();
  private readonly pointer = { x: 0, y: 0, onMap: false };
  /**
   * The hover card is put away when a panel opens: 'next' until the opening
   * press reports its position, then held there until the pointer moves.
   */
  private cardHold: 'next' | { x: number; y: number } | null = null;
  /** The tap being handled put its own card away: nothing is pointed at after it. */
  private putAway = false;
  private input: Input | null = null;
  private costOverlay = false;
  /** What to do first with a cable tool (tools.ts prompt). */
  private readonly prompt = el('p', { class: 'tool-prompt pill-card', attrs: { role: 'status', 'data-testid': 'tool-prompt', hidden: '' } });
  private exposureOverlay = false;
  private providerView = false;
  /** The day and customers the providers' legend counts. */
  private providerKey = '';

  /** Shown on the map while no tool is in use: the engineer's idea (ideasPanel.ts). */
  plan: OverlaySpec | null = null;

  /** While the planning table is open, the tools draw there. */
  board: DrawingBoard | null = null;

  /** The town the tools work on: the real one, or the plan's. */
  private get ground(): GameState {
    return this.board?.ground(this.tools.tool) ?? this.deps.session.state;
  }

  constructor(private readonly deps: MapControlsDeps) {
    this.toolbar = new Toolbar(
      (tool) => this.choose(tool),
      () => this.toggleCostOverlay(),
      () => this.toggleExposureOverlay(),
      () => this.toggleProviderView(),
      () => deps.togglePlan?.(),
    );
    this.span = new SpanPanel({
      getState: () => deps.session.state,
      dispatch: (cmd) => deps.session.dispatch(cmd),
      toast: (message, ok, news) => deps.toasts.show(message, ok, undefined, news),
    });
    this.legendMode = el('span', { class: 'cost-legend-mode' });
    this.legend = buildLegend(deps.theme, this.legendMode);
    this.exposureLegend = buildExposureLegend(deps.theme);
    this.providerLegend = buildProviderLegend(() => this.toggleProviderView(false));
    this.mount();
  }

  /** Put our own panels next to the map canvas (once it is in the page). */
  private mount(): void {
    if (this.span.root.isConnected) return;
    const host = this.deps.canvas.parentElement ?? document.getElementById('app');
    if (host) host.append(this.prompt, this.legend, this.exposureLegend, this.providerLegend, this.span.root);
  }

  /** A window opened beside the map: the card about what was pointed at goes. A quote stays, as its order is still to come. */
  lookAway(): void {
    if (this.tools.tool !== 'inspect') return;
    this.tools.clearHover();
    this.pointer.onMap = false;
  }

  /** Start routing pointer and keyboard input to the map (once, after the menu exists). */
  attachInput(menu: MenuLike): void {
    if (this.input) return;
    const { canvas, camera, theme, scene, session } = this.deps;
    const tools = this.tools;
    const pointer = this.pointer;
    const dispatch = (cmd: Command) => (this.board ?? session).dispatch(cmd);
    this.input = new Input(canvas, camera, theme.cell, {
      aim: (screen) => {
        // Building tools aim at the ground: a corner behind a rooftop is still that corner.
        if (tools.tool !== 'inspect' && tools.tool !== 'remove') return null;
        const at = scene.pinAt(screen.x, screen.y)?.pick ?? (tools.tool === 'inspect' ? scene.standingAt(screen.x, screen.y) : null);
        return at && { x: at.x / theme.cell, y: at.y / theme.cell };
      },
      // The inspect card is about what was tapped, so it goes once the map moves under it. A quote stays: the next tap orders it.
      mapMoved: () => {
        if (tools.tool !== 'inspect') return;
        tools.clearHover();
        pointer.onMap = false;
      },
      hover: (grid, screen, touch) => {
        if (this.putAway) {
          this.putAway = false;
          tools.clearHover();
          pointer.onMap = false;
          return;
        }
        if (touch !== undefined) tools.touch = touch;
        pointer.x = screen.x;
        pointer.y = screen.y;
        const hold = this.cardHold;
        if (hold === 'next') this.cardHold = { x: screen.x, y: screen.y };
        else if (hold && (hold.x !== screen.x || hold.y !== screen.y)) this.cardHold = null;
        pointer.onMap = grid !== null && this.cardHold === null;
        if (grid) tools.hoverAt(grid.x, grid.y);
        else tools.clearHover();
      },
      click: (grid, touch, screen) => {
        tools.touch = touch;
        if (tools.tool === 'inspect' && this.board?.tap(grid.x, grid.y)) {
          // That was a place to plan, not something to look at.
          tools.clearHover();
          pointer.onMap = false;
          this.cardHold = 'next';
          this.putAway = touch;
          return;
        }
        const work = tools.tool === 'inspect' ? scene.pinAt(screen.x, screen.y)?.work : undefined;
        if (work && this.deps.watch?.(work)) {
          this.span.close();
          this.pointer.onMap = false;
          this.cardHold = 'next';
          return;
        }
        // A map press puts the span panel away (a press on a span opens that one again below).
        this.span.close();
        const before = touch && pointer.onMap ? tools.inspected(session.state) : null;
        // On the planning table a tap draws at once: it is free, and Undo takes it back.
        const outcome = touch && !this.board ? tools.tap(session.state, dispatch, grid.x, grid.y) : tools.click(this.ground, dispatch, grid.x, grid.y);
        if (outcome?.open !== 'cabinet') this.deps.elsewhere?.();
        this.report(outcome);
        // A finger has no way to point elsewhere: a second tap on the same thing puts its card away.
        this.putAway = before !== null && before === tools.inspected(session.state);
      },
      dragStart: (start, pick, touch) => {
        tools.touch = touch;
        return tools.dragStart(this.ground, start.x, start.y, pick);
      },
      dragMove: (grid, screen) => {
        pointer.x = screen.x;
        pointer.y = screen.y;
        pointer.onMap = true;
        this.cardHold = null;
        tools.dragMove(this.ground, grid.x, grid.y);
      },
      dragEnd: (grid) => {
        this.report(tools.dragEnd(this.ground, dispatch, grid.x, grid.y));
      },
      dragCancel() {
        tools.dragCancel();
      },
      cancel: () => {
        if (menu.isOpen) {
          menu.close();
          return true;
        }
        if (this.span.isOpen) {
          this.span.close();
          return true;
        }
        return tools.cancel() || (this.deps.stopWatching?.() ?? false);
      },
      escape: () => {
        if (tools.tool !== 'inspect') this.pickTool('inspect');
      },
      pickTool: (tool) => this.choose(tool),
      currentTool: () => tools.tool,
      setSpeed: (speed) => session.setSpeed(speed),
      togglePause: () => session.togglePause(),
      toggleOverlay: () => this.toggleCostOverlay(),
      toggleExposureOverlay: () => this.toggleExposureOverlay(),
      toggleProviderView: () => this.toggleProviderView(),
      togglePlan: () => this.deps.togglePlan?.(),
      toggleDetails: () => this.card.toggleDetails(),
    });
  }

  /** Toast what a click, tap or drag did, and open whatever panel it asked for. */
  private report(outcome: ToolOutcome | null): void {
    if (!outcome) return;
    if (outcome.open === 'olt' || outcome.open === 'cabinet') {
      this.deps.office?.(outcome.cabinet);
      // The window (or the cabinet's card) says it all: put the hover card away until the pointer moves again.
      this.pointer.onMap = false;
      this.cardHold = 'next';
    } else if (outcome.open === 'span' && outcome.span !== undefined) {
      this.span.open(this.deps.session.state, outcome.span);
      this.pointer.onMap = false;
      this.cardHold = 'next';
    }
    // What was drawn on the plan is on the map and in its totals already.
    if (this.board && outcome.ok) return;
    if (outcome.message) this.deps.toasts.show(outcome.message, outcome.ok, 'order', outcome.news ?? (outcome.ok ? undefined : problemNews(outcome.message)));
  }

  get tool(): ToolId {
    return this.tools.tool;
  }

  /** Whether the $/ft cost overlay is showing. */
  get costOverlayOn(): boolean {
    return this.costOverlay;
  }

  /** A tool picked by the player: with the engineer's plan on the map, that is what they mean to draw on. */
  private choose(tool: ToolId): void {
    if (tool === 'inspect' || this.board || !this.deps.sketch?.(tool)) this.pickTool(tool);
  }

  pickTool(tool: ToolId): void {
    this.tools.setTool(tool);
    this.toolbar.select(tool);
    this.deps.scene.setPoleOverlay(tool === 'aerial');
    this.deps.scene.setRockEmphasis(tool === 'underground');
    this.syncCostOverlay();
  }

  /** Whether the storm-exposure overlay is showing. */
  get exposureOverlayOn(): boolean {
    return this.exposureOverlay;
  }

  /** Show or hide the $/ft cost overlay (toolbar switch, or the O key). Showing it hides the others. */
  toggleCostOverlay(on = !this.costOverlay): void {
    if (on) {
      if (this.exposureOverlay) this.setExposure(false);
      if (this.providerView) this.setProviders(false);
    }
    this.setCost(on);
  }

  private setCost(on: boolean): void {
    this.costOverlay = on;
    this.toolbar.setOverlay(on);
    this.syncCostOverlay();
  }

  /** Whether the map shows who every home chose. */
  get providerViewOn(): boolean {
    return this.providerView;
  }

  /** Show or hide who every home chose (toolbar switch, the R key, Customers). Showing it hides the street overlays. */
  toggleProviderView(on = !this.providerView): void {
    if (on) {
      if (this.costOverlay) this.setCost(false);
      if (this.exposureOverlay) this.setExposure(false);
    }
    this.setProviders(on);
  }

  private setProviders(on: boolean): void {
    this.providerView = on;
    this.toolbar.setProviderView(on);
    this.deps.scene.setProviderView(on);
    this.providerLegend.hidden = !on;
    if (on) this.countProviders();
    this.placeLegend();
  }

  /** The legend's counts, new each day. */
  private countProviders(): void {
    const { state } = this.deps.session;
    const key = `${state.seed}:${state.town}:${state.day}:${state.sales.connectsTotal}`;
    if (key === this.providerKey) return;
    this.providerKey = key;
    this.providerLegend.querySelector('.providers-key')?.replaceWith(providerKey(providerRows(homesByProvider(state))));
  }

  /** Show or hide the storm-exposure overlay (toolbar switch, or the E key). Showing it hides the others. */
  toggleExposureOverlay(on = !this.exposureOverlay): void {
    if (on) {
      if (this.costOverlay) this.setCost(false);
      if (this.providerView) this.setProviders(false);
    }
    this.setExposure(on);
  }

  private setExposure(on: boolean): void {
    this.exposureOverlay = on;
    this.toolbar.setExposureOverlay(on);
    this.deps.scene.setExposureOverlay(on);
    this.exposureLegend.hidden = !on;
    this.placeLegend();
  }

  /** The overlay prices the active cable tool's method, otherwise each street's cheaper buildable method. */
  private syncCostOverlay(): void {
    const tool = this.tools.tool;
    const mode: CostOverlayMode = tool === 'aerial' || tool === 'underground' ? tool : 'cheapest';
    this.deps.scene.setCostOverlay(this.costOverlay ? mode : null);
    this.legend.hidden = !this.costOverlay;
    this.legendMode.textContent = MODE_LABEL[mode];
    for (const row of this.legend.querySelectorAll<HTMLElement>('li')) row.hidden = !LEGEND_ROWS[mode].includes(row.dataset['band'] as LegendBand);
    this.placeLegend();
  }

  /**
   * Desktop: the legend sits between the toolbar and the zoom buttons (CSS),
   * and who homes chose, which grows a line with every company, beside those
   * buttons. Phones, where the toolbar runs along the bottom and the faces down
   * the left side: on the right, over the toolbar and the month's report.
   */
  private placeLegend(): void {
    const shown = [this.legend, this.exposureLegend, this.providerLegend].filter((legend) => !legend.hidden);
    if (shown.length === 0) return;
    if (book.hold) {
      // Over the faces, at the left edge of the map (book.css).
      for (const { style } of shown) if (style.bottom || style.left) style.bottom = style.left = '';
      return;
    }
    const bar = this.toolbar.root.getBoundingClientRect();
    const phone = bar.height > 0 && bar.top > screenH() / 2;
    const report = phone ? document.querySelector('.panel')?.getBoundingClientRect() : undefined;
    const buttons = phone ? undefined : document.querySelector('.view-controls')?.getBoundingClientRect();
    for (const legend of shown) {
      const beside = legend === this.providerLegend && buttons && buttons.width > 0;
      // A phone on its side has the report on the left only.
      const over = report && report.height > 0 && report.right > screenW() - legend.offsetWidth - 16 ? Math.min(report.top, bar.top) : bar.top;
      const bottom = phone ? `${Math.round(screenH() - over + 8)}px` : beside ? '12px' : '';
      const left = beside ? `${Math.round(buttons.right + 10)}px` : '';
      if (legend.style.bottom !== bottom) legend.style.bottom = bottom;
      if (legend.style.left !== left) legend.style.left = left;
    }
  }

  /** The band the floating card may use: under the HUD, and above the toolbar when it runs along the bottom (phones). */
  private cardSafeArea(): { top: number; bottom: number } {
    if (book.hold) {
      const { top, bottom } = openMap();
      return { top: top + 8, bottom: bottom - 8 };
    }
    const viewH = screenH();
    const hud = document.querySelector('.hud')?.getBoundingClientRect();
    const bar = this.toolbar.root.getBoundingClientRect();
    const top = hud && hud.height > 0 ? hud.bottom + 8 : 0;
    // On a phone the plan's strip stands over the tools.
    const strip = this.board ? document.querySelector('.plan-card')?.getBoundingClientRect() : undefined;
    const over = strip && strip.width > screenW() * 0.6 ? strip.top : bar.top;
    const bottom = bar.height > 0 && bar.top > viewH / 2 ? over - 8 : viewH;
    return { top, bottom };
  }

  /** A new or loaded game replaced the old one: drop any run in progress and close map panels. */
  reset(): void {
    this.tools.cancel();
    this.span.close();
    this.cardHold = null;
  }

  /** Per frame, after scene.sync(state): tool overlay, the floating card and open panels. */
  update(state: GameState): void {
    this.mount();
    const { tool } = this.tools;
    const view = this.board ? this.board.view(this.tools.view(this.ground), tool) : this.tools.view(state);
    this.deps.scene.setOverlay(this.plan && tool === 'inspect' && !this.board ? this.plan : view.overlay);
    const { pointer } = this;
    // Clear of the page or the window buttons down the right side of an open folding screen.
    this.card.render(pointer.onMap ? view.card : null, pointer.x, pointer.y, book.hold ? openMap().right : screenW(), screenH(), this.cardSafeArea());
    // Until there is a quote: a finger has no hover, so the line stands by itself and not at the pointer.
    const says = this.card.root.hidden ? this.tools.prompt(state, this.tools.touch || window.matchMedia('(pointer: coarse)').matches) : null;
    this.prompt.hidden = says === null;
    if (says !== null && this.prompt.textContent !== says) this.prompt.textContent = says;
    this.prompt.dataset['at'] = view.overlay.origin === undefined ? 'start' : 'end';
    this.span.update(state);
    if (this.providerView) this.countProviders();
    this.placeLegend();
  }
}

function legendItem(color: string, text: string): HTMLElement {
  return el('li', {}, [el('span', { class: 'cost-swatch', attrs: { style: `background: ${color}` } }), el('span', { text })]);
}

/**
 * The cost overlay's legend: what each band means in dollars per foot (all-in
 * cable cost before per-order fees; see costOverlayThresholds: aerial reads
 * green, soil bores amber, rock red).
 */
function buildLegend(theme: Theme, mode: HTMLElement): HTMLElement {
  const { green, amber } = costOverlayThresholds();
  const row = (band: LegendBand, color: string, text: string) => {
    const item = legendItem(color, text);
    item.dataset['band'] = band;
    return item;
  };
  return el(
    'aside',
    { class: 'cost-legend pill-card', attrs: { 'aria-label': 'Cost overlay legend', 'data-testid': 'cost-legend', hidden: '' } },
    [
      el('p', { class: 'cost-legend-title' }, ['Cable $/ft · ', mode]),
      el('ul', {}, [
        row('green', theme.cpp.green, `≤ ${formatPerFt(green)} · aerial`),
        row('amber', theme.cpp.amber, `≤ ${formatPerFt(amber)} · bore`),
        row('red', theme.cpp.red, 'more · rock'),
        row('none', theme.costOverlay.none, 'no poles'),
      ]),
    ],
  );
}

/**
 * The storm-exposure overlay's legend: one swatch per band (theme.exposureOverlay),
 * light to dark as storms get likelier (weather.exposureBand of weather.segmentExposure).
 */
function buildExposureLegend(theme: Theme): HTMLElement {
  return el(
    'aside',
    { class: 'cost-legend exposure-legend pill-card', attrs: { 'aria-label': 'Storm exposure legend', 'data-testid': 'exposure-legend', hidden: '' } },
    [
      el('p', { class: 'cost-legend-title' }, ['Storm exposure']),
      el(
        'ul',
        {},
        EXPOSURE_BANDS.map((band) => {
          const item = legendItem(theme.exposureOverlay.band[band], EXPOSURE_LEGEND[band]);
          item.setAttribute('data-band', band);
          return item;
        }),
      ),
    ],
  );
}

/** Who every home chose: a color for each company, with its homes (filled in when it is shown), and a way back. */
function buildProviderLegend(close: () => void): HTMLElement {
  return el('aside', { class: 'cost-legend provider-legend pill-card', attrs: { 'aria-label': 'Who homes chose', 'data-testid': 'provider-legend', hidden: '' } }, [
    el('p', { class: 'cost-legend-title' }, [
      'Who homes chose',
      el('button', { class: 'btn provider-legend-close', attrs: { type: 'button', 'aria-label': 'Back to the usual map' }, on: { click: close } }, [icon(ICONS.close)]),
    ]),
    providerKey([]),
  ]);
}
