/**
 * Mandatory test suite of the plugin : the SDK kit, a mission from its macro-actions,
 * the classifier tool by tool. Execution and discovery : `execute.test.ts` ; the token :
 * `credential.test.ts`. No network.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import {
  catalogPathIssues,
  catalogPathNextTo,
  parseSlice,
  pathsIssues,
  qualifiedItemsOnSlice,
  serializeSlice,
  type ClassifyAccount,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertSlicesOnDataModel,
  mockFetch,
  policyFromMacroActions,
  risksTouchedBy,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import {
  EXAMPLE_ORGANIZATION,
  EXAMPLE_SECRET,
  EXAMPLE_VARIABLE,
  NAME_SHAPE,
  ORGANIZATION_FIELD,
  REPOSITORIES_NEED_SELECTED,
  SERVICE_ID,
  TOKEN_FIELD,
  TOOL,
  VALUE_SHAPE,
  classifyGithubOrg,
  githubOrgCatalog,
  githubOrgPaths,
  githubOrgPlugin,
} from '../../src/index.ts';

const HELD = [EXAMPLE_SECRET, EXAMPLE_VARIABLE];
const TOKEN = `github_pat_${'a'.repeat(40)}`;
const credential = {
  kind: 'api-key' as const,
  fields: { [TOKEN_FIELD]: TOKEN, [ORGANIZATION_FIELD]: 'acme' },
  metadata: {},
};
const ACCOUNT: ClassifyAccount = { fields: { [ORGANIZATION_FIELD]: 'acme' } };
/** A value no slice or refusal may hold. */
const VALUE = 'npm_SECRET-VALUE-MARKER-0b5e';

const S = `${SERVICE_ID}.actions[secrets].secret`;
const V = `${SERVICE_ID}.actions[variables].variable`;

function slices(tool: string, args: Record<string, unknown>): string[] {
  const out = classifyGithubOrg(tool, args, HELD, ACCOUNT);
  if ('denied' in out) throw new Error(out.denied);
  return out.slices.map(serializeSlice);
}

function denied(tool: string, args: Record<string, unknown>): string {
  const out = classifyGithubOrg(tool, args, HELD, ACCOUNT);
  if (!('denied' in out)) throw new Error('expected a refusal');
  return out.denied;
}

/**
 * The plugin's split, `parts()`: what the host decides the call on. It reads the
 * organization from the account's root among the resources, where classify was told it.
 */
function partsOf(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [EXAMPLE_ORGANIZATION, ...HELD],
): PartsOutcome {
  return githubOrgPlugin.parts(tool, args, resources);
}

const touched = (slice: string) =>
  [...risksTouchedBy(parseSlice(slice), githubOrgCatalog.indexed)].sort();

