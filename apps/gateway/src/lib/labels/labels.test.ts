import { describe, expect, it } from 'vitest';

import {
  CORRESPONDENT_NAME_RULE,
  isCorrespondentName,
  labelsOfItem,
  matchesPattern,
  serviceLabelOfItem,
  type LabelDefinition,
} from './labels';

function label(overrides: Partial<LabelDefinition> & { name: string }): LabelDefinition {
  return {
    id: `lbl_${overrides.name}`,
    level: 'project',
    kind: 'user',
    word: null,
    readFrom: null,
    pattern: null,
    itemIds: [],
    ...overrides,
  };
}

const item = (id: string, ref: string, displayName = ref) => ({ id, ref, displayName });

describe('matchesPattern', () => {
  it.each([
    ['web-*', 'web-front', true],
    ['web-*', 'WEB-front', true],
    ['web-*', 'api-front', false],
    ['*-prod', 'shop-prod', true],
    ['*-prod', 'shop-prod-old', false],
    ['a*b*c', 'axxbyyc', true],
    ['a*b*c', 'acb', false],
    ['a*a', 'a', false],
    ['*', '', true],
    ['exact', 'exact', true],
    ['exact', 'exactly', false],
    ['web.(x)+', 'web.(x)+', true],
    // A glob starting with "!" leaves out what it matches; "!" globs only start from "*".
    ['*, !main', 'feature/x', true],
    ['*, !main', 'main', false],
    ['*, !main', 'MAIN', false],
    ['!main', 'staging', true],
    ['!main', 'main', false],
    ['!main, !release-*', 'release-1', false],
    ['feat*, !feat/old*', 'feat/new', true],
    ['feat*, !feat/old*', 'feat/old-1', false],
    ['feat*, !feat/old*', 'fix/a', false],
    ['*, ! main', 'main', false],
    ['!', 'main', false],
  ])('%s against %s is %s', (glob, value, expected) => {
    expect(matchesPattern(glob, value)).toBe(expected);
  });
});

describe('what an item carries', () => {
  const labels = [
    label({ name: 'web', pattern: { glob: 'web-*', on: 'identifier' } }),
    label({ name: 'billing', pattern: { glob: '*billing*', on: 'name' } }),
    label({ name: 'ops', itemIds: ['i3'] }),
    label({
      name: 'preview',
      kind: 'service',
      readFrom: 'discovery',
      itemIds: ['i2'],
    }),
  ];

  it('a pattern on the identifier or the name, a label given by hand or by discovery', () => {
    expect(labelsOfItem(item('i1', 'web-shop', 'Shop billing'), labels)).toEqual([
      'web',
      'billing',
    ]);
    expect(labelsOfItem(item('i2', 'api'), labels)).toEqual(['preview']);
    expect(labelsOfItem(item('i3', 'jobs'), labels)).toEqual(['ops']);
  });

  it('only a service label given by discovery qualifies a risk', () => {
    expect(serviceLabelOfItem({ id: 'i2' }, labels)).toBe('preview');
    expect(serviceLabelOfItem({ id: 'i3' }, labels)).toBeNull();
  });
});

describe('a correspondent label name', () => {
  it('accepts every name the hint allows, the 5.x hint refused some of them', () => {
    expect(CORRESPONDENT_NAME_RULE).toBe('a label needs a name, never starting with *');
    for (const name of [
      'partners',
      'my_team',
      'Partners Europe',
      'unlabelled',
      'é-clients',
      ' x ',
    ]) {
      expect(isCorrespondentName(name)).toBe(true);
    }
  });

  it('refuses an empty name, one starting with *, and a control character', () => {
    for (const name of ['', '   ', '*root', ' *x', 'a\tb']) {
      expect(isCorrespondentName(name)).toBe(false);
    }
  });
});
