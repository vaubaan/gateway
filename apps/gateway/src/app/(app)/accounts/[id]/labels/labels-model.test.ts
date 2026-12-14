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
  qualifierDraftReadBack,
  qualifierLine,
  ruleSides,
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
