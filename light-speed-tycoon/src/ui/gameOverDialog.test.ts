// The game-over dialog's figures (gameOverDialog.ts); its subtitle is checked
// in economy.test.ts.

import { describe, expect, it } from 'vitest';
import { dayOf } from '../sim/calendar';
import type { GameOver } from '../sim/types';
import { formatMoney } from './format';
import { gameOverFacts } from './gameOverDialog';

const ended = (day: number): GameOver => ({ day, reason: 'insolvent', message: 'Out of cash' });

describe('game over in figures', () => {
  it('says how long the company lasted, in months', () => {
    const start = dayOf({ year: 2027, month: 1, day: 1 });
    expect(start).toBe(0);
    expect(gameOverFacts(ended(dayOf({ year: 2027, month: 2, day: 1 }))).map((f) => f.value)).toEqual(['1 month']);
    expect(gameOverFacts(ended(dayOf({ year: 2029, month: 4, day: 1 }))).map((f) => f.value)).toEqual(['27 months']);
  });

  it('leads with the cash left when it is given, in red when below zero', () => {
    const [cash, months] = gameOverFacts(ended(90), -5_000);
    expect(cash).toMatchObject({ pic: 'cash', value: formatMoney(-5_000), tone: 'bad' });
    expect(months!.pic).toBe('calendar');
    expect(gameOverFacts(ended(90), 10)[0]!.tone).toBe('plain');
  });
});