describe('github-org plugin — structural kit', () => {
  test('every tool classifies to slices the catalog covers, each risk touched, none by the fallback', () => {
    const report = assertCatalogCoverage(githubOrgPlugin);
    assertSlicesOnDataModel(githubOrgPlugin, githubOrgPlugin.examples, { resources: HELD });
    expect(catalogPathIssues(githubOrgPlugin)).toEqual([]);
    expect(pathsIssues(githubOrgPlugin)).toEqual([]);
    expect([...report.risksTouched].sort()).toEqual(
      githubOrgCatalog.catalog.risks
        .filter((r) => !r.fallback)
        .map((r) => r.id)
        .sort(),
    );
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  test('every permission sits at its group’s level — root, the secret or the variable — each reached by a sample (SDK 5.0)', () => {
    assertLevelsMatchExamples(githubOrgPlugin);
    expect(githubOrgPaths.root.word).toEqual({ one: 'organization', other: 'organizations' });
    expect(
      Object.fromEntries(githubOrgCatalog.catalog.macro_actions.map((a) => [a.id, a.level])),
    ).toEqual({
      list: 'root',
      'read-secrets': 'secret',
      'read-variables': 'variable',
      secrets: 'secret',
      variables: 'variable',
      'reach-secrets': 'secret',
      'reach-variables': 'variable',
    });
    // `read` split per level, each new permission carrying its rights (P715 §1.6).
    expect(
      githubOrgCatalog.catalog.risks
        .filter((r) => r.carries_rights_of !== undefined)
        .map((r) => [r.id, r.carries_rights_of]),
    ).toEqual([
      ['github-org.list-secrets', 'github-org.read'],
      ['github-org.list-variables', 'github-org.read'],
      ['github-org.read-secret', 'github-org.read'],
    ]);
    expect(githubOrgCatalog.catalog.risks.find((r) => r.fallback)?.levels).toEqual([
      'secret',
      'variable',
    ]);
  });

  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(githubOrgPlugin, githubOrgPlugin.examples, {
      resources: HELD,
      context: (fetch, resources) => ({ credential, fetch, resources }),
    });
    expect(report.toolsChecked).toBe(githubOrgPlugin.tools.length);
  });

  test('the catalog is read next to the plugin module', () => {
    const path = catalogPathNextTo(new URL('../../src/index.ts', import.meta.url));
    expect(path).toBe(fileURLToPath(new URL('../../src/risk-catalog.yaml', import.meta.url)));
    expect(existsSync(path)).toBe(true);
    expect(githubOrgCatalog.catalog.risks.find((r) => r.fallback)?.id).toBe(
      `${SERVICE_ID}.uncategorized-write`,
    );
  });

  test('the tools are the TOOL table, in order, and set_secret hides its value', () => {
    expect(githubOrgPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(githubOrgPlugin.secretArguments).toEqual({ [TOOL.setSecret]: ['value'] });
  });
});

describe('Setting a secret, deleting one, writing a variable and deleting one are four permissions, each "Repairable, at a price"', () => {
  test('four risks, two verbs, each in row 3 : asked first under Careful and Trusting, free under Autonomous', () => {
    const writes = [
      'github-org.secret-write',
      'github-org.secret-delete',
      'github-org.variable-write',
      'github-org.variable-delete',
    ];
    for (const [level, gate] of [
      ['careful', 'approval'],
      ['trusting', 'approval'],
      ['autonomous', 'auto'],
    ] as const) {
      const policy = policyFromMacroActions(githubOrgPlugin, { secrets: level, variables: level });
      const gates = Object.fromEntries(policy.map((line) => [line.risk_id, line.gate]));
      for (const risk of writes) expect(gates[risk], `${risk} at ${level}`).toBe(gate);
    }
    expect(touched(`${S}[DEPLOY_KEY].set.W`)).toEqual(['github-org.secret-write']);
    expect(touched(`${S}[DEPLOY_KEY].delete.W`)).toEqual(['github-org.secret-delete']);
    expect(touched(`${V}[REGION].set.W`)).toEqual(['github-org.variable-write']);
    expect(touched(`${V}[REGION].delete.W`)).toEqual(['github-org.variable-delete']);
  });

  test('reading runs freely at Careful and touches no write', () => {
    const policy = policyFromMacroActions(githubOrgPlugin, {
      list: 'careful',
      'read-secrets': 'careful',
      'read-variables': 'careful',
    });
    expect(Object.fromEntries(policy.map((l) => [l.risk_id, l.gate]))).toEqual({
      'github-org.list-secrets': 'auto',
      'github-org.list-variables': 'auto',
      'github-org.read-secret': 'auto',
      'github-org.read': 'auto',
    });
  });

  test('set and delete name the secret or the variable in its store, never the value', () => {
    expect(slices(TOOL.setSecret, { name: 'deploy_key', value: VALUE })).toEqual([
      `${S}[DEPLOY_KEY].set.W`,
    ]);
    expect(slices(TOOL.deleteSecret, { name: 'DEPLOY_KEY' })).toEqual([
      `${S}[DEPLOY_KEY].delete.W`,
    ]);
    expect(slices(TOOL.setVariable, { name: 'REGION', value: 'eu' })).toEqual([
      `${V}[REGION].set.W`,
    ]);
    expect(slices(TOOL.deleteVariable, { name: 'REGION' })).toEqual([`${V}[REGION].delete.W`]);
  });

  test('a name GitHub does not take, or a value empty or over 48 KiB, is refused without quoting the value', () => {
    expect(denied(TOOL.setSecret, { name: 'GITHUB_TOKEN', value: VALUE })).toBe(NAME_SHAPE);
    expect(denied(TOOL.setSecret, { name: '1ABC', value: VALUE })).toBe(NAME_SHAPE);
    expect(denied(TOOL.setSecret, { name: 'A', value: '' })).toBe(VALUE_SHAPE);
    const big = `${VALUE}${'x'.repeat(48 * 1024)}`;
    const refusal = denied(TOOL.setSecret, { name: 'A', value: big });
    expect(refusal).toBe(VALUE_SHAPE);
    expect(refusal).not.toContain(VALUE);
  });
});

describe('A secret or variable created since the last discovery is held when a label the mission holds matches its name by pattern', () => {
  test('a secret and a variable are items of their own store : the same name in both is two items', () => {
    const secret = parseSlice(`${S}[DEPLOY].set.W`);
    const variable = parseSlice(`${V}[DEPLOY].set.W`);
    expect(qualifiedItemsOnSlice(githubOrgPaths, secret)).toEqual([
      { level: 'secret', ref: 'secrets:DEPLOY', ident: 'DEPLOY' },
    ]);
    expect(qualifiedItemsOnSlice(githubOrgPaths, variable)).toEqual([
      { level: 'variable', ref: 'variables:DEPLOY', ident: 'DEPLOY' },
    ]);
  });

  test('a listing names the store, no item : it passes on a mission that holds one of it', () => {
    const list = parseSlice(slices(TOOL.listSecrets, {})[0]!);
    expect(serializeSlice(list)).toBe(`${S}.R`);
    expect(qualifiedItemsOnSlice(githubOrgPaths, list)).toEqual([]);
  });

  test('the owner labels secrets and variables by name pattern or by hand', () => {
    expect(githubOrgPaths.grant).toEqual(['secret', 'variable']);
    expect(githubOrgPaths.userLabels).toEqual([
      { level: 'secret', pattern: { on: 'name', example: 'DEPLOY_*' }, byHand: true },
      { level: 'variable', pattern: { on: 'name', example: 'DEPLOY_*' }, byHand: true },
    ]);
  });
});

describe('Changing which repositories read a secret is a permission of its own, apart from setting its value', () => {
  test('naming repositories and widening to every (private) repository are two permissions, both row 3', () => {
    expect(
      slices(TOOL.setSecret, {
        name: 'DEPLOY_KEY',
        value: VALUE,
        visibility: 'selected',
        repositories: ['acme/web'],
      }),
    ).toEqual([`${S}[DEPLOY_KEY].set.W`, `${S}[DEPLOY_KEY].access[selected].W`]);
    expect(slices(TOOL.setSecretRepositories, { name: 'DEPLOY_KEY', repositories: [] })).toEqual([
      `${S}[DEPLOY_KEY].access[selected].W`,
    ]);
    expect(touched(`${S}[DEPLOY_KEY].access[selected].W`)).toEqual(['github-org.secret-reach']);
    for (const wide of ['all', 'private']) {
      const out = slices(TOOL.setSecret, { name: 'DEPLOY_KEY', value: VALUE, visibility: wide });
      expect(out[1]).toBe(`${S}[DEPLOY_KEY].access[${wide}].W`);
      expect(touched(out[1]!)).toEqual(['github-org.secret-reach-wide']);
    }
    const policy = policyFromMacroActions(githubOrgPlugin, {
      'reach-secrets': 'trusting',
      'reach-variables': 'trusting',
    });
    const gates = Object.fromEntries(policy.map((l) => [l.risk_id, l.gate]));
    expect(gates).toEqual({
      'github-org.secret-reach': 'approval',
      'github-org.secret-reach-wide': 'approval',
      // Row 2 : free under Trusting.
      'github-org.variable-reach': 'auto',
    });
  });

  test("a variable's reach is one permission, whatever its visibility", () => {
    for (const visibility of ['all', 'private', 'selected']) {
      const out = slices(TOOL.setVariable, { name: 'REGION', value: 'eu', visibility });
      expect(touched(out[1]!)).toEqual(['github-org.variable-reach']);
    }
    expect(
      touched(slices(TOOL.setVariableRepositories, { name: 'REGION', repositories: [] })[0]!),
    ).toEqual(['github-org.variable-reach']);
  });

  test('repositories name who reads it only with visibility selected', () => {
    expect(denied(TOOL.setSecret, { name: 'A', value: VALUE, repositories: ['acme/web'] })).toBe(
      REPOSITORIES_NEED_SELECTED,
    );
    expect(
      denied(TOOL.setVariable, { name: 'A', value: 'v', visibility: 'all', repositories: [] }),
    ).toBe(REPOSITORIES_NEED_SELECTED);
    expect(denied(TOOL.setSecret, { name: 'A', value: VALUE, visibility: 'public' })).toMatch(
      /'visibility' must be/,
    );
  });
});

describe('A new secret set with no reach given reaches no repository, and needs no reach permission', () => {
  test('set_secret without visibility touches the write alone', () => {
    const out = slices(TOOL.setSecret, { name: 'NEW_KEY', value: VALUE });
    expect(out).toEqual([`${S}[NEW_KEY].set.W`]);
    expect(out.flatMap(touched)).toEqual(['github-org.secret-write']);
  });
});

describe("A repository is named 'owner/name'; one outside the organization is refused before anything is sent", () => {
  test('classify, told the organization, refuses another owner and a malformed name', () => {
    expect(denied(TOOL.setSecretRepositories, { name: 'A', repositories: ['other/web'] })).toMatch(
      /repository 'other\/web' is not in the organization acme/,
    );
    expect(denied(TOOL.setSecretRepositories, { name: 'A', repositories: ['acme'] })).toMatch(
      /each 'owner\/name'/,
    );
    expect(
      denied(TOOL.setVariableRepositories, { name: 'A', repositories: ['acme/web', 'ACME/web'] }),
    ).toMatch(/each once/);
    expect(denied(TOOL.setSecretRepositories, { name: 'A', repositories: ['acme/..'] })).toMatch(
      /each 'owner\/name'/,
    );
  });

  test('execute refuses another owner with no request sent', async () => {
    const fetch = mockFetch([]);
    const result = await githubOrgPlugin.execute(
      executeContextOf(githubOrgPlugin, { credential, fetch, resources: HELD }),
      TOOL.setSecret,
      { name: 'A', value: VALUE, visibility: 'selected', repositories: ['other/web'] },
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toMatch(/not in the organization acme/);
    expect(JSON.stringify(result)).not.toContain(VALUE);
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('reads', () => {
  test('each read is one permission at one level: the listings at root, an item’s reads on it', () => {
    for (const [tool, args, slice, risk] of [
      [TOOL.listSecrets, {}, `${S}.R`, 'github-org.list-secrets'],
      [
        TOOL.listSecretRepositories,
        { name: 'DEPLOY_KEY' },
        `${S}[DEPLOY_KEY].R`,
        'github-org.read-secret',
      ],
      [TOOL.listVariables, { per_page: 30 }, `${V}.R`, 'github-org.list-variables'],
      [TOOL.getVariable, { name: 'REGION' }, `${V}[REGION].R`, 'github-org.read'],
      [TOOL.listVariableRepositories, { name: 'REGION' }, `${V}[REGION].R`, 'github-org.read'],
    ] as const) {
      expect(slices(tool, args)).toEqual([slice]);
      expect(touched(slice)).toEqual([risk]);
    }
    expect(denied(TOOL.listVariables, { per_page: 31 })).toMatch(/from 1 to 30/);
  });
});

describe('hostile identifiers, by hand', () => {
  test('a name or a repository that is a dot segment, encoded or a path is refused by the split and by execute; nothing sent', async () => {
    for (const hostile of ['..', '.', '%2e%2e', '%2f', 'a/../b', '../x', 'A?x=1#y']) {
      expect(partsOf(TOOL.deleteSecret, { name: hostile })).toEqual({ declined: NAME_SHAPE });
      const repositories = partsOf(TOOL.setSecretRepositories, {
        name: 'A',
        repositories: [`acme/${hostile}`],
      });
      expect('declined' in repositories ? repositories.declined : null).toMatch(/repositor/);
      const fetch = mockFetch([]);
      const run = (tool: string, args: Record<string, unknown>) =>
        githubOrgPlugin.execute(
          executeContextOf(githubOrgPlugin, { credential, fetch, resources: HELD }),
          tool,
          args,
        );
      expect((await run(TOOL.getVariable, { name: hostile })).isError).toBe(true);
      expect(
        (await run(TOOL.setVariableRepositories, { name: 'A', repositories: [`acme/${hostile}`] }))
          .isError,
      ).toBe(true);
      expect(fetch.calls).toHaveLength(0);
    }
  });
});
