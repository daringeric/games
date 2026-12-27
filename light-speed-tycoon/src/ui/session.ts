// The running game: owns the GameState, the clock speed, and the only paths by
// which the UI changes state (commands and ticks). It also relays what the sim
// has to say: closed months, new notices, and the end of the game.
//
// Owner: ui-economy workstream.

import { formatDate } from '../sim/calendar';
import { applyCommand, tick } from '../sim/game';
import { noticesAfter } from '../sim/notices';
import type { Command, CommandResult, GameOver, GameState, MonthlyReport, Notice } from '../sim/types';

export type Speed = 0 | 1 | 2 | 4;
export const SPEEDS: readonly Speed[] = [0, 1, 2, 4];

/** Longest frame gap the clock will catch up on (a background tab shouldn't fast-forward months). */
const MAX_FRAME_SECONDS = 0.25;

/** Round 4b: a game as the replace confirms name it: "Otter Junction Fiber in Otter Junction (Mar 4, 2027)". */
export function describeGame(state: GameState): string {
  return `${state.company.name} in ${state.city.name} (${formatDate(state.day)})`;
}

/** Round 4b: the title of a confirm before something replaces the game in play: "Replace Otter Junction Fiber?" */
export function replaceTitle(state: GameState): string {
  return `Replace ${state.company.name}?`;
}

/** The newest notice id a state has ever issued (0 when none): history the player has already seen. */
export function latestNoticeId(state: GameState): number {
  let latest = Math.max(0, state.nextNoticeId - 1);
  for (const notice of state.notices) if (notice.id > latest) latest = notice.id;
  return latest;
}

export class GameSession {
  /** The speed the player set (0: they paused). */
  chosen: Speed = 0;
  /**
   * The one rule for stopping time while the player decides: is a window or a
   * card open? main.ts answers for the whole game, and every <dialog> counts
   * by itself, so a new window has nothing to call. Asked afresh each time
   * rather than remembered: the clock can neither run behind a window nor stay
   * stopped after the last one, however one leads to another.
   */
  windowOpen: () => boolean = () => false;
  /**
   * Bumped by every tick, command and replace: per-frame views can skip work
   * (walking every subscriber, say) while it is unchanged.
   */
  revision = 0;
  /** Speed to resume when unpausing. */
  private resumeSpeed: Exclude<Speed, 0> = 1;
  /**
   * Slows the calendar without changing the player's speed: below 1 while the
   * player watches a crew at work, so a day's work takes long enough to see.
   */
  pace = 1;
  /** Fraction of a day accumulated toward the next tick. */
  private carry = 0;
  /** Highest notice id already handed to the notice listeners. */
  private lastNoticeId: number;
  private readonly playListeners: (() => void)[] = [];
  private readonly monthListeners: ((report: MonthlyReport) => void)[] = [];
  private readonly replaceListeners: (() => void)[] = [];
  private readonly townListeners: (() => void)[] = [];
  private readonly noticeListeners: ((notice: Notice) => void)[] = [];
  private readonly gameOverListeners: ((over: GameOver) => void)[] = [];

  constructor(public state: GameState) {
    // Notices already in a loaded game are history, not news.
    this.lastNoticeId = latestNoticeId(state);
  }

  /** True once the game has ended (insolvency, default or a sale): the clock stays stopped and the sim rejects every command. */
  get isOver(): boolean {
    return this.state.gameOver !== null;
  }

  /** Commands sent to this game so far: with the month, when advice may read differently. */
  edits = 0;

  dispatch(cmd: Command): CommandResult {
    this.edits++;
    const wasOver = this.isOver;
    const { town } = this.state;
    const result = applyCommand(this.state, cmd);
    this.revision++;
    if (this.state.town !== town) for (const fn of this.townListeners) fn();
    this.flushNotices();
    // Selling the company is the one command that ends the game.
    if (!wasOver && this.state.gameOver) {
      this.halt();
      for (const fn of this.gameOverListeners) fn(this.state.gameOver);
    }
    return result;
  }

