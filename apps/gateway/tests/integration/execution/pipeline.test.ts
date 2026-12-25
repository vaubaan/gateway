/**
 * The call pipeline behind the execution door, end to end inside the process:
 * the real composition root on the `:memory:` store, a scripted fixture plugin
 * (`depot`), missions issued through the mission service, calls sent as
 * JSON-RPC to the door's handler.
 *
 * Spec §4.1 (call, the structured refusals and their fields), §2.4 (no
 * credential to the executor), §3.1 (resource selection), §7.5, §8 (audit),
 * §10 "structured refusals: every code, every field, the hint".
 */
import {
  fingerprintArguments,
  REFUSAL_CODES,
  REFUSAL_RPC_CODE,
  SPLIT_FAILED_REASON,
  type CallAuditEntry,
} from '@vaubaan/gateway-core';
import { UpstreamAuthError } from '@vaubaan/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CALL_REJECTED_RPC_CODE } from '../../../src/server/execution';
import { agePastStaleGrace } from '../../support/store/testing';
import { sortAccount } from '../../support/store/labels';
import {
  DEPOT_API_KEY,
  DEPOT_PROFILE_CEILING,
  depotSecret,
  executionInstance,
  line,
  TEST_PUBLIC_URL,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
  WHOLE_ACCOUNT_LABEL,
} from '../../support/execution/testing';

const READ = 'depot.read';
/** SDK 6 has no qualified id: a write on staging is `depot.write` on a label of the staging spaces. */
const WRITE = 'depot.write';
const PURGE = 'depot.purge';

/**
 * The labels a stored mission picks on an account, by name, with their rules: a mission
 * keeps label ids and nothing of the resources (ADR
 * each-label-carries-its-rights-a-mission-picks-labels).
 */
function pickedOf(
  instance: ExecutionInstance,
  mission: { readonly accounts: readonly { readonly labelIds: readonly string[] }[] } | null,
) {
  const sorting = instance.root.store.accountSorting.sortingOf(instance.account.id);
  return (mission?.accounts[0]?.labelIds ?? []).map((id) => ({
    name: sorting.labels.find((l) => l.id === id)?.name,
    rules: sorting.rules.filter((r) => r.labelId === id).length,
  }));
}

