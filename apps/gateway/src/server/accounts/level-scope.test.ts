/**
 * The types an account's labels hold (risk model §4.7): an SDK 6 plugin's resource types, the
 * root left out, each in its word; an SDK 5.x plugin's `paths` as declared. No 5.x level is
 * read for an SDK 6 plugin, even one its `paths` still names.
 */
import type { PathsDeclaration, ResourceType } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { draftLevelIssue, grantLevelsOf } from './sorting-declared';
import { labelPathsOf, levelOfLabel, rootWordOf } from './level-scope';
import { unsortedLevelsOf } from './label-placement';

const paths: PathsDeclaration = {
  root: { word: { one: 'account', other: 'accounts' } },
  levels: [
    { entity: 'domain', word: { one: 'domain', other: 'domains' } },
    { entity: 'list', word: { one: 'list', other: 'lists' } },
  ],
  grant: ['domain', 'list'],
  userLabels: [],
  ruleCanName: [],
};

const resourceTypes: ResourceType[] = [
  { id: 'account', word: { one: 'whole account', other: 'whole accounts' } },
  {
    id: 'sending-domain',
    parent: 'account',
    word: { one: 'sending domain', other: 'sending domains' },
  },
  { id: 'list', parent: 'account', word: { one: 'list', other: 'lists' } },
];

const sdk5 = { paths };
const sdk6 = { paths, resourceTypes };

describe('labelPathsOf', () => {
  it('reads an SDK 6 plugin’s resource types, the root left out, each in its word', () => {
    expect(labelPathsOf(sdk6).grant).toEqual(['sending-domain', 'list']);
    expect(grantLevelsOf(labelPathsOf(sdk6))).toEqual([
      { name: 'sending-domain', word: 'sending domain', other: 'sending domains' },
      { name: 'list', word: 'list', other: 'lists' },
    ]);
    expect(unsortedLevelsOf(labelPathsOf(sdk6))).toEqual(['sending-domain', 'list']);
    expect(rootWordOf(sdk6)).toBe('whole account');
  });

  it('places a label of the SDK 6 type, and none of the 5.x level its paths still name', () => {
    const label = (level: string) => ({ builtin: null, level });
    expect(levelOfLabel(labelPathsOf(sdk6), label('sending-domain'))).toBe('sending-domain');
    expect(levelOfLabel(labelPathsOf(sdk6), label('domain'))).toBeNull();
    const draft = (level: string | null) => ({
      labels: [{ name: 'partners', level }],
      rules: [],
    });
    expect(draftLevelIssue(labelPathsOf(sdk6), draft(null) as never)).toBe(
      'partners: say which it holds, sending domain or list; a label holds one type',
    );
    expect(draftLevelIssue(labelPathsOf(sdk6), draft('domain') as never)).toBe(
      'partners: "domain" is not a level a label holds on this account',
    );
    expect(draftLevelIssue(labelPathsOf(sdk6), draft('sending-domain') as never)).toBeNull();
  });

  it('keeps the root type of a plugin that declares nothing below it', () => {
    const rootOnly = { paths, resourceTypes: [resourceTypes[0] as ResourceType] };
    expect(labelPathsOf(rootOnly).grant).toEqual(['account']);
  });

  it('leaves an SDK 5.x plugin’s paths as declared', () => {
    expect(labelPathsOf(sdk5)).toBe(paths);
    expect(rootWordOf(sdk5)).toBe('account');
  });
});
