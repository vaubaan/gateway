/**
 * `pathsIssues`: one test per rule of the declaration, each naming the field and the
 * reason (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 */
import { describe, expect, test } from 'vitest';

import type { DataModel } from '@vaubaan/shared';

import { definePlugin, pluginIssues } from '../../src/define-plugin.ts';
import { pathsIssues, qualifierIssues, strayQualifiers } from '../../src/paths-issues.ts';
import type { PathsDeclaration } from '../../src/paths.ts';
import { acmePlugin } from '../fixtures/acme/acme-plugin.ts';

const model: DataModel = {
  service: 'hosting',
  planes: [
    {
      slug: 'runtime',
      entities: [
        { name: 'team', parent: null, cardinalities: ['one'], description: 'A team.' },
        { name: 'project', parent: 'team', cardinalities: ['one'], description: 'A project.' },
        { name: 'env', parent: 'project', cardinalities: ['one'], description: 'An env.' },
        { name: 'var', parent: 'env', cardinalities: ['one'], description: 'A variable.' },
      ],
    },
    {
      slug: 'mail',
      entities: [
        { name: 'mailbox', parent: null, cardinalities: ['one'], description: 'A mailbox.' },
        {
          name: 'correspondent',
          parent: 'mailbox',
          cardinalities: ['one', 'unbounded'],
          description: 'Someone mail goes to or comes from.',
        },
      ],
    },
  ],
};

const valid: PathsDeclaration = {
  levels: [
    { entity: 'project', word: { one: 'project', other: 'projects' } },
    { entity: 'env', word: { one: 'environment', other: 'environments' } },
  ],
  grant: ['project'],
  serviceLabels: [
    {
      name: 'prod',
      word: 'production',
      level: 'env',
      readFrom: 'path',
      effect: 'The deployments people visit.',
    },
    { name: 'preview', level: 'env', readFrom: 'path', effect: 'A deployment per branch.' },
  ],
  userLabels: [{ level: 'project', pattern: { on: 'name', example: 'web-*' }, byHand: true }],
  ruleCanName: ['project', 'env'],
  suggest: [
    { rule: { apart: ['prod', 'preview'] }, why: 'Production is kept apart from previews.' },
  ],
};

function issuesOf(paths: unknown): string[] {
  return pathsIssues({ paths: paths as PathsDeclaration, dataModel: model });
}

