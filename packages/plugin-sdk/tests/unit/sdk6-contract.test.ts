/**
 * The SDK 6 contract's checks: the tree of resource types, the actions, a call's parts, the
 * demo data and the replay of the use cases (ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §2–§4, §15).
 */
import { describe, expect, it } from 'vitest';

import {
  actionIssues,
  correspondentType,
  ActionsError,
  demoIssues,
  parseActionsYaml,
  partIssues,
  ACCOUNT_ROOT_REF,
  creatingToolsOf,
  ownerListText,
  sdk6Issues,
  resourceTypeIssues,
  resourcesWithRoot,
  rootResourceOf,
  ROOT_UNKNOWN,
  ruleFieldNamesOf,
  type ActionDeclaration,
  type ResourceType,
} from '../../src/index.ts';
import { acmePlugin } from '../fixtures/acme/acme-plugin.ts';
import {
  assertUseCases,
  defaultLimitFrom,
  demoResources,
  replayUseCases,
  roundUpLimit,
  volumesTable,
  type SplittingPlugin,
} from '../../src/testing/index.ts';

const TYPES: readonly ResourceType[] = [
  { id: 'repository', word: { one: 'repository', other: 'repositories' } },
  {
    id: 'branch',
    word: { one: 'branch', other: 'branches' },
    parent: 'repository',
    refUnderParent: true,
    fields: [{ name: 'protection', word: 'protection', values: ['protected', 'unprotected'] }],
    defaultRules: [
      {
        label: 'protected',
        operator: 'or',
        when: [
          { field: 'name', glob: 'main' },
          { field: 'protection', glob: 'protected' },
        ],
      },
      { label: 'work', operator: 'and', when: [{ field: 'name', glob: 'feat/*' }] },
    ],
  },
];

const FACTS = {
  reversibility: 'reversible',
  blast: 'single',
  data: 'data',
  cost: 'free',
  visibility: 'internal',
} as const;

const ACTIONS: readonly ActionDeclaration[] = [
  {
    id: 'acme.read',
    type: 'repository',
    label: 'Read the repository',
    reason: 'Reads.',
    facts: FACTS,
    defaultLimit: { limit: 200, periodSeconds: 86400 },
  },
  {
    id: 'acme.create-branch',
    type: 'repository',
    label: 'Create a branch',
    reason: 'Adds a branch.',
    facts: FACTS,
    defaultLimit: { limit: 20, periodSeconds: 86400 },
  },
  {
    id: 'acme.write',
    type: 'branch',
    label: 'Write on a branch',
    reason: 'Changes files.',
    facts: { ...FACTS, reversibility: 'costly' },
    defaultLimit: { limit: 50, periodSeconds: 86400 },
    rateCeiling: { calls: 10, windowSeconds: 60 },
  },
];

const plugin: SplittingPlugin = {
  id: 'acme',
  resourceTypes: TYPES,
  actions: ACTIONS,
  toolActions: {
    acme__read: ['acme.read'],
    acme__push: ['acme.write'],
    acme__branch: ['acme.create-branch'],
  },
  tools: [{ name: 'acme__read' }, { name: 'acme__push' }, { name: 'acme__branch' }],
  creatingTools: ['acme__branch'],
  parts(tool, args) {
    const repo = String(args.repo ?? '');
    if (tool === 'acme__read')
      return { parts: [{ type: 'repository', resource: repo, action: 'acme.read' }] };
    if (tool === 'acme__push') {
      return {
        parts: [
          { type: 'branch', resource: `${repo}:${String(args.branch)}`, action: 'acme.write' },
        ],
      };
    }
    if (tool === 'acme__branch') {
      return {
        parts: [{ type: 'repository', resource: repo, action: 'acme.create-branch' }],
        creates: { type: 'branch', parent: repo, name: String(args.name) },
      };
    }
    return { declined: `unknown tool ${tool}` };
  },
};

const DEMO = {
  resources: [
    { type: 'repository', ref: 'acme/shop', name: 'shop' },
    {
      type: 'branch',
      ref: 'acme/shop:main',
      name: 'main',
      parent: 'acme/shop',
      fields: { protection: 'protected' },
    },
    { type: 'branch', ref: 'acme/shop:feat/login', name: 'feat/login', parent: 'acme/shop' },
  ],
  useCases: [
    {
      id: 'fix-a-bug',
      title: 'Fix a bug on a feature branch',
      runsPerBusyDay: 6,
      calls: [
        { tool: 'acme__read', args: { repo: 'acme/shop' } },
        { tool: 'acme__push', args: { repo: 'acme/shop', branch: 'feat/login' } },
        { tool: 'acme__push', args: { repo: 'acme/shop', branch: 'feat/login' } },
      ],
    },
  ],
};

