import { describe, expect, it } from 'vitest';
import { ART, CAST, MOODS } from './cast';

describe('the cast', () => {
  it('has art for every mood of every character, and nothing else', () => {
    const wanted = Object.keys(CAST).flatMap((id) => MOODS.map((mood) => `${id}-${mood}`));
    expect([...ART.keys()].sort()).toEqual(wanted.sort());
  });
});