describe('pathsIssues', () => {
  test('a declaration on the data model has no issue', () => {
    expect(issuesOf(valid)).toEqual([]);
  });

  test('the intent can be expressed: Gmail correspondents labelled by domain, no rule', () => {
    const mail: PathsDeclaration = {
      levels: [
        { entity: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } },
        { entity: 'correspondent', word: { one: 'correspondent', other: 'correspondents' } },
      ],
      grant: ['mailbox'],
      userLabels: [
        {
          level: 'correspondent',
          pattern: { on: 'identifier', example: '*@acme.com' },
          byHand: true,
        },
      ],
      ruleCanName: [],
      suggest: [
        {
          label: { name: 'internal', level: 'correspondent', pattern: '*@acme.com' },
          why: "The mailbox's own domain.",
        },
      ],
    };
    expect(issuesOf(mail)).toEqual([]);
  });

  test('paths is an object', () => {
    expect(issuesOf(undefined)).toEqual([
      'paths: expected { levels, grant, userLabels, ruleCanName } (SDK 3.0: it replaces resourceNoun and envOf)',
    ]);
  });

  describe('levels', () => {
    test('a non-empty list', () => {
      expect(issuesOf({ ...valid, levels: [] })).toContain(
        'paths.levels: expected a non-empty list of { entity, word }',
      );
    });

    test('each an entity of the data model, once', () => {
      expect(
        issuesOf({
          ...valid,
          levels: [...valid.levels, { entity: 'widget', word: { one: 'w', other: 'ws' } }],
        }),
      ).toEqual(["paths.levels[2].entity: 'widget' is not an entity of the data model"]);
      expect(issuesOf({ ...valid, levels: [...valid.levels, valid.levels[0]] })).toEqual([
        "paths.levels[2].entity: 'project' is listed twice",
      ]);
    });

    test('from the top down: a level is never listed after one it contains', () => {
      expect(issuesOf({ ...valid, levels: [valid.levels[1], valid.levels[0]] })).toEqual([
        "paths.levels[1].entity: 'project' contains 'env', listed before it; list the levels from the top down",
      ]);
    });

    test("each in the service's word, singular and plural, lowercase", () => {
      const worded = (word: unknown) =>
        issuesOf({ ...valid, levels: [{ entity: 'project', word }, valid.levels[1]] });
      expect(worded('project')).toEqual(['paths.levels[0].word: expected { one, other }']);
      expect(worded({ one: '', other: 'projects' })).toEqual([
        'paths.levels[0].word.one: expected a non-empty string',
      ]);
      expect(worded({ one: 'project', other: 'x'.repeat(41) })).toEqual([
        'paths.levels[0].word.other: expected at most 40 characters',
      ]);
      for (const bad of ['Project', ' project', 'two  spaces', 'line\nbreak', 'project.']) {
        expect(worded({ one: bad, other: 'projects' })).toEqual([
          expect.stringMatching(/^paths\.levels\[0\]\.word\.one: expected a lowercase word/),
        ]);
      }
      expect(worded({ one: 'ad account', other: 'sub-accounts' })).toEqual([]);
    });
  });

  test('qualifiedBy: a level above that contains the level (SDK 3.2)', () => {
    const qualified = (qualifiedBy: unknown, levels = valid.levels) =>
      issuesOf({
        ...valid,
        levels: levels.map((level) => (level.entity === 'env' ? { ...level, qualifiedBy } : level)),
      });
    expect(qualified('project')).toEqual([]);
    expect(qualified('team')).toEqual([
      "paths.levels[1].qualifiedBy: 'team' is not one of the levels above",
    ]);
    expect(qualified(7)).toEqual([
      "paths.levels[1].qualifiedBy: '7' is not one of the levels above",
    ]);
    expect(
      qualified('mailbox', [
        { entity: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } },
        ...valid.levels,
      ]),
    ).toEqual(["paths.levels[2].qualifiedBy: 'mailbox' does not contain 'env' in the data model"]);
  });

  test('a suggested label marked: a key of the metadata, never with a pattern (SDK 3.2)', () => {
    const marked = (label: Record<string, unknown>) =>
      issuesOf({
        ...valid,
        suggest: [{ label: { name: 'kept', level: 'project', ...label }, why: 'Kept apart.' }],
      });
    expect(marked({ marked: 'protected' })).toEqual([]);
    for (const bad of ['', 'Protected', 'has space', 'x'.repeat(41), 3]) {
      expect(marked({ marked: bad })).toEqual([
        "paths.suggest[0].label.marked: expected a key of Resource.metadata ('protected')",
      ]);
    }
    expect(marked({ marked: 'protected', pattern: 'web-*' })).toEqual([
      'paths.suggest[0].label.marked: a label given by its pattern marks nothing by hand',
    ]);
  });

  test('grant: a non-empty list of declared levels, each once', () => {
    expect(issuesOf({ ...valid, grant: [] })).toEqual([
      'paths.grant: expected a non-empty list of levels',
    ]);
    expect(issuesOf({ ...valid, grant: ['team'] })).toEqual([
      "paths.grant[0]: 'team' is not one of paths.levels",
    ]);
    expect(issuesOf({ ...valid, grant: ['project', 'project'] })).toEqual([
      "paths.grant[1]: 'project' is listed twice",
    ]);
  });

  describe('serviceLabels', () => {
    const label = valid.serviceLabels![0]!;
    const withLabel = (changes: Record<string, unknown>) =>
      issuesOf({ ...valid, serviceLabels: [{ ...label, ...changes }], suggest: [] });

    test('a list when present; absent is no service word at all', () => {
      expect(issuesOf({ ...valid, serviceLabels: 'prod', suggest: [] })).toContain(
        'paths.serviceLabels: expected a list when present',
      );
      expect(
        issuesOf({
          ...valid,
          serviceLabels: undefined,
          suggest: undefined,
          ruleCanName: ['project'],
        }),
      ).toEqual([]);
    });

    test('a name in the grammar of an environment label, declared once', () => {
      expect(withLabel({ name: 'Prod' })).toEqual([
        "paths.serviceLabels[0].name: expected a lowercase label (a letter, then letters, digits, hyphens), got 'Prod'",
      ]);
      expect(issuesOf({ ...valid, serviceLabels: [label, label] })).toContain(
        "paths.serviceLabels[1].name: 'prod' is declared twice",
      );
    });

    test("the service's word, when given, is a lowercase word", () => {
      expect(withLabel({ word: 'Production' })).toEqual([
        expect.stringMatching(/^paths\.serviceLabels\[0\]\.word: expected a lowercase word/),
      ]);
    });

    test('on a declared level, read from the path or the discovery, with its effect', () => {
      expect(withLabel({ level: 'team' })).toContain(
        "paths.serviceLabels[0].level: 'team' is not one of paths.levels",
      );
      expect(withLabel({ readFrom: 'argument' })).toEqual([
        "paths.serviceLabels[0].readFrom: expected 'path' or 'discovery'",
      ]);
      expect(withLabel({ effect: ' ' })).toEqual([
        'paths.serviceLabels[0].effect: expected one sentence',
      ]);
      expect(withLabel({ effect: 'x'.repeat(301) })).toEqual([
        'paths.serviceLabels[0].effect: expected at most 300 characters',
      ]);
    });
  });

  describe('userLabels', () => {
    const user = valid.userLabels[0]!;
    const withUser = (changes: Record<string, unknown>) =>
      issuesOf({ ...valid, userLabels: [{ ...user, ...changes }] });

    test('a non-empty list: a person labels some level of every service', () => {
      expect(issuesOf({ ...valid, userLabels: [] })).toContain(
        'paths.userLabels: expected a non-empty list of { level, pattern?, byHand }: a person labels some level of every service',
      );
    });

    test('on a declared level, once', () => {
      expect(withUser({ level: 'var' })).toContain(
        "paths.userLabels[0].level: 'var' is not one of paths.levels",
      );
      expect(issuesOf({ ...valid, userLabels: [user, user] })).toEqual([
        "paths.userLabels[1].level: 'project' is listed twice",
      ]);
    });

    test('by pattern, by hand, or both; never neither', () => {
      expect(withUser({ pattern: undefined, byHand: true })).toEqual([]);
      expect(withUser({ byHand: false })).toEqual([]);
      expect(withUser({ pattern: undefined, byHand: false })).toEqual([
        'paths.userLabels[0]: a label is given by pattern, by hand, or both; this level has neither',
      ]);
      expect(withUser({ byHand: 'yes' })).toEqual([
        'paths.userLabels[0].byHand: expected a boolean',
      ]);
    });

    test('a pattern says what it matches and gives an example', () => {
      expect(withUser({ pattern: { on: 'ref', example: 'web-*' } })).toEqual([
        "paths.userLabels[0].pattern.on: expected 'identifier' or 'name'",
      ]);
      expect(withUser({ pattern: { on: 'name', example: 'web *' } })).toEqual([
        "paths.userLabels[0].pattern.example: expected a pattern without spaces ('web-*', '*@acme.com')",
      ]);
      expect(withUser({ pattern: 'web-*' })).toEqual([
        'paths.userLabels[0].pattern: expected { on, example } when present',
      ]);
    });
  });

  test('ruleCanName: declared levels that carry labels; empty is no rule', () => {
    expect(issuesOf({ ...valid, ruleCanName: [], suggest: [] })).toEqual([]);
    expect(issuesOf({ ...valid, ruleCanName: 'project' })).toContain(
      'paths.ruleCanName: expected a list of levels',
    );
    const unlabelled = {
      ...valid,
      serviceLabels: [],
      suggest: [],
      ruleCanName: ['project', 'env'],
    };
    expect(issuesOf(unlabelled)).toEqual([
      "paths.ruleCanName[1]: 'env' carries no label; a rule names labels, so declare serviceLabels or userLabels on it",
    ]);
  });

  describe('suggest', () => {
    test('each a label or a rule, with why', () => {
      expect(issuesOf({ ...valid, suggest: [{ why: 'Because.' }] })).toEqual([
        'paths.suggest[0]: expected { label, why } or { rule, why }',
      ]);
      expect(
        issuesOf({ ...valid, suggest: [{ rule: { apart: ['prod', 'preview'] }, why: '' }] }),
      ).toEqual(['paths.suggest[0].why: expected one sentence']);
    });

    test('a suggested label sits on a level of userLabels, and is no service label', () => {
      const suggestion = { label: { name: 'customer', level: 'env' }, why: 'Customers.' };
      expect(issuesOf({ ...valid, suggest: [suggestion] })).toEqual([
        "paths.suggest[0].label.level: 'env' is not a level of paths.userLabels",
      ]);
      expect(
        issuesOf({
          ...valid,
          suggest: [{ label: { name: 'prod', level: 'project' }, why: 'Prod.' }],
        }),
      ).toEqual(["paths.suggest[0].label.name: 'prod' is a service label already"]);
    });

    test('a suggested rule keeps two known labels apart, on levels a rule may name', () => {
      const rule = (apart: unknown, ruleCanName = valid.ruleCanName) =>
        issuesOf({ ...valid, ruleCanName, suggest: [{ rule: { apart }, why: 'Apart.' }] });
      expect(rule(['prod', 'prod'])).toEqual([
        'paths.suggest[0].rule.apart: expected two different labels',
      ]);
      expect(rule(['prod', 'staging'])).toEqual([
        "paths.suggest[0].rule.apart[1]: 'staging' is neither a service label nor a suggested label; a plugin cannot know a person's words",
      ]);
      expect(rule(['prod', 'preview'], ['project'])).toEqual([
        "paths.suggest[0].rule.apart[0]: 'prod' sits on 'env', which paths.ruleCanName does not list",
        "paths.suggest[0].rule.apart[1]: 'preview' sits on 'env', which paths.ruleCanName does not list",
      ]);
    });
  });
});