describe('the tree of resource types', () => {
  it('accepts one root and one parent per other type, with fields and default rules that fit', () => {
    expect(resourceTypeIssues(TYPES)).toEqual([]);
    expect(ruleFieldNamesOf(TYPES, 'branch')).toEqual(['name', 'repository', 'protection']);
  });

  it('refuses no root, two roots, an unknown parent and a cycle', () => {
    expect(resourceTypeIssues([])).toEqual(['resourceTypes: at least the root']);
    const word = { one: 'x', other: 'xs' };
    expect(
      resourceTypeIssues([
        { id: 'a', word },
        { id: 'b', word },
      ]).join(),
    ).toContain('exactly one root');
    expect(
      resourceTypeIssues([
        { id: 'a', word },
        { id: 'b', word, parent: 'z' },
      ]).join(),
    ).toContain("'z' is no type");
    const cycle = [
      { id: 'r', word },
      { id: 'a', word, parent: 'b' },
      { id: 'b', word, parent: 'a' },
    ];
    expect(resourceTypeIssues(cycle).join()).toContain('its own ancestor');
  });

  it('refuses a default rule naming a field its type does not have, or a value off a closed field', () => {
    const [root, branch] = TYPES as [ResourceType, ResourceType];
    const bad: ResourceType = {
      ...branch,
      defaultRules: [
        { label: 'x', operator: 'and', when: [{ field: 'visibility', glob: 'public' }] },
        { label: 'y', operator: 'and', when: [{ field: 'protection', glob: 'locked' }] },
      ],
    };
    const issues = resourceTypeIssues([root, bad]).join('\n');
    expect(issues).toContain("'visibility' is not a rule field of this type");
    expect(issues).toContain("'locked' is none of protected, unprotected");
  });

  it("reads a default rule's value from the account: the mailbox's own address to self", () => {
    const mailbox: ResourceType = { id: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } };
    const self = {
      ...correspondentType({ parent: 'mailbox' }),
      defaultRules: [
        {
          label: 'self',
          operator: 'and' as const,
          when: [{ field: 'name', from: { metadata: 'account_email' } }],
        },
      ],
    };
    expect(resourceTypeIssues([mailbox, self])).toEqual([]);
    const both = {
      ...self,
      defaultRules: [
        {
          label: 'self',
          operator: 'and' as const,
          when: [{ field: 'name', glob: 'a@b.example', from: { metadata: 'account_email' } }],
        },
        { label: 'x', operator: 'and' as const, when: [{ field: 'name', from: { metadata: '' } }] },
        { label: 'y', operator: 'and' as const, when: [{ field: 'name' }] },
        {
          label: 'z',
          operator: 'or' as const,
          when: [{ field: 'name', from: { metadata: 'account_email' }, not: true }],
        },
      ],
    };
    const issues = resourceTypeIssues([mailbox, both]).join('\n');
    expect(issues).toContain('glob or from, not both');
    expect(issues).toContain("from: { metadata: <a key of the parent's metadata> }");
    expect(issues).toContain('glob: required (or from)');
    // "None of the account's values" is one AND rule; an OR rule cannot say it.
    expect(issues).toContain("a negated from in an 'or' rule cannot be written; use 'and'");
  });

  it('refuses a declared field that takes the name or the parent', () => {
    const [root, branch] = TYPES as [ResourceType, ResourceType];
    const bad = { ...branch, fields: [{ name: 'repository', word: 'repository' }] };
    expect(resourceTypeIssues([root, bad]).join()).toContain('never declared');
  });

  it("accepts a type's example pattern, and refuses an empty one, one with a space or one too long", () => {
    const [root, branch] = TYPES as [ResourceType, ResourceType];
    expect(resourceTypeIssues([root, { ...branch, example: 'feat/*' }])).toEqual([]);
    expect(resourceTypeIssues([root, { ...branch, example: 'x'.repeat(100) }])).toEqual([]);
    const refused =
      "resourceTypes[1] (branch).example: a pattern without spaces ('web-*'), at most 100 characters";
    for (const example of ['', 'feat /*', 'x'.repeat(101), 7]) {
      const bad = { ...branch, example } as unknown as ResourceType;
      expect(resourceTypeIssues([root, bad])).toEqual([refused]);
    }
  });

  it('accepts the lists an owner fills, with label, help and unit, and refuses a bad or twice-declared one', () => {
    const [root, branch] = TYPES as [ResourceType, ResourceType];
    const cap = {
      key: 'max_pushes',
      label: 'Max pushes a day',
      help: 'In {unit}.',
      unit: '{unit}',
    };
    expect(resourceTypeIssues([root, { ...branch, ownerLists: [cap] }])).toEqual([]);
    const at = 'resourceTypes[1] (branch).ownerLists';
    const issues = (ownerLists: unknown) =>
      resourceTypeIssues([root, { ...branch, ownerLists } as unknown as ResourceType]);
    expect(issues('x')).toEqual([`${at}: a list`]);
    expect(issues([cap, cap])).toEqual([`${at}[1].key: 'max_pushes' declared twice`]);
    expect(issues([{ ...cap, key: 'Max' }])).toEqual([
      `${at}[0].key: lowercase, digits and _, a letter first, at most 40 characters`,
    ]);
    expect(issues([{ ...cap, label: '' }])).toEqual([
      `${at}[0].label: a few words, at most 60 characters`,
    ]);
    expect(issues([{ ...cap, help: 'x'.repeat(301) }])).toEqual([
      `${at}[0].help: a sentence, at most 300 characters`,
    ]);
    expect(issues([{ ...cap, unit: 3 }])).toEqual([`${at}[0].unit: a word, at most 40 characters`]);
  });

  it("writes a resource's metadata string into an owner list's words, '?' when there is none", () => {
    expect(ownerListText('in {currency} a day', { currency: 'EUR' })).toBe('in EUR a day');
    expect(ownerListText('in {currency}', { currency: ['EUR'] })).toBe('in ?');
    expect(ownerListText('in {currency}', null)).toBe('in ?');
    expect(ownerListText('no key', {})).toBe('no key');
  });
});

