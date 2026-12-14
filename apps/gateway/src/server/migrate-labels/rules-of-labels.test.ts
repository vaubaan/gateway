import { describe, expect, it } from 'vitest';

import { cond, rulesOfPattern, withLaterForms, type DraftRule } from './rules-of-labels.ts';

const byHand: DraftRule = {
  labelId: 'critical',
  operator: 'or',
  conditions: [cond('identifier', 'P1')],
  byHand: true,
};

describe('withLaterForms', () => {
  it('Railway: an OR rule gains the environment form of each project condition', () => {
    expect(withLaterForms('railway', [byHand], null)).toEqual([
      { ...byHand, conditions: [cond('identifier', 'P1'), cond('identifier', 'P1:*')] },
    ]);
  });

  it('Railway: an AND rule (a pattern with `!`) is followed by its environment form', () => {
    const [rule] = rulesOfPattern('front', 'web*, !web-old', 'name');
    expect(rule?.operator).toBe('and');
    expect(withLaterForms('railway', [rule as DraftRule], null)).toEqual([
      rule,
      {
        ...rule,
        conditions: [cond('name', 'web*/*'), cond('name', 'web-old/*', true)],
      },
    ]);
  });

  it('Outlook: the rule placing the mailbox catches the calendars, and no other', () => {
    const before: DraftRule = { ...byHand, labelId: 'other', conditions: [cond('name', 'x')] };
    const mine: DraftRule = { ...byHand, labelId: 'mine', operator: 'and' };
    expect(withLaterForms('outlook', [before, mine], 1)).toEqual([
      before,
      mine,
      { ...mine, operator: 'or', conditions: [cond('level', 'calendar')] },
    ]);
    expect(withLaterForms('outlook', [before, mine], null)).toEqual([before, mine]);
  });

  it('another service keeps its rules as they are', () => {
    expect(withLaterForms('github', [byHand], 0)).toEqual([byHand]);
  });
});
