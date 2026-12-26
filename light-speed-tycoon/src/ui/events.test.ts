import { describe, expect, it } from 'vitest';
import { newGame } from '../sim/game';
import type { Notice, NoticeKind } from '../sim/types';
import { CAST } from './cast';
import { INSOLVENCY_GRACE_MONTHS, OLT_MAX_CARDS } from '../sim/balance';
import { makeTestState } from '../sim/testing/fixtures';
import { NEWS_WORDS, NOTICE_ALERT, alertsOf, newsOf } from './events';
import { noticeTone } from './overlays';
import { PICTURES } from './pictures';

const KINDS: Record<NoticeKind, true> = {
  cabinetFull: true, serviceLost: true, oltFull: true, insolvencyWarning: true, installsPaused: true, installsResumed: true, rulesUpdated: true,
  paymentDue: true, paymentMissed: true, covenantWarning: true, covenantPenalty: true, creditFrozen: true, covenantCured: true, loanPaidOff: true,
  debtSwept: true, accelerationWarning: true, loansCalled: true, tierRetired: true, priceStep: true, incumbentPromo: true, incumbentPromoEnded: true,
  storm: true, digIn: true, internetFull: true, circuitLive: true, buyoutOffer: true, buyoutLapsed: true, buyersUp: true, buyersDown: true, cablePrice: true, rivalNews: true, cableDown: true, serviceRestored: true, gameOver: true, milestone: true,
};

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

describe('news', () => {
  it('says every notice with a character, a picture and a few words', () => {
    const state = newGame(42);
    for (const kind of Object.keys(KINDS) as NoticeKind[]) {
      const notice: Notice = { id: 1, day: 3, kind, message: 'The whole story.', cabinet: null, milestone: kind === 'milestone' ? 'firstLight' : null };
      const news = newsOf(notice, state);
      expect(words(news.text), news.text).toBeLessThanOrEqual(NEWS_WORDS);
      expect(news.pic in PICTURES).toBe(true);
      expect(news.who! in CAST).toBe(true);
      // The face agrees with the news: nobody smiles at bad news (but the rival).
      if (news.who !== 'rival' && noticeTone(notice) === 'err') expect(['worried', 'alarmed', 'thinking']).toContain(news.mood);
      if (news.who !== 'rival' && noticeTone(notice) === 'ok') expect(news.mood).toBe('delighted');
    }
  });
});

describe('alerts', () => {
  it('has none for a fresh company', () => {
    expect(alertsOf(newGame(42))).toEqual([]);
  });

  it('shows what stands, most pressing first, in a few words each', () => {
    const state = newGame(42);
    state.finance.cash = -500;
    state.sales.installsPaused = true;
    state.sales.incumbentPromos.push(
      { cabinet: 1, startDay: 0, endDay: 40, price: 45, quietUntil: 90, triggerTakePct: 35, answered: false, answeredWithPromo: false },
      { cabinet: 2, startDay: 0, endDay: 40, price: 55, quietUntil: 90, triggerTakePct: 35, answered: true, answeredWithPromo: false },
    );
    const alerts = alertsOf(state);
    expect(alerts.map((a) => a.key)).toEqual(['cash', 'cableDeal']);
    expect(alerts[1]).toMatchObject({ text: 'Cable deal: $45/mo', count: 1, who: 'rival', go: [{ kind: 'openPanel', panel: 'pricing' }] });
    for (const a of alerts) expect(words(a.text)).toBeLessThanOrEqual(NEWS_WORDS);
  });

  it('asks for a line card only while one still fits', () => {
    const state = newGame(42);
    state.network.olt.ponPorts = 0;
    expect(alertsOf(state).map((a) => a.key)).toContain('coFull');
    state.network.olt.cards = OLT_MAX_CARDS;
    expect(alertsOf(state).map((a) => a.key)).not.toContain('coFull');
  });

  it('goes quiet once the company is over', () => {
    const state = newGame(42);
    state.finance.cash = -500;
    state.gameOver = { day: 1, reason: 'insolvent', message: 'Out of cash' };
    expect(alertsOf(state)).toEqual([]);
  });

  it('counts down every close in the red, never hidden behind the standing cash alert', () => {
    const state = makeTestState();
    const notice = { id: 1, day: state.day, kind: 'insolvencyWarning', message: 'x', cabinet: null, milestone: null } as unknown as Notice;
    const texts = Array.from({ length: INSOLVENCY_GRACE_MONTHS - 1 }, (_, i) => {
      state.finance.negativeMonths = i + 1;
      return newsOf(notice, state).text;
    });
    expect(new Set(texts).size).toBe(texts.length);
    expect(texts.at(-1)).toBe('Overdrawn: 1 month left');
    expect(NOTICE_ALERT.insolvencyWarning).toBeUndefined();
  });
});
