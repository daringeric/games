import { describe, expect, it } from 'vitest';
import { Camera } from './camera';

const BOARD = { x: -100, y: -100, w: 4000, h: 3000 };
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

function camera(): Camera {
  const cam = new Camera();
  cam.setBounds(BOARD);
  cam.setViewport(1000, 800);
  return cam;
}

/** The screen box around a rectangle of ground. */
function screenBox(cam: Camera, t: { x: number; y: number; w: number; h: number }) {
  const corners = [
    [t.x, t.y],
    [t.x + t.w, t.y],
    [t.x, t.y + t.h],
    [t.x + t.w, t.y + t.h],
  ].map(([x, y]) => cam.worldToScreen(x as number, y as number));
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

describe('Camera', () => {
  it('converts between world and screen both ways', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    cam.zoomAt(300, 200, 1.7);
    const s = cam.worldToScreen(1234, 567);
    const w = cam.screenToWorld(s.x, s.y);
    expect(w.x).toBeCloseTo(1234);
    expect(w.y).toBeCloseTo(567);
  });

  it('fits a target rect inside the insets, as large as it goes and centred', () => {
    const cam = camera();
    // Seen at an angle, so it covers less height than it has depth.
    const target = { x: 1000, y: 500, w: 1600, h: 1300 };
    cam.fit({ top: 100, right: 20, bottom: 40, left: 80 }, target);
    const box = screenBox(cam, target);
    expect(box.x0).toBeGreaterThanOrEqual(80 - 1);
    expect(box.x1).toBeLessThanOrEqual(980 + 1);
    expect(box.y0).toBeGreaterThanOrEqual(100 - 1);
    expect(box.y1).toBeLessThanOrEqual(760 + 1);
    expect((box.x0 + box.x1) / 2).toBeCloseTo((80 + 980) / 2, 0);
    expect((box.y0 + box.y1) / 2).toBeCloseTo((100 + 760) / 2, 0);
    // One way or the other it fills the room.
    expect(Math.max((box.x1 - box.x0) / 900, (box.y1 - box.y0) / 660)).toBeGreaterThan(0.97);
  });

  it('may crop a wide place on a tall screen, unless all of it was asked for', () => {
    const cam = camera();
    cam.setViewport(390, 844);
    const wide = { x: 800, y: 1000, w: 2400, h: 600 };
    cam.fit(NO_INSETS, wide);
    expect(screenBox(cam, wide).x0).toBeLessThan(0);
    cam.fit(NO_INSETS, wide, true);
    const box = screenBox(cam, wide);
    expect(box.x0).toBeGreaterThanOrEqual(-1);
    expect(box.x1).toBeLessThanOrEqual(391);
  });

  it('zooms around the cursor, keeping the point under it fixed', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    const before = cam.screenToWorld(420, 310);
    cam.zoomAt(420, 310, 2);
    const after = cam.screenToWorld(420, 310);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('clamps zoom between the fitted minimum and the maximum', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    cam.zoomAt(500, 400, 1e6);
    expect(cam.scale).toBe(cam.maxScale);
    cam.zoomAt(500, 400, 1e-6);
    expect(cam.scale).toBe(cam.minScale);
    expect(cam.minScale).toBeLessThan(Math.min(1000 / BOARD.w, 800 / BOARD.h));
  });

  it('keeps part of the board on screen however far you pan', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    cam.zoomAt(500, 400, 3);
    cam.panBy(1e6, 1e6);
    const topLeft = cam.worldToScreen(BOARD.x, BOARD.y);
    expect(topLeft.x).toBeLessThan(1000);
    expect(topLeft.y).toBeLessThan(800);
    cam.panBy(-2e6, -2e6);
    const bottomRight = cam.worldToScreen(BOARD.x + BOARD.w, BOARD.y + BOARD.h);
    expect(bottomRight.x).toBeGreaterThan(0);
    expect(bottomRight.y).toBeGreaterThan(0);
  });

  it('spills over the sides of a tall phone screen instead of shrinking the town to a strip', () => {
    const cam = new Camera();
    cam.setBounds(BOARD);
    cam.setViewport(390, 844);
    const target = { x: 0, y: 0, w: 2400, h: 1800 };
    cam.fit(NO_INSETS, target);
    const box = screenBox(cam, target);
    expect(box.x1 - box.x0).toBeGreaterThan(390 * 1.2);
    expect(box.y1 - box.y0).toBeGreaterThan(844 * 0.35);
    expect(box.y1 - box.y0).toBeLessThan(844);
  });

  it('looks down more steeply from afar than up close', () => {
    const cam = camera();
    expect(cam.tiltAt(cam.minScale)).toBeGreaterThan(cam.tiltAt(1.5));
    expect(cam.tiltAt(1.5)).toBeGreaterThan(cam.tiltAt(cam.maxScale));
  });

  it('puts the top of something tall above its foot, and finds the ground behind it', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    cam.centerOn(1500, 1200);
    cam.zoomAt(500, 400, 8);
    const foot = cam.worldToScreen(1500, 1200);
    const top = cam.worldToScreen(1500, 1200, 40);
    expect(top.y).toBeLessThan(foot.y);
    expect(cam.screenToWorld(top.x, top.y).y).toBeLessThan(1200);
    const back = cam.screenToWorld(top.x, top.y, 40);
    expect(back.x).toBeCloseTo(1500);
    expect(back.y).toBeCloseTo(1200);
  });

  it('turns about a screen point, and back to north the short way', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    cam.zoomAt(500, 400, 4);
    const before = cam.screenToWorld(320, 300);
    cam.turnBy(Math.PI * 1.75, 320, 300);
    const after = cam.screenToWorld(320, 300);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    cam.faceNorth();
    for (let t = 0; t < 3000; t += 16) cam.step(t);
    expect(cam.gliding).toBe(false);
    expect(cam.turn).toBeCloseTo(2 * Math.PI);
  });

  it('eases a zoom about the cursor, adding up the turns of a wheel', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    const from = cam.scale;
    const under = cam.screenToWorld(420, 310);
    cam.zoomTo(420, 310, 1.5);
    cam.zoomTo(420, 310, 1.5);
    expect(cam.scale).toBe(from);
    cam.step(0);
    cam.step(16);
    expect(cam.scale).toBeGreaterThan(from);
    expect(cam.scale).toBeLessThan(from * 2.25);
    for (let t = 32; t < 3000; t += 16) cam.step(t);
    expect(cam.scale).toBeCloseTo(from * 2.25);
    const still = cam.screenToWorld(420, 310);
    expect(still.x).toBeCloseTo(under.x);
    expect(still.y).toBeCloseTo(under.y);
  });

  it('follows a moving point through zooms and turns until the player pans', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    cam.zoomAt(500, 400, 6);
    cam.follow(1500, 1200, 520, 420);
    let t = 0;
    const run = (ms: number) => {
      for (const end = t + ms; t < end; t += 16) cam.step(t);
    };
    run(4000);
    cam.zoomTo(0, 0, 1.4);
    cam.turnTo(0.6);
    cam.follow(1520, 1210, 520, 420);
    run(4000);
    const at = cam.worldToScreen(1520, 1210);
    expect(at.x).toBeCloseTo(520, 0);
    expect(at.y).toBeCloseTo(420, 0);
    expect(cam.following).toBe(true);
    cam.panBy(30, 0);
    expect(cam.following).toBe(false);
  });

  it('centers a world point at the middle of the viewport, or at a given screen point', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    cam.centerOn(1500, 1200);
    const mid = cam.worldToScreen(1500, 1200);
    expect(mid.x).toBeCloseTo(500);
    expect(mid.y).toBeCloseTo(400);
    cam.centerOn(1500, 1200, 560, 430);
    const at = cam.worldToScreen(1500, 1200);
    expect(at.x).toBeCloseTo(560);
    expect(at.y).toBeCloseTo(430);
  });

  it('glides to a point over time, easing out, and a pan cancels the glide', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    const start = { x: cam.x, y: cam.y };
    cam.glideTo(2500, 2000, 1000, 400);
    expect(cam.gliding).toBe(true);
    // Nothing moves until the first step.
    expect({ x: cam.x, y: cam.y }).toEqual(start);
    expect(cam.step(1200)).toBe(true);
    const half = cam.worldToScreen(2500, 2000);
    expect(cam.step(1400)).toBe(false);
    expect(cam.gliding).toBe(false);
    const end = cam.worldToScreen(2500, 2000);
    expect(end.x).toBeCloseTo(500);
    expect(end.y).toBeCloseTo(400);
    // Ease-out: past the midpoint of the way at half the time.
    const startScreen = { x: 2500 * cam.scale + start.x, y: 2000 * cam.scale + start.y };
    expect(Math.abs(half.x - startScreen.x)).toBeGreaterThan(Math.abs(end.x - startScreen.x) / 2);

    cam.glideTo(500, 500, 2000, 400);
    cam.step(2100);
    cam.panBy(10, 0);
    expect(cam.gliding).toBe(false);
    const x = cam.x;
    expect(cam.step(2500)).toBe(false);
    expect(cam.x).toBe(x);
  });

  it('moves at once for a zero-length glide', () => {
    const cam = camera();
    cam.fit(NO_INSETS);
    cam.glideTo(1500, 1200, 0, 0);
    expect(cam.gliding).toBe(false);
    expect(cam.worldToScreen(1500, 1200).x).toBeCloseTo(500);
  });
});
