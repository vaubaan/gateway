/**
 * The types an account's labels hold (risk model §4.7): an SDK 6 plugin's resource types, the
 * root left out, each in its word; a plugin without resource types (SDK 5.x) has root alone.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../../tests/support/plugins/repository';
import { draftLevelIssue, fieldsOf, grantLevelsOf } from './sorting-declared';
import { labelPathsOf, levelOfLabel, rootWordOf } from './level-scope';
import { unsortedLevelsOf } from './label-placement';

const resourceTypes: ResourceType[] = [
  { id: 'account', word: { one: 'whole account', other: 'whole accounts' } },
  {
    id: 'sending-domain',
    parent: 'account',
    word: { one: 'sending domain', other: 'sending domains' },
  },
  { id: 'list', parent: 'account', word: { one: 'list', other: 'lists' } },
];

const sdk6 = { resourceTypes };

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

  it('places a label of the SDK 6 type, and none of a level it does not declare', () => {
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
    const rootOnly = { resourceTypes: [resourceTypes[0] as ResourceType] };
    expect(labelPathsOf(rootOnly).grant).toEqual(['account']);
  });

  it('labels each type by hand and by a pattern on its name, its example when it declares one', () => {
    const [root, domain, list] = resourceTypes as [ResourceType, ResourceType, ResourceType];
    const typed = { resourceTypes: [root, { ...domain, example: '*.acme.com' }, list] };
    expect(labelPathsOf(typed).userLabels).toEqual([
      { level: 'sending-domain', pattern: { on: 'name', example: '*.acme.com' }, byHand: true },
      { level: 'list', byHand: true },
    ]);
    expect(labelPathsOf(typed).ruleCanName).toEqual(['sending-domain', 'list']);
    const rootOnly = { resourceTypes: [{ ...root, example: 'acme-*' }] };
    expect(labelPathsOf(rootOnly).userLabels).toEqual([
      { level: 'account', pattern: { on: 'name', example: 'acme-*' }, byHand: true },
    ]);
    expect(labelPathsOf(rootOnly).ruleCanName).toEqual(['account']);
  });

  it('declares no service label, qualifying level, single resource, 5.x rule field nor preset', () => {
    const view = labelPathsOf(sdk6);
    expect(Object.keys(view).sort()).toEqual([
      'grant',
      'levels',
      'presets',
      'root',
      'ruleCanName',
      'userLabels',
    ]);
    expect(view.presets).toEqual([]);
    expect(view.userLabels.some((user) => 'qualifies' in user)).toBe(false);
  });

  it('words the name field as the label types share it, else name', () => {
    const [root, domain, list] = resourceTypes as [ResourceType, ResourceType, ResourceType];
    const address = (type: ResourceType) => ({ ...type, nameWord: 'address' });
    const shared = { resourceTypes: [root, address(domain), address(list)] };
    expect(labelPathsOf(shared).nameWord).toBe('address');
    const mixed = { resourceTypes: [root, address(domain), list] };
    expect(labelPathsOf(mixed)).not.toHaveProperty('nameWord');
    const named = { resourceTypes: [root, { ...domain, nameWord: 'name' }, list] };
    expect(labelPathsOf(named)).not.toHaveProperty('nameWord');
    // The root's word names no label's field when types sit below it.
    const rootWord = { resourceTypes: [{ ...root, nameWord: 'login' }, domain, list] };
    expect(labelPathsOf(rootWord)).not.toHaveProperty('nameWord');
  });

  it('refuses a tree with no root', () => {
    const [, domain] = resourceTypes as [ResourceType, ResourceType];
    const rootless = { resourceTypes: [{ ...domain, parent: 'list' }] };
    expect(() => labelPathsOf(rootless)).toThrow('resourceTypes: no root');
  });

  it('gives a plugin without resource types (SDK 5.x) root alone, in the gateway’s word', () => {
    expect(labelPathsOf({})).toEqual({
      root: { word: { one: 'account', other: 'accounts' } },
      levels: [],
      grant: [],
      userLabels: [],
      ruleCanName: [],
      presets: [],
    });
    expect(unsortedLevelsOf(labelPathsOf({}))).toEqual([]);
    expect(rootWordOf({})).toBe('account');
  });
});

describe('labelPathsOf on every plugin of the repository', () => {
  const sdk6Plugins = REPOSITORY_PLUGINS.flatMap((plugin) =>
    plugin.resourceTypes ? [{ plugin, types: plugin.resourceTypes }] : [],
  );

  it('covers every plugin, each an SDK 6 one', () => {
    expect(sdk6Plugins.map(({ plugin }) => plugin.id)).toEqual(
      REPOSITORY_PLUGINS.map((plugin) => plugin.id),
    );
  });

  it('offers a pattern on the name to the plugins whose types give no example, with none shown', () => {
    for (const id of ['stripe', 'gmail', 'context7', 'vaubaan']) {
      const plugin = REPOSITORY_PLUGINS.find((p) => p.id === id);
      const types = plugin?.resourceTypes ?? [];
      expect(types.length, id).toBeGreaterThan(0);
      expect(
        types.every((type) => type.example === undefined),
        id,
      ).toBe(true);
      const name = fieldsOf(labelPathsOf(plugin!), types).find((f) => f.name === 'name');
      // A free-text field: a rule tests it with any glob, `*` for any run of characters.
      expect(name?.values, id).toBeNull();
    }
  });

  it.each(sdk6Plugins.map(({ plugin }) => [plugin.id, plugin] as const))(
    '%s: each type a label holds is labelled by hand and by a pattern with its own example, no other',
    (_id, plugin) => {
      const types = plugin.resourceTypes ?? [];
      const view = labelPathsOf(plugin);
      for (const user of view.userLabels) {
        const type = types.find((t) => t.id === user.level);
        expect(type, user.level).toBeDefined();
        expect(user.byHand).toBe(true);
        expect(user.pattern?.example).toBe(type?.example);
      }
    },
  );
});
