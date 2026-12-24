import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newGame, runDays } from '../sim/game';
import { deserialize, serialize } from '../sim/save';
import { pack, unpack } from './pack';

const same = (value: unknown) => {
  const json = JSON.stringify(value);
  const packed = pack(json);
  expect(unpack(packed)).toBe(json);
  return packed;
};

describe('packing a save', () => {
  it('gives back exactly what went in, whatever the shape', () => {
    const row = (id: number) => ({ id, kind: 'home', at: { x: id, y: 2 }, tags: ['a', null] });
    for (const value of [
      null, 0, 'x', [], {}, [[]], [1, 2, 3], [{}, {}, {}],
      [row(1), row(2), row(3)],
      // Fields that come and go, or change places: packed in runs, or left alone.
      [row(1), row(2), row(3), { ...row(4), more: 1 }, { ...row(5), more: 2 }, { ...row(6), more: 3 }],
      [{ a: 1 }, { b: 1 }, { a: 1 }],
      [{ a: 1, b: 2 }, { b: 2, a: 1 }, { a: 1, b: 2 }],
      [{ a: 1 }, null, { a: 1 }, 7],
      // The same in every row: a value, a list, records.
      [{ a: true, b: [], c: null }, { a: true, b: [], c: null }, { a: true, b: [], c: null }],
      [1, 2, 3].map(() => ({ rows: [row(1), row(2), row(3)], one: row(1) })),
      [1, 2, 3].map((n) => [n, { n }]),
    ]) same(value);
  });

  it('leaves alone what it cannot pack, and plain text it did not write', () => {
    expect(pack('not json')).toBe('not json');
    const odd = JSON.stringify({ '~': [1] });
    expect(unpack(pack(odd))).toBe(odd);
    expect(unpack('{"schemaVersion":4}')).toBe('{"schemaVersion":4}');
    expect(() => unpack('lst-packed-1:{"~":')).toThrow();
  });

  it('makes a real save less than half as long, and the game loads the same', () => {
    const text = readFileSync(new URL('../sim/testing/v4-town.save.json', import.meta.url), 'utf8');
    const state = deserialize(text);
    runDays(state, 60);
    const json = serialize(state);
    const packed = same(JSON.parse(json));
    expect(packed.length).toBeLessThan(json.length / 2);
    expect(serialize(deserialize(unpack(packed)))).toBe(json);
    same(JSON.parse(serialize(newGame(3))));
  });
});
