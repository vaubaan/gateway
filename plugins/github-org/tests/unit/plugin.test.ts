/**
 * Mandatory test suite of the plugin : the SDK kit, the facts of its actions,
 * the split tool by tool. Execution and discovery : `execute.test.ts` ; the token :
 * `credential.test.ts`. No network.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import { catalogPathNextTo, type PartsOutcome, type Resource } from '@vaubaan/plugin-sdk';
import { assertIdentifiersRefused, mockFetch, executeContextOf } from '@vaubaan/plugin-sdk/testing';

import {
  EXAMPLE_ORGANIZATION,
  EXAMPLE_SECRET,
  EXAMPLE_VARIABLE,
  NAME_SHAPE,
  ORGANIZATION_FIELD,
  REPOSITORIES_NEED_SELECTED,
  TOKEN_FIELD,
  TOOL,
  VALUE_SHAPE,
  githubOrgPlugin,
} from '../../src/index.ts';

const HELD = [EXAMPLE_SECRET, EXAMPLE_VARIABLE];
const TOKEN = `github_pat_${'a'.repeat(40)}`;
const credential = {
  kind: 'api-key' as const,
  fields: { [TOKEN_FIELD]: TOKEN, [ORGANIZATION_FIELD]: 'acme' },
  metadata: {},
};
/** A value no slice or refusal may hold. */
const VALUE = 'npm_SECRET-VALUE-MARKER-0b5e';

/**
 * The plugin's split, `parts()`: what the host decides the call on. It reads the
 * organization from the account's root among the resources.
 */
function partsOf(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [EXAMPLE_ORGANIZATION, ...HELD],
): PartsOutcome {
  return githubOrgPlugin.parts(tool, args, resources);
}

/** Each part as `<action> on <resource>`. */
function slices(tool: string, args: Record<string, unknown>): string[] {
  const out = partsOf(tool, args);
  if ('declined' in out) throw new Error(out.declined);
  return out.parts.map((p) => `${p.action} on ${p.resource}`);
}

function denied(tool: string, args: Record<string, unknown>): string {
  const out = partsOf(tool, args);
  if (!('declined' in out)) throw new Error('expected a refusal');
  return out.declined;
}

/** The facts of an action, which the host prices (risk model §4). */
const factsOf = (id: string) => githubOrgPlugin.actions.find((a) => a.id === id)?.facts;

describe('github-org plugin — structural kit', () => {
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(githubOrgPlugin, githubOrgPlugin.examples, {
      resources: HELD,
      context: (fetch, resources) => ({ credential, fetch, resources }),
    });
    expect(report.toolsChecked).toBe(githubOrgPlugin.tools.length);
  });

  test('the actions are read next to the plugin module', () => {
    const path = catalogPathNextTo(new URL('../../src/index.ts', import.meta.url), 'actions.yaml');
    expect(path).toBe(fileURLToPath(new URL('../../src/actions.yaml', import.meta.url)));
    expect(existsSync(path)).toBe(true);
  });

  test('the tools are the TOOL table, in order, and set_secret hides its value', () => {
    expect(githubOrgPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(githubOrgPlugin.secretArguments).toEqual({ [TOOL.setSecret]: ['value'] });
  });
});