  /**
   * Advance whole days immediately, regardless of speed. Stops early if the
   * game ends, or after a tick that opened a window (a month close with its
   * briefing), so a long advance stops at that close.
   */
  advanceDays(days: number): void {
    const already = this.held;
    for (let i = 0; i < days && !this.state.gameOver; i++) {
      const state = this.state;
      const before = state.finance.reports.length;
      tick(state);
      this.revision++;
      const reports = state.finance.reports;
      if (reports.length > before) {
        const report = reports[reports.length - 1];
        if (report) for (const fn of this.monthListeners) fn(report);
      }
      this.flushNotices();
      // A listener may have replaced the game; only the game that ticked can end here.
      if (state === this.state && state.gameOver) {
        this.halt();
        for (const fn of this.gameOverListeners) fn(state.gameOver);
      }
      if (!already && this.held) break;
    }
  }

  /** How much of today has passed (0..1): crews on the map are this far through the day's work. */
  get dayFraction(): number {
    return Math.min(1, this.carry);
  }

  /** Called every animation frame with the elapsed real time. One day per second at 1x (times `pace`). */
  update(seconds: number): void {
    const { speed } = this;
    if (speed === 0) return;
    this.carry += Math.min(seconds, MAX_FRAME_SECONDS) * speed * this.pace;
    const days = Math.floor(this.carry);
    this.carry -= days;
    if (days > 0) this.advanceDays(days);
  }

  /** The speed the clock runs at now: 0 while paused, and while a window is open. */
  get speed(): Speed {
    return this.held ? 0 : this.chosen;
  }

  /** Time stands still for an open window; `chosen` takes over again when it closes. */
  get held(): boolean {
    return this.windowOpen();
  }

  /** Change the clock speed. A no-op once the game is over: the day is frozen. */
  setSpeed(speed: Speed): void {
    if (this.state.gameOver) {
      this.halt();
      return;
    }
    this.chosen = speed;
    if (speed === 0) return;
    this.resumeSpeed = speed;
    if (this.held) for (const fn of this.playListeners) fn();
  }

  togglePause(): void {
    this.setSpeed(this.speed === 0 ? this.resumeSpeed : 0);
  }

  /** Put another game in play, paused. Its notice history is not re-announced. */
  replace(state: GameState): void {
    this.state = state;
    this.halt();
    this.lastNoticeId = latestNoticeId(state);
    this.revision++;
    for (const fn of this.replaceListeners) fn();
  }

  /** The player pressed play while a window was open: they are done deciding, so what can be put away should be. */
  onPlay(fn: () => void): void {
    this.playListeners.push(fn);
  }

  onMonthClosed(fn: (report: MonthlyReport) => void): void {
    this.monthListeners.push(fn);
  }

  onReplaced(fn: () => void): void {
    this.replaceListeners.push(fn);
  }

  /** Another town of the same company came into view (the clock runs on). */
  onTownChanged(fn: () => void): void {
    this.townListeners.push(fn);
  }

  /** Every notice the sim posts from now on, once each, oldest first (after each tick and each command). */
  onNotice(fn: (notice: Notice) => void): void {
    this.noticeListeners.push(fn);
  }

  /** The game in play just ended, during a tick or by selling the company (the clock is already stopped). Not called for a game loaded already over. */
  onGameOver(fn: (over: GameOver) => void): void {
    this.gameOverListeners.push(fn);
  }

  private halt(): void {
    this.chosen = 0;
    this.carry = 0;
  }

  private flushNotices(): void {
    for (const notice of noticesAfter(this.state, this.lastNoticeId)) {
      // Mark it seen first, so a listener that dispatches (and so flushes) cannot hear it twice.
      if (notice.id <= this.lastNoticeId) continue;
      this.lastNoticeId = notice.id;
      for (const fn of this.noticeListeners) fn(notice);
    }
  }
}