describe('the actions', () => {
  it('accepts actions on declared types with their facts and limits', () => {
    expect(actionIssues(ACTIONS, 'acme', TYPES)).toEqual([]);
  });

  it('refuses another service, an unknown type, a missing fact, an unknown axis and a bad limit', () => {
    const issues = actionIssues(
      [
        { ...ACTIONS[0], id: 'other.read' },
        { ...ACTIONS[0], id: 'acme.x', type: 'tag' },
        { ...ACTIONS[0], id: 'acme.y', facts: { ...FACTS, cost: undefined, persistence: 'x' } },
        { ...ACTIONS[0], id: 'acme.z', defaultLimit: { limit: 0, periodSeconds: 86400 } },
        { ...ACTIONS[0], id: 'acme.*' },
      ],
      'acme',
      TYPES,
    ).join('\n');
    expect(issues).toContain("starts with 'acme.'");
    expect(issues).toContain("'tag' is no resource type");
    expect(issues).toContain('facts.cost');
    expect(issues).toContain('facts.persistence: no such fact');
    expect(issues).toContain('defaultLimit');
    expect(issues).toContain('no wildcard');
  });

  it('reads actions.yaml in snake case, and lists every finding at once', () => {
    const yaml = [
      'service: acme',
      'actions:',
      '  - id: acme.write',
      '    type: branch',
      '    label: Write on a branch',
      '    reason: Changes files.',
      '    facts: { reversibility: costly, blast: single, data: data, cost: free, visibility: internal }',
      '    default_limit: { limit: 50, period_seconds: 86400 }',
      '    rate_ceiling: { calls: 10, window_seconds: 60 }',
    ].join('\n');
    const { actions } = parseActionsYaml(yaml, TYPES);
    expect(actions[0]).toMatchObject({
      defaultLimit: { limit: 50, periodSeconds: 86400 },
      rateCeiling: { calls: 10, windowSeconds: 60 },
    });
    expect(actions[0]?.alwaysAsks).toBeUndefined();
    expect(parseActionsYaml(`${yaml}\n    always_asks: true`, TYPES).actions[0]).toMatchObject({
      alwaysAsks: true,
    });
    expect(() => parseActionsYaml(`${yaml}\n    always_asks: yes please`, TYPES)).toThrow(
      /alwaysAsks: a boolean/,
    );
    expect(() => parseActionsYaml(`${yaml}\n    gate: auto\n    fallback: true`, TYPES)).toThrow(
      ActionsError,
    );
    try {
      parseActionsYaml(`${yaml}\n    gate: auto\n    fallback: true`, TYPES);
    } catch (error) {
      expect((error as ActionsError).issues).toEqual([
        'actions[0].gate: unknown key',
        'actions[0].fallback: unknown key',
      ]);
    }
  });
});

