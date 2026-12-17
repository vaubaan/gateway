/**
 * SDK 3.6.0: the rule part of `paths` (`nameWord`, `ruleFields`, `presets`,
 * `singleResource`) and the retired `noAccountDataTools`, as `definePlugin` checks them (ADR
 * each-label-carries-its-rights-a-mission-picks-labels).
 */
import { describe, expect, test } from 'vitest';

import { pluginIssues, RETIRED_NO_ACCOUNT_DATA_TOOLS } from '../../src/define-plugin.ts';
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
      rules: [
        {
          label: 'things',
          level: 'thing',
          operator: 'or',
          when: [{ field: 'level', glob: 'thing' }],
        },
      ],
    };
    expect(withPaths({ presets: [byLevel] })).toEqual([
      'paths.presets[0].rules[0].level: a plugin granting one level names no resource type',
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

  test('names on a two-level grant the resource type each label of a preset holds (SDK 5.1)', () => {
    const grant = ['space', 'thing'];
    const rule = (label: string | null, level?: string) => ({
      label,
      ...(level === undefined ? {} : { level }),
      operator: 'or' as const,
      when: [{ field: 'name', glob: '*' }],
    });
    const preset = (...rules: RulePreset['rules']): RulePreset => ({ ...prodAndRest, rules });
    expect(
      withPaths({ grant, presets: [preset(rule('a', 'space'), rule('a', 'space'), rule(null))] }),
    ).toEqual([]);
    expect(
      withPaths({
        grant,
        presets: [
          preset(
            rule('a'),
            rule('b', 'other'),
            rule('c', 'space'),
            rule('c', 'thing'),
            rule(null, 'space'),
          ),
        ],
      }),
    ).toEqual([
      'paths.presets[0].rules[0].level: expected the resource type its label holds, one of space, thing',
      'paths.presets[0].rules[1].level: expected the resource type its label holds, one of space, thing',
      "paths.presets[0].rules[3].level: label 'c' holds 'space' in an earlier rule",
      'paths.presets[0].rules[4].level: a rule into no label names no resource type',
    ]);
  });

  test('a single resource is one level of grant', () => {
    expect(withPaths({ grant: ['space', 'thing'], singleResource: true })).toEqual([
      'paths.singleResource: an account of one resource grants one level',
    ]);
  });
});

describe('noAccountDataTools (retired in SDK 5.0)', () => {
  test('a plugin still declaring it is refused: its tools act at root', () => {
    expect(
      pluginIssues({ ...acmePlugin, noAccountDataTools: ['acme__list_things'] } as never),
    ).toEqual([RETIRED_NO_ACCOUNT_DATA_TOOLS]);
  });
});
