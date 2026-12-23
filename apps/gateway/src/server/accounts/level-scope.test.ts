/**
 * The types an account's labels hold (risk model §4.7): an SDK 6 plugin's resource types, the
 * root left out, each in its word; an SDK 5.x plugin's `paths` as declared. No 5.x level is
 * read for an SDK 6 plugin, even one its `paths` still names.
 */
import { isDeepStrictEqual } from 'node:util';

import {
  rootTypeOf,
  type PathsDeclaration,
  type ResourceType,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../../tests/support/plugins/repository';
import {
  draftLevelIssue,
  fieldsOf,
  grantLevelsOf,
  offeredFieldNames,
  presetsOf,
} from './sorting-declared';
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

  it('reads nothing of an SDK 6 plugin’s 5.x paths', () => {
    const untouchable = new Proxy({} as PathsDeclaration, {
      get: (_, key) => {
        throw new Error(`paths.${String(key)} read`);
      },
      ownKeys: () => {
        throw new Error('paths spread');
      },
    });
    const view = labelPathsOf({ paths: untouchable, resourceTypes });
    expect(view.root.word).toEqual({ one: 'whole account', other: 'whole accounts' });
    expect(rootWordOf({ paths: untouchable, resourceTypes })).toBe('whole account');
  });

  it('labels each type by hand and by a pattern on its name, its example when it declares one', () => {
    const [root, domain, list] = resourceTypes as [ResourceType, ResourceType, ResourceType];
    const typed = { paths, resourceTypes: [root, { ...domain, example: '*.acme.com' }, list] };
    expect(labelPathsOf(typed).userLabels).toEqual([
      { level: 'sending-domain', pattern: { on: 'name', example: '*.acme.com' }, byHand: true },
      { level: 'list', byHand: true },
    ]);
    expect(labelPathsOf(typed).ruleCanName).toEqual(['sending-domain', 'list']);
    const rootOnly = { paths, resourceTypes: [{ ...root, example: 'acme-*' }] };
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
    const shared = { paths, resourceTypes: [root, address(domain), address(list)] };
    expect(labelPathsOf(shared).nameWord).toBe('address');
    const mixed = { paths, resourceTypes: [root, address(domain), list] };
    expect(labelPathsOf(mixed)).not.toHaveProperty('nameWord');
    const named = { paths, resourceTypes: [root, { ...domain, nameWord: 'name' }, list] };
    expect(labelPathsOf(named)).not.toHaveProperty('nameWord');
    // The root's word names no label's field when types sit below it.
    const rootWord = { paths, resourceTypes: [{ ...root, nameWord: 'login' }, domain, list] };
    expect(labelPathsOf(rootWord)).not.toHaveProperty('nameWord');
  });

  it('refuses a tree with no root rather than reading the 5.x paths', () => {
    const [, domain] = resourceTypes as [ResourceType, ResourceType];
    const rootless = { paths, resourceTypes: [{ ...domain, parent: 'list' }] };
    expect(() => labelPathsOf(rootless)).toThrow('resourceTypes: no root');
  });

  it('leaves an SDK 5.x plugin’s paths as declared', () => {
    expect(labelPathsOf(sdk5)).toBe(paths);
    expect(rootWordOf(sdk5)).toBe('account');
  });
});

/**
 * The view built before this step: an SDK 6 plugin's 5.x `paths`, its root word, levels and
 * grant read from its types, no preset. The oracle the view built from the types alone is held
 * to, field by field for each field the gateway reads.
 */
function viewFromPaths(plugin: ServicePlugin, types: readonly ResourceType[]): PathsDeclaration {
  const root = rootTypeOf(types) as ResourceType;
  const below = types.filter((type) => type !== root);
  const own = below.length > 0 ? below : types;
  return {
    ...plugin.paths,
    root: { ...plugin.paths.root, word: root.word },
    levels: own.map((type) => ({ entity: type.id, word: type.word })),
    grant: own.map((type) => type.id),
    presets: [],
  };
}

