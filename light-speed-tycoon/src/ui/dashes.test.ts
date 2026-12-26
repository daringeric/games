import { describe, expect, it } from 'vitest';

const sources = import.meta.glob(['/src/**/*.{ts,css}', '/index.html', '!/src/**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('game text', () => {
  it('has no em dashes', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    const found = Object.entries(sources).flatMap(([file, text]) =>
      text.split('\n').flatMap((line, i) => (/\u2014|\\u2014|&mdash;|&#8212;/.test(line) ? [`${file}:${i + 1}`] : [])),
    );
    expect(found).toEqual([]);
  });
});