describe('the limits of actions.yaml', () => {
  const LIMIT_ISSUE =
    'actions[0] (acme.write).defaultLimit: a positive limit and a period of a minute to a year';
  const CEILING_ISSUE =
    'actions[0] (acme.write).rateCeiling: positive whole calls and windowSeconds';
  /** One action of actions.yaml with its `default_limit` and `rate_ceiling` lines as given. */
  const yamlWith = (limit: string | null, ceiling: string | null = null) =>
    [
      'service: acme',
      'actions:',
      '  - id: acme.write',
      '    type: branch',
      '    label: Write on a branch',
      '    reason: Changes files.',
      '    facts: { reversibility: costly, blast: single, data: data, cost: free, visibility: internal }',
      ...(limit === null ? [] : [`    default_limit: ${limit}`]),
      ...(ceiling === null ? [] : [`    rate_ceiling: ${ceiling}`]),
    ].join('\n');
  const issuesOf = (yaml: string): readonly string[] => {
    try {
      parseActionsYaml(yaml, TYPES);
      return [];
    } catch (error) {
      if (!(error instanceof ActionsError)) throw error;
      return error.issues;
    }
  };

  it('accepts a whole limit over a period of exactly a minute or exactly 366 days', () => {
    expect(issuesOf(yamlWith('{ limit: 1, period_seconds: 60 }'))).toEqual([]);
    expect(issuesOf(yamlWith('{ limit: 1, period_seconds: 31622400 }'))).toEqual([]);
    expect(
      issuesOf(yamlWith('{ limit: 1, period_seconds: 60 }', '{ calls: 1, window_seconds: 1 }')),
    ).toEqual([]);
  });

  it.each([
    ['a fractional limit', '{ limit: 1.5, period_seconds: 86400 }'],
    ['a zero limit', '{ limit: 0, period_seconds: 86400 }'],
    ['a negative limit', '{ limit: -3, period_seconds: 86400 }'],
    ['an infinite limit', '{ limit: .inf, period_seconds: 86400 }'],
    ['a NaN limit', '{ limit: .nan, period_seconds: 86400 }'],
    ['a limit as text', "{ limit: '50', period_seconds: 86400 }"],
    ['no limit', '{ period_seconds: 86400 }'],
    ['a period below a minute', '{ limit: 50, period_seconds: 59 }'],
    ['a period above 366 days', '{ limit: 50, period_seconds: 31622401 }'],
    ['a fractional period', '{ limit: 50, period_seconds: 60.5 }'],
    ['no period', '{ limit: 50 }'],
    ['a default_limit that is no object', '50'],
    ['a default_limit that is null', '~'],
  ])('refuses %s', (_, limit) => {
    expect(issuesOf(yamlWith(limit))).toEqual([LIMIT_ISSUE]);
  });

  it('refuses an action without default_limit', () => {
    expect(issuesOf(yamlWith(null))).toEqual([LIMIT_ISSUE]);
  });

  it.each([
    ['zero calls', '{ calls: 0, window_seconds: 60 }'],
    ['fractional calls', '{ calls: 2.5, window_seconds: 60 }'],
    ['infinite calls', '{ calls: .inf, window_seconds: 60 }'],
    ['no calls', '{ window_seconds: 60 }'],
    ['a negative window', '{ calls: 10, window_seconds: -60 }'],
    ['a fractional window', '{ calls: 10, window_seconds: 0.5 }'],
    ['a NaN window', '{ calls: 10, window_seconds: .nan }'],
    ['no window', '{ calls: 10 }'],
    ['a rate_ceiling that is no object', '10'],
    ['a rate_ceiling that is null', '~'],
  ])('refuses a rate_ceiling with %s', (_, ceiling) => {
    expect(issuesOf(yamlWith('{ limit: 50, period_seconds: 86400 }', ceiling))).toEqual([
      CEILING_ISSUE,
    ]);
  });
});

