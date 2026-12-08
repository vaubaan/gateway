/**
 * What the labels editors read back before saving (intent scope-a-mission-with-my-own-labels,
 * "Label what an account holds", "Keep apart what never goes in the same mission").
 */
import { describe, expect, it } from 'vitest';

import {
  canNameText,
  draftMatches,
  draftReadBack,
  draftReady,
  EMPTY_DRAFT,
  labelSuggestions,
  ruleSides,
  ruleSuggestions,
  sideToday,
  todayLine,
  type LabelLine,
} from './labels-model';

const ITEMS = [
  { id: '1', ref: 'prj_web', name: 'web' },
  { id: '2', ref: 'prj_api', name: 'api' },
  { id: '3', ref: 'prj_docs', name: 'docs' },
];
const LEVELS = [
  { entity: 'project', word: { one: 'project', other: 'projects' } },
  { entity: 'env', word: { one: 'environment', other: 'environments' } },
];

function line(overrides: Partial<LabelLine> & { name: string }): LabelLine {
  return {
    id: `l-${overrides.name}`,
    word: overrides.name,
    level: 'project',
    kind: 'user',
    read_from: null,
    pattern: null,
    by_hand: [],
    items: [],
    ...overrides,
  };
}

describe('the "+ New label" editor', () => {
  it('chooses nothing in advance, and saves only a name with a way to give it', () => {
    expect(EMPTY_DRAFT.how).toBeNull();
    expect(draftReady(EMPTY_DRAFT)).toBe(false);
    expect(draftReady({ ...EMPTY_DRAFT, name: 'customer', how: 'hand' })).toBe(false);
    expect(draftReady({ ...EMPTY_DRAFT, name: 'customer', how: 'hand', ticked: ['1'] })).toBe(true);
  });

  it('reads the label back before saving: "customer = web, by hand"', () => {
    const draft = { name: 'Customer', how: 'hand' as const, pattern: '', ticked: ['1'] };
    expect(draftReadBack(draft, draftMatches(ITEMS, draft, 'name'), 'nothing yet')).toBe(
      'customer = web, by hand.',
    );
  });

  it('shows today’s matches of a pattern before saving, on what the plugin matches it against', () => {
    const draft = { name: 'live', how: 'pattern' as const, pattern: 'prj_*i', ticked: [] };
    expect(draftMatches(ITEMS, draft, 'identifier').map((i) => i.name)).toEqual(['api']);
    const byName = { ...draft, pattern: 'd*' };
    expect(draftReadBack(byName, draftMatches(ITEMS, byName, 'name'), 'nothing yet')).toBe(
      'live = d*: today docs.',
    );
  });
});

describe('the labels and rules read back', () => {
  it('says what each item carries today, and which carry none', () => {
    const labels = [
      line({ name: 'customer', items: [{ id: '1', ref: 'prj_web', display_name: 'web' }] }),
      line({ name: 'prod', kind: 'service', word: 'production', read_from: 'path', level: 'env' }),
    ];
    expect(todayLine(ITEMS, labels, { none: 'none', unlabelled: 'unlabelled' })).toBe(
      'web → customer · api, docs unlabelled',
    );
  });

  it('offers only what the plugin declares a rule may name, and reads each side today', () => {
    const labels = [
      line({ name: 'customer', items: [{ id: '1', ref: 'prj_web', display_name: 'web' }] }),
      line({ name: 'dev', kind: 'service', word: 'development', read_from: 'path', level: 'env' }),
    ];
    expect(canNameText(labels, ['project', 'env'], LEVELS, ['project'])).toBe(
      'one of your project labels, or development',
    );
    expect(canNameText(labels, ['project'], LEVELS, ['project'])).toBe(
      'one of your project labels',
    );
    expect(sideToday(labels[0]!, LEVELS, 'nothing yet')).toBe('web');
    expect(sideToday(labels[1]!, LEVELS, 'nothing yet')).toBe('every development environment');
  });

  it('reads a rule back in the order the account lists it once saved, whichever side came first', () => {
    const stable = line({ name: 'stable' });
    const dev = line({ name: 'dev' });
    expect(ruleSides(stable, dev).map((side) => side.name)).toEqual(['dev', 'stable']);
    expect(ruleSides(dev, stable).map((side) => side.name)).toEqual(['dev', 'stable']);
  });
});

describe('what the plugin suggests, shown until the owner has it', () => {
  const suggestions = [
    {
      rule: { apart: ['preview', 'prod'] as [string, string] },
      why: 'Keep tries away from production.',
    },
    { label: { name: 'live', level: 'project', pattern: '*-prod' }, why: 'The live projects.' },
    { label: { name: 'protected', level: 'project' }, why: 'The ones GitHub protects.' },
    { rule: { apart: ['live', 'preview'] as [string, string] }, why: 'Never both.' },
  ];
  const labels = [
    line({ name: 'prod', word: 'production', kind: 'service', read_from: 'path' }),
    line({ name: 'preview', kind: 'service', read_from: 'path' }),
  ];

  it('offers each label the account does not have, by pattern or by hand', () => {
    expect(labelSuggestions(suggestions, labels)).toEqual([
      { name: 'live', level: 'project', pattern: '*-prod', why: 'The live projects.' },
      { name: 'protected', level: 'project', pattern: null, why: 'The ones GitHub protects.' },
    ]);
    expect(labelSuggestions(suggestions, [...labels, line({ name: 'live' })])).toHaveLength(1);
  });

  it("reads a rule in the service's words, and says which label it needs first", () => {
    expect(ruleSuggestions(suggestions, labels, [])).toEqual([
      {
        apart: ['preview', 'prod'],
        never: 'preview never with production',
        why: 'Keep tries away from production.',
        missing: [],
      },
      {
        apart: ['live', 'preview'],
        never: 'live never with preview',
        why: 'Never both.',
        missing: ['live'],
      },
    ]);
  });

  it('is gone once the account has the rule, whatever its order', () => {
    expect(ruleSuggestions(suggestions, labels, [{ labels: ['prod', 'preview'] }])).toHaveLength(1);
  });
});
