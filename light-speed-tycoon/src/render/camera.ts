// The map camera: a bird's-eye view of the ground plane that pans, zooms and
// turns. Pure math (no three.js), so it unit-tests in node; MapView copies it
// onto the real camera each frame.
//
// The ground is world pixels (theme.cell per map cell): x runs east, y south,
// and height is up. The camera looks at a ground point (x, y) in the middle of
// the viewport from `scale` (CSS px per world px at that point), a `turn`
// (0 = north up) and a tilt that follows the zoom: high above the town when
// zoomed out, down near the rooftops when zoomed in.
//
// Moves come in two kinds. panBy, zoomAt, turnBy, centerOn and fit act at
// once. zoomTo, turnTo, follow and glideTo ease there over the next frames:
// step() advances them, and any direct move takes over from them. Zooming and
// turning keep a follow going, about the point it holds; panning ends it.

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Camera height above the horizon, in degrees: zoomed out, and zoomed right in. */
const TILT_FAR = 56;
const TILT_NEAR = 34;
/** The zoom range over which the tilt comes down. */
const TILT_FROM_SCALE = 0.45;
const TILT_TO_SCALE = 4.5;
/** Focal length in viewport sizes: long, so the town looks like a model on a table rather than a wide shot. */
const FOCAL = 2.3;
/** How fast an eased zoom, turn or follow closes in (ms to cover ~63% of what is left). */
const EASE_MS = 95;
const FOLLOW_MS = 260;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (t: number) => t * t * (3 - 2 * t);

interface Flight {
  from: { x: number; y: number; scale: number; turn: number };
  to: { x: number; y: number; scale: number; turn: number };
  start: number;
  ms: number;
}

/** Where a glide should end besides its place: a zoom and a turn (default: as they are). */
export interface GlideView {
  scale?: number;
  turn?: number;
}

/** The camera as vectors, for the renderer: position, the point it looks at, and its lens. */
export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
  /** Vertical field of view, degrees. */
  fov: number;
  near: number;
  far: number;
}

export class Camera {
  /** CSS pixels per world pixel at the middle of the view. */
  scale = 1;
  /** The ground point in the middle of the viewport. */
  x = 0;
  y = 0;
  /** Radians the view is turned, 0 with north up; positive looks from further east. */
  turn = 0;
  minScale = 0.1;
  maxScale = 6;
  /** Viewport size in CSS pixels. */
  viewW = 1;
  viewH = 1;
  /** World area the camera keeps in view (the board). */
  private bounds: Bounds = { x: 0, y: 0, w: 1, h: 1 };
  /** A glide in progress (glideTo), or null. */
  private flight: Flight | null = null;
  /** An eased zoom in progress: the scale to reach, about a fixed screen point. */
  private zoomGoal: { sx: number; sy: number; scale: number } | null = null;
  private turnGoal: number | null = null;
  /** A moving ground point to keep at a screen point (follow). */
  private followGoal: { x: number; y: number; sx: number; sy: number } | null = null;
  private lastStep: number | null = null;

  setViewport(w: number, h: number): void {
    this.viewW = Math.max(1, w);
    this.viewH = Math.max(1, h);
    this.clampPlace();
  }

  setBounds(bounds: Bounds): void {
    this.bounds = bounds;
  }

  /** Camera height above the horizon at a zoom, in radians. */
  tiltAt(scale: number): number {
    const t = clamp(Math.log(scale / TILT_FROM_SCALE) / Math.log(TILT_TO_SCALE / TILT_FROM_SCALE), 0, 1);
    return ((TILT_FAR + (TILT_NEAR - TILT_FAR) * smooth(t)) * Math.PI) / 180;
  }

  get tilt(): number {
    return this.tiltAt(this.scale);
  }

  /** Focal length in CSS pixels. */
  private get focal(): number {
    return FOCAL * Math.max(this.viewH, this.viewW * 0.6);
  }

  /** Distance from the camera to the point it looks at, world px. */
  get distance(): number {
    return this.focal / this.scale;
  }

  /** The camera's axes: toward the viewer (d), right (r) and up (u), as [x, up, y]. */
  private axes(): { d: [number, number, number]; r: [number, number, number]; u: [number, number, number] } {
    const e = this.tilt;
    const sa = Math.sin(this.turn);
    const ca = Math.cos(this.turn);
    const ce = Math.cos(e);
    const se = Math.sin(e);
    return { d: [sa * ce, se, ca * ce], r: [ca, 0, -sa], u: [-sa * se, ce, -ca * se] };
  }

  pose(): CameraPose {
    const { d } = this.axes();
    const dist = this.distance;
    return {
      position: [this.x + d[0] * dist, d[1] * dist, this.y + d[2] * dist],
      target: [this.x, 0, this.y],
      fov: (2 * Math.atan(this.viewH / 2 / this.focal) * 180) / Math.PI,
      near: Math.max(4, dist * 0.2),
      far: dist + 9000,
    };
  }

