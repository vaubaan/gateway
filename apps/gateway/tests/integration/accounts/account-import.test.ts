/**
 * An agent connects an account by its key, from its shell (spec §4.1 quater; ADR
 * agent-connects-an-account-by-its-key): `vaubaan__how_to_connect_account` explains, and
 * `POST /api/accounts/import` connects, with the key of a mission holding the creator's
 * Vaubaan account, decided as one call `vaubaan.account-import` touching the risk
 * `vaubaan.account-connect` (ADR amendment 2026-12-01). The real composition root on the
 * `:memory:` store, the Depot fixture service (an `api-key` service whose key check refuses
 * `REJECTED_KEY`) and the shipped `vaubaan` plugin. The key never reaches an answer, a log
 * line, the audit, an approval request nor the database in clear.
 */
import { createRegistry, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { ACCOUNT_CONNECT_RISK, ACCOUNT_IMPORT_CALL, vaubaanPlugin } from '@vaubaan/plugin-vaubaan';
import { UpstreamAuthError } from '@vaubaan/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ACCOUNT_IMPORT_PATH, CONNECT_GUIDE_TOOL_NAME } from '../../../src/server/execution';
import {
  DEPOT,
  depotPlugin,
  executionInstance,
  line,
  TEST_PUBLIC_URL,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';

const FAKE_SECRET = 'sk-live-FAKE-0123456789-never-anywhere';
const REJECTED_KEY = 'sk-rejected-FAKE-9876543210';

/** Depot, whose key check refuses `REJECTED_KEY` as the service would. */
function checkedDepot(): ServicePlugin {
  const { plugin } = depotPlugin();
  if (plugin.credential.kind !== 'api-key') throw new Error('Depot connects by a key');
  const credential = plugin.credential;
  return {
    ...plugin,
    credential: {
      ...credential,
      verify: async (ctx) => {
        if (ctx.credential.kind === 'api-key' && ctx.credential.fields.token === REJECTED_KEY) {
          throw new UpstreamAuthError('bad key', 401);
        }
        return { account: 'depot-bot', expiresAt: null };
      },
    },
  };
}

function textOf(body: RpcBody): string {
  const content = body.result?.content as { text?: string }[] | undefined;
  return (content ?? []).map((part) => part.text ?? '').join('');
}

describe('an agent connects an account by its key', () => {
  let rig: ExecutionInstance;
  let logs: string[];
  let platform: IssuedMission;
  let vaubaanAccountId: string;

  /**
   * A mission on Ada's Vaubaan account: reading always runs freely; connecting an account
   * is absent, runs freely, or asks first. A host account has no resource, so the rights
   * are its "account" label's, which the mission picks.
   */
  async function platformMission(connect: 'absent' | 'auto' | 'approval'): Promise<IssuedMission> {
    sortAccount(rig.root.store, vaubaanAccountId, {
      account: {
        'vaubaan.read-setup': 'auto',
        'vaubaan.read-missions': 'auto',
        ...(connect === 'absent' ? {} : { [ACCOUNT_CONNECT_RISK]: connect }),
      },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Platform management',
      accounts: [{ account_id: vaubaanAccountId, labels: ['*account'] }],
      expires_at: null,
    });
    if (!issued.ok) throw new Error(`platform mission refused: ${JSON.stringify(issued)}`);
    return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  }

  beforeEach(async () => {
    logs = [];
    rig = await executionInstance({
      deps: {
        logWrite: (_level, text) => logs.push(text),
        buildRegistry: async () => createRegistry([checkedDepot(), vaubaanPlugin]),
      },
    });
    const actor = { user: rig.ada, groups: await rig.root.store.groups.groupsOf(rig.ada.id) };
    const started = await rig.root.accounts.service.start(actor, 'vaubaan');
    if (started.kind !== 'connected') throw new Error('a Vaubaan account connects at once');
    vaubaanAccountId = started.account.id;
    platform = await platformMission('auto');
  });
  afterEach(() => rig.close());

  /** Every row of every table, as text: the sealed credential stays sealed. */
  function databaseDump(): string {
    const { db } = rig.root.store;
    const tables = db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .all();
    return tables
      .flatMap(({ name }) =>
        db
          .prepare<[], Record<string, unknown>>(`SELECT * FROM "${name}"`)
          .all()
          .flatMap((row) =>
            Object.values(row).map((v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v))),
          ),
      )
      .join('\n');
  }

  function importAccount(token: string, body: unknown): Promise<Response> {
    return rig.root.accountImport.handlers.importAccount(
      new Request(`${TEST_PUBLIC_URL}${ACCOUNT_IMPORT_PATH}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  }

  async function depotAccounts() {
    return (await rig.root.store.accounts.list({ service: DEPOT })).filter(
      (a) => a.status !== 'revoked',
    );
  }

  async function toolNames(mission: IssuedMission): Promise<string[]> {
    const { body } = await rig.rpc(mission.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    return ((body.result?.tools ?? []) as { name: string }[]).map((tool) => tool.name);
  }

  it('the tool is shown to a mission holding the Vaubaan account only, and its description first forbids secrets', async () => {
    const depotOnly = await rig.issue({ policy: [line('depot.read')] });
    expect(await toolNames(platform)).toContain(CONNECT_GUIDE_TOOL_NAME);
    expect(await toolNames(depotOnly)).not.toContain(CONNECT_GUIDE_TOOL_NAME);
    const { body } = await rig.rpc(platform.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tool = (
      body.result?.tools as { name: string; description: string; inputSchema: object }[]
    ).find((t) => t.name === CONNECT_GUIDE_TOOL_NAME);
    expect(tool?.description).toMatch(/^NEVER pass a secret/);
    expect(tool?.inputSchema).toMatchObject({
      required: ['service'],
      additionalProperties: false,
    });
  });

  it('`vaubaan__how_to_connect_account` with a service answers the route, the fields it expects and a `curl` command that reads them from the `.env` with the same mission key as `/mcp`', async () => {
    const body = await rig.call(platform, CONNECT_GUIDE_TOOL_NAME, { service: DEPOT });
    expect(body.result?.isError).toBeUndefined();
    const answer = JSON.parse(textOf(body)) as Record<string, unknown>;
    expect(answer).toMatchObject({
      service: DEPOT,
      route: { method: 'POST', url: `${TEST_PUBLIC_URL}${ACCOUNT_IMPORT_PATH}` },
      fields: [{ name: 'token', secret: true, required: true, env: 'DEPOT_TOKEN' }],
    });
    expect(answer.rule).toMatch(/^Never pass a secret to an MCP tool/);
    const curl = String(answer.curl);
    expect(curl).toContain('. ./.env');
    expect(curl).toContain('--arg token "$DEPOT_TOKEN"');
    expect(curl).toContain(`'${TEST_PUBLIC_URL}${ACCOUNT_IMPORT_PATH}'`);
    expect(curl).toContain('Authorization: Bearer $VAUBAAN_MISSION_TOKEN');
  });

  it('an unexpected argument carrying a secret is refused, never echoed, and appears nowhere in the audit, the logs or the database', async () => {
    const body = await rig.call(platform, CONNECT_GUIDE_TOOL_NAME, {
      service: DEPOT,
      token: FAKE_SECRET,
    });
    expect(body.result?.isError).toBe(true);
    const text = textOf(body);
    expect(JSON.parse(text)).toMatchObject({ error: 'invalid-arguments' });
    expect(JSON.stringify(body)).not.toContain(FAKE_SECRET);
    const calls = (await rig.root.store.audit.list({ kind: 'call' })).filter(
      (e) => e.kind === 'call' && e.tool === CONNECT_GUIDE_TOOL_NAME,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ decision: 'refused', mission_id: platform.mission.id });
    expect(JSON.stringify(calls)).not.toContain(FAKE_SECRET);
    expect(logs.join('\n')).not.toContain(FAKE_SECRET);
    expect(databaseDump()).not.toContain(FAKE_SECRET);
  });

  it('that `curl`, run with the key of a mission holding my Vaubaan account, connects the account in my name, its `account-created` entry naming the calling mission', async () => {
    const response = await importAccount(platform.token, {
      service: DEPOT,
      name: 'Depot from the agent',
      fields: { token: FAKE_SECRET },
    });
    const text = await response.text();
    expect(response.status, text).toBe(201);
    expect(text).not.toContain(FAKE_SECRET);
    const answer = JSON.parse(text) as { account: { id: string } };
    expect(answer.account).toMatchObject({
      service: DEPOT,
      display_name: 'Depot from the agent',
      owner_user_id: rig.ada.id,
    });
    const actor = { user: rig.ada, groups: [] };
    expect(await rig.root.accounts.service.get(actor, answer.account.id)).toBeTruthy();
    const created = (await rig.root.store.audit.list({ kind: 'admin' })).filter(
      (e) => e.kind === 'admin' && e.act === 'account-created' && e.object.id === answer.account.id,
    );
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      user_id: rig.ada.id,
      after: { via_mission_id: platform.mission.id },
    });
    expect(logs.join('\n')).not.toContain(FAKE_SECRET);
    expect(databaseDump()).not.toContain(FAKE_SECRET);
  });

  it('a key the service refuses stores nothing, and the key is never in the answer nor the logs', async () => {
    const before = (await depotAccounts()).length;
    const response = await importAccount(platform.token, {
      service: DEPOT,
      fields: { token: REJECTED_KEY },
    });
    const text = await response.text();
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(JSON.parse(text)).toMatchObject({ error: 'credential-rejected' });
    expect(text).not.toContain(REJECTED_KEY);
    expect(await depotAccounts()).toHaveLength(before);
    expect(logs.join('\n')).not.toContain(REJECTED_KEY);
  });

  it('a teammate’s key on the mission is refused by the tool and the route, and nothing is created', async () => {
    const bob = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|bob',
      email: 'bob@example.com',
      displayName: 'Bob',
    });
    const { team } = rig.root.missions;
    expect((await team.addMember(rig.ada, platform.mission.id, { email: bob.email })).ok).toBe(
      true,
    );
    const bobs = await team.generateToken(bob, platform.mission.id);
    if (!bobs.ok) throw new Error('generate refused');
    const teammate = { ...platform, token: bobs.token.secret };
    const asked = await rig.call(teammate, CONNECT_GUIDE_TOOL_NAME, { service: DEPOT });
    expect(JSON.parse(textOf(asked))).toMatchObject({ error: 'teammate-key-not-allowed' });
    const before = (await depotAccounts()).length;
    const response = await importAccount(bobs.token.secret, {
      service: DEPOT,
      fields: { token: FAKE_SECRET },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'teammate-key-not-allowed' });
    expect(await depotAccounts()).toHaveLength(before);
  });

  it('a mission without a Vaubaan account, or a service that does not connect by a key, is refused, and nothing is created', async () => {
    const before = (await depotAccounts()).length;
    const depotOnly = await rig.issue({ policy: [line('depot.read')] });
    const noVaubaan = await importAccount(depotOnly.token, {
      service: DEPOT,
      fields: { token: FAKE_SECRET },
    });
    expect(noVaubaan.status).toBe(403);
    expect(await noVaubaan.json()).toMatchObject({ error: 'vaubaan-account-required' });
    const notByKey = await importAccount(platform.token, {
      service: 'vaubaan',
      fields: { token: FAKE_SECRET },
    });
    expect(notByKey.status).toBe(409);
    expect(await notByKey.json()).toMatchObject({ error: 'not-connected-by-key' });
    const unknown = await importAccount(platform.token, {
      service: 'nowhere',
      fields: { token: FAKE_SECRET },
    });
    expect(unknown.status).toBe(404);
    const noKey = await importAccount('not-a-mission-key', {
      service: DEPOT,
      fields: { token: FAKE_SECRET },
    });
    expect(noKey.status).toBe(401);
    expect(await depotAccounts()).toHaveLength(before);
  });

  it('a mission without "Connect accounts" is refused `risk-not-accepted`, naming `vaubaan.account-connect`, and nothing is created', async () => {
    const readOnly = await platformMission('absent');
    const before = (await depotAccounts()).length;
    const response = await importAccount(readOnly.token, {
      service: DEPOT,
      fields: { token: FAKE_SECRET },
    });
    expect(response.status).toBe(403);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({
      error: 'risk-not-accepted',
      missing_risks: [ACCOUNT_CONNECT_RISK],
    });
    expect(text).not.toContain(FAKE_SECRET);
    expect(await depotAccounts()).toHaveLength(before);
    const calls = (await rig.root.store.audit.list({ kind: 'call' })).filter(
      (e) => e.kind === 'call' && e.tool === ACCOUNT_IMPORT_CALL,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      decision: 'refused',
      refusal_code: 'risk-not-accepted',
      mission_id: readOnly.mission.id,
      risks_touched: [ACCOUNT_CONNECT_RISK],
      slices_executed: [{ service: 'vaubaan', action: 'W' }],
    });
  });

  it('when connecting asks first the route answers `approval-required`; once the creator approves, the same `curl` connects and the approval is consumed; the key is in no audit entry, request, log line nor row', async () => {
    const careful = await platformMission('approval');
    const before = (await depotAccounts()).length;
    const body = { service: DEPOT, name: 'Depot, approved', fields: { token: FAKE_SECRET } };

    // ── The refusal: nothing is connected, the creator is asked ──
    const asked = await importAccount(careful.token, body);
    expect(asked.status).toBe(403);
    const refusal = (await asked.json()) as Record<string, unknown>;
    expect(refusal).toMatchObject({ error: 'approval-required', risk_id: ACCOUNT_CONNECT_RISK });
    expect(String(refusal.message)).toContain(String(refusal.approval_url));
    expect(await depotAccounts()).toHaveLength(before);
    const requestId = String(refusal.approval_url).split('/').pop() ?? '';

    // ── What the creator reads: the call by its title, its arguments, never the key ──
    const viewed = await rig.root.requests.service.view(rig.ada, requestId);
    if (viewed.outcome !== 'ok' || viewed.view.kind !== 'approval') {
      throw new Error('expected the view of an approval request');
    }
    expect(viewed.view.call.tool).toBe(ACCOUNT_IMPORT_CALL);
    expect(viewed.view.call.arguments).toEqual({ service: DEPOT, name: 'Depot, approved' });
    expect(viewed.view.request.call?.title).toBe('Connect an account in my name');
    expect(JSON.stringify(viewed)).not.toContain(FAKE_SECRET);

    // ── The grant, then the same `curl`: connected, the approval consumed ──
    const decided = await rig.root.requests.service.decide(rig.ada, requestId, {
      resolution: 'grant',
    });
    expect(decided).toMatchObject({ ok: true, request: { state: 'granted' } });
    const replay = await importAccount(careful.token, body);
    expect(replay.status, await replay.clone().text()).toBe(201);
    expect(await depotAccounts()).toHaveLength(before + 1);
    expect(await rig.root.store.approvals.listActive(careful.mission.id)).toEqual([]);
    const again = await importAccount(careful.token, body);
    expect(again.status).toBe(403);
    expect(await again.json()).toMatchObject({ error: 'approval-required' });
    expect(await depotAccounts()).toHaveLength(before + 1);

    const calls = (await rig.root.store.audit.list({ kind: 'call' })).filter(
      (e) => e.kind === 'call' && e.tool === ACCOUNT_IMPORT_CALL,
    );
    expect(calls.map((e) => (e.kind === 'call' ? e.decision : null))).toEqual(
      expect.arrayContaining(['refused', 'allowed']),
    );
    expect(JSON.stringify(calls)).not.toContain(FAKE_SECRET);
    expect(logs.join('\n')).not.toContain(FAKE_SECRET);
    expect(databaseDump()).not.toContain(FAKE_SECRET);
  });
});
