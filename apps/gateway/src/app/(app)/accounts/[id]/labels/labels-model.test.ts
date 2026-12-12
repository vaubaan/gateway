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
  sharedItems,
  labelSuggestions,
  marksOf,
  qualifierDraftReadBack,
  qualifierLine,
  ruleSides,
  ruleSuggestions,
  sideToday,
  todayLine,
  writtenIdentifiers,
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
    const draft = { ...EMPTY_DRAFT, name: 'Customer', how: 'hand' as const, ticked: ['1'] };
    expect(draftReadBack(draft, draftMatches(ITEMS, draft, 'name'), 'nothing yet')).toBe(
      'customer = web, by hand.',
    );
  });

  it('shows today’s matches of a pattern before saving, on what the plugin matches it against', () => {
    const draft = { ...EMPTY_DRAFT, name: 'live', how: 'pattern' as const, pattern: 'prj_*i' };
    expect(draftMatches(ITEMS, draft, 'identifier').map((i) => i.name)).toEqual(['api']);
    const byName = { ...draft, pattern: 'd*' };
    expect(draftReadBack(byName, draftMatches(ITEMS, byName, 'name'), 'nothing yet')).toBe(
      'live = d*: today docs.',
    );
  });

  it('reads back a pattern leaving names out with "!" as it will be saved', () => {
    const draft = { ...EMPTY_DRAFT, name: 'not-web', how: 'pattern' as const, pattern: '*, !web' };
    expect(draftMatches(ITEMS, draft, 'name').map((i) => i.name)).toEqual(['api', 'docs']);
    const only = { ...draft, pattern: '!web' };
    expect(draftMatches(ITEMS, only, 'name').map((i) => i.name)).toEqual(['api', 'docs']);
  });
});

describe('a label of correspondents, never listed (Gmail)', () => {
  it('reads what the person writes, one per line or comma, lowercased, once each', () => {
    expect(
      writtenIdentifiers('CEO@partner.example\n ceo@partner.example, cfo@partner.example'),
    ).toEqual(['ceo@partner.example', 'cfo@partner.example']);
  });

  it('saves a list written by hand only when it holds something', () => {
    const draft = { ...EMPTY_DRAFT, name: 'partners', how: 'hand' as const };
    expect(draftReady(draft, true)).toBe(false);
    expect(draftReady({ ...draft, written: 'ceo@partner.example' }, true)).toBe(true);
  });

  it('reads the label back: "partners = *@vendor.com, *@vendor.fr." and by hand', () => {
    const base = { ...EMPTY_DRAFT, name: 'Partners' };
    expect(
      qualifierDraftReadBack({ ...base, how: 'pattern', pattern: '*@vendor.com, *@vendor.fr' }),
    ).toBe('partners = *@vendor.com, *@vendor.fr.');
    expect(qualifierDraftReadBack({ ...base, how: 'hand', written: 'ceo@partner.example' })).toBe(
      'partners = ceo@partner.example, by hand.',
    );
    expect(qualifierDraftReadBack({ ...base, how: 'hand' })).toBeNull();
  });

  it('says who each label is given to, and that anyone else is not labelled', () => {
    const labels = [
      line({
        name: 'internal',
        level: 'correspondent',
        qualifies: true,
        pattern: { glob: '*@myorg.com', on: 'identifier' },
      }),
      line({
        name: 'partners',
        level: 'correspondent',
        qualifies: true,
        pattern: { glob: '*@vendor.com', on: 'identifier' },
        identifiers: ['ceo@partner.example'],
      }),
    ];
    expect(qualifierLine(labels, { notLabelled: 'not labelled', anyoneElse: 'anyone else' })).toBe(
      'internal: *@myorg.com · partners: *@vendor.com, ceo@partner.example · not labelled: anyone else',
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
      { name: 'live', level: 'project', pattern: '*-prod', why: 'The live projects.', today: null },
      {
        name: 'protected',
        level: 'project',
        pattern: null,
        why: 'The ones GitHub protects.',
        today: null,
      },
    ]);
    expect(labelSuggestions(suggestions, [...labels, line({ name: 'live' })])).toHaveLength(1);
  });

  it('a label marked by discovery is shown with the items marked so today (GitHub `protected`)', () => {
    const marked = [
      {
        label: { name: 'protected', level: 'branch', marked: 'protected' },
        why: 'The branches GitHub protects today.',
      },
    ];
    const main = {
      id: 'r1',
      ref: 'acme/web:main',
      name: 'main',
      marks: marksOf(marked, { protected: true }),
    };
    const feat = {
      id: 'r2',
      ref: 'acme/web:feat/x',
      name: 'feat/x',
      marks: marksOf(marked, { protected: false }),
    };
    expect(main.marks).toEqual(['protected']);
    expect(feat.marks).toEqual([]);
    expect(marksOf(marked, null)).toEqual([]);
    expect(labelSuggestions(marked, [], [main, feat])).toEqual([
      {
        name: 'protected',
        level: 'branch',
        pattern: null,
        why: 'The branches GitHub protects today.',
        today: [main],
      },
    ]);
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

describe('a rule over two labels given to the same items', () => {
  const line = (name: string, ids: readonly string[]) => ({
    id: name,
    name,
    word: name,
    level: 'branch',
    kind: 'user' as const,
    read_from: null,
    pattern: null,
    by_hand: [],
    items: ITEMS.filter((item) => ids.includes(item.id)).map((item) => ({
      id: item.id,
      ref: item.ref,
      display_name: item.name,
    })),
  });

  it('names the items both are given to today, none when they are apart', () => {
    expect(sharedItems(line('main', ['1']), line('all', ['1', '2', '3']))).toEqual(['web']);
    expect(sharedItems(line('main', ['1']), line('not-main', ['2', '3']))).toEqual([]);
  });
});