describe('strayQualifiers — only service labels qualify a risk', () => {
  const unlabelled = { ...acmePlugin, paths: { ...acmePlugin.paths, serviceLabels: [] } };

  test('a catalog qualified by its declared service labels strays nowhere', () => {
    expect(strayQualifiers(acmePlugin)).toEqual([]);
  });

  test('a qualifier that is no service label is named, entry by entry', () => {
    expect(strayQualifiers(unlabelled)).toEqual(['acme.thing-write: staging, prod']);
    const oneDeclared = {
      ...acmePlugin,
      paths: {
        ...acmePlugin.paths,
        serviceLabels: (acmePlugin.paths.serviceLabels ?? []).filter((l) => l.name === 'prod'),
      },
    };
    expect(strayQualifiers(oneDeclared)).toEqual(['acme.thing-write: staging']);
  });

  test('reads a build of any shape without throwing: what it cannot read strays nowhere', () => {
    const odd = (catalog: unknown, paths: unknown = acmePlugin.paths) =>
      strayQualifiers({ paths, catalog });
    expect(odd(undefined)).toEqual([]);
    expect(odd({ risks: 'none' })).toEqual([]);
    expect(odd({ risks: [null, { id: 'x.y', acceptable_in_envs: 'prod' }] })).toEqual([]);
    expect(odd({ risks: [{ id: 'x.y', acceptable_in_envs: ['live'] }] }, undefined)).toEqual([
      'x.y: live',
    ]);
  });

  test('definePlugin refuses a stray qualifier at build, and so does a host at load', () => {
    expect(() => definePlugin(unlabelled)).toThrow(
      /acme\.thing-write: staging, prod: only a service label of paths\.serviceLabels qualifies a risk/,
    );
    expect(pluginIssues(unlabelled, 'load')).toContain(
      'catalog: acme.thing-write: staging, prod: only a service label of paths.serviceLabels qualifies a risk',
    );
  });
});

