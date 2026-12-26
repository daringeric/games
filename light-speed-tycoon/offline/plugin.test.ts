import { describe, expect, it } from 'vitest';
import { offlineList } from './plugin';

const build = (more: [string, string][] = []) => new Map([['index.html', '<html>'], ['assets/index-abc.js', 'play()'], ['icon-192.png', 'icon'], ['og-image.jpg', 'big'], ['shot-wide.jpg', 'big'], ...more]);

describe('offlineList', () => {
  it('keeps the whole game, the page as the folder it is served at, and not the pictures for other sites', () => {
    expect(offlineList(build(), 'worker').files).toEqual(['assets/index-abc.js', 'icon-192.png', './']);
  });

  it('is another version when a kept file or the worker changed, and only then', () => {
    const { version } = offlineList(build(), 'worker');
    expect(offlineList(build(), 'worker').version).toBe(version);
    expect(offlineList(build([['og-image.jpg', 'other']]), 'worker').version).toBe(version);
    expect(offlineList(build([['index.html', '<html lang>']]), 'worker').version).not.toBe(version);
    expect(offlineList(build([['icon-192.png', 'other']]), 'worker').version).not.toBe(version);
    expect(offlineList(build(), 'worker 2').version).not.toBe(version);
  });
});