  /** Where a world point shows on screen; `height` lifts it above the ground. */
  worldToScreen(wx: number, wy: number, height = 0): Point {
    const { d, r, u } = this.axes();
    const px = wx - this.x;
    const pz = wy - this.y;
    const f = this.focal;
    const depth = Math.max(1, this.distance - (px * d[0] + height * d[1] + pz * d[2]));
    return {
      x: this.viewW / 2 + (f * (px * r[0] + pz * r[2])) / depth,
      y: this.viewH / 2 - (f * (px * u[0] + height * u[1] + pz * u[2])) / depth,
    };
  }

  /** Screen pixels per world pixel at a ground point: more up close, less toward the top of the view. */
  scaleAt(wx: number, wy: number): number {
    const { d } = this.axes();
    return this.focal / Math.max(1, this.distance - ((wx - this.x) * d[0] + (wy - this.y) * d[2]));
  }

  /** The ground point under a screen point (or the point at `height` above the ground there). */
  screenToWorld(sx: number, sy: number, height = 0): Point {
    const { d, r, u } = this.axes();
    const f = this.focal;
    const px = (sx - this.viewW / 2) / f;
    const py = (this.viewH / 2 - sy) / f;
    const vx = r[0] * px + u[0] * py - d[0];
    // The view never reaches the horizon at the tilts used; the floor guards odd viewports.
    const vy = Math.min(-0.02, u[1] * py - d[1]);
    const vz = r[2] * px + u[2] * py - d[2];
    const dist = this.distance;
    const t = (d[1] * dist - height) / -vy;
    return { x: this.x + d[0] * dist + vx * t, y: this.y + d[2] * dist + vz * t };
  }

  /** The ground the viewport shows: its four corners, clockwise from the top left of the screen. */
  viewCorners(): [Point, Point, Point, Point] {
    return [this.screenToWorld(0, 0), this.screenToWorld(this.viewW, 0), this.screenToWorld(this.viewW, this.viewH), this.screenToWorld(0, this.viewH)];
  }

  /** Screen size of a ground rect seen from the current turn with its middle in the middle of the view. */
  private spanOf(target: Bounds, scale: number): { w: number; h: number; box: { x0: number; x1: number; y0: number; y1: number } } {
    const was = { x: this.x, y: this.y, scale: this.scale };
    this.scale = scale;
    this.x = target.x + target.w / 2;
    this.y = target.y + target.h / 2;
    const pts = rectCorners(target).map((p) => this.worldToScreen(p.x, p.y));
    Object.assign(this, was);
    const box = {
      x0: Math.min(...pts.map((p) => p.x)),
      x1: Math.max(...pts.map((p) => p.x)),
      y0: Math.min(...pts.map((p) => p.y)),
      y1: Math.max(...pts.map((p) => p.y)),
    };
    return { w: box.x1 - box.x0, h: box.y1 - box.y0, box };
  }