describe('Setting a secret, deleting one, writing a variable and deleting one are four permissions, each "Repairable, at a price"', () => {
  test('four actions, two verbs, each repairable at a price on the whole account', () => {
    for (const id of [
      'github-org.secret-write',
      'github-org.secret-delete',
      'github-org.variable-write',
      'github-org.variable-delete',
    ]) {
      expect(factsOf(id), id).toMatchObject({ reversibility: 'costly', blast: 'account' });
    }
    expect(slices(TOOL.setSecret, { name: 'DEPLOY_KEY', value: VALUE })).toEqual([
      'github-org.secret-write on secrets:DEPLOY_KEY',
    ]);
    expect(slices(TOOL.deleteSecret, { name: 'DEPLOY_KEY' })).toEqual([
      'github-org.secret-delete on secrets:DEPLOY_KEY',
    ]);
    expect(slices(TOOL.setVariable, { name: 'REGION', value: 'eu' })).toEqual([
      'github-org.variable-write on variables:REGION',
    ]);
    expect(slices(TOOL.deleteVariable, { name: 'REGION' })).toEqual([
      'github-org.variable-delete on variables:REGION',
    ]);
  });

  test('reading is reversible and free, and touches no write', () => {
    for (const id of [
      'github-org.list-secrets',
      'github-org.list-variables',
      'github-org.read-secret',
      'github-org.read',
    ]) {
      expect(factsOf(id), id).toMatchObject({ reversibility: 'reversible', cost: 'free' });
    }
  });

  test('set and delete name the secret or the variable in its store, never the value', () => {
    expect(slices(TOOL.setSecret, { name: 'deploy_key', value: VALUE })).toEqual([
      'github-org.secret-write on secrets:DEPLOY_KEY',
    ]);
    expect(
      JSON.stringify(partsOf(TOOL.setSecret, { name: 'deploy_key', value: VALUE })),
    ).not.toContain(VALUE);
    expect(slices(TOOL.deleteSecret, { name: 'DEPLOY_KEY' })).toEqual([
      'github-org.secret-delete on secrets:DEPLOY_KEY',
    ]);
    expect(slices(TOOL.setVariable, { name: 'REGION', value: 'eu' })).toEqual([
      'github-org.variable-write on variables:REGION',
    ]);
    expect(slices(TOOL.deleteVariable, { name: 'REGION' })).toEqual([
      'github-org.variable-delete on variables:REGION',
    ]);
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
    expect(slices(TOOL.setSecret, { name: 'DEPLOY', value: VALUE })).toEqual([
      'github-org.secret-write on secrets:DEPLOY',
    ]);
    expect(slices(TOOL.setVariable, { name: 'DEPLOY', value: 'v' })).toEqual([
      'github-org.variable-write on variables:DEPLOY',
    ]);
  });

  test('a listing names the store, no item : it is on the organization, the root', () => {
    expect(slices(TOOL.listSecrets, {})).toEqual(['github-org.list-secrets on acme']);
  });

  test('the owner labels secrets and variables by name pattern or by hand', () => {
    expect(
      githubOrgPlugin.resourceTypes
        .filter((t) => t.example !== undefined)
        .map((t) => [t.id, t.example]),
    ).toEqual([
      ['secret', 'DEPLOY_*'],
      ['variable', 'DEPLOY_*'],
    ]);
  });
});

describe('Changing which repositories read a secret is a permission of its own, apart from setting its value', () => {
  test('naming repositories and widening to every (private) repository are two permissions, both repairable at a price', () => {
    expect(
      slices(TOOL.setSecret, {
        name: 'DEPLOY_KEY',
        value: VALUE,
        visibility: 'selected',
        repositories: ['acme/web'],
      }),
    ).toEqual([
      'github-org.secret-write on secrets:DEPLOY_KEY',
      'github-org.secret-reach on secrets:DEPLOY_KEY',
    ]);
    expect(slices(TOOL.setSecretRepositories, { name: 'DEPLOY_KEY', repositories: [] })).toEqual([
      'github-org.secret-reach on secrets:DEPLOY_KEY',
    ]);
    for (const wide of ['all', 'private']) {
      const out = slices(TOOL.setSecret, { name: 'DEPLOY_KEY', value: VALUE, visibility: wide });
      expect(out[1]).toBe('github-org.secret-reach-wide on secrets:DEPLOY_KEY');
    }
    expect(factsOf('github-org.secret-reach')).toMatchObject({ reversibility: 'costly' });
    expect(factsOf('github-org.secret-reach-wide')).toMatchObject({
      reversibility: 'costly',
      blast: 'account',
    });
    // Repairable for free : the one reach of the three a mission may run freely at Trusting.
    expect(factsOf('github-org.variable-reach')).toMatchObject({ reversibility: 'reversible' });
  });

  test("a variable's reach is one permission, whatever its visibility", () => {
    for (const visibility of ['all', 'private', 'selected']) {
      const out = slices(TOOL.setVariable, { name: 'REGION', value: 'eu', visibility });
      expect(out[1]).toBe('github-org.variable-reach on variables:REGION');
    }
    expect(slices(TOOL.setVariableRepositories, { name: 'REGION', repositories: [] })).toEqual([
      'github-org.variable-reach on variables:REGION',
    ]);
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
    expect(slices(TOOL.setSecret, { name: 'NEW_KEY', value: VALUE })).toEqual([
      'github-org.secret-write on secrets:NEW_KEY',
    ]);
  });
});

describe("A repository is named 'owner/name'; one outside the organization is refused before anything is sent", () => {
  test('the split, reading the organization from the root, refuses another owner and a malformed name', () => {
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
    for (const [tool, args, part] of [
      [TOOL.listSecrets, {}, 'github-org.list-secrets on acme'],
      [
        TOOL.listSecretRepositories,
        { name: 'DEPLOY_KEY' },
        'github-org.read-secret on secrets:DEPLOY_KEY',
      ],
      [TOOL.listVariables, { per_page: 30 }, 'github-org.list-variables on acme'],
      [TOOL.getVariable, { name: 'REGION' }, 'github-org.read on variables:REGION'],
      [TOOL.listVariableRepositories, { name: 'REGION' }, 'github-org.read on variables:REGION'],
    ] as const) {
      expect(slices(tool, args)).toEqual([part]);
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
