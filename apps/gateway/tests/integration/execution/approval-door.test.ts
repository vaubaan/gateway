/**
 * "Approve an action" through the real execution door (spec §7.7, §3.5, §4.1
 * `approval-required`; §10 "integration: approval and replay"): the real GitHub
 * plugin, its Read, Propose and Administer macro-actions at Trusting, a mocked
 * upstream.
 *
 * Administer at Trusting gates `github.workflow-write-via-file` (row 3). A file write under
 * `.github/workflows/` on a feature branch touches that action and the ungated
 * `github.branch-write` (the 5.x `github.feature-branch-write` the trust level gave, ported):
 * a multi-action call with one gated action. Over JSON-RPC
 * on `/mcp`: refusal → the creator grants → the identical replay passes and reaches
 * the service → the second identical replay is refused.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { budgetMissionOf } from '../../../src/server/budget';
import { createGithubAccount } from '../../support/accounts/github';
import {
  executionInstance,
  TEST_PUBLIC_URL,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { heldBy, rightsAtTrustLevels } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const GATED = 'github.workflow-write-via-file';
const UNGATED = 'github.branch-write';
const TOOL = 'github__create_or_update_file';
/** Never stored in clear, never in the audit, never in a log. */
const WORKFLOW_BODY = 'name: ci\non: push\n# WORKFLOW-CONTENT-MARKER-5d2e\n';
const ARGS = {
  owner: 'acme',
  repo: 'app',
  branch: 'feature/ci',
  path: '.github/workflows/ci.yml',
  message: 'ci: add the pipeline',
  content: WORKFLOW_BODY,
};

interface Rig extends ExecutionInstance {
  readonly upstream: MockFetch;
  readonly logs: string[];
  readonly mission: IssuedMission;
  /** An owner of the account sets the gate of one right of the mission's labels. */
  setGate(riskId: string, gate: 'auto' | 'approval'): void;
  /** An owner takes one right off the label (`'remove'`), or puts it back as shipped. */
  setRight(riskId: string, change: 'remove' | 'restore'): void;
}

async function openRig(): Promise<Rig> {
  const upstream = mockFetch([
    {
      method: 'PUT',
      url: /^https:\/\/api\.github\.com\/repos\/acme\/app\/contents\//,
      status: 201,
      body: { content: { path: ARGS.path }, commit: { sha: 'c0ffee' } },
    },
  ]);
  const logs: string[] = [];
  const instance = await executionInstance({
    plugins: [githubPlugin],
    env: {
      VAUBAAN_LOG_LEVEL: 'debug',
      // A short ceiling, so that a wait asking for more is seen capped within the test.
      VAUBAAN_REQUEST_WAIT_MAX_SECONDS: '2',
    },
    deps: { serviceFetch: upstream, logWrite: (_level, text) => logs.push(text) },
  });
  const { store, missions } = instance.root;
  const github = await createGithubAccount(store, {
    firstUserId: instance.ada.id,
    displayName: 'acme-org',
    token: PAT,
    repository: 'acme/app',
    branches: ['main', ARGS.branch],
  });
  // The macro-actions as the plugin ships them, at a trust level: nothing adjusted. They are
  // the rights of the account's label the mission picks.
  let rights = rightsAtTrustLevels(catalogOfPlugin(instance.root.registry.get('github')!.plugin), {
    'github.read-code': 'trusting',
    'github.branch-write': 'trusting',
    'github.git-push': 'trusting',
    'github.bulk-file-write': 'trusting',
    'github.create-pr': 'trusting',
    'github.branch-delete': 'trusting',
    'github.force-push': 'trusting',
    'github.branch-protection-write': 'trusting',
    'github.workflow-write-via-file': 'trusting',
  });
  const removed = new Map<string, (typeof rights)[string]>();
  const issued = await missions.service.issue(instance.ada, {
    name: 'Develop acme/app',
    accounts: [heldBy(instance.root.store, github.id, 'all', rights)],
  });
  if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
  return {
    ...instance,
    upstream,
    logs,
    mission: { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix },
    setRight(riskId, change) {
      const { [riskId]: spec, ...others } = rights;
      if (change === 'remove') {
        if (spec !== undefined) removed.set(riskId, spec);
        rights = others;
      } else {
        rights = { ...rights, [riskId]: removed.get(riskId)! };
      }
      heldBy(instance.root.store, github.id, 'all', rights);
    },
    setGate(riskId, gate) {
      const spec = rights[riskId];
      if (spec === undefined || typeof spec === 'string') throw new Error(`no right ${riskId}`);
      rights = { ...rights, [riskId]: { ...spec, gate } };
      heldBy(instance.root.store, github.id, 'all', rights);
    },
  };
}

