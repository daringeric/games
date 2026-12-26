import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureScreen, screenH, screenW } from './screen';

const page = (width: number, height: number) => ({ getBoundingClientRect: () => ({ width, height }) });

describe('the size of the page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is measured, not what the window says: an unfolded iPhone Duo says it is still folded', () => {
    vi.stubGlobal('window', { innerWidth: 466, innerHeight: 678 });
    expect([screenW(), screenH()]).toEqual([466, 678]);
    expect(measureScreen(page(951, 669))).toBe(true);
    expect([screenW(), screenH()]).toEqual([951, 669]);
  });

  it('says when it changed, and keeps the last size while the page is not laid out', () => {
    measureScreen(page(951, 669));
    expect(measureScreen(page(951, 669))).toBe(false);
    expect(measureScreen(page(0, 0))).toBe(false);
    expect(screenW()).toBe(951);
    expect(measureScreen(page(669, 951))).toBe(true);
    expect([screenW(), screenH()]).toEqual([669, 951]);
  });
});
