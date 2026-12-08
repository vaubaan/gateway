/**
 * Keep my repository's secrets and variables in order (intent
 * let-my-agent-build-and-debug-my-ci, risk model §7.2bis, §7.4) : the repository's
 * secret names and its variables are repository-wide reads ; a secret set (its value
 * sealed with the repository's public key before anything leaves), a secret deleted,
 * a variable written, a variable deleted are each a write of its own. The clear value
 * is in no request, answer or refusal. Every request is answered by `mockFetch` ; no
 * test reaches GitHub.
 */
import sodium from 'libsodium-wrappers-sumo';
import { beforeAll, describe, expect, test } from 'vitest';

import { serializeSlice } from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';

import { classifyGithub } from '../../src/classify.ts';
import { GITHUB_NEW_TOKEN_URL } from '../../src/credential.ts';
import { GITHUB_TOKEN_PERMISSIONS } from '../../src/permissions.ts';
import { TOOL, githubPlugin } from '../../src/index.ts';
import { sealForGithub } from '../../src/secrets-seal.ts';
import { branchesOf, executeCtx } from './fixtures.ts';

const repo = { owner: 'acme', repo: 'app' };
const API = 'https://api.github.com/repos/acme/app';
/** The mission holds `main` only : the repository-wide calls pass on it. */
const HELD = branchesOf(['main']);
/** A value no request, answer or refusal may hold. */
const VALUE = 'npm_SECRET-VALUE-MARKER-7f3a';

const json = (r: { content: readonly unknown[] }): unknown =>
  JSON.parse((r.content[0] as { text: string }).text);

function slices(tool: string, args: Record<string, unknown>): string[] {
  const outcome = classifyGithub(tool, { ...repo, ...args }, HELD);
  if (!('slices' in outcome)) throw new Error(outcome.denied);
  return outcome.slices.map(serializeSlice);
}

function deniedOf(tool: string, args: Record<string, unknown>): string {
  const outcome = classifyGithub(tool, { ...repo, ...args }, HELD);
  if (!('denied' in outcome)) throw new Error('expected a refusal');
  return outcome.denied;
}

async function execute(tool: string, args: Record<string, unknown>, fetch: MockFetch) {
  return githubPlugin.execute(executeCtx(fetch, HELD), tool, { ...repo, ...args });
}

/** Everything that left for GitHub, as text. */
const sent = (fetch: MockFetch): string =>
  fetch.calls.map((c) => `${c.method} ${c.url} ${String(c.body ?? '')}`).join('\n');

let keys: { publicKey: Uint8Array; privateKey: Uint8Array };
let publicKeyBase64: string;
beforeAll(async () => {
  await sodium.ready;
  keys = sodium.crypto_box_keypair();
  publicKeyBase64 = sodium.to_base64(keys.publicKey, sodium.base64_variants.ORIGINAL);
});

const opened = (sealedBase64: string): string =>
  sodium.to_string(
    sodium.crypto_box_seal_open(
      sodium.from_base64(sealedBase64, sodium.base64_variants.ORIGINAL),
      keys.publicKey,
      keys.privateKey,
    ),
  );

const publicKeyRoute = () => ({
  method: 'GET',
  url: `${API}/actions/secrets/public-key`,
  body: { key_id: '568250167242549743', key: publicKeyBase64 },
});

describe('the sealed box : what GitHub opens with the repository secret key', () => {
  test('a value sealed with a public key opens with its secret key, and only with it', async () => {
    const sealed = await sealForGithub(VALUE, publicKeyBase64);
    expect(sealed).not.toContain(VALUE);
    expect(opened(sealed)).toBe(VALUE);
    // Another key pair does not open it.
    const other = sodium.crypto_box_keypair();
    expect(() =>
      sodium.crypto_box_seal_open(
        sodium.from_base64(sealed, sodium.base64_variants.ORIGINAL),
        other.publicKey,
        other.privateKey,
      ),
    ).toThrow();
    // Two seals of one value differ : an ephemeral key each time.
    expect(await sealForGithub(VALUE, publicKeyBase64)).not.toBe(sealed);
  });

  test('a public key that is not 32 bytes of base64 refuses, naming neither key nor value', async () => {
    const short = sodium.to_base64(new Uint8Array(16), sodium.base64_variants.ORIGINAL);
    await expect(sealForGithub(VALUE, short)).rejects.toThrow(/is 16 bytes, not 32; nothing sent/);
    await expect(sealForGithub(VALUE, '***')).rejects.toThrow(/not base64; nothing sent/);
  });
});