  /** The largest zoom at which `test` still holds (it must hold when zoomed far out). */
  private largestScale(test: (scale: number) => boolean): number {
    let lo = Math.log(1e-3);
    let hi = Math.log(this.maxScale * 4);
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (test(Math.exp(mid))) lo = mid;
      else hi = mid;
    }
    return Math.exp(lo);
  }

  /**
   * Fit `target` (default: the whole bounds) into the viewport minus UI
   * insets, north up. Zooming out is allowed until the whole bounds fit with
   * room to spare. `whole`: all of `target` in view, however small that is.
   */
  fit(insets: Insets, target: Bounds = this.bounds, whole = false): void {
    this.stop();
    this.unfollow();
    this.turn = 0;
    const availW = Math.max(1, this.viewW - insets.left - insets.right);
    const availH = Math.max(1, this.viewH - insets.top - insets.bottom);
    const fits = (b: Bounds, both: boolean) => (scale: number) => {
      const s = this.spanOf(b, scale);
      const w = s.w <= availW;
      const h = s.h <= availH;
      return both ? w && h : w || h;
    };
    this.minScale = Math.min(this.maxScale, this.largestScale(fits(this.bounds, true)) * 0.85);
    const contain = this.largestScale(fits(target, true));
    const cover = this.largestScale(fits(target, false));
    // On a tall phone screen a strict fit leaves the town tiny; meet cover halfway.
    const fitted = !whole && cover / contain > 1.6 ? Math.sqrt(contain * cover) : contain;
    this.scale = clamp(fitted, this.minScale, this.maxScale);
    this.x = target.x + target.w / 2;
    this.y = target.y + target.h / 2;
    // Put the middle of what the target covers on screen in the middle of the free area.
    for (let i = 0; i < 4; i++) {
      const pts = rectCorners(target).map((p) => this.worldToScreen(p.x, p.y));
      const mx = (Math.min(...pts.map((p) => p.x)) + Math.max(...pts.map((p) => p.x))) / 2;
      const my = (Math.min(...pts.map((p) => p.y)) + Math.max(...pts.map((p) => p.y))) / 2;
      this.shift({ x: mx, y: my }, { x: insets.left + availW / 2, y: insets.top + availH / 2 });
    }
    this.clampPlace();
  }

  /** Move the ground so that what is at screen point `from` lands on `to`. */
  private shift(from: Point, to: Point): void {
    const a = this.screenToWorld(from.x, from.y);
    const b = this.screenToWorld(to.x, to.y);
    this.x += a.x - b.x;
    this.y += a.y - b.y;
  }

  /**
   * Drag the ground by (dx, dy) screen pixels. Give where the pointer is now
   * so the ground stays stuck to it (far ground moves less than near ground);
   * by default the middle of the view.
   */
  panBy(dx: number, dy: number, sx = this.viewW / 2, sy = this.viewH / 2): void {
    this.stop();
    this.unfollow();
    this.shift({ x: sx - dx, y: sy - dy }, { x: sx, y: sy });
    this.clampPlace();
  }

  /** Multiply the zoom by `factor` at once, keeping the ground point under (sx, sy) fixed. */
  zoomAt(sx: number, sy: number, factor: number): void {
    this.stop();
    const at = this.followGoal ?? { sx, sy };
    this.setScaleAt(at.sx, at.sy, this.scale * factor);
  }

  private setScaleAt(sx: number, sy: number, scale: number): void {
    const before = this.screenToWorld(sx, sy);
    this.scale = clamp(scale, this.minScale, this.maxScale);
    const after = this.screenToWorld(sx, sy);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.clampPlace();
  }

  /** Turn the view by `radians` at once about the ground point at (sx, sy). */
  turnBy(radians: number, sx = this.viewW / 2, sy = this.viewH / 2): void {
    this.stop();
    const at = this.followGoal ?? { sx, sy };
    this.setTurnAt(at.sx, at.sy, this.turn + radians);
  }

  private setTurnAt(sx: number, sy: number, turn: number): void {
    const before = this.screenToWorld(sx, sy);
    this.turn = turn;
    const after = this.screenToWorld(sx, sy);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.clampPlace();
  }

  /** Ease the zoom by `factor` about (sx, sy); repeated calls add up, so a spinning wheel zooms smoothly. */
  zoomTo(sx: number, sy: number, factor: number): void {
    this.flight = null;
    const from = this.zoomGoal?.scale ?? this.scale;
    this.zoomGoal = { sx, sy, scale: clamp(from * factor, this.minScale, this.maxScale) };
  }

  /** Ease the turn by `radians`; repeated calls add up. */
  turnTo(radians: number): void {
    this.flight = null;
    this.turnGoal = (this.turnGoal ?? this.turn) + radians;
  }

  /** Ease round to north at the top, the short way. */
  faceNorth(): void {
    this.flight = null;
    this.turnGoal = Math.round(this.turn / (2 * Math.PI)) * 2 * Math.PI;
  }

  /** Keep easing toward a moving ground point, holding it at screen (sx, sy). Zooming and turning carry on around it. */
  follow(wx: number, wy: number, sx = this.viewW / 2, sy = this.viewH / 2): void {
    this.followGoal = { x: wx, y: wy, sx, sy };
  }

  /** Stop following (the view stays where it is). */
  unfollow(): void {
    this.followGoal = null;
  }

  get following(): boolean {
    return this.followGoal !== null;
  }

  /** Drop eased zooms, turns and glides: the view stays where it is. */
  private stop(): void {
    this.flight = null;
    this.zoomGoal = null;
    this.turnGoal = null;
  }

  /**
   * Center the view on a world point: put it at screen (sx, sy), by default
   * the middle of the viewport (as far as the board's clamp allows).
   */
  centerOn(wx: number, wy: number, sx = this.viewW / 2, sy = this.viewH / 2): void {
    this.stop();
    this.unfollow();
    this.place(wx, wy, sx, sy);
  }

  private place(wx: number, wy: number, sx: number, sy: number): void {
    const at = this.screenToWorld(sx, sy);
    this.x += wx - at.x;
    this.y += wy - at.y;
    this.clampPlace();
  }

  /**
   * Like centerOn, but move there over `ms` milliseconds from `now` (a
   * performance.now() time), zooming and turning on the way when `view` says
   * so; step() advances it each frame. Any direct move cancels it. ms <= 0
   * moves at once.
   */
  glideTo(wx: number, wy: number, now: number, ms: number, sx = this.viewW / 2, sy = this.viewH / 2, view: GlideView = {}): void {
    this.fly(now, ms, () => {
      this.scale = clamp(view.scale ?? this.scale, this.minScale, this.maxScale);
      this.turn = view.turn ?? this.turn;
      this.place(wx, wy, sx, sy);
    });
  }

  /** Like fit, but glide there. */
  glideToFit(insets: Insets, target: Bounds, now: number, ms: number, whole = false): void {
    this.fly(now, ms, () => this.fit(insets, target, whole));
  }

  /** Glide from here to wherever `move` puts the camera. */
  private fly(now: number, ms: number, move: () => void): void {
    this.stop();
    this.unfollow();
    const from = { x: this.x, y: this.y, scale: this.scale, turn: this.turn };
    move();
    const to = { x: this.x, y: this.y, scale: this.scale, turn: this.turn };
    // The short way round.
    from.turn -= Math.round((from.turn - to.turn) / (2 * Math.PI)) * 2 * Math.PI;
    if (ms <= 0 || (from.x === to.x && from.y === to.y && from.scale === to.scale && from.turn === to.turn)) return;
    this.flight = { from, to, start: now, ms };
    Object.assign(this, from);
  }

  /** True while any eased move is under way. */
  get gliding(): boolean {
    return this.flight !== null || this.zoomGoal !== null || this.turnGoal !== null;
  }

  /** Advance eased moves to time `now`; returns whether one is still under way. */
  step(now: number): boolean {
    const dt = this.lastStep === null ? 16 : clamp(now - this.lastStep, 0, 100);
    this.lastStep = now;
    if (this.flight) this.stepFlight(this.flight, now);
    if (this.zoomGoal) {
      const g = this.zoomGoal;
      const left = Math.log(g.scale / this.scale);
      // While following, zoom about what is followed: it stays put.
      const at = this.followGoal ?? g;
      if (Math.abs(left) < 0.002) {
        this.setScaleAt(at.sx, at.sy, g.scale);
        this.zoomGoal = null;
      } else {
        this.setScaleAt(at.sx, at.sy, this.scale * Math.exp(left * (1 - Math.exp(-dt / EASE_MS))));
      }
    }
    if (this.turnGoal !== null) {
      const left = this.turnGoal - this.turn;
      const done = Math.abs(left) < 0.002;
      const at = this.followGoal ?? { sx: this.viewW / 2, sy: this.viewH / 2 };
      this.setTurnAt(at.sx, at.sy, done ? this.turnGoal : this.turn + left * (1 - Math.exp(-dt / EASE_MS)));
      if (done) this.turnGoal = null;
    }
    if (this.followGoal && !this.flight) {
      const g = this.followGoal;
      const at = this.screenToWorld(g.sx, g.sy);
      const k = 1 - Math.exp(-dt / FOLLOW_MS);
      if (Math.hypot(g.x - at.x, g.y - at.y) * this.scale > 0.05) {
        this.x += (g.x - at.x) * k;
        this.y += (g.y - at.y) * k;
        this.clampPlace();
      }
    }
    return this.gliding;
  }

  private stepFlight(f: Flight, now: number): void {
    const t = clamp((now - f.start) / f.ms, 0, 1);
    if (t >= 1) {
      this.flight = null;
      Object.assign(this, f.to);
      this.clampPlace();
      return;
    }
    // Ease out (cubic): fast start, gentle arrival.
    const k = 1 - (1 - t) ** 3;
    const { from, to } = f;
    this.scale = from.scale * (to.scale / from.scale) ** k;
    this.turn = from.turn + (to.turn - from.turn) * k;
    // Zooming about the one point that both views share keeps the move steady instead of sliding past the place.
    const ratio = from.scale / to.scale;
    const m = Math.abs(ratio - 1) < 0.02 ? k : (1 - from.scale / this.scale) / (1 - ratio);
    this.x = from.x + (to.x - from.x) * m;
    this.y = from.y + (to.y - from.y) * m;
  }

  /** Keep the board under the middle of the view (give or take a third of a screen) so it can't be lost. */
  private clampPlace(): void {
    const b = this.bounds;
    const slack = Math.min(this.viewW, this.viewH) / 3 / this.scale;
    this.x = clamp(this.x, b.x - slack, b.x + b.w + slack);
    this.y = clamp(this.y, b.y - slack, b.y + b.h + slack);
  }
}

function rectCorners(b: Bounds): [Point, Point, Point, Point] {
  return [
    { x: b.x, y: b.y },
    { x: b.x + b.w, y: b.y },
    { x: b.x + b.w, y: b.y + b.h },
    { x: b.x, y: b.y + b.h },
  ];
}
