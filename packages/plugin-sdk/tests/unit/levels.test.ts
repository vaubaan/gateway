/**
 * SDK 5.0.0: the resource tree (ADR a-plugin-declares-its-resource-tree-from-root). A plugin
 * declares its root, every macro-action its level, the fallback the levels that offer it; the
 * host places a slice by `levelsOfSlice`, and `assertLevelsMatchExamples` proves the catalog
 * against the plugin's own examples.
 */
import { describe, expect, test } from 'vitest';
import { parseSlice } from '@vaubaan/policy-engine';
import { ROOT_LEVEL, type RiskCatalog } from '@vaubaan/shared';

import { levelIssues } from '../../src/catalog-rules.ts';
import { pluginIssues } from '../../src/define-plugin.ts';
import type { PathsDeclaration } from '../../src/paths.ts';
import { levelsOfSlice } from '../../src/slice-level.ts';
import { levelFindings } from '../../src/testing/index.ts';
import { acmePaths, acmePlugin } from '../fixtures/acme/acme-plugin.ts';

const examples = {
  acme__list_things: [{ args: { space: 'main' } }],
  acme__update_thing: [{ args: { space: 'main', thing_id: 't1' } }],
};
const main = [{ service: 'acme', ref: 'main', displayName: 'Main' }];
const withExamples = {
  ...acmePlugin,
  examples: {
    acme__list_things: [{ args: { space: 'main' }, resources: main }],
    acme__update_thing: [{ args: { space: 'main', thing_id: 't1' }, resources: main }],
  },
};

function catalogWith(changes: Partial<RiskCatalog>): RiskCatalog {
  return { ...acmePlugin.catalog, ...changes };
}

describe('the catalog declares its levels', () => {
  test('the fixture holds: every group at a level of the tree, the fallback offered at one', () => {
    expect(levelIssues(acmePlugin.catalog, [ROOT_LEVEL, 'space'])).toEqual([]);
    expect(pluginIssues({ ...acmePlugin, examples })).toEqual([]);
  });

  test('a level outside the tree is refused by definePlugin', () => {
    const [read, write] = acmePlugin.catalog.macro_actions!;
    const catalog = catalogWith({ macro_actions: [{ ...read!, level: 'thing' }, write!] });
    expect(pluginIssues({ ...acmePlugin, catalog })).toContain(
      "catalog: macro_actions[0].level 'thing' is neither 'root' nor a grant level (root, space)",
    );
  });

  test('only the fallback declares levels, and it must', () => {
    const risks = acmePlugin.catalog.risks.map((r) =>
      r.fallback
        ? { ...r, levels: undefined }
        : r.id === 'acme.read-things'
          ? { ...r, levels: ['space'] }
          : r,
    );
    expect(levelIssues(catalogWith({ risks }))).toEqual([
      "risks[0].levels: only the fallback declares levels; 'acme.read-things' takes its macro-action's",
      "risks[3].levels: the fallback 'acme.uncategorized-write' declares the levels that offer it",
    ]);
  });

  test('carries_rights_of names another risk of the catalog, at another level', () => {
    const risks = acmePlugin.catalog.risks.map((r) =>
      r.id === 'acme.thing-write' ? { ...r, carries_rights_of: 'acme.read-things' } : r,
    );
    expect(levelIssues(catalogWith({ risks }))).toEqual([
      "risks[1].carries_rights_of 'acme.read-things' sits at the same level ('space'): a split at one level carries nothing",
    ]);
    const [read, write] = acmePlugin.catalog.macro_actions!;
    const split = catalogWith({ risks, macro_actions: [{ ...read!, level: ROOT_LEVEL }, write!] });
    expect(levelIssues(split)).toEqual([]);
    const stray = acmePlugin.catalog.risks.map((r) =>
      r.id === 'acme.thing-write' ? { ...r, carries_rights_of: 'acme.nope' } : r,
    );
    expect(levelIssues(catalogWith({ risks: stray }))).toEqual([
      "risks[1].carries_rights_of 'acme.nope' is not another risk of this catalog",
    ]);
  });

  test('paths.root is required, in the service word, and "root" is no entity level', () => {
    const { root: _root, ...noRoot } = acmePaths;
    expect(pluginIssues({ ...acmePlugin, paths: noRoot as PathsDeclaration })).toContain(
      "paths.root: expected { word: { one, other } }, the account itself in the service's word",
    );
    const shouting = { ...acmePaths, root: { word: { one: 'Account', other: 'accounts' } } };
    expect(pluginIssues({ ...acmePlugin, paths: shouting })).toContain(
      "paths.root.word.one: expected a lowercase word (letters, digits, single spaces, hyphens), got 'Account'",
    );
  });
});