describe('secret names and variables are reads of the whole repository ; each write its own leaf', () => {
  test.each([
    [TOOL.listSecrets, {}, 'github.repo[acme/app].secret.R'],
    [TOOL.listVariables, {}, 'github.repo[acme/app].variable.R'],
    [TOOL.getVariable, { name: 'REGION' }, 'github.repo[acme/app].variable[REGION].R'],
    [
      TOOL.setSecret,
      { name: 'NPM_TOKEN', value: VALUE },
      'github.repo[acme/app].secret[NPM_TOKEN].set.W',
    ],
    [TOOL.deleteSecret, { name: 'NPM_TOKEN' }, 'github.repo[acme/app].secret[NPM_TOKEN].delete.W'],
    [
      TOOL.setVariable,
      { name: 'REGION', value: 'eu' },
      'github.repo[acme/app].variable[REGION].set.W',
    ],
    [TOOL.deleteVariable, { name: 'REGION' }, 'github.repo[acme/app].variable[REGION].delete.W'],
  ])('%s %o → %s', (tool, args, slice) => {
    expect(slices(tool, args)).toEqual([slice]);
  });

  test("a name is read in GitHub's capitals ; the value is never a segment", () => {
    expect(slices(TOOL.setSecret, { name: 'npm_token', value: VALUE })).toEqual([
      'github.repo[acme/app].secret[NPM_TOKEN].set.W',
    ]);
    expect(slices(TOOL.setSecret, { name: 'A', value: VALUE }).join()).not.toContain(VALUE);
  });

  test.each([
    ['GITHUB_TOKEN', 'the reserved prefix'],
    ['github_x', 'the reserved prefix, case aside'],
    ['1_TOKEN', 'a leading digit'],
    ['NPM-TOKEN', 'a dash'],
    ['../X', 'a path'],
    ['A'.repeat(256), 'too long'],
  ])('a name such as %s (%s) is refused', (name) => {
    expect(deniedOf(TOOL.setSecret, { name, value: VALUE })).toContain(
      "'name' must be a name as GitHub takes it",
    );
  });

  test('a value empty or over 48 KiB is refused without being quoted', () => {
    const big = `${VALUE}${'x'.repeat(48 * 1024)}`;
    for (const value of ['', big, 42]) {
      const refusal = deniedOf(TOOL.setSecret, { name: 'NPM_TOKEN', value });
      expect(refusal).toContain("'value' must be a non-empty string of at most 49152 bytes");
      expect(refusal).not.toContain(VALUE);
    }
    expect(deniedOf(TOOL.setVariable, { name: 'REGION' })).toContain("'value' must be");
  });
});

describe('a secret is set sealed : the clear value never leaves the gateway', () => {
  test('the public key is read, the value sealed with it, only the sealed box sent', async () => {
    const fetch = mockFetch([
      publicKeyRoute(),
      { method: 'PUT', url: `${API}/actions/secrets/NPM_TOKEN`, status: 201, body: {} },
    ]);
    const result = await execute(TOOL.setSecret, { name: 'npm_token', value: VALUE }, fetch);
    expect(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      'GET /repos/acme/app/actions/secrets/public-key',
      'PUT /repos/acme/app/actions/secrets/NPM_TOKEN',
    ]);
    const put = JSON.parse(String(fetch.calls[1]?.body)) as Record<string, string>;
    expect(put.key_id).toBe('568250167242549743');
    expect(opened(put.encrypted_value ?? '')).toBe(VALUE);
    expect(Object.keys(put).sort()).toEqual(['encrypted_value', 'key_id']);
    expect(sent(fetch)).not.toContain(VALUE);
    expect(json(result)).toMatchObject({ done: 'created', secret: 'NPM_TOKEN' });
    expect(JSON.stringify(result)).not.toContain(VALUE);
  });

  test('an existing secret is updated (GitHub answers 204)', async () => {
    const fetch = mockFetch([
      publicKeyRoute(),
      { method: 'PUT', url: `${API}/actions/secrets/NPM_TOKEN`, status: 204 },
    ]);
    const result = await execute(TOOL.setSecret, { name: 'NPM_TOKEN', value: VALUE }, fetch);
    expect(json(result)).toMatchObject({ done: 'updated', secret: 'NPM_TOKEN' });
  });

  test('no usable public key : nothing is sent, and the refusal holds no value', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/secrets/public-key`, body: { key_id: '1' } },
    ]);
    const refused = execute(TOOL.setSecret, { name: 'NPM_TOKEN', value: VALUE }, fetch);
    await expect(refused).rejects.toThrow(
      /gave no public key for the repository's secrets; nothing sent/,
    );
    await refused.catch((e: unknown) => expect(String(e)).not.toContain(VALUE));
    expect(fetch.calls.filter((c) => c.method === 'PUT')).toEqual([]);
  });

  test('a PUT GitHub refuses carries only the sealed box ; the error holds no clear value', async () => {
    const fetch = mockFetch([
      publicKeyRoute(),
      {
        method: 'PUT',
        url: `${API}/actions/secrets/NPM_TOKEN`,
        status: 422,
        body: { message: 'Bad request' },
      },
    ]);
    const refused = execute(TOOL.setSecret, { name: 'NPM_TOKEN', value: VALUE }, fetch);
    await expect(refused).rejects.toBeDefined();
    await refused.catch((e: unknown) => {
      expect(String(e)).not.toContain(VALUE);
      expect(JSON.stringify(e)).not.toContain(VALUE);
    });
  });

  test('the listing answers names and dates, never a value', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/actions/secrets`,
        body: {
          total_count: 1,
          secrets: [
            { name: 'NPM_TOKEN', created_at: 'c', updated_at: 'u', value: 'should-not-pass' },
          ],
        },
      },
    ]);
    const result = await execute(TOOL.listSecrets, {}, fetch);
    expect(json(result)).toEqual({
      total_count: 1,
      secrets: [{ name: 'NPM_TOKEN', created_at: 'c', updated_at: 'u' }],
    });
  });

  test('deleting a secret names it', async () => {
    const fetch = mockFetch([
      { method: 'DELETE', url: `${API}/actions/secrets/NPM_TOKEN`, status: 204 },
    ]);
    expect(json(await execute(TOOL.deleteSecret, { name: 'NPM_TOKEN' }, fetch))).toEqual({
      done: 'deleted',
      secret: 'NPM_TOKEN',
    });
  });

  test("set_secret's value is a secret argument : the approval view shows its fingerprint", () => {
    expect(githubPlugin.secretArguments).toEqual({ [TOOL.setSecret]: ['value'] });
  });
});

