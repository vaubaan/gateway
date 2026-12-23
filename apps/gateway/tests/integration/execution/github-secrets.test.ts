/**
 * Keep my repository's secrets and variables in order, through the real execution door
 * (intent let-my-agent-build-and-debug-my-ci, risk model §7.2bis, §7.4): the real GitHub
 * plugin, a mission holding `acme/app:main` only, a mocked upstream (never GitHub).
 *
 * Secret names and variables are read under "Read the repository", at root. Setting a secret,
 * deleting one, writing a variable and deleting one are each a permission of its own under
 * "Administer the repository" (root), "Repairable, at a price": asked first under Careful
 * and Trusting.
 * A secret's value is sealed with the repository's public key before it leaves, and is
 * in no answer, refusal, approval or permission request, log line, audit entry or
 * other row of the store: only the sealed approval request holds the call, encrypted.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import sodium from 'libsodium-wrappers-sumo';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { createGithubAccount } from '../../support/accounts/github';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import type { MacroActionTrustLevels } from '../../../src/lib/missions/macro-actions';
import { heldBy, rightsAtTrustLevels } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const API = 'https://api.github.com/repos/acme/app';
const repo = { owner: 'acme', repo: 'app' };
/** The secret's value: in no answer, refusal, request, log or row. */
const VALUE = 'npm_SECRET-VALUE-MARKER-c41d';
const SET_SECRET = { ...repo, name: 'NPM_TOKEN', value: VALUE };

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