describe('a level whose labels qualify permissions (SDK 3.3.0)', () => {
  const mail: PathsDeclaration = {
    levels: [
      { entity: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } },
      { entity: 'correspondent', word: { one: 'correspondent', other: 'correspondents' } },
    ],
    grant: ['mailbox'],
    userLabels: [
      {
        level: 'correspondent',
        pattern: { on: 'identifier', example: '*@acme.com' },
        byHand: true,
        qualifies: true,
      },
    ],
    ruleCanName: [],
  };

  test('is declared on a level never granted, never named by a rule, matched on the identifier', () => {
    expect(issuesOf(mail)).toEqual([]);
    const [user] = mail.userLabels;
    expect(
      issuesOf({
        ...mail,
        grant: ['mailbox', 'correspondent'],
        ruleCanName: ['correspondent'],
        userLabels: [{ ...user, pattern: { on: 'name', example: 'x' } }],
      }),
    ).toEqual(
      expect.arrayContaining([
        'paths.userLabels[0].pattern.on: a level that qualifies permissions lists no item, so its pattern is matched on the identifier',
        "paths.grant: 'correspondent' qualifies permissions; a mission is granted what holds it, never it",
        "paths.ruleCanName: 'correspondent' qualifies permissions; a mission holds no label of it, so no rule keeps two apart",
      ]),
    );
    expect(issuesOf({ ...mail, userLabels: [{ ...user, qualifies: 'yes' }] })).toContain(
      'paths.userLabels[0].qualifies: expected a boolean when present',
    );
  });

  const risk = (extra: Record<string, unknown>) => ({
    id: 'mail.draft-to',
    matches: 'mail.mailbox.*.correspondent[*].draft-to.W',
    ...extra,
  });

  test('a qualified risk names a qualifying level, and reads its label on its path', () => {
    expect(
      qualifierIssues({
        paths: mail,
        catalog: {
          risks: [risk({ qualified_by: 'correspondent' })],
          macro_actions: [
            {
              id: 'draft',
              per_label: 'Draft to {label}',
              entries: [{ risk_id: 'mail.draft-to' }],
            },
          ],
        },
      }),
    ).toEqual([]);
    expect(
      qualifierIssues({
        paths: mail,
        catalog: {
          risks: [
            risk({ qualified_by: 'thread' }),
            risk({
              id: 'mail.send-to',
              qualified_by: 'correspondent',
              matches: 'mail.mailbox.*.W',
            }),
          ],
        },
      }),
    ).toEqual([
      "mail.draft-to: qualified_by 'thread' is not a level paths.userLabels declares 'qualifies'",
      "mail.send-to: the pattern 'mail.mailbox.*.W' names no 'correspondent[…]', where its label is read",
    ]);
  });

  test('a macro-action holding qualified risks is named per label', () => {
    expect(
      qualifierIssues({
        paths: mail,
        catalog: {
          risks: [risk({ qualified_by: 'correspondent' })],
          macro_actions: [{ id: 'draft', entries: [{ risk_id: 'mail.draft-to' }] }],
        },
      }),
    ).toEqual([
      "macro-action draft: it holds qualified risks, so per_label names it per label ('Draft to {label}')",
    ]);
  });
});