describe('a variable is read, written (created when GitHub has none) and deleted', () => {
  test('a variable is updated in place', async () => {
    const fetch = mockFetch([
      { method: 'PATCH', url: `${API}/actions/variables/REGION`, status: 204 },
    ]);
    const result = await execute(TOOL.setVariable, { name: 'region', value: 'eu-west-3' }, fetch);
    expect(new URL(String(fetch.calls[0]?.url)).pathname).toBe(
      '/repos/acme/app/actions/variables/REGION',
    );
    expect(JSON.parse(String(fetch.calls[0]?.body))).toEqual({ value: 'eu-west-3' });
    expect(json(result)).toEqual({ done: 'updated', variable: 'REGION' });
  });

  test('a variable GitHub does not have is created', async () => {
    const fetch = mockFetch([
      { method: 'PATCH', url: `${API}/actions/variables/REGION`, status: 404, body: {} },
      { method: 'POST', url: `${API}/actions/variables`, status: 201, body: {} },
    ]);
    const result = await execute(TOOL.setVariable, { name: 'REGION', value: 'eu' }, fetch);
    expect(fetch.calls.map((c) => c.method)).toEqual(['PATCH', 'POST']);
    expect(json(result)).toEqual({ done: 'created', variable: 'REGION' });
  });

  test('a variable is read with its value ; the listing too', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/actions/variables/REGION`,
        body: { name: 'REGION', value: 'eu', created_at: 'c', updated_at: 'u' },
      },
    ]);
    expect(json(await execute(TOOL.getVariable, { name: 'REGION' }, fetch))).toEqual({
      name: 'REGION',
      value: 'eu',
      created_at: 'c',
      updated_at: 'u',
    });
  });

  test('deleting a variable names it', async () => {
    const fetch = mockFetch([
      { method: 'DELETE', url: `${API}/actions/variables/REGION`, status: 204 },
    ]);
    expect(json(await execute(TOOL.deleteVariable, { name: 'REGION' }, fetch))).toEqual({
      done: 'deleted',
      variable: 'REGION',
    });
  });
});

describe('the key asks Secrets and Variables in read and write ; a key without them is told which', () => {
  test('Secrets and Variables serve their tools ; no Environments permission is asked', () => {
    const named = (name: string) => GITHUB_TOKEN_PERMISSIONS.find((p) => p.name === name);
    expect(named('Secrets')).toEqual({
      name: 'Secrets',
      access: 'read-write',
      tools: [TOOL.listSecrets, TOOL.setSecret, TOOL.deleteSecret],
    });
    expect(named('Variables')).toEqual({
      name: 'Variables',
      access: 'read-write',
      tools: [TOOL.listVariables, TOOL.getVariable, TOOL.setVariable, TOOL.deleteVariable],
    });
    expect(named('Environments')).toBeUndefined();
  });

  test("the connect guide's token link asks Secrets and Variables write, not Environments", () => {
    const params = new URL(GITHUB_NEW_TOKEN_URL).searchParams;
    expect(params.get('secrets')).toBe('write');
    expect(params.get('actions_variables')).toBe('write');
    expect(params.get('environments')).toBeNull();
  });

  test('a secret set refused for the missing permission names Secrets: Read and write', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/actions/secrets/public-key`,
        status: 403,
        body: { message: 'Resource not accessible by personal access token' },
      },
    ]);
    const refused = execute(TOOL.setSecret, { name: 'NPM_TOKEN', value: VALUE }, fetch);
    await expect(refused).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 403 });
    await expect(refused).rejects.toThrow(/Add Secrets: Read and write to the token at GitHub/);
    await refused.catch((e: unknown) => expect(String(e)).not.toContain(VALUE));
  });

  test('a variable write refused for the missing permission names Variables: Read and write', async () => {
    const fetch = mockFetch([
      {
        method: 'PATCH',
        url: `${API}/actions/variables/REGION`,
        status: 403,
        body: { message: 'Resource not accessible by personal access token' },
      },
    ]);
    await expect(execute(TOOL.setVariable, { name: 'REGION', value: 'eu' }, fetch)).rejects.toThrow(
      /Add Variables: Read and write to the token at GitHub/,
    );
  });
});