async function openRig(trustLevels: Readonly<Record<string, string>>): Promise<Rig> {
  const upstream = mockFetch([
    {
      method: 'GET',
      url: `${API}/actions/secrets/public-key`,
      body: {
        key_id: '42',
        key: sodium.to_base64(keys.publicKey, sodium.base64_variants.ORIGINAL),
      },
    },
    { method: 'PUT', url: `${API}/actions/secrets/NPM_TOKEN`, status: 201, body: {} },
    { method: 'DELETE', url: /\/actions\/(secrets|variables)\//, status: 204 },
    { method: 'PATCH', url: `${API}/actions/variables/REGION`, status: 204 },
    {
      method: 'GET',
      url: /\/actions\/secrets(\?|$)/,
      body: { total_count: 1, secrets: [{ name: 'NPM_TOKEN' }] },
    },
    {
      method: 'GET',
      url: /\/actions\/variables(\?|$)/,
      body: { total_count: 1, variables: [{ name: 'REGION', value: 'eu' }] },
    },
  ]);
  const logs: string[] = [];
  const instance = await executionInstance({
    plugins: [githubPlugin],
    env: { VAUBAAN_LOG_LEVEL: 'debug' },
    deps: { serviceFetch: upstream, logWrite: (_level, text) => logs.push(text) },
  });
  const github = await createGithubAccount(instance.root.store, {
    firstUserId: instance.ada.id,
    displayName: 'acme-org',
    token: PAT,
    repository: 'acme/app',
    branches: ['main', 'feature/x'],
  });
  const issued = await instance.root.missions.service.issue(instance.ada, {
    name: 'Keep acme/app in order',
    accounts: [
      heldBy(
        instance.root.store,
        github.id,
        ['acme/app:main'],
        rightsAtTrustLevels(
          catalogOfPlugin(instance.root.registry.get('github')!.plugin),
          trustLevels as MacroActionTrustLevels,
        ),
      ),
    ],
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
    .map(({ name }) => {
      const rows = db.prepare<[], Record<string, unknown>>(`SELECT * FROM "${name}"`).all();
      return JSON.stringify(rows, (_k, v: unknown) =>
        Buffer.isBuffer(v) ? v.toString('utf8') : v,
      );
    })
    .join('\n');
}

/** The value is nowhere a person, a log or a copy of the database can read it. */
async function expectValueNowhere(rig: Rig, ...seen: unknown[]): Promise<void> {
  expect(JSON.stringify(seen)).not.toContain(VALUE);
  expect(JSON.stringify(await rig.root.store.audit.list())).not.toContain(VALUE);
  expect(rig.logs.length).toBeGreaterThan(0);
  expect(rig.logs.join('\n')).not.toContain(VALUE);
  // The scan reads the rows the call wrote: its tool is there, the value is not.
  const store = wholeStore(rig);
  expect(store).toContain('github__set_secret');
  expect(store).not.toContain(VALUE);
  for (const call of rig.upstream.calls) expect(String(call.body ?? '')).not.toContain(VALUE);
}

describe('Secrets and variables through the door: reads at root, each write its own permission of Administer the repository', () => {
  let rig: Rig | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('secret names and variables are read under Read the repository, at root, on a mission holding main only', async () => {
    rig = await openRig({ 'github.read-meta': 'careful', 'github.read-repository': 'careful' });
    for (const tool of ['github__list_secrets', 'github__list_variables']) {
      const body = await rig.call(rig.mission, tool, repo);
      expect(body.error).toBeUndefined();
      expect(body.result?.isError ?? false).toBe(false);
    }
  });

  it('each write is a permission of its own, under Administer the repository, asked first under Careful and Trusting', async () => {
    rig = await openRig({
      'github.read-meta': 'autonomous',
      'github.read-repository': 'autonomous',
      'github.secret-write': 'trusting',
      'github.secret-delete': 'trusting',
      'github.variable-write': 'trusting',
      'github.variable-delete': 'trusting',
    });
    const gates = Object.fromEntries(rig.mission.mission.lines.map((e) => [e.riskId, e.gate]));
    expect(gates).toMatchObject({
      'github.secret-write': 'approval',
      'github.secret-delete': 'approval',
      'github.variable-write': 'approval',
      'github.variable-delete': 'approval',
    });
    for (const [tool, args, risk] of [
      ['github__set_secret', SET_SECRET, 'github.secret-write'],
      ['github__delete_secret', { ...repo, name: 'NPM_TOKEN' }, 'github.secret-delete'],
      ['github__set_variable', { ...repo, name: 'REGION', value: 'eu' }, 'github.variable-write'],
      ['github__delete_variable', { ...repo, name: 'REGION' }, 'github.variable-delete'],
    ] as const) {
      const refusal = refusalOf(await rig.call(rig.mission, tool, args));
      expect(refusal).toMatchObject({ code: 'approval-required', risk_id: risk });
    }
    expect(rig.upstream.calls).toHaveLength(0);
  });

  it('a mission that ticked Read the repository only is refused every write; the refusal holds no value', async () => {
    rig = await openRig({
      'github.read-meta': 'autonomous',
      'github.read-repository': 'autonomous',
    });
    const refusal = refusalOf(await rig.call(rig.mission, 'github__set_secret', SET_SECRET));
    expect(refusal).toMatchObject({ code: 'action-not-granted' });
    expect(refusal.missing_risks).toEqual(['github.secret-write']);
    // The refusal raises "grant this action" for the label; it keeps no argument of the call.
    const inbox = await rig.root.requests.service.inbox(rig.ada);
    expect(inbox).toMatchObject([{ sort: 'grant-action' }]);
    expect(JSON.stringify(inbox)).not.toContain(VALUE);
    expect(rig.upstream.calls).toHaveLength(0);
    await expectValueNowhere(rig, refusal);
  });

  it('under Autonomous the writes run on the repository; the activity names the action on the repository, never the value', async () => {
    rig = await openRig({
      'github.secret-write': 'autonomous',
      'github.secret-delete': 'autonomous',
      'github.variable-write': 'autonomous',
      'github.variable-delete': 'autonomous',
    });
    const body = await rig.call(rig.mission, 'github__set_secret', SET_SECRET);
    expect(body.error).toBeUndefined();
    expect(body.result?.isError ?? false).toBe(false);
    for (const [tool, args] of [
      ['github__delete_secret', { ...repo, name: 'NPM_TOKEN' }],
      ['github__set_variable', { ...repo, name: 'REGION', value: 'eu' }],
      ['github__delete_variable', { ...repo, name: 'REGION' }],
    ] as const) {
      expect((await rig.call(rig.mission, tool, args)).error).toBeUndefined();
    }
    expect(writesOf(rig).map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      'PUT /repos/acme/app/actions/secrets/NPM_TOKEN',
      'DELETE /repos/acme/app/actions/secrets/NPM_TOKEN',
      'PATCH /repos/acme/app/actions/variables/REGION',
      'DELETE /repos/acme/app/actions/variables/REGION',
    ]);
    const sealed = JSON.parse(String(writesOf(rig)[0]?.body)) as { encrypted_value: string };
    const opened = sodium.crypto_box_seal_open(
      sodium.from_base64(sealed.encrypted_value, sodium.base64_variants.ORIGINAL),
      keys.publicKey,
      keys.privateKey,
    );
    expect(sodium.to_string(opened)).toBe(VALUE);
    const entries = await rig.root.store.audit.list({ missionId: rig.mission.mission.id });
    // SDK 6: each write is one part on the repository, the root; the secret's name is in no
    // part (a secret is no resource of the plugin), and never its value.
    const parts = entries.flatMap((e) =>
      e.kind === 'call' && e.decision === 'allowed'
        ? (e.parts ?? []).map((p) => `${p.action} · ${p.resource}`)
        : [],
    );
    expect(parts).toEqual(
      expect.arrayContaining([
        'github.secret-write · acme/app',
        'github.secret-delete · acme/app',
        'github.variable-write · acme/app',
        'github.variable-delete · acme/app',
      ]),
    );
    await expectValueNowhere(rig, body);
  });

  it('asked first: the approval view masks the value, the replay seals it, nothing keeps it', async () => {
    rig = await openRig({
      'github.secret-write': 'careful',
      'github.secret-delete': 'careful',
      'github.variable-write': 'careful',
      'github.variable-delete': 'careful',
    });
    const refusal = refusalOf(await rig.call(rig.mission, 'github__set_secret', SET_SECRET));
    expect(refusal).toMatchObject({ code: 'approval-required', risk_id: 'github.secret-write' });
    const url = String(refusal.request_url);
    const requestId = url.slice(url.lastIndexOf('/') + 1);
    const viewed = await rig.root.requests.service.view(rig.ada, requestId);
    if (viewed.outcome !== 'ok' || viewed.view.sort !== 'approve-call') {
      throw new Error('expected the view of an approval request');
    }
    expect(viewed.view.call.arguments).toMatchObject({ name: 'NPM_TOKEN' });
    expect(String((viewed.view.call.arguments as { value: unknown }).value)).toMatch(
      /^\[secret · sha256:[0-9a-f]{12}\]$/,
    );
    const inbox = await rig.root.requests.service.inbox(rig.ada);
    await expectValueNowhere(rig, refusal, viewed, inbox);

    await rig.root.requests.service.decide(rig.ada, requestId, { resolution: 'grant' });
    const replay = await rig.call(rig.mission, 'github__set_secret', { ...SET_SECRET });
    expect(replay.error).toBeUndefined();
    expect(writesOf(rig)).toHaveLength(1);
    await expectValueNowhere(rig, replay);
  });
});
