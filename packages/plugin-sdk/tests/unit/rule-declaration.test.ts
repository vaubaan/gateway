/**
 * SDK 3.6.0: the rule part of `paths` (`nameWord`, `ruleFields`, `presets`,
 * `singleResource`) and `noAccountDataTools`, as `definePlugin` checks them (ADR
 * each-label-carries-its-rights-a-mission-picks-labels).
 */
import { describe, expect, test } from 'vitest';

import { pluginIssues } from '../../src/define-plugin.ts';
import type { PathsDeclaration } from '../../src/paths.ts';
import { ruleFieldNames, type RuleField, type RulePreset } from '../../src/rule-declaration.ts';
import { acmePaths, acmePlugin } from '../fixtures/acme/acme-plugin.ts';

const stage: RuleField = {
  name: 'stage',
  word: 'stage',
  values: ['staging', 'prod', 'other'],
  from: { serviceLabelLevel: 'space', otherwise: 'other' },
};

const prodAndRest: RulePreset = {
  id: 'prod-and-rest',
  title: 'Production apart',
  why: 'What runs in production is judged on its own.',
  rules: [
    { label: 'prod', operator: 'or', when: [{ field: 'stage', glob: 'prod' }] },
    {
      label: 'dev',
      operator: 'and',
      when: [
        { field: 'name', glob: '*' },
        { field: 'name', glob: 'legacy-*', not: true },
      ],
    },
  ],
};

const withPaths = (paths: Partial<PathsDeclaration>) =>
  pluginIssues({ ...acmePlugin, paths: { ...acmePaths, ...paths } });

describe('the rule part of paths', () => {
  test('is optional, and well-formed declarations pass', () => {
    expect(withPaths({})).toEqual([]);
    expect(
      withPaths({
        nameWord: 'space name',
        ruleFields: [stage],
        presets: [prodAndRest],
        singleResource: true,
      }),
    ).toEqual([]);
  });

  test('refuses a field every account has, a field twice, and a value no service label fits', () => {
    expect(withPaths({ ruleFields: [{ ...stage, name: 'name' }] })).toEqual([
      "paths.ruleFields[0].name: 'name' is a field every account has; declare only others",
    ]);
    expect(withPaths({ ruleFields: [stage, stage] })).toContain(
      "paths.ruleFields[1].name: 'stage' is declared twice",
    );
    expect(withPaths({ ruleFields: [{ ...stage, values: ['prod', 'other'] }] })).toEqual([
      "paths.ruleFields[0].values: the service label 'staging' is not one of them",
    ]);
    expect(withPaths({ ruleFields: [{ ...stage, from: { serviceLabelLevel: 'thing' } }] })).toEqual(
      [
        "paths.ruleFields[0].from.serviceLabelLevel: 'thing' carries no service label given by discovery",
      ],
    );
    expect(withPaths({ ruleFields: [{ ...stage, from: { metadata: 'stage' } }] })).toEqual([]);
  });

  test('checks a preset against the fields and values of the plugin', () => {
    expect(withPaths({ presets: [prodAndRest] })).toEqual([
      "paths.presets[0].rules[0].when[0].field: 'stage' is no field of this plugin's accounts",
    ]);
    const typo: RulePreset = {
      ...prodAndRest,
      rules: [{ label: 'prod', operator: 'or', when: [{ field: 'stage', glob: 'production' }] }],
    };
    expect(withPaths({ ruleFields: [stage], presets: [typo] })).toEqual([
      "paths.presets[0].rules[0].when[0].glob: 'production' is not a value of 'stage'",
    ]);
    const bad: RulePreset = {
      ...prodAndRest,
      id: 'Bad Id',
      rules: [{ label: 'Prod!', operator: 'xor' as 'or', when: [{ field: 'name', glob: 'a, b' }] }],
    };
    expect(withPaths({ presets: [bad, { ...prodAndRest, rules: [] }] })).toEqual([
      'paths.presets[0].id: expected a kebab-case id',
      'paths.presets[0].rules[0].label: expected a label name (lowercase, digits, - and _) or null',
      "paths.presets[0].rules[0].operator: expected 'and' or 'or'",
      'paths.presets[0].rules[0].when[0].glob: expected one glob',
      'paths.presets[1].rules: expected at least one rule',
    ]);
  });

  test('allows the level field only where the grant holds several levels', () => {
    const byLevel: RulePreset = {
      ...prodAndRest,
      rules: [{ label: 'things', operator: 'or', when: [{ field: 'level', glob: 'thing' }] }],
    };
    expect(withPaths({ presets: [byLevel] })).toEqual([
      "paths.presets[0].rules[0].when[0].field: 'level' is no field of this plugin's accounts",
    ]);
    expect(withPaths({ grant: ['space', 'thing'], presets: [byLevel] })).toEqual([]);
    expect(ruleFieldNames({ grant: ['space', 'thing'], ruleFields: [stage] })).toEqual([
      'name',
      'identifier',
      'level',
      'stage',
    ]);
  });

  test('a single resource is one level of grant', () => {
    expect(withPaths({ grant: ['space', 'thing'], singleResource: true })).toEqual([
      'paths.singleResource: an account of one resource grants one level',
    ]);
  });
});

describe('noAccountDataTools', () => {
  // A tool in "open" proves by its own examples that it only reads.
  const examples = {
    acme__list_things: [{ args: { space: 'main' } }],
    acme__update_thing: [{ args: { space: 'main', thing_id: 't1' } }],
  };

  test('edge 3: a marked tool that writes is refused, as is one no example shows reading', () => {
    expect(
      pluginIssues({ ...acmePlugin, examples, noAccountDataTools: ['acme__update_thing'] }),
    ).toEqual([
      `noAccountDataTools: 'acme__update_thing' writes (an example classifies to a W slice): it cannot be in "open"`,
    ]);
    expect(pluginIssues({ ...acmePlugin, noAccountDataTools: ['acme__list_things'] })).toEqual([
      "noAccountDataTools: 'acme__list_things' has no example that classifies: nothing shows it only reads",
    ]);
    expect(
      pluginIssues({ ...acmePlugin, examples, noAccountDataTools: ['acme__list_things'] }),
    ).toEqual([]);
  });

  test('names MCP tools of the plugin, once each', () => {
    expect(
      pluginIssues({ ...acmePlugin, examples, noAccountDataTools: ['acme__list_things'] }),
    ).toEqual([]);
    expect(pluginIssues({ ...acmePlugin, noAccountDataTools: [] })).toEqual([
      'noAccountDataTools: expected a non-empty list of tool names when present',
    ]);
    expect(
      pluginIssues({
        ...acmePlugin,
        examples,
        noAccountDataTools: ['acme__nope', 'acme__list_things', 'acme__list_things'],
      }),
    ).toEqual([
      "noAccountDataTools: 'acme__nope' is not a tool of this plugin",
      "noAccountDataTools: 'acme__list_things' is listed twice",
    ]);
  });
});