describe('levelsOfSlice: where the host places a call', () => {
  const twoGrants: PathsDeclaration = {
    root: { word: { one: 'account', other: 'accounts' } },
    levels: [
      { entity: 'domain', word: { one: 'domain', other: 'domains' } },
      { entity: 'list', word: { one: 'list', other: 'lists' } },
    ],
    grant: ['domain', 'list'],
    userLabels: [],
    ruleCanName: [],
  };

  test('an item of the account it names is at its grant level', () => {
    expect(levelsOfSlice(acmePaths, parseSlice('acme.space[main].thing[t1].W'), main)).toEqual([
      'space',
    ]);
  });

  test('a wildcard, a list call or an item outside the account reaches root', () => {
    expect(levelsOfSlice(acmePaths, parseSlice('acme.space[*].thing[*].R'), main)).toEqual([
      ROOT_LEVEL,
    ]);
    expect(levelsOfSlice(acmePaths, parseSlice('acme.space[other].thing[*].R'), main)).toEqual([
      ROOT_LEVEL,
    ]);
  });

  test('on two grant levels, each resource is at the level it was listed at', () => {
    const resources = [
      { service: 'mail', ref: 'acme.com', level: 'domain', displayName: 'acme.com' },
      { service: 'mail', ref: '42', level: 'list', displayName: 'News' },
    ];
    expect(levelsOfSlice(twoGrants, parseSlice('mail.list[42].contact[*].R'), resources)).toEqual([
      'list',
    ]);
    expect(levelsOfSlice(twoGrants, parseSlice('mail.domain[acme.com].send.W'), resources)).toEqual(
      ['domain'],
    );
  });

  test('a single-resource account places a call naming nothing on its one resource', () => {
    const single = { ...acmePaths, singleResource: true };
    expect(levelsOfSlice(single, parseSlice('acme.profile.R'), main)).toEqual(['space']);
    expect(levelsOfSlice(acmePaths, parseSlice('acme.profile.R'), main)).toEqual([ROOT_LEVEL]);
  });
});

describe('assertLevelsMatchExamples', () => {
  test('the fixture lands every permission at its level', () => {
    expect(levelFindings(withExamples)).toEqual([]);
  });

  test('a group at root whose calls name a space is refused, and its risk is reached nowhere', () => {
    const [read, write] = acmePlugin.catalog.macro_actions!;
    const catalog = catalogWith({ macro_actions: [{ ...read!, level: ROOT_LEVEL }, write!] });
    expect(levelFindings({ ...withExamples, catalog })).toEqual([
      "'acme__list_things' sample #1: 'acme.read-things' lands at space but its macro-action is at 'root'",
      "'acme.read-things' (macro-action at 'root') is reached by no example at its level",
    ]);
    // definePlugin refuses the same plugin: a build, the catalog's publish and a host alike.
    expect(pluginIssues({ ...withExamples, catalog })).toEqual([
      "levels: 'acme__list_things' sample #1: 'acme.read-things' lands at space but its macro-action is at 'root'",
    ]);
  });

  test('a sample naming no resources is not placed', () => {
    expect(
      levelFindings({ ...acmePlugin, examples }, undefined, { requireEveryRisk: false }),
    ).toEqual([]);
  });

  test('a write no permission names, at a level the fallback is not offered at, is refused', () => {
    const risks = acmePlugin.catalog.risks.map((r) =>
      r.fallback ? { ...r, levels: [ROOT_LEVEL] } : r,
    );
    const loose = {
      ...withExamples,
      catalog: catalogWith({ risks }),
      classify: () => ({ slices: [parseSlice('acme.space[main].settings.W')] }),
    };
    expect(levelFindings(loose, undefined, { requireEveryRisk: false })).toEqual([
      "'acme__list_things' sample #1: touches the fallback at space, outside its levels (root)",
      "'acme__update_thing' sample #1: touches the fallback at space, outside its levels (root)",
    ]);
  });
});