describe("a call's parts", () => {
  it('accepts declared parts and a creation with a part on its parent', () => {
    expect(
      partIssues(
        plugin.parts('acme__branch', { repo: 'acme/shop', name: 'feat/x' }, []),
        'acme__branch',
        plugin,
      ),
    ).toEqual([]);
  });

  it('refuses a creation from a tool not in creatingTools', () => {
    const outcome = plugin.parts('acme__branch', { repo: 'acme/shop', name: 'feat/x' }, []);
    expect(partIssues(outcome, 'acme__branch', { ...plugin, creatingTools: [] })).toEqual([
      'acme__branch creates: the tool is not in creatingTools',
    ]);
  });

  it('refuses an unknown value of a type the plugin does not declare', () => {
    const unknown = (type: string) => ({ declined: 'x', unknown: { type, ref: 'r' } });
    expect(partIssues(unknown('nope'), 'acme__branch', plugin)).toEqual([
      "acme__branch: unknownResource names 'nope', which is no resource type",
    ]);
    expect(partIssues(unknown(plugin.resourceTypes[0]!.id), 'acme__branch', plugin)).toEqual([]);
  });

  it('counts no part at all as the gap the host answers call-declined', () => {
    expect(partIssues({ parts: [] }, 'acme__read', plugin)).toEqual([
      'acme__read: no part (the host answers call-declined)',
    ]);
    expect(partIssues({ declined: 'unknown tool' }, 'acme__x', plugin)).toEqual([]);
  });

  it('refuses an action on another type, outside its tool, or a field its type does not have', () => {
    const issues = partIssues(
      {
        parts: [
          {
            type: 'branch',
            resource: 'acme/shop:main',
            action: 'acme.read',
            fields: { mode: 'live' },
          },
        ],
      },
      'acme__push',
      plugin,
    ).join('\n');
    expect(issues).toContain("sits on 'repository', not 'branch'");
    expect(issues).toContain('not in toolActions of acme__push');
    expect(issues).toContain("'mode' is no rule field of 'branch'");
  });
});

describe('the demo data and the use cases', () => {
  it('replays every use case and counts the calls of a busy day per action', () => {
    const volumes = assertUseCases(plugin, DEMO);
    expect(volumes.map((v) => [v.action, v.busyDay])).toEqual([
      ['acme.read', 6],
      ['acme.create-branch', 0],
      ['acme.write', 12],
    ]);
    expect(volumesTable(volumes)).toContain(
      '| Write on a branch (`acme.write`) | 12 | 50 per day |',
    );
  });

  it('fails without demo data or use cases', () => {
    expect(() => assertUseCases(plugin, undefined)).toThrow('no demo data and no use cases');
    const issues = replayUseCases(plugin, { resources: [], useCases: [] }).issues;
    expect(issues).toContain('demo.resources: the demo data is missing');
    expect(issues).toContain('demo.useCases: the use cases are missing');
  });

  it('fails when a call is declined, or a type has no resource, or a parent is not its type', () => {
    const declined = {
      ...DEMO,
      useCases: [
        {
          ...DEMO.useCases[0]!,
          calls: [
            { tool: 'acme__read', args: {} },
            { tool: 'acme__nope', args: {} },
          ],
        },
      ],
    };
    expect(replayUseCases(plugin, declined).issues.join('\n')).toContain(
      "'acme__nope' is no tool of the plugin",
    );
    const noBranch = demoIssues(
      { resources: [DEMO.resources[0]], useCases: DEMO.useCases },
      { resourceTypes: TYPES, tools: ['acme__read'] },
    );
    expect(noBranch.join('\n')).toContain("no branch (type 'branch')");
    const orphan = demoIssues(
      {
        resources: [
          DEMO.resources[0],
          { type: 'branch', ref: 'x:main', name: 'main', parent: 'x' },
        ],
        useCases: DEMO.useCases,
      },
      { resourceTypes: TYPES, tools: ['acme__read', 'acme__push'] },
    );
    expect(orphan.join('\n')).toContain('parent: a repository listed before it');
  });
});