describe('execution door: the call pipeline', () => {
  let instance: ExecutionInstance;

  beforeEach(async () => {
    instance = await executionInstance();
  });
  afterEach(async () => {
    await instance.close();
  });

  async function callEntries(mission: IssuedMission): Promise<CallAuditEntry[]> {
    const records = await instance.root.store.audit.list({
      missionId: mission.mission.id,
      kind: 'call',
    });
    return records as unknown as CallAuditEntry[];
  }

  async function consumed(mission: IssuedMission, riskId: string): Promise<number> {
    const missionLog = await instance.root.store.missionLogs.getByMission(mission.mission.id);
    if (!missionLog) return 0;
    const counters = await instance.root.store.missionLogs.counters(missionLog.id);
    return counters.filter((c) => c.riskId === riskId).reduce((sum, c) => sum + c.consumed, 0);
  }

  /** The refusal carried by a JSON-RPC error, with the envelope checked. */
  function refusalOf(body: RpcBody, code: string): Record<string, unknown> {
    expect(body.result).toBeUndefined();
    expect(body.error?.code).toBe(REFUSAL_RPC_CODE);
    const data = body.error?.data ?? {};
    // MCP clients show the model the message alone : it carries the hint the agent acts on.
    expect(body.error?.message).toBe(`Vaubaan refused the call: ${code}. ${String(data.hint)}`);
    expect(data.code).toBe(code);
    expect(typeof data.hint).toBe('string');
    expect((data.hint as string).length).toBeGreaterThan(20);
    return data;
  }

  describe('allowed call', () => {
    it('forwards to the plugin, decrements the touched risk and writes one audit entry', async () => {
      const mission = await instance.issue({ policy: [line(READ, 5)] });
      const args = { space: 'scratch', item: 'readme' };

      const body = await instance.call(mission, 'depot__read_item', args);

      expect(body.error).toBeUndefined();
      expect(body.result?.content).toEqual([
        { type: 'text', text: JSON.stringify({ tool: 'depot__read_item', args }) },
      ]);
      expect(instance.depot.calls).toHaveLength(1);
      expect(await consumed(mission, READ)).toBe(1);

      const entries = await callEntries(mission);
      expect(entries).toHaveLength(1);
      const missionLog = await instance.root.store.missionLogs.getByMission(mission.mission.id);
      expect(entries[0]).toMatchObject({
        kind: 'call',
        mission_id: mission.mission.id,
        // The token the call presented and its holder: the creator's own member token.
        token_id: expect.any(String) as string,
        token_holder: 'key of ada@example.com',
        mission_log_id: missionLog?.id,
        account_id: instance.account.id,
        resource_ref: 'scratch',
        // SDK 6: the path its parts named, each resource by its name (spec §8, the Activity's
        // "Where"); the parts, each with the label it was placed in (handbook execution-door,
        // `AuditPart`, migration 0081).
        where: [{ level: 'space', word: 'space', ref: 'scratch', name: 'scratch' }],
        parts: [{ resource: 'scratch', type: 'space', action: READ, label: 'mission-1' }],
        tool: 'depot__read_item',
        arguments_hash: fingerprintArguments(args),
        risks_touched: [READ],
        accepted_risks_snapshot: [READ],
        decision: 'allowed',
        refusal_code: null,
        remaining_budget: { [READ]: 4 },
        upstream_error: null,
      });
      expect(entries[0]?.arguments_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(entries[0]?.upstream_latency_ms).toBeGreaterThanOrEqual(0);
    });

    it('hands the decrypted credential to the plugin and never to the executor', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });
      const { status, body } = await instance.rpc(mission.token, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'depot__read_item', arguments: { space: 'scratch' } },
      });
      expect(status).toBe(200);
      const ctx = instance.depot.calls[0]?.ctx;
      expect(ctx?.credential).toEqual(depotSecret());
      // The plugin sees the mission's resources on the account, nothing else of the mission.
      expect(ctx?.resources.map((r) => r.ref).sort()).toEqual([
        'app-prod',
        'app-staging',
        'scratch',
      ]);
      expect(JSON.stringify(body)).not.toContain(DEPOT_API_KEY);
    });

    it('matches an env-qualified risk through the label of the resource the call touches', async () => {
      // SDK 6: no `depot[staging].write`; the account sorts its spaces by `env` into `staging`
      // (reading, writing) and `prod` (reading only), the mission picks both: each part is
      // judged by the label holding its resource (risk model §4.7, §8).
      sortAccount(instance.root.store, instance.account.id, {
        level: 'space',
        labels: {
          staging: {
            when: ['env staging'],
            rights: { [READ]: 'auto', [WRITE]: { gate: 'auto', quota: 3 } },
          },
          prod: { when: ['env prod'], rights: { [READ]: 'auto' } },
        },
      });
      const issued = await instance.root.missions.service.issue(instance.ada, {
        name: 'Both environments',
        accounts: [{ account_id: instance.account.id, labels: ['staging', 'prod'] }],
      });
      if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
      const mission = {
        mission: issued.mission,
        token: issued.token.secret,
        prefix: issued.token.prefix,
      };

      const staging = await instance.call(mission, 'depot__write_item', { space: 'app-staging' });
      expect(staging.error).toBeUndefined();
      expect(await consumed(mission, WRITE)).toBe(1);

      // Same tool on the prod resource: its label offers no write.
      const prod = await instance.call(mission, 'depot__write_item', { space: 'app-prod' });
      expect(refusalOf(prod, 'action-not-granted').missing_risks).toEqual([WRITE]);
      expect(await consumed(mission, WRITE)).toBe(1);
      expect(instance.depot.calls.map((c) => c.args.space)).toEqual(['app-staging']);
    });

    it('a label held now and later is read at each call: a space given it later is covered, a space relabelled out of it is not', async () => {
      const labelled = await executionInstance({
        spaces: [
          { ref: 'app-staging', env: 'staging' },
          { ref: 'app-prod', env: 'prod' },
          { ref: 'scratch' },
        ],
      });
      try {
        const { accounts } = labelled.root.store;
        // SDK 6: discovery gives each space its rule field `env` (no service label).
        const discover = (envs: Readonly<Record<string, string | null>>) =>
          accounts.syncDiscoveredResources(
            labelled.account.id,
            Object.entries(envs).map(([ref, env]) => ({
              ref,
              displayName: ref,
              level: 'space',
              fields: env === null ? null : { env },
            })),
          );
        const mission = await labelled.issue({
          holds: 'staging',
          policy: [line(READ), line(WRITE, 5)],
        });
        expect(pickedOf(labelled, mission.mission)).toEqual([{ name: 'staging', rules: 1 }]);
        expect(
          (await labelled.call(mission, 'depot__write_item', { space: 'app-staging' })).error,
        ).toBeUndefined();
        const before = await labelled.call(mission, 'depot__write_item', { space: 'scratch' });
        expect(before.error?.data).toMatchObject({ code: 'label-not-in-mission' });

        // The service now gives `scratch` the env staging and moves `app-staging` to prod.
        await discover({ 'app-staging': 'prod', 'app-prod': 'prod', scratch: 'staging' });
        const joined = await labelled.call(mission, 'depot__write_item', { space: 'scratch' });
        expect(joined.error).toBeUndefined();
        const left = await labelled.call(mission, 'depot__write_item', { space: 'app-staging' });
        expect(left.error?.data).toMatchObject({ code: 'label-not-in-mission' });
        // Nothing was written into the mission: it still picks the label alone.
        const stored = await labelled.root.store.missions.getById(mission.mission.id);
        expect(pickedOf(labelled, stored)).toEqual([{ name: 'staging', rules: 1 }]);
        expect(stored?.accounts).toEqual(mission.mission.accounts);
      } finally {
        await labelled.close();
      }
    });

    it('records the agent label from the header, and prefers the per-call `_meta.agent`', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });
      await instance.call(
        mission,
        'depot__read_item',
        { space: 'scratch' },
        { 'x-vaubaan-agent': 'reviewer' },
      );
      await instance.rpc(
        mission.token,
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'depot__read_item',
            arguments: { space: 'scratch' },
            _meta: { agent: 'planner' },
          },
        },
        { 'x-vaubaan-agent': 'reviewer', 'user-agent': 'claude-code/2' },
      );
      const entries = await callEntries(mission);
      expect(entries.map((e) => e.agent_label)).toEqual(['reviewer', 'planner']);
      expect(entries[1]?.client_user_agent).toBe('claude-code/2');
      // Both labels spend the same budget.
      expect(await consumed(mission, READ)).toBe(2);
      expect(instance.depot.calls[1]?.ctx.agentLabel).toBe('planner');
    });
  });

  describe('structured refusals — every code, every field, the hint', () => {
    it('covers the twelve codes of the spec', () => {
      // `account-ambiguous` is exercised in several-accounts.test.ts, `creation-outside-mission`
      // in creation-outside-mission.test.ts, `call-declined` in
      // call-declined.test.ts, `tool-unavailable` in src/server/execution/unavailable-tools.test.ts
      // and execution.test.ts (a way the plugin no longer offers).
      expect([...REFUSAL_CODES].sort()).toEqual(
        [
          'call-declined',
          'tool-unavailable',
          'approval-required',
          'limit-reached',
          'account-ambiguous',
          'account-unavailable',
          'mission-revoked',
          'rate-limited',
          'creation-outside-mission',
          'label-not-in-mission',
          'action-not-granted',
          'wrong-credential-kind',
        ].sort(),
      );
    });

    it('action-not-granted: missing risks and executed slices; nothing counted, nothing executed', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });
      const body = await instance.call(mission, 'depot__purge', { space: 'scratch' });

      const refusal = refusalOf(body, 'action-not-granted');
      expect(refusal.missing_risks).toEqual([PURGE]);
      // SDK 6: no slice; `executed_slices` is empty, the record keeps the part judged
      // (handbook execution-door, "A call is decided on its parts").
      expect(refusal.executed_slices).toEqual([]);
      expect(refusal.hint).toContain(PURGE);
      expect(instance.depot.calls).toHaveLength(0);
      expect(await instance.root.store.missionLogs.getByMission(mission.mission.id)).toBeNull();
      const [entry] = await callEntries(mission);
      expect(entry).toMatchObject({
        decision: 'refused',
        refusal_code: 'action-not-granted',
        risks_touched: [PURGE],
        remaining_budget: null,
        parts: [{ resource: 'scratch', type: 'space', action: PURGE, label: 'mission-1' }],
      });
    });

    it('limit-reached: risk, quota, consumed, end of period and the claim URL', async () => {
      const mission = await instance.issue({ policy: [line(READ, 1)] });
      expect((await instance.call(mission, 'depot__read_item', { space: 'scratch' })).error).toBe(
        undefined,
      );

      const body = await instance.call(mission, 'depot__read_item', { space: 'scratch' });

      const refusal = refusalOf(body, 'limit-reached');
      expect(refusal).toMatchObject({ risk_id: READ, quota: 1, consumed: 1 });
      expect(Date.parse(refusal.period_end as string)).toBeGreaterThan(Date.now());
      expect(refusal.request_url).toMatch(new RegExp(`^${TEST_PUBLIC_URL}/r/[A-Za-z0-9_-]+$`));
      expect(refusal.hint).toContain(refusal.request_url as string);
      expect(instance.depot.calls).toHaveLength(1);
      expect(await consumed(mission, READ)).toBe(1);
      expect((await callEntries(mission)).map((e) => e.decision)).toEqual(['allowed', 'refused']);
    });

    it('approval-required: risk, fingerprint, approval URL and validity; nothing executed', async () => {
      const mission = await instance.issue({
        policy: [line(READ), line(PURGE, 2, { gate: 'approval' })],
      });
      const args = { space: 'scratch' };

      const body = await instance.call(mission, 'depot__purge', args);

      const refusal = refusalOf(body, 'approval-required');
      expect(refusal.risk_id).toBe(PURGE);
      expect(refusal.fingerprint).toBe(fingerprintArguments(args));
      expect(refusal.request_url).toMatch(new RegExp(`^${TEST_PUBLIC_URL}/r/`));
      expect(Date.parse(refusal.expires_at as string)).toBeGreaterThan(Date.now());
      expect(instance.depot.calls).toHaveLength(0);
      expect(await consumed(mission, PURGE)).toBe(0);
      // One hash everywhere: the audit entry carries the fingerprint the approval binds.
      expect((await callEntries(mission))[0]?.arguments_hash).toBe(refusal.fingerprint);
    });

    it('a resource in Unsorted: label-not-in-mission with the allowed resources, before any risk, raising one reach-resource', async () => {
      const mission = await instance.issue({ policy: [line(READ)], spaces: ['scratch'] });

      const body = await instance.call(mission, 'depot__read_item', { space: 'app-prod' });

      const refusal = refusalOf(body, 'label-not-in-mission');
      expect(refusal.request_url).toMatch(new RegExp(`^${TEST_PUBLIC_URL}/r/`));
      expect(refusal.doc_url).toBe(
        'https://vaubaan.com/docs/reference/refusals#label-not-in-mission',
      );
      // P852, B: neither the ref nor the account the agent did not name is on the refusal; the
      // request cites the ref, the record of the call keeps it.
      expect(refusal).not.toHaveProperty('cited_ref');
      expect(refusal).not.toHaveProperty('account');
      expect(refusal.hint).not.toContain('app-prod');
      const requests = await instance.root.store.requests.listForMission(mission.mission.id);
      expect(requests.map((r) => [r.id, r.sort, r.cited, r.accountId])).toEqual([
        [refusal.request_id, 'reach-resource', { type: 'space', ref: 'app-prod' }, null],
      ]);
      // SDK 6: no service label nor pattern label on a resource (ADR
      // plugin-sdk-6-declares-resource-types-actions-and-parts: `Resource.env` removed; the rules
      // place it), so the resource the mission reaches carries no item label.
      expect(refusal.allowed_resources).toEqual([
        { ref: 'scratch', labels: [], display_name: 'scratch' },
      ]);
      expect(instance.depot.calls).toHaveLength(0);
      const [entry] = await callEntries(mission);
      expect(entry).toMatchObject({
        decision: 'refused',
        refusal_code: 'label-not-in-mission',
        resource_ref: 'app-prod',
        risks_touched: [],
        slices_executed: [],
      });
    });

    it('a stale resource keeps its label: the call reaches the service, which says it is gone; a hidden one still works', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });
      const { accounts } = instance.root.store;
      const scratch = instance.resources.find((r) => r.ref === 'scratch');
      await accounts.setResourceHidden(scratch?.id ?? '', true);
      // The next discovery no longer returns app-prod (seen long ago: past the grace).
      agePastStaleGrace(instance.root.store, instance.account.id);
      await accounts.syncDiscoveredResources(instance.account.id, [
        { ref: 'app-staging', displayName: 'app-staging' },
        { ref: 'scratch', displayName: 'scratch' },
      ]);

      const hidden = await instance.call(mission, 'depot__read_item', { space: 'scratch' });
      expect(hidden.error).toBeUndefined();

      // Judged on its label like any other (risk model §8): the service answers for it.
      const stale = await instance.call(mission, 'depot__read_item', { space: 'app-prod' });
      expect(stale.error).toBeUndefined();
      expect(instance.depot.calls.at(-1)?.ctx.resources.map((r) => r.ref)).toContain('app-prod');
    });

    it('never hydrates "all resources" from the live list: a resource discovered later is not covered', async () => {
      const empty = await executionInstance({ spaces: [] });
      try {
        const mission = await empty.issue({
          policy: [line(READ), line('depot.profile')],
          accountWide: true,
        });
        // The label names the resources known at issuance one by one: none here; "account"
        // (the calls naming no space) holds no resource by nature.
        expect(pickedOf(empty, mission.mission)).toEqual([
          { name: '*root', rules: 0 },
          { name: 'mission-1', rules: 0 },
        ]);
        await empty.root.store.accounts.syncDiscoveredResources(empty.account.id, [
          { ref: 'late', displayName: 'late', level: 'space' },
        ]);

        const body = await empty.call(mission, 'depot__read_item', { space: 'late' });
        expect(body.error?.data).toMatchObject({
          code: 'label-not-in-mission',
          allowed_resources: [],
        });
        expect(body.error?.data).not.toHaveProperty('cited_ref');
        expect(
          (await empty.root.store.requests.listForMission(mission.mission.id))[0]?.cited,
        ).toEqual({
          type: 'space',
          ref: 'late',
        });
        // An account-level tool needs no resource.
        expect((await empty.call(mission, 'depot__whoami')).error).toBeUndefined();
      } finally {
        await empty.close();
      }
    });

    it('a label held now and later: a space discovered after issuance is reached at the next call, a vanished one keeps its label', async () => {
      const empty = await executionInstance({ spaces: [] });
      try {
        const { accounts } = empty.root.store;
        const mission = await empty.issue({ policy: [line(READ)], wholeAccount: true });
        expect(pickedOf(empty, mission.mission)).toEqual([{ name: WHOLE_ACCOUNT_LABEL, rules: 1 }]);
        await accounts.syncDiscoveredResources(empty.account.id, [
          { ref: 'late', displayName: 'late', level: 'space' },
        ]);

        const late = await empty.call(mission, 'depot__read_item', { space: 'late' });
        expect(late.error).toBeUndefined();
        // The plugin sees the mission's lists, so a "list" tool filtered to the mission shows it.
        expect(empty.depot.calls.at(-1)?.ctx.resources.map((r) => r.ref)).toEqual(['late']);

        // The next discovery no longer returns `late` (once past the grace of a fresh row): it
        // keeps its label, and the call reaches the service, which says it is gone (§8).
        agePastStaleGrace(empty.root.store, empty.account.id);
        await accounts.syncDiscoveredResources(empty.account.id, [
          { ref: 'other', displayName: 'other', level: 'space' },
        ]);
        const gone = await empty.call(mission, 'depot__read_item', { space: 'late' });
        expect(gone.error).toBeUndefined();
      } finally {
        await empty.close();
      }
    });

    it("rate-limited: the plugin's ceiling, its limit and delay; nothing counted, nothing asked", async () => {
      const mission = await instance.issue({
        policy: [line(READ), line('depot.profile', 100)],
        accountWide: true,
      });
      for (let n = 0; n < DEPOT_PROFILE_CEILING; n += 1) {
        expect((await instance.call(mission, 'depot__whoami')).error).toBeUndefined();
      }

      const body = await instance.call(mission, 'depot__whoami');

      const refusal = refusalOf(body, 'rate-limited');
      expect(refusal.risk_id).toBe('depot.profile');
      expect(refusal.limit).toEqual({ max: DEPOT_PROFILE_CEILING, window_seconds: 60 });
      expect(refusal.retry_after_seconds).toBeGreaterThanOrEqual(1);
      expect(refusal.retry_after_seconds).toBeLessThanOrEqual(60);
      expect(refusal.request_url).toBeUndefined();
      expect(await consumed(mission, 'depot.profile')).toBe(DEPOT_PROFILE_CEILING);
      expect(instance.depot.calls).toHaveLength(DEPOT_PROFILE_CEILING);
      expect(await instance.root.store.requests.listForMission(mission.mission.id)).toEqual([]);
    });

    it('account-unavailable: an expired account, its name and the users to contact', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });
      await instance.root.store.accounts.markExpired(instance.account.id);

      const body = await instance.call(mission, 'depot__read_item', { space: 'scratch' });

      const refusal = refusalOf(body, 'account-unavailable');
      expect(refusal.account).toEqual({ id: instance.account.id, name: 'Depot main' });
      expect(refusal.status).toBe('expired');
      expect(refusal.users).toEqual(['ada@example.com']);
      expect(refusal.hint).toContain('ada@example.com');
      expect(instance.depot.calls).toHaveLength(0);
      expect(await consumed(mission, READ)).toBe(0);
    });

    it('a revoked account: its labels left the mission, so a call through it is outside the mission (label-not-in-mission, never account-revoked); the mission is not stopped', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });
      // Revoked behind the services' back: the door's own re-check must see it.
      await instance.root.store.accounts.revoke(instance.account.id);

      const body = await instance.call(mission, 'depot__read_item', { space: 'scratch' });

      const refusal = refusalOf(body, 'label-not-in-mission');
      expect(refusal).toMatchObject({
        account: { id: instance.account.id, name: 'Depot main' },
        allowed_resources: [],
      });
      // P852: the ref stays off the refusal; the record of the call keeps it.
      expect(refusal).not.toHaveProperty('cited_ref');
      expect((await callEntries(mission))[0]?.resource_ref).toBe('scratch');
      expect(body.error?.data).not.toHaveProperty('final');
      expect(typeof refusal.hint).toBe('string');
      // Derived for this request only: the door wrote no verdict.
      expect((await instance.root.store.missions.getById(mission.mission.id))?.status).toBe(
        'active',
      );
      expect((await callEntries(mission))[0]?.refusal_code).toBe('label-not-in-mission');
      expect(instance.depot.calls).toHaveLength(0);
      expect(await consumed(mission, READ)).toBe(0);
    });

    it('mission-revoked: a revoked mission refuses calls and discovery', async () => {
      const revoked = await instance.issue({ policy: [line(READ)], name: 'Revoked' });
      await instance.root.missions.service.revoke(instance.ada, revoked.mission.id);
      const afterRevoke = await instance.call(revoked, 'depot__read_item', { space: 'scratch' });
      const refusal = refusalOf(afterRevoke, 'mission-revoked');
      expect(refusal.hint).toContain('revoked');
      expect((await callEntries(revoked))[0]?.refusal_code).toBe('mission-revoked');

      // Discovery is refused the same way: a revoked mission lists nothing.
      const { body: list } = await instance.rpc(revoked.token, {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/list',
      });
      expect(list.error?.data).toMatchObject({ code: 'mission-revoked' });
      expect(instance.depot.calls).toHaveLength(0);
    });
  });

  describe('structural rejections (no refusal code)', () => {
    it('rejects an unknown tool, a service the mission has no account for, and unplaceable arguments', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });

      const unknown = await instance.call(mission, 'nope__anything');
      expect(unknown.error?.code).toBe(CALL_REJECTED_RPC_CODE);
      expect(unknown.error?.message).toContain("unknown tool 'nope__anything'");

      // SDK 6: arguments the plugin cannot split are its decline, answered `call-declined`
      // with its reason as it wrote it (handbook execution-door, "A call is decided on its parts").
      const noArgs = await instance.call(mission, 'depot__read_item', { space: 'Not A Ref' });
      expect(refusalOf(noArgs, 'call-declined').reason).toBe(
        "depot__read_item: 'space' is not a valid ref.",
      );

      const entries = await callEntries(mission);
      expect(entries.map((e) => [e.decision, e.refusal_code])).toEqual([
        ['refused', null],
        ['refused', 'call-declined'],
      ]);
      expect(entries[0]?.refusal_reason).toContain('unknown tool');
      expect(instance.depot.calls).toHaveLength(0);
    });

    it('refuses a tool its plugin does not declare under a loaded prefix as unknown, before the split, audited', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });
      const split: string[] = [];
      instance.depot.breakParts((tool) => {
        split.push(tool);
        return new Error('the split must not be reached');
      });
      try {
        const body = await instance.call(mission, 'depot__not_a_declared_tool', {
          space: 'scratch',
        });

        expect(body.error?.code).toBe(CALL_REJECTED_RPC_CODE);
        expect(body.error?.message).toContain(
          "unknown tool 'depot__not_a_declared_tool': no service of this instance declares it.",
        );
        expect(split).toEqual([]);
        expect(instance.depot.calls).toHaveLength(0);
        const entries = await callEntries(mission);
        expect(entries.map((e) => [e.decision, e.refusal_code])).toEqual([['refused', null]]);
        expect(entries[0]?.refusal_reason).toBe(
          "unknown tool 'depot__not_a_declared_tool': no service of this instance declares it.",
        );
      } finally {
        instance.depot.breakParts(null);
      }
    });

    it('a split that throws: the call is refused call-declined, AUDITED, counted nowhere, and its text reaches neither the agent nor the log, which gets the operator’s line', async () => {
      // SDK 6: a split that throws is the verdict parts-declined, answered `call-declined` with
      // the fixed SPLIT_FAILED_REASON; the exception goes to the record only (handbook
      // execution-door, "A call is decided on its parts"; parts-declined.test.ts).
      const logs: string[] = [];
      const logged = await executionInstance({
        deps: { logWrite: (_level, text) => logs.push(text) },
      });
      try {
        const mission = await logged.issue({ policy: [line(READ, 5)] });
        const args = { space: 'scratch', item: 'payroll-2026.xlsx' };
        logged.depot.breakParts((_tool, given) => {
          // What a real bug looks like: the error quotes what it choked on.
          return new TypeError(`cannot split item '${String(given.item)}'`);
        });

        const body = await logged.call(mission, 'depot__read_item', args);

        expect(refusalOf(body, 'call-declined').reason).toBe(SPLIT_FAILED_REASON);
        expect(JSON.stringify(body)).not.toContain('payroll');
        expect(logged.depot.calls).toHaveLength(0);

        const records = await logged.root.store.audit.list({
          missionId: mission.mission.id,
          kind: 'call',
        });
        const entries = records as unknown as CallAuditEntry[];
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          decision: 'refused',
          refusal_code: 'call-declined',
          tool: 'depot__read_item',
          arguments_hash: fingerprintArguments(args),
          token_holder: 'key of ada@example.com',
          account_id: logged.account.id,
          risks_touched: [],
          remaining_budget: null,
        });
        expect(entries[0]?.refusal_reason).toContain('the plugin failed to split the call');
        // The record keeps the exception, the argument values it quotes removed.
        expect(entries[0]?.refusal_reason).toContain('cannot split item');
        expect(JSON.stringify(entries[0])).not.toContain('payroll');
        // Nothing was counted: the next good call still has the whole quota.
        logged.depot.breakParts(null);
        const ok = await logged.call(mission, 'depot__read_item', args);
        expect(ok.error).toBeUndefined();
        const after = (await logged.root.store.audit.list({
          missionId: mission.mission.id,
          kind: 'call',
        })) as unknown as CallAuditEntry[];
        expect(after.find((e) => e.decision === 'allowed')?.remaining_budget).toEqual({
          [READ]: 4,
        });

        // The operator's line, once, as for a decision stage that failed (the risk stage's
        // onSplitError); the exception's text stays off every log line.
        const failure = logs
          .map((text) => JSON.parse(text) as Record<string, unknown>)
          .filter((entry) => entry.msg === 'call refused: a decision stage failed');
        expect(failure).toHaveLength(1);
        expect(failure[0]).toMatchObject({
          level: 'error',
          stage: 'risk',
          tool: 'depot__read_item',
          error_class: 'TypeError',
        });
        expect((failure[0]?.stack_frames as string[]).length).toBeGreaterThan(0);
        expect(logs.join('')).not.toContain('payroll');
      } finally {
        await logged.close();
      }
    });
  });

  describe('upstream', () => {
    it('reports a service failure as a tool error; the call stays allowed and counted', async () => {
      const mission = await instance.issue({ policy: [line(READ, 5)] });
      instance.depot.script(async () => {
        throw new Error('depot answered 502');
      });

      const body = await instance.call(mission, 'depot__read_item', { space: 'scratch' });

      expect(body.error).toBeUndefined();
      expect(body.result).toMatchObject({
        isError: true,
        content: [{ type: 'text', text: 'Upstream error: depot answered 502' }],
      });
      expect(await consumed(mission, READ)).toBe(1);
      expect((await callEntries(mission))[0]).toMatchObject({
        decision: 'allowed',
        upstream_error: 'depot call failed (Error)',
        remaining_budget: { [READ]: 4 },
      });
    });

    it("keeps the service's text out of the audit: a host-built summary there, the detail to the agent", async () => {
      // Services echo input in their errors (an object id, a SQL fragment), and
      // plugins quote the service's body in the error they throw.
      const marker = 'item-marker-7f3a9c';
      const mission = await instance.issue({ policy: [line(READ, 5)] });
      instance.depot.script(async (_ctx, _tool, args) => {
        const item = String(args.item);
        throw new UpstreamAuthError(`depot GET /items/${item} 403: no item '${item}' here`, 403);
      });

      const body = await instance.call(mission, 'depot__read_item', {
        space: 'scratch',
        item: marker,
      });

      // The agent, which knows its own arguments, reads the service's answer.
      expect(body.result).toMatchObject({
        isError: true,
        content: [
          {
            type: 'text',
            text: `Upstream error: depot GET /items/${marker} 403: no item '${marker}' here`,
          },
        ],
      });
      // The audit holds the service id, the status and the error class — nothing else.
      const [entry] = await callEntries(mission);
      expect(entry?.upstream_error).toBe('depot answered HTTP 403 (UpstreamAuthError)');
      expect(JSON.stringify(entry)).not.toContain(marker);
      const stored = await instance.root.store.audit.list({ missionId: mission.mission.id });
      expect(JSON.stringify(stored)).not.toContain(marker);
    });

    it('names the HTTP status an HTTP client put on its error, and nothing of its message', async () => {
      const mission = await instance.issue({ policy: [line(READ, 5)] });
      instance.depot.script(async () => {
        throw Object.assign(new Error('Validation Failed: "q" is too long'), { status: 422 });
      });

      await instance.call(mission, 'depot__read_item', { space: 'scratch' });

      expect((await callEntries(mission))[0]?.upstream_error).toBe(
        'depot answered HTTP 422 (Error)',
      );
    });

    it('401 → refresh → retry with the new credential; the account stays active', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });
      instance.depot.scriptRefresh(async () => depotSecret('sk-rotated'));
      instance.depot.script(async (ctx) => {
        const token = ctx.credential.kind === 'api-key' ? ctx.credential.fields.token : '';
        if (token !== 'sk-rotated') throw new UpstreamAuthError('bad key', 401);
        return { content: [{ type: 'text', text: 'ok' }] };
      });

      const body = await instance.call(mission, 'depot__read_item', { space: 'scratch' });

      expect(body.result?.content).toEqual([{ type: 'text', text: 'ok' }]);
      expect(instance.depot.calls).toHaveLength(2);
      const account = await instance.root.store.accounts.getById(instance.account.id);
      expect(account?.status).toBe('active');
      expect((await callEntries(mission))[0]).toMatchObject({
        decision: 'allowed',
        upstream_error: null,
      });
    });

    it('401 and a rejected refresh → the account is expired and the agent reads account-unavailable', async () => {
      const mission = await instance.issue({ policy: [line(READ, 5)] });
      instance.depot.script(async () => {
        throw new UpstreamAuthError('bad key', 401);
      });

      const first = await instance.call(mission, 'depot__read_item', { space: 'scratch' });

      const refusal = refusalOf(first, 'account-unavailable');
      expect(refusal.status).toBe('expired');
      expect(refusal.users).toEqual(['ada@example.com']);
      const account = await instance.root.store.accounts.getById(instance.account.id);
      expect(account?.status).toBe('expired');
      // The decision stood: allowed and counted, with the failure on the entry.
      const [entry] = await callEntries(mission);
      expect(entry).toMatchObject({ decision: 'allowed', refusal_code: null });
      expect(entry?.upstream_error).toMatch(/^account-unavailable: /);
      expect(await consumed(mission, READ)).toBe(1);

      // From now on the call is refused before the budget.
      instance.depot.script(null);
      const second = await instance.call(mission, 'depot__read_item', { space: 'scratch' });
      expect(refusalOf(second, 'account-unavailable').status).toBe('expired');
      expect(await consumed(mission, READ)).toBe(1);
      expect((await callEntries(mission))[1]?.decision).toBe('refused');
    });

    it('403 is the service refusing the action, not a dead credential: no refresh, no expiry', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });
      let refreshes = 0;
      instance.depot.scriptRefresh(async () => {
        refreshes += 1;
        return depotSecret('sk-rotated');
      });
      instance.depot.script(async () => {
        throw new UpstreamAuthError('the app lacks the permission', 403);
      });

      const body = await instance.call(mission, 'depot__read_item', { space: 'scratch' });

      expect(body.result).toMatchObject({ isError: true });
      expect(refreshes).toBe(0);
      expect(instance.depot.calls).toHaveLength(1);
      const account = await instance.root.store.accounts.getById(instance.account.id);
      expect(account?.status).toBe('active');
    });

    it('serves a derived upstream credential from the account-scoped cache, and drops it on 401', async () => {
      const mission = await instance.issue({ policy: [line(READ)] });
      let minted = 0;
      let rejectCached = false;
      instance.depot.scriptRefresh(async () => depotSecret());
      instance.depot.script(async (ctx) => {
        const cache = ctx.credentialCache;
        if (!cache) throw new Error('no credential cache in the execute context');
        let derived = await cache.get<string>('derived');
        const fromCache = derived !== null;
        if (derived === null) {
          minted += 1;
          derived = `derived-${minted}`;
          await cache.set('derived', derived, 600);
        }
        if (fromCache && rejectCached) {
          rejectCached = false;
          throw new UpstreamAuthError('derived token revoked', 401);
        }
        return { content: [{ type: 'text', text: fromCache ? 'cached' : 'minted' }] };
      });
      const text = (body: RpcBody) => (body.result?.content as { text: string }[])[0]?.text;

      expect(text(await instance.call(mission, 'depot__read_item', { space: 'scratch' }))).toBe(
        'minted',
      );
      expect(text(await instance.call(mission, 'depot__read_item', { space: 'scratch' }))).toBe(
        'cached',
      );
      expect(minted).toBe(1);

      // The service rejects the cached credential: dropped, minted again, same stored credential.
      rejectCached = true;
      expect(text(await instance.call(mission, 'depot__read_item', { space: 'scratch' }))).toBe(
        'minted',
      );
      expect(minted).toBe(2);
      const account = await instance.root.store.accounts.getById(instance.account.id);
      expect(account?.status).toBe('active');

      // A revoked account leaves nothing behind.
      await instance.root.store.accounts.revoke(instance.account.id);
      expect(await instance.root.execution.credentialCache.drop(instance.account.id)).toBe(1);
    });
  });
});