describe('approve an action through the execution door (GitHub macro-actions at Trusting)', () => {
  let rig: Rig;

  beforeEach(async () => {
    rig = await openRig();
  });
  afterEach(async () => {
    await rig.close();
  });

  const write = (args: Record<string, unknown> = ARGS): Promise<RpcBody> =>
    rig.call(rig.mission, TOOL, args);
  const writesUpstream = () => rig.upstream.calls.filter((c) => c.method === 'PUT');

  function refusalOf(body: RpcBody): Record<string, unknown> {
    if (!body.error?.data) throw new Error(`expected a refusal, got ${JSON.stringify(body)}`);
    return body.error.data;
  }

  function requestIdOf(refusal: Record<string, unknown>): string {
    const url = String(refusal.request_url);
    expect(url).toMatch(new RegExp(`^${TEST_PUBLIC_URL}/r/[0-9a-f-]{36}$`));
    return url.slice(url.lastIndexOf('/') + 1);
  }

  /** The quota the trust level wrote: the macro-action's base budget ×3 at Trusting. */
  const quota = (riskId: string): number => {
    const entry = rig.mission.mission.lines.find((e) => e.riskId === riskId);
    if (!entry) throw new Error(`${riskId} is not in the mission`);
    return entry.quota;
  };

  const counters = async () => {
    const usage = await rig.root.budget.usageOf(budgetMissionOf(rig.mission.mission), new Date());
    // One set on the account: the counters read by risk.
    return Object.fromEntries(
      [...usage.consumed].map(([line, n]) => [line.slice(line.indexOf('::') + 2), n]),
    );
  };

  it('Trusting gates the workflow write, and nothing else on this call', () => {
    const gate = (riskId: string) =>
      rig.mission.mission.lines.find((entry) => entry.riskId === riskId)?.gate;
    expect(gate(GATED)).toBe('approval');
    expect(gate(UNGATED)).toBe('auto');
  });

  it('refusal → grant → the identical replay passes → the second identical replay is refused', async () => {
    // ── The refusal: the whole call, nothing forwarded ──────────────────────
    const refusal = refusalOf(await write());
    expect(refusal).toMatchObject({
      code: 'approval-required',
      risk_id: GATED,
      approval_valid_seconds: rig.root.config.approvals.expirySeconds,
    });
    expect(refusal.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(Date.parse(String(refusal.expires_at))).toBeGreaterThan(Date.now());
    expect(String(refusal.hint)).toContain(String(refusal.request_url));
    expect(String(refusal.hint)).toMatch(/exactly the same arguments/);
    expect(JSON.stringify(refusal)).not.toContain('WORKFLOW-CONTENT-MARKER');
    expect(writesUpstream()).toHaveLength(0);
    expect(await counters()).toEqual({});
    const requestId = requestIdOf(refusal);

    // ── What the creator reads: tool, arguments, slices, the risks and their budget ──
    const viewed = await rig.root.requests.service.view(rig.ada, requestId);
    if (viewed.outcome !== 'ok' || viewed.view.sort !== 'approve-call') {
      throw new Error('expected the view of an approval request');
    }
    const { call } = viewed.view;
    expect(call.tool).toBe(TOOL);
    expect(call.arguments).toEqual(ARGS);
    expect(call.fingerprint).toBe(refusal.fingerprint);
    expect([...(call.slices ?? [])].sort()).toEqual([
      `${UNGATED} · acme/app:feature/ci`,
      `${GATED} · acme/app:feature/ci`,
    ]);
    expect(call.risks.map((r) => [r.risk_id, r.gate, r.remaining]).sort()).toEqual([
      [UNGATED, 'auto', quota(UNGATED)],
      [GATED, 'approval', quota(GATED)],
    ]);
    expect(viewed.view.request.risk_label).toBe(
      'Modify a GitHub Actions workflow (.github/workflows/*.yml)',
    );

    // ── The grant ───────────────────────────────────────────────────────────
    const decided = await rig.root.requests.service.decide(rig.ada, requestId, {
      resolution: 'grant',
    });
    expect(decided).toMatchObject({ ok: true, request: { state: 'granted' } });

    // ── The identical replay: it passes, reaches the service, counts on both risks ──
    const replay = await write({ ...ARGS });
    expect(replay.error).toBeUndefined();
    expect(replay.result?.isError ?? false).toBe(false);
    expect(writesUpstream()).toHaveLength(1);
    expect(await counters()).toEqual({ [UNGATED]: 1, [GATED]: 1 });

    const entries = await rig.root.store.audit.list({ missionId: rig.mission.mission.id });
    const allowed = entries.find((e) => e.kind === 'call' && e.decision === 'allowed');
    const [approval] = await rig.root.store.approvals.listActive(rig.mission.mission.id);
    expect(approval).toBeUndefined(); // consumed
    expect(allowed).toMatchObject({
      tool: TOOL,
      arguments_hash: refusal.fingerprint,
      approval_id: (await rig.root.store.approvals.getByRequest(requestId))?.id,
      remaining_budget: { [UNGATED]: quota(UNGATED) - 1, [GATED]: quota(GATED) - 1 },
    });

    // ── The second identical replay: the approval was single-use ────────────
    const second = refusalOf(await write());
    expect(second).toMatchObject({ code: 'approval-required', risk_id: GATED });
    expect(requestIdOf(second)).not.toBe(requestId);
    expect(writesUpstream()).toHaveLength(1);
    expect(await counters()).toEqual({ [UNGATED]: 1, [GATED]: 1 });
  });

  it('a call touching two gated risks: one refusal, one request listing both, one grant, one replay', async () => {
    // An owner also gates the branch write: the workflow write now touches two gated risks.
    rig.setGate(UNGATED, 'approval');
    const lines = (await rig.root.store.missions.getById(rig.mission.mission.id))?.lines ?? [];
    expect(lines.find((l) => l.riskId === UNGATED)?.gate).toBe('approval');

    const refusal = refusalOf(await write());
    expect(refusal).toMatchObject({ code: 'approval-required' });
    expect([...(refusal.risk_ids as string[])].sort()).toEqual([UNGATED, GATED].sort());
    expect((refusal.risk_ids as string[])[0]).toBe(refusal.risk_id);
    expect(String(refusal.hint)).toContain('One approval request covers the whole call');
    expect(writesUpstream()).toHaveLength(0);
    const requestId = requestIdOf(refusal);

    // One request in the inbox, both risks on it.
    const inbox = await rig.root.requests.service.inbox(rig.ada);
    expect(inbox.map((r) => r.id)).toEqual([requestId]);
    expect(inbox[0]?.risks.map((r) => r.risk_id).sort()).toEqual([UNGATED, GATED].sort());
    const viewed = await rig.root.requests.service.view(rig.ada, requestId);
    if (viewed.outcome !== 'ok' || viewed.view.sort !== 'approve-call') {
      throw new Error('expected the view of an approval request');
    }
    expect(viewed.view.gates.map((g) => g.policy)).toEqual(['approval', 'approval']);
    expect(viewed.view.options.find((o) => o.resolution === 'grant')?.consequence).toContain(
      'This one approval covers the 2 gated risks the call touches.',
    );

    // One grant approves the call.
    expect(
      await rig.root.requests.service.decide(rig.ada, requestId, { resolution: 'grant' }),
    ).toMatchObject({ ok: true, request: { state: 'granted' } });
    const replay = await write({ ...ARGS });
    expect(replay.error).toBeUndefined();
    expect(writesUpstream()).toHaveLength(1);
    expect(await counters()).toEqual({ [UNGATED]: 1, [GATED]: 1 });
    expect(await rig.root.store.approvals.listActive(rig.mission.mission.id)).toEqual([]);
    expect(await rig.root.requests.service.inbox(rig.ada)).toEqual([]);

    // Single use, for the call as a whole.
    const second = refusalOf(await write());
    expect(requestIdOf(second)).not.toBe(requestId);
    expect(writesUpstream()).toHaveLength(1);
  });

  it('one byte changed in the arguments asks again; the approval of the other call is left intact', async () => {
    const first = refusalOf(await write());
    await rig.root.requests.service.decide(rig.ada, requestIdOf(first), { resolution: 'grant' });

    const other = refusalOf(await write({ ...ARGS, content: `${WORKFLOW_BODY} ` }));
    expect(other.code).toBe('approval-required');
    expect(other.fingerprint).not.toBe(first.fingerprint);
    expect(writesUpstream()).toHaveLength(0);
    expect(await rig.root.store.approvals.listActive(rig.mission.mission.id)).toHaveLength(1);

    // The same arguments on the tool that deletes the file: another call.
    const deletion = refusalOf(await rig.call(rig.mission, 'github__delete_file', ARGS));
    expect(deletion).toMatchObject({ code: 'approval-required', risk_id: GATED });
    expect(deletion.fingerprint).toBe(first.fingerprint);
    expect(await rig.root.store.approvals.listActive(rig.mission.mission.id)).toHaveLength(1);

    expect((await write()).error).toBeUndefined();
    expect(writesUpstream()).toHaveLength(1);
  });

  it('a file write outside .github/workflows never meets the gate', async () => {
    const plain = await write({ ...ARGS, path: 'README.md' });
    expect(plain.error).toBeUndefined();
    expect(await counters()).toEqual({ [UNGATED]: 1 });
    expect(await rig.root.requests.service.inbox(rig.ada)).toEqual([]);
  });

  it('an owner sets the gate to auto on the label: the next call passes without a request', async () => {
    rig.setGate(GATED, 'auto');
    const lines = (await rig.root.store.missions.getById(rig.mission.mission.id))?.lines ?? [];
    expect(lines.find((l) => l.riskId === GATED)?.gate).toBe('auto');
    // Every workflow write passes, each still counted, with no approval left behind.
    expect((await write()).error).toBeUndefined();
    expect(
      (await write({ ...ARGS, path: '.github/workflows/release.yaml' })).error,
    ).toBeUndefined();
    expect(writesUpstream()).toHaveLength(2);
    expect(await counters()).toEqual({ [UNGATED]: 2, [GATED]: 2 });
    expect(await rig.root.requests.service.inbox(rig.ada)).toEqual([]);
    expect(await rig.root.store.approvals.listActive(rig.mission.mission.id)).toEqual([]);
  });

  it('an approval granted under a right an owner then removes does not survive the right coming back', async () => {
    const refusal = refusalOf(await write());
    const requestId = requestIdOf(refusal);
    await rig.root.requests.service.decide(rig.ada, requestId, { resolution: 'grant' });
    expect(await rig.root.store.approvals.listActive(rig.mission.mission.id)).toHaveLength(1);

    // The owner takes the right off the label, then puts it back, before the replay.
    rig.setRight(GATED, 'remove');
    rig.setRight(GATED, 'restore');
    expect(await rig.root.store.approvals.listActive(rig.mission.mission.id)).toEqual([]);

    // The same call asks again: the earlier yes was given under a right since removed.
    const again = refusalOf(await write());
    expect(again).toMatchObject({ code: 'approval-required', risk_id: GATED });
    expect(requestIdOf(again)).not.toBe(requestId);
    expect(writesUpstream()).toHaveLength(0);
  });

  it('the arguments are in the sealed request only: not in the audit, the events or the logs', async () => {
    const refusal = refusalOf(await write());
    const requestId = requestIdOf(refusal);
    const sealed = rig.root.store.db
      .prepare<[string], { args_blob: Buffer | null }>(
        'SELECT args_blob FROM requests WHERE id = ?',
      )
      .get(requestId);
    // Encrypted at rest with the instance's master key: the bytes do not read.
    expect(sealed?.args_blob).not.toBeNull();
    expect(sealed?.args_blob?.toString('utf8')).not.toContain('WORKFLOW-CONTENT-MARKER');

    await rig.root.requests.service.decide(rig.ada, requestId, { resolution: 'grant' });
    await write();

    const erased = rig.root.store.db
      .prepare<[string], { args_blob: Buffer | null }>(
        'SELECT args_blob FROM requests WHERE id = ?',
      )
      .get(requestId);
    expect(erased?.args_blob).toBeNull();
    const missionLog = await rig.root.store.missionLogs.getByMission(rig.mission.mission.id);
    for (const kept of [
      await rig.root.store.audit.list(),
      await rig.root.store.missionLogs.listEvents(missionLog?.id ?? ''),
      rig.logs,
    ]) {
      expect(JSON.stringify(kept)).not.toContain('WORKFLOW-CONTENT-MARKER');
    }
  });

  describe('learn the answer without replaying the call', () => {
    /** The JSON a host tool answered, and whether it is an error result. */
    async function host(tool: string, args: Record<string, unknown>) {
      const body = await rig.call(rig.mission, tool, args);
      const content = body.result?.content as { text: string }[] | undefined;
      return {
        isError: body.result?.isError === true,
        json: JSON.parse(content?.[0]?.text ?? 'null') as Record<string, unknown>,
      };
    }

    it('the refusal says how to learn the answer, and the request tool reads it open, by URL or id', async () => {
      const refusal = refusalOf(await write());
      expect(String(refusal.hint)).toContain('vaubaan__request');
      const byUrl = await host('vaubaan__request', { request: refusal.request_url });
      expect(byUrl.json).toMatchObject({
        request_id: requestIdOf(refusal),
        sort: 'approve-call',
        state: 'open',
        request_url: refusal.request_url,
      });
      expect(String(byUrl.json.hint)).toMatch(/vaubaan__request with timeout_seconds/);
      const byId = await host('vaubaan__request', { request: requestIdOf(refusal) });
      expect(byId.json.state).toBe('open');
      // Nothing was opened or counted, and no refused call was written by the reads.
      expect(await rig.root.store.requests.listForMission(rig.mission.mission.id)).toHaveLength(1);
      const entries = await rig.root.store.audit.list({ missionId: rig.mission.mission.id });
      const reads = entries.filter((e) => e.kind === 'call' && e.tool === 'vaubaan__request');
      expect(reads.map((e) => (e.kind === 'call' ? e.decision : null))).toEqual([
        'allowed',
        'allowed',
      ]);
    });

    it("stores the agent's reason on the open request, with its audit line, and refuses it once answered", async () => {
      const refusal = refusalOf(await write());
      const id = requestIdOf(refusal);
      const added = await host('vaubaan__request', {
        request: refusal.request_url,
        reason: 'The release needs this workflow.',
      });
      expect(added.json).toMatchObject({ state: 'open', reason_added: true });
      expect((await rig.root.store.requests.getById(id))?.reason).toBe(
        'The release needs this workflow.',
      );
      const reasonActs = async () =>
        (await rig.root.store.audit.list()).filter(
          (e) => e.kind === 'admin' && e.act === 'request-reason-added',
        );
      expect(await reasonActs()).toHaveLength(1);
      await rig.root.requests.service.decide(rig.ada, id, { resolution: 'refuse' });
      const late = await host('vaubaan__request', { request: id, reason: 'Second thought.' });
      expect(late.json).toMatchObject({ state: 'refused', reason_added: false });
      expect(String(late.json.hint)).toMatch(/^The reason was not added/);
      expect((await rig.root.store.requests.getById(id))?.reason).toBe(
        'The release needs this workflow.',
      );
      expect(await reasonActs()).toHaveLength(1);
    });

    it('reads a request it cannot see as unknown', async () => {
      const unknown = await host('vaubaan__request', {
        request: `${TEST_PUBLIC_URL}/r/00000000-0000-4000-8000-000000000000`,
      });
      expect(unknown).toEqual({
        isError: true,
        json: { error: 'unknown-request', message: expect.any(String) as string },
      });
    });

    it('the wait answers as soon as the creator grants, with until when to replay', async () => {
      const refusal = refusalOf(await write());
      const started = Date.now();
      const waiting = host('vaubaan__request', {
        request: refusal.request_url,
        timeout_seconds: 2,
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      await rig.root.requests.service.decide(rig.ada, requestIdOf(refusal), {
        resolution: 'grant',
      });
      const answered = await waiting;
      expect(Date.now() - started).toBeLessThan(1500);
      expect(answered.json).toMatchObject({ state: 'granted', sort: 'approve-call' });
      expect(Date.parse(String(answered.json.approval_expires_at))).toBeGreaterThan(Date.now());
      expect(String(answered.json.hint)).toMatch(/exactly the same arguments/);
      // The replay it tells the agent to make passes.
      expect((await write({ ...ARGS })).error).toBeUndefined();
    });

    it('at the end of its delay, capped by the instance, it answers the request still open', async () => {
      const refusal = refusalOf(await write());
      const answered = await host('vaubaan__request', {
        request: refusal.request_url,
        timeout_seconds: 600,
      });
      expect(answered.json).toMatchObject({
        state: 'open',
        timeout_capped_to: 2,
        waited_seconds: 2,
      });
    });

    it('tells how long the creator usually answers: unknown first, then the median of their answers', async () => {
      // Every moment within Ada's working hours, so the test does not depend on the hour.
      await rig.root.store.workingHours.set(rig.ada.id, {
        days: [1, 2, 3, 4, 5, 6, 7],
        startMinute: 0,
        endMinute: 1440,
        timeZone: 'UTC',
      });
      const first = refusalOf(await write());
      expect(first.usual_answer).toEqual({ within_working_hours: true, minutes: null });
      expect(String(first.hint)).toMatch(
        /within the working hours of a user of the account; .*not known yet/,
      );
      const status = await host('vaubaan__request', { request: first.request_url });
      expect(status.json.usual_answer).toEqual({ within_working_hours: true, minutes: null });

      // Three answers: two refusals and a grant (each answered within a minute).
      await rig.root.requests.service.decide(rig.ada, requestIdOf(first), { resolution: 'refuse' });
      for (const resolution of ['refuse', 'grant'] as const) {
        const next = refusalOf(await write());
        await rig.root.requests.service.decide(rig.ada, requestIdOf(next), { resolution });
      }
      expect((await write({ ...ARGS })).error).toBeUndefined(); // the grant, used
      const known = refusalOf(await write());
      expect(known.usual_answer).toEqual({ within_working_hours: true, minutes: 1 });
      expect(String(known.hint)).toMatch(/usually answer in about 1 min/);
      const waited = await host('vaubaan__request', {
        request: known.request_url,
        timeout_seconds: 1,
      });
      expect(waited.json.usual_answer).toEqual({ within_working_hours: true, minutes: 1 });
      // Once answered, nothing more to say about the wait.
      await rig.root.requests.service.decide(rig.ada, requestIdOf(known), { resolution: 'refuse' });
      const answered = await host('vaubaan__request', { request: known.request_url });
      expect(answered.json.usual_answer).toBeUndefined();
    });

    it('tells a refusal apart from a wait: refused, do not replay', async () => {
      const refusal = refusalOf(await write());
      await rig.root.requests.service.decide(rig.ada, requestIdOf(refusal), {
        resolution: 'refuse',
      });
      const answered = await host('vaubaan__request', {
        request: refusal.request_url,
        timeout_seconds: 2,
      });
      expect(answered.json).toMatchObject({ state: 'refused' });
      expect(String(answered.json.hint)).toMatch(/Do not replay/);
    });
  });
});