describe('the root and the default limits', () => {
  it('finds the root among the resources by its type, or nothing', () => {
    const root = { ref: ACCOUNT_ROOT_REF, type: TYPES[0]!.id };
    const child = { ref: 'x', type: 'branch', parent: ACCOUNT_ROOT_REF };
    expect(rootResourceOf([child, root], TYPES)).toBe(root);
    expect(rootResourceOf([child], TYPES)).toBeUndefined();
  });

  it('never takes the first of two roots: an ambiguous root is no root', () => {
    const root = { ref: ACCOUNT_ROOT_REF, type: TYPES[0]!.id };
    const second = { ref: 'acme/7', type: TYPES[0]!.id };
    const child = { ref: 'x', type: 'branch', parent: ACCOUNT_ROOT_REF };
    expect(rootResourceOf([root, second, child], TYPES)).toBeUndefined();
    expect(rootResourceOf([second, root], TYPES)).toBeUndefined();
    // The refusal parts then gives names neither and counts neither.
    expect(ROOT_UNKNOWN).not.toMatch(/acme|\d/);
  });

  it('reads a call in execute against the reached resources and the root, never twice', () => {
    const root = { ref: ACCOUNT_ROOT_REF, type: TYPES[0]!.id };
    const child = { ref: 'x', type: 'branch', parent: ACCOUNT_ROOT_REF };
    expect(resourcesWithRoot({ resources: [child], root })).toEqual([child, root]);
    expect(resourcesWithRoot({ resources: [root, child], root })).toEqual([root, child]);
    expect(resourcesWithRoot({ resources: [child], root: null })).toEqual([child]);
  });

  it('hands the demo metadata to parts as discovery would', () => {
    const [resource] = demoResources(
      { id: 'acme' },
      {
        resources: [
          { type: 'repo', ref: 'r', name: 'r', metadata: { internal_domains: ['a.example'] } },
        ],
        useCases: [],
      },
    );
    expect(resource?.metadata).toEqual({ internal_domains: ['a.example'] });
  });

  it('rounds up to 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, …', () => {
    expect(
      [0, 1, 1.2, 7, 9, 11, 13, 16, 21, 26, 31, 41, 51, 61, 81, 101, 1001].map(roundUpLimit),
    ).toEqual([1, 1, 2, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 1200]);
  });

  it('sizes a default limit from a busy day: ×2, ×1.5, ×1.25, ×1 by row', () => {
    expect([1, 2, 3, 4].map((row) => defaultLimitFrom(20, row as 1 | 2 | 3 | 4))).toEqual([
      40, 30, 25, 20,
    ]);
    expect(defaultLimitFrom(127, 1)).toBe(300);
    expect(defaultLimitFrom(0, 4)).toBe(1);
  });

  it('hands the demo account to every call of the use cases', () => {
    const seen: unknown[] = [];
    const spy: SplittingPlugin = {
      ...plugin,
      parts(tool, args, resources, account) {
        seen.push(account);
        return plugin.parts(tool, args, resources, account);
      },
    };
    const account = { fields: {}, settings: { sensitive_labels: 'Payroll' } };
    replayUseCases(spy, { ...DEMO, account });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((a) => a === account)).toBe(true);
  });
});

describe('the creating tools (creatingTools)', () => {
  const TOOLS = new Set(['acme__read', 'acme__push', 'acme__branch']);
  const read = () => [];
  /** An SDK 6 plugin of the fixture's members, with no sample to split. */
  const declaring = (extra: Record<string, unknown>) =>
    ({
      ...acmePlugin,
      ...plugin,
      examples: {},
      createdResources: read,
      ...extra,
    }) as never;

  it('accepts its creating tools, each one of its tools, with createdResources', () => {
    expect(sdk6Issues(declaring({}), TOOLS)).toEqual([]);
    expect(creatingToolsOf(declaring({}))).toEqual(['acme__branch']);
    expect(creatingToolsOf(acmePlugin)).toEqual([]);
  });

  it('refuses an empty list, a name that is no tool, a name twice and no createdResources', () => {
    expect(sdk6Issues(declaring({ creatingTools: [] }), TOOLS)).toEqual([
      'creatingTools: expected a non-empty list of tool names when present',
    ]);
    expect(
      sdk6Issues(
        declaring({
          creatingTools: ['acme__branch', 'acme__branch', 'acme__nothing'],
          createdResources: undefined,
        }),
        TOOLS,
      ),
    ).toEqual([
      'createdResources: required when creatingTools is declared (read the created resource from the answer)',
      "creatingTools: 'acme__branch' is listed twice",
      "creatingTools: 'acme__nothing' is not a tool of this plugin",
    ]);
  });

  it('refuses a sample whose creation comes from a tool not listed', () => {
    const examples = {
      acme__branch: [{ args: { repo: 'acme/shop', name: 'feat/x' }, resources: [] }],
    };
    expect(sdk6Issues(declaring({ examples, creatingTools: ['acme__read'] }), TOOLS)).toEqual([
      'examples.acme__branch[0]: acme__branch creates: the tool is not in creatingTools',
    ]);
  });
});
