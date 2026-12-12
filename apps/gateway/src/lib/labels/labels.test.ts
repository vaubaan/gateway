import { describe, expect, it } from 'vitest';

import {
  brokenRules,
  heldLabels,
  labelsOfItem,
  labelsReadBack,
  matchesPattern,
  ruleNever,
  ruleSentence,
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

describe('rules', () => {
  const labels = [
    label({ name: 'web', pattern: { glob: 'web-*', on: 'identifier' } }),
    label({ name: 'ops' }),
    label({ name: 'prod', kind: 'service', readFrom: 'path', word: 'production' }),
    label({ name: 'preview', kind: 'service', readFrom: 'path' }),
  ];

  it('the sentence reads the service word and joins the labels', () => {
    expect(ruleSentence(['preview', 'prod'], labels)).toBe('you cannot mix preview and production');
    expect(ruleSentence(['ops', 'web', 'gone'], labels)).toBe('you cannot mix ops, web and gone');
  });

  it('a mission holds its labels and every label its named items carry now', () => {
    const held = { labels: ['ops'], items: [item('i1', 'web-shop')] };
    expect([...heldLabels(held, labels)].sort()).toEqual(['ops', 'web']);
  });

  it('a rule is broken when the mission holds two of its labels, by name or through an item', () => {
    const rules = [
      { id: 'r1', labels: ['ops', 'web'] },
      { id: 'r2', labels: ['preview', 'prod'] },
    ];
    expect(
      brokenRules({ labels: ['ops'], items: [item('i1', 'web-shop')] }, labels, rules),
    ).toEqual([{ ruleId: 'r1', held: ['ops', 'web'], sentence: 'you cannot mix ops and web' }]);
    expect(brokenRules({ labels: ['ops', 'prod'], items: [] }, labels, rules)).toEqual([]);
  });
});

describe('the read-back line of an account', () => {
  it('reads the patterns and rules back in one short line, the service’s words left to the service', () => {
    const labels = [
      label({ name: 'stable', pattern: { glob: 'main', on: 'identifier' } }),
      label({ name: 'dev', itemIds: ['b'] }),
      label({ name: 'both', pattern: { glob: 'web-*', on: 'name' }, itemIds: ['c'] }),
      label({ name: 'prod', kind: 'service', word: 'production', readFrom: 'path' }),
    ];
    expect(
      labelsReadBack(labels, [{ labels: ['stable', 'dev'] }, { labels: ['dev', 'prod'] }]),
    ).toBe(
      'stable = main · dev = by hand · both = web-*, by hand · stable never with dev · dev never with production',
    );
    expect(labelsReadBack([], [])).toBe('no label of yours · no rule');
    expect(ruleNever(['a', 'b', 'c'], [])).toBe('a never with b or c');
  });
});
