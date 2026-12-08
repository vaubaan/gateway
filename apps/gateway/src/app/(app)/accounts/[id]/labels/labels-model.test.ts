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
  ruleSides,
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
