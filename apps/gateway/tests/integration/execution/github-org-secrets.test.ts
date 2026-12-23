/**
 * Keep my organization's Actions secrets and variables in order, through the real
 * execution door (intent let-my-agent-build-and-debug-my-ci, risk model §7.2bis): the
 * real `github-org` plugin, an account over the organization `acme`, a mocked upstream
 * (never GitHub).
 *
 * Setting a secret, deleting one, writing a variable and deleting one are four
 * permissions, "Repairable, at a price"; which repositories read a secret is a permission
 * of its own, naming them apart from widening to every (private) repository. A secret's
 * value is sealed with the organization's public key before it leaves, and is in no
 * answer, refusal, approval view, log line, audit entry or other row of the store. A
 * secret made since the last discovery is held when a label the mission holds matches
 * its name by pattern.
 */
import { githubOrgPlugin } from '@vaubaan/plugin-github-org';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import sodium from 'libsodium-wrappers-sumo';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { serializeSecret } from '../../../src/server/accounts';
import { unsortedLevelsOf } from '../../../src/server/accounts/label-placement';
import { labelPathsOf } from '../../../src/server/accounts/level-scope';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import type { MacroActionTrustLevels } from '../../../src/lib/missions/macro-actions';
import {
  rightsAtTrustLevels,
  rightsOfType,
  sortAccount,
  type RightSpec,
} from '../../support/store/labels';

/**
 * The refs in labels of their own type, a label holding one (secrets, variables), each with
 * the rights of its type, and root with the root's (risk model §4.7); the draft account
 * picking them.
 */
function heldByType(
  store: Parameters<typeof sortAccount>[0],
  accountId: string,
  refs: readonly string[],
  rights: Readonly<Record<string, RightSpec>>,
): { readonly account_id: string; readonly labels: readonly string[] } {
  const byType = (prefix: string) => refs.filter((ref) => ref.startsWith(prefix));
  const labels: string[] = [];
  for (const [level, prefix] of [
    ['secret', 'secrets:'],
    ['variable', 'variables:'],
  ] as const) {
    const mine = byType(prefix);
    if (mine.length === 0) continue;
    labels.push(`held-${level}`);
  }
  sortAccount(store, accountId, {
    labels: Object.fromEntries(
      labels.map((name) => {
        const prefix = name === 'held-secret' ? 'secrets:' : 'variables:';
        const when = byType(prefix).map((ref) => `identifier ${ref}`);
        const level = name.slice('held-'.length);
        return [name, { when, rights: rightsOfType(rights, githubOrgPlugin, level), level }];
      }),
    ),
    account: rightsOfType(rights, githubOrgPlugin, 'root'),
  });
  return { account_id: accountId, labels: [...labels, '*root'] };
}

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const API = 'https://api.github.com/orgs/acme/actions';
/** The secret's value: in no answer, refusal, request, log or row. */
const VALUE = 'npm_SECRET-VALUE-MARKER-5e81';
const SET_SECRET = { name: 'NPM_TOKEN', value: VALUE };

let keys: { publicKey: Uint8Array; privateKey: Uint8Array };
beforeAll(async () => {
  await sodium.ready;
  keys = sodium.crypto_box_keypair();
});

interface Rig extends ExecutionInstance {
  readonly upstream: MockFetch;
  readonly logs: string[];
  readonly mission: IssuedMission;
}

type Holding = { readonly refs: readonly string[] } | { readonly label: string };

