import { describe, expect, it } from 'vitest';
import { CAST } from './cast';
import { TELECOM_TERMS, telecomTerm } from './glossary';
import { fieldGlossarySection, rateCardSections } from './rateCard';

describe('field glossary', () => {
  it('defines every telecom term with a plain-English explanation from Gus or Juno', () => {
    expect(TELECOM_TERMS.length).toBeGreaterThanOrEqual(10);
    const ids = new Set<string>();
    for (const entry of TELECOM_TERMS) {
      expect(ids.has(entry.id)).toBe(false);
      ids.add(entry.id);
      expect(telecomTerm(entry.id)).toBe(entry);
      expect(CAST[entry.who]).toBeDefined();
      expect(entry.plain.length).toBeGreaterThan(20);
      expect(entry.plain.endsWith('.')).toBe(true);
    }
  });

  it('appears in the Rate card with every telecom term', () => {
    const section = fieldGlossarySection();
    expect(section.title).toBe('Field glossary');
    expect(section.rows).toHaveLength(TELECOM_TERMS.length);
    expect(rateCardSections().some((s) => s.title === 'Field glossary')).toBe(true);
  });
});
