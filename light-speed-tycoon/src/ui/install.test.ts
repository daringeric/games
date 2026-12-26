import { describe, expect, it } from 'vitest';
import { installSteps, installWay } from './install';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  oldMacSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Safari/605.1.15',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0',
};
const way = (userAgent: string, more: Partial<Parameters<typeof installWay>[0]> = {}) => installWay({ installed: false, offered: false, touchPoints: 0, userAgent, ...more });

describe('installWay', () => {
  it('uses the browser’s own window wherever it offers one', () => {
    expect(way(UA.macChrome, { offered: true })).toBe('prompt');
  });

  it('shows the steps in Safari, which offers nothing', () => {
    expect(way(UA.iphone, { touchPoints: 5 })).toBe('homeScreen');
    // An iPad calls itself a Mac.
    expect(way(UA.macSafari, { touchPoints: 5 })).toBe('homeScreen');
    expect(way(UA.macSafari)).toBe('dock');
  });

  it('is not offered where it cannot be done, or is done', () => {
    expect(way(UA.oldMacSafari)).toBeNull();
    expect(way(UA.macChrome)).toBeNull();
    expect(way(UA.firefox)).toBeNull();
    expect(way(UA.iphone, { installed: true })).toBeNull();
    expect(way(UA.macChrome, { installed: true, offered: true })).toBeNull();
  });

  it('names the button to look for', () => {
    expect(installSteps('homeScreen').map((s) => s.text)).toContain('Choose Add to Home Screen');
    expect(installSteps('dock').map((s) => s.text)).toContain('Choose Add to Dock');
  });
});