/** What the gateway reads of the view: its fields, and what the sorting page derives. */
function reads(view: PathsDeclaration, types: readonly ResourceType[]) {
  return {
    root: view.root,
    levels: view.levels,
    grant: view.grant,
    nameWord: view.nameWord,
    ruleFields: view.ruleFields,
    presets: view.presets,
    grantLevels: grantLevelsOf(view),
    unsortedLevels: unsortedLevelsOf(view),
    offeredFields: offeredFieldNames(view, types),
    fields: fieldsOf(view, types),
    presetViews: presetsOf(view),
  };
}

/** The type each 5.x user-label level became, where the plugin renamed it. */
const RENAMED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  resend: { domain: 'sending-domain' },
  brevo: { domain: 'sending-domain' },
  axonaut: { account: 'company-file' },
};

/**
 * Where the view from the types alone differs from the one built from the 5.x paths, per
 * plugin: left as found, for the owner to decide (lot 7, W3 (c)).
 */
const DIFFERENCES: Record<string, Record<string, [unknown, unknown]>> = {
  railway: {
    ruleFields: [
      [
        {
          name: 'environment',
          word: 'environment',
          values: ['production', 'staging'],
          from: { metadata: 'environment' },
        },
      ],
      undefined,
    ],
    fields: [
      [
        { name: 'name', word: 'name', values: null },
        { name: 'identifier', word: 'identifier', values: null },
        { name: 'level', word: 'level', values: ['project', 'environment'] },
        { name: 'environment', word: 'environment', values: ['production', 'staging'] },
        { name: 'account', word: 'account', values: null, unread: true },
        { name: 'project', word: 'project', values: null, unread: true },
      ],
      [
        { name: 'name', word: 'name', values: null },
        { name: 'identifier', word: 'identifier', values: null },
        { name: 'level', word: 'level', values: ['project', 'environment'] },
        { name: 'environment', word: 'environment', values: null },
        { name: 'account', word: 'account', values: null, unread: true },
        { name: 'project', word: 'project', values: null, unread: true },
      ],
    ],
  },
  gmail: {
    nameWord: [undefined, 'address'],
    fields: [
      [
        { name: 'name', word: 'name', values: null },
        { name: 'identifier', word: 'identifier', values: null },
        { name: 'domain', word: 'domain', values: null },
        { name: 'mailbox', word: 'mailbox', values: null, unread: true },
      ],
      [
        { name: 'name', word: 'address', values: null },
        { name: 'identifier', word: 'identifier', values: null },
        { name: 'domain', word: 'domain', values: null },
        { name: 'mailbox', word: 'mailbox', values: null, unread: true },
      ],
    ],
  },
};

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

  it('reads from the types what it read from the 5.x paths, the differences listed', () => {
    const found: Record<string, Record<string, [unknown, unknown]>> = {};
    for (const { plugin, types } of sdk6Plugins) {
      const before = reads(viewFromPaths(plugin, types), types);
      const after = reads(labelPathsOf(plugin), types);
      for (const key of Object.keys(before) as (keyof typeof before)[]) {
        if (isDeepStrictEqual(before[key], after[key])) continue;
        (found[plugin.id] ??= {})[key] = [before[key], after[key]];
      }
    }
    expect(found).toEqual(DIFFERENCES);
  });

  it.each(sdk6Plugins.map(({ plugin }) => [plugin.id, plugin] as const))(
    '%s: each pattern example of its 5.x paths is its type’s, word for word, and no other',
    (id, plugin) => {
      const examples = (labels: PathsDeclaration['userLabels'], rename = (l: string) => l) =>
        Object.fromEntries(
          labels.flatMap((user) =>
            user.pattern ? [[rename(user.level), user.pattern.example]] : [],
          ),
        );
      const renamed = RENAMED[id] ?? {};
      expect(examples(labelPathsOf(plugin).userLabels)).toEqual(
        examples(plugin.paths.userLabels, (level) => renamed[level] ?? level),
      );
    },
  );
});