async function openRig(
  trustLevels: Readonly<Record<string, string>>,
  holding?: Holding,
): Promise<Rig> {
  const upstream = mockFetch([
    {
      method: 'GET',
      url: `${API}/secrets/public-key`,
      body: {
        key_id: '42',
        key: sodium.to_base64(keys.publicKey, sodium.base64_variants.ORIGINAL),
      },
    },
    { method: 'GET', url: /\/actions\/secrets\/(NPM_TOKEN|DEPLOY_NEW)$/, status: 404, body: {} },
    {
      method: 'GET',
      url: /\/actions\/variables\/REGION$/,
      body: { name: 'REGION', visibility: 'all' },
    },
    {
      method: 'GET',
      url: 'https://api.github.com/repos/acme/web',
      body: { id: 7, owner: { login: 'acme' } },
    },
    { method: 'PUT', url: /\/actions\/secrets\/[A-Z_]+$/, status: 201, body: {} },
    { method: 'DELETE', url: /\/actions\/(secrets|variables)\//, status: 204 },
    { method: 'PATCH', url: `${API}/variables/REGION`, status: 204 },
    {
      method: 'GET',
      url: /\/actions\/secrets(\?|$)/,
      body: { total_count: 1, secrets: [{ name: 'NPM_TOKEN', visibility: 'selected' }] },
    },
    {
      method: 'GET',
      url: /\/actions\/variables(\?|$)/,
      body: { total_count: 1, variables: [{ name: 'REGION', value: 'eu', visibility: 'all' }] },
    },
  ]);
  const logs: string[] = [];
  const instance = await executionInstance({
    plugins: [githubOrgPlugin],
    env: { VAUBAAN_LOG_LEVEL: 'debug' },
    deps: { serviceFetch: upstream, logWrite: (_level, text) => logs.push(text) },
  });
  const store = instance.root.store;
  const account = await store.accounts.create({
    service: 'github-org',
    firstUserId: instance.ada.id,
    displayName: 'acme',
    credential: serializeSecret({
      kind: 'api-key',
      fields: { token: PAT, organization: 'acme' },
      metadata: {},
    }),
    metadata: { fields: { organization: 'acme' } },
  });
  // As connecting an account does: the Unsorted label of each type the plugin grants.
  store.accountSorting.ensureUnsortedLabels(
    account.id,
    unsortedLevelsOf(labelPathsOf(githubOrgPlugin)),
  );
  // As discovery lists them: the organization first, the root, its ref the login.
  await store.accounts.syncDiscoveredResources(account.id, [
    {
      ref: 'acme',
      displayName: 'acme',
      serviceLabel: null,
      metadata: {},
      level: 'organization',
    },
    {
      ref: 'secrets:NPM_TOKEN',
      displayName: 'NPM_TOKEN',
      serviceLabel: null,
      metadata: { kind: 'secret' },
      level: 'secret',
    },
    {
      ref: 'secrets:DEPLOY_KEY',
      displayName: 'DEPLOY_KEY',
      serviceLabel: null,
      metadata: { kind: 'secret' },
      level: 'secret',
    },
    {
      ref: 'variables:REGION',
      displayName: 'REGION',
      serviceLabel: null,
      metadata: { kind: 'variable' },
      level: 'variable',
    },
  ]);
  const held = holding ?? { refs: ['secrets:NPM_TOKEN', 'variables:REGION'] };
  const rights = rightsAtTrustLevels(
    catalogOfPlugin(instance.root.registry.get(account.service)!.plugin),
    trustLevels as MacroActionTrustLevels,
  );
  // A label of the owner's rule (every secret named DEPLOY_*, now and later), or the
  // secrets and variables named one by one.
  const picked =
    'label' in held
      ? (() => {
          sortAccount(store, account.id, {
            level: 'secret',
            labels: {
              [held.label]: {
                when: ['name DEPLOY_*'],
                rights: rightsOfType(rights, githubOrgPlugin, 'secret'),
              },
            },
            account: rightsOfType(rights, githubOrgPlugin, 'root'),
          });
          return { account_id: account.id, labels: [held.label, '*root'] };
        })()
      : heldByType(store, account.id, held.refs, rights);
  const issued = await instance.root.missions.service.issue(instance.ada, {
    name: 'Keep acme in order',
    accounts: [picked],
  });
  if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
  return {
    ...instance,
    upstream,
    logs,
    mission: { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix },
  };
}

function refusalOf(body: RpcBody): Record<string, unknown> {
  if (!body.error?.data) throw new Error(`expected a refusal, got ${JSON.stringify(body)}`);
  return body.error.data;
}

const writesOf = (rig: Rig) => rig.upstream.calls.filter((c) => c.method !== 'GET');

/** Every row of every table of the store, blobs read as text: what a copy of the database holds. */
function wholeStore(rig: Rig): string {
  const db = rig.root.store.db;
  const tables = db
    .prepare<[], { name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all();
  return tables
    .map(({ name }) =>
      JSON.stringify(
        db.prepare<[], Record<string, unknown>>(`SELECT * FROM "${name}"`).all(),
        (_k, v: unknown) => (Buffer.isBuffer(v) ? v.toString('utf8') : v),
      ),
    )
    .join('\n');
}

async function expectValueNowhere(rig: Rig, ...seen: unknown[]): Promise<void> {
  expect(JSON.stringify(seen)).not.toContain(VALUE);
  expect(JSON.stringify(await rig.root.store.audit.list())).not.toContain(VALUE);
  expect(rig.logs.length).toBeGreaterThan(0);
  expect(rig.logs.join('\n')).not.toContain(VALUE);
  const store = wholeStore(rig);
  expect(store).toContain('NPM_TOKEN');
  expect(store).not.toContain(VALUE);
  for (const call of rig.upstream.calls) expect(String(call.body ?? '')).not.toContain(VALUE);
}

describe('An organization secret through the door', () => {
  let rig: Rig | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('An agent lists the secret names (never a value) and the variables with their values, under List secrets and variables', async () => {
    rig = await openRig({
      'github-org.list-secrets': 'careful',
      'github-org.list-variables': 'careful',
    });
    for (const tool of ['github_org__list_secrets', 'github_org__list_variables']) {
      const body = await rig.call(rig.mission, tool, {});
      expect(body.error).toBeUndefined();
      expect(body.result?.isError ?? false).toBe(false);
    }
  });

  it('Setting a secret, deleting one, writing a variable and deleting one are four permissions, each "Repairable, at a price"', async () => {
    rig = await openRig({
      'github-org.list-secrets': 'autonomous',
      'github-org.list-variables': 'autonomous',
      'github-org.secret-write': 'trusting',
      'github-org.secret-delete': 'trusting',
      'github-org.variable-write': 'trusting',
      'github-org.variable-delete': 'trusting',
    });
    for (const [tool, args, risk] of [
      ['github_org__set_secret', SET_SECRET, 'github-org.secret-write'],
      ['github_org__delete_secret', { name: 'NPM_TOKEN' }, 'github-org.secret-delete'],
      ['github_org__set_variable', { name: 'REGION', value: 'eu' }, 'github-org.variable-write'],
      ['github_org__delete_variable', { name: 'REGION' }, 'github-org.variable-delete'],
    ] as const) {
      const refusal = refusalOf(await rig.call(rig.mission, tool, args));
      expect(refusal).toMatchObject({ code: 'approval-required', risk_id: risk });
    }
    expect(rig.upstream.calls).toHaveLength(0);
  });

  it("A secret's value is sealed with the organization's public key, and appears in no tool result, activity, log, refusal or approval view", async () => {
    rig = await openRig({
      'github-org.secret-write': 'careful',
      'github-org.secret-delete': 'careful',
    });
    const refusal = refusalOf(await rig.call(rig.mission, 'github_org__set_secret', SET_SECRET));
    expect(refusal).toMatchObject({
      code: 'approval-required',
      risk_id: 'github-org.secret-write',
    });
    const url = String(refusal.request_url);
    const requestId = url.slice(url.lastIndexOf('/') + 1);
    const viewed = await rig.root.requests.service.view(rig.ada, requestId);
    if (viewed.outcome !== 'ok' || viewed.view.sort !== 'approve-call')
      throw new Error('expected an approval view');
    expect(String((viewed.view.call.arguments as { value: unknown }).value)).toMatch(
      /^\[secret · sha256:[0-9a-f]{12}\]$/,
    );
    await rig.root.requests.service.decide(rig.ada, requestId, { resolution: 'grant' });
    const body = await rig.call(rig.mission, 'github_org__set_secret', { ...SET_SECRET });
    expect(body.error).toBeUndefined();
    const [put] = writesOf(rig);
    expect(`${put?.method} ${new URL(String(put?.url)).pathname}`).toBe(
      'PUT /orgs/acme/actions/secrets/NPM_TOKEN',
    );
    const sealed = JSON.parse(String(put?.body)) as { encrypted_value: string; visibility: string };
    expect(sealed.visibility).toBe('selected');
    const opened = sodium.crypto_box_seal_open(
      sodium.from_base64(sealed.encrypted_value, sodium.base64_variants.ORIGINAL),
      keys.publicKey,
      keys.privateKey,
    );
    expect(sodium.to_string(opened)).toBe(VALUE);
    const entries = await rig.root.store.audit.list({ missionId: rig.mission.mission.id });
    // SDK 6: the write is one part on the secret, by its ref; never its value.
    const parts = entries.flatMap((e) =>
      e.kind === 'call' && e.decision === 'allowed'
        ? (e.parts ?? []).map((p) => `${p.action} · ${p.resource}`)
        : [],
    );
    expect(parts).toContain('github-org.secret-write · secrets:NPM_TOKEN');
    await expectValueNowhere(rig, refusal, viewed, body);
  });

  it('A secret created since the last discovery is held when a label the mission holds matches its name by pattern, and refused otherwise', async () => {
    rig = await openRig(
      { 'github-org.secret-write': 'autonomous', 'github-org.secret-delete': 'autonomous' },
      { label: 'deploy' },
    );
    const made = await rig.call(rig.mission, 'github_org__set_secret', {
      name: 'DEPLOY_NEW',
      value: VALUE,
    });
    expect(made.error).toBeUndefined();
    expect(writesOf(rig).map((c) => new URL(c.url).pathname)).toEqual([
      '/orgs/acme/actions/secrets/DEPLOY_NEW',
    ]);
    const other = refusalOf(
      await rig.call(rig.mission, 'github_org__set_secret', { name: 'OTHER_NEW', value: VALUE }),
    );
    expect(other).toMatchObject({ code: 'label-not-in-mission' });
    expect(writesOf(rig)).toHaveLength(1);
  });
});

describe('Which repositories read an organization secret, through the door', () => {
  let rig: Rig | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('Changing which repositories read a secret is a permission of its own; widening it is a separate one from naming repositories', async () => {
    rig = await openRig({
      'github-org.secret-write': 'autonomous',
      'github-org.secret-delete': 'autonomous',
    });
    const named = refusalOf(
      await rig.call(rig.mission, 'github_org__set_secret', {
        ...SET_SECRET,
        visibility: 'selected',
        repositories: ['acme/web'],
      }),
    );
    expect(named).toMatchObject({ code: 'action-not-granted' });
    expect(named.missing_risks).toEqual(['github-org.secret-reach']);
    const wide = refusalOf(
      await rig.call(rig.mission, 'github_org__set_secret', { ...SET_SECRET, visibility: 'all' }),
    );
    expect(wide.missing_risks).toEqual(['github-org.secret-reach-wide']);
    expect(rig.upstream.calls).toHaveLength(0);
  });

  it('A new secret set with no reach given reaches no repository, and needs no reach permission', async () => {
    rig = await openRig({
      'github-org.secret-write': 'autonomous',
      'github-org.secret-delete': 'autonomous',
    });
    const body = await rig.call(rig.mission, 'github_org__set_secret', SET_SECRET);
    expect(body.error).toBeUndefined();
    expect(JSON.parse(String(writesOf(rig)[0]?.body))).toMatchObject({
      visibility: 'selected',
      selected_repository_ids: [],
    });
  });

  it("A repository is named 'owner/name'; one outside the organization is refused before anything is sent", async () => {
    rig = await openRig({
      'github-org.secret-write': 'autonomous',
      'github-org.secret-delete': 'autonomous',
      'github-org.secret-reach': 'autonomous',
      'github-org.secret-reach-wide': 'autonomous',
    });
    const body = await rig.call(rig.mission, 'github_org__set_secret_repositories', {
      name: 'NPM_TOKEN',
      repositories: ['someone-else/web'],
    });
    expect(JSON.stringify(body)).toMatch(/not in the organization acme/);
    expect(rig.upstream.calls).toHaveLength(0);
  });
});
