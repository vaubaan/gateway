/**
 * The start step's plan giving each label one resource type: the type its rules can catch,
 * read from their conditions on `level` or the resources they name exactly; a split when they
 * can catch both.
 */
import { describe, expect, it } from 'vitest';

import type { RuleCondition } from '../../lib/labels/sorting';
import type { AccountSorting, SortingRuleRecord } from '../store/repositories/account-sorting';
import { planLabelTypes, typesARuleCatches } from './label-types';

const GRANT = ['domain', 'list'];
const when = (field: string, glob: string, negated = false): RuleCondition => ({
  field,
  glob,
  negated,
});
const rule = (
  labelId: string | null,
  operator: 'and' | 'or',
  ...conditions: RuleCondition[]
): SortingRuleRecord => ({
  id: `r-${labelId}-${conditions.length}`,
  position: 1,
  labelId,
  operator,
  future: 'auto',
  conditions,
});
const LIVE = [
  { ref: 'acme.com', displayName: 'acme.com', level: 'domain' },
  { ref: '12', displayName: 'newsletter-fr', level: 'list' },
  { ref: '13', displayName: 'old', level: null },
];

describe('typesARuleCatches', () => {
  it('reads the type from the conditions on level', () => {
    expect(typesARuleCatches(rule('a', 'or', when('name', '*')), GRANT, LIVE)).toEqual(GRANT);
    expect(
      typesARuleCatches(rule('a', 'and', when('level', 'list'), when('name', 'n*')), GRANT, LIVE),
    ).toEqual(['list']);
    expect(typesARuleCatches(rule('a', 'and', when('level', 'list', true)), GRANT, LIVE)).toEqual([
      'domain',
    ]);
    expect(
      typesARuleCatches(rule('a', 'or', when('level', 'list'), when('name', 'x')), GRANT, LIVE),
    ).toEqual(GRANT);
    expect(typesARuleCatches(rule('a', 'or', when('level', 'd*')), GRANT, LIVE)).toEqual([
      'domain',
    ]);
  });

  it('reads a placement by hand from the type of the resource it names', () => {
    expect(typesARuleCatches(rule('a', 'or', when('name', 'newsletter-fr')), GRANT, LIVE)).toEqual([
      'list',
    ]);
    expect(typesARuleCatches(rule('a', 'or', when('identifier', 'acme.com')), GRANT, LIVE)).toEqual(
      ['domain'],
    );
    expect(typesARuleCatches(rule('a', 'or', when('name', 'gone')), GRANT, LIVE)).toEqual([]);
    // A resource whose type is not known yet keeps both open.
    expect(typesARuleCatches(rule('a', 'or', when('name', 'old')), GRANT, LIVE)).toEqual(GRANT);
  });
});

describe('planLabelTypes', () => {
  const sorting = (
    rules: SortingRuleRecord[],
    level: string | null = null,
    rootLevel: string | null = 'root',
  ) =>
    ({
      labels: [
        { id: 'root', accountId: 'b', name: '*root', builtin: 'root', level: rootLevel },
        { id: 'a', accountId: 'b', name: 'a', builtin: null, level },
        { id: 'taken', accountId: 'b', name: 'a (lists)', builtin: null, level: 'list' },
      ],
      rules,
    }) as Pick<AccountSorting, 'labels' | 'rules'>;
  const plan = (s: Pick<AccountSorting, 'labels' | 'rules'>, grant = GRANT) =>
    planLabelTypes({
      accountId: 'b',
      grant,
      wordOf: (level) => `${level}s`,
      sorting: s,
      live: LIVE,
    });

  it('does nothing when every label holds one type', () => {
    expect(plan(sorting([rule('a', 'or', when('name', '*'))], 'domain'))).toBeNull();
  });

  it("only writes down root's type, and a one-level plugin's labels' one type", () => {
    const ROOT = { labelId: 'root', name: '*root', level: 'root' };
    expect(plan(sorting([], 'domain', null))).toEqual({
      accountId: 'b',
      filled: [ROOT],
      typed: [],
      split: [],
    });
    expect(plan(sorting([rule('a', 'or', when('name', '*'))], null, null), ['domain'])).toEqual({
      accountId: 'b',
      filled: [ROOT, { labelId: 'a', name: 'a', level: 'domain' }],
      typed: [],
      split: [],
    });
    // A plugin not loaded: root alone, the owner's labels wait for it.
    expect(plan(sorting([], null, null), [])).toEqual({
      accountId: 'b',
      filled: [ROOT],
      typed: [],
      split: [],
    });
  });

  it('gives a label the one type its rules can catch, the first one when they catch nothing', () => {
    expect(plan(sorting([rule('a', 'and', when('level', 'list'))]))).toEqual({
      accountId: 'b',
      filled: [],
      typed: [{ labelId: 'a', name: 'a', level: 'list' }],
      split: [],
    });
    expect(plan(sorting([]))?.typed).toEqual([{ labelId: 'a', name: 'a', level: 'domain' }]);
  });

  it('splits a label whose rules can catch both, its twin named apart from every label', () => {
    expect(
      plan(sorting([rule('a', 'or', when('name', '*')), rule(null, 'or', when('name', '*'))])),
    ).toEqual({
      accountId: 'b',
      filled: [],
      typed: [],
      split: [
        {
          labelId: 'a',
          name: 'a',
          level: 'domain',
          twins: [{ name: 'a (lists) 2', level: 'list' }],
        },
      ],
    });
  });
});
