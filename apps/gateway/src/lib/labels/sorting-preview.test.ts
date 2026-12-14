import { describe, expect, it } from 'vitest';

import { resourceFields, type SortingRule } from './sorting';
import { newLabelKey, sortingPreview, type PreviewResource } from './sorting-preview';

const resource = (ref: string): PreviewResource => ({
  ref,
  name: ref,
  read: resourceFields({ ref, displayName: ref }),
});
const rule = (labelId: string | null, ...globs: string[]): SortingRule => ({
  labelId,
  operator: 'or',
  conditions: globs.map((glob) => ({ field: 'name', glob, negated: false })),
});
const RESOURCES = ['main', 'release/1', 'feature/x', 'docs'].map(resource);

describe('sortingPreview', () => {
  it('lists what moves in and out of each label, and the labels touched', () => {
    const before = [rule('prod', 'main')];
    const after = [rule('prod', 'main', 'release/*'), rule(newLabelKey('dev'), 'feature/*')];
    const preview = sortingPreview(before, after, RESOURCES);
    expect(preview.moves.map((m) => [m.ref, m.before, m.after])).toEqual([
      ['release/1', null, 'prod'],
      ['feature/x', null, 'new:dev'],
    ]);
    expect(new Set(preview.touched)).toEqual(new Set(['prod', 'new:dev']));
    expect(preview.noLabel).toBe(1);
  });

  it('counts what each rule catches, first match winning, and marks a rule an earlier one shadows', () => {
    const after = [rule('prod', '*'), rule('dev', 'feature/*'), rule('docs', 'nothing-matches')];
    const preview = sortingPreview(after, after, RESOURCES);
    expect(preview.rules).toEqual([
      { catches: 4, shadowed: false },
      { catches: 0, shadowed: true },
      { catches: 0, shadowed: false },
    ]);
    expect(preview.moves).toEqual([]);
    expect(preview.noLabel).toBe(0);
  });

  it('sends a resource to no label when a "no label" rule catches it first', () => {
    const after = [rule(null, 'docs'), rule('all', '*')];
    const preview = sortingPreview([rule('all', '*')], after, RESOURCES);
    expect(preview.moves.map((m) => [m.ref, m.before, m.after])).toEqual([['docs', 'all', null]]);
    expect(preview.touched).toEqual(['all']);
  });
});
