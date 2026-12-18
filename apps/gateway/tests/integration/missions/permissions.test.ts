import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { letReach } from '../../support/missions/reach';
import {
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { budgetMissionOf } from '../../../src/server/budget';
import { rightsOfLines, sortAccount } from '../../support/store/labels';
import type { MissionPolicyEntry } from '@vaubaan/shared';

const TOOL = 'vaubaan__request_permission';
const READ = 'depot.read';
const WRITE = 'depot[staging].write';
function answer(body: RpcBody): Record<string, unknown> {
  const content = body.result?.content as { text: string }[] | undefined;
  if (!content?.[0]) throw new Error(JSON.stringify(body));
  return JSON.parse(content[0].text) as Record<string, unknown>;
}

/** What a line of `risk` consumed: these missions have one set. */
function consumedOn(consumed: ReadonlyMap<string, number>, risk: string): number | undefined {
  return [...consumed].find(([line]) => line.endsWith(`::${risk}`))?.[1];
}

/**
 * A mission's rights are its labels' (ADR each-label-carries-its-rights-a-mission-picks-labels):
 * here the rig's label `mission-1` holds `app-staging`; an owner changing its rights is what
 * once was the creator's permission edit. A yes to a permission request lets that one call
 * run once (spec §3.3 bis); Ada, the creator, gives it here as an owner, so a validator, of
 * the rig's account.
 */
describe('label rights changed under a mission, and deliberate agent requests', () => {
  let rig: ExecutionInstance;
  let mission: IssuedMission;
  beforeEach(async () => {
    rig = await executionInstance();
    mission = await rig.issue({ policy: [line(READ, 3)], spaces: ['app-staging'] });
  });
  afterEach(async () => {
    await rig.close();
  });
  /** An owner sets the rights of the mission's label (`app-staging`), as the rig named it. */
  function setRights(next: readonly MissionPolicyEntry[]) {
    sortAccount(rig.root.store, rig.account.id, {
      labels: { 'mission-1': { when: ['identifier app-staging'], rights: rightsOfLines(next) } },
    });
  }
  async function usage() {
    const stored = await rig.root.store.missions.getById(mission.mission.id);
    return rig.root.budget.usageOf(budgetMissionOf(stored!), new Date());
  }
  async function refusal(args: Record<string, unknown> = { space: 'app-staging' }) {
    const body = await rig.call(mission, 'depot__write_item', args);
    expect(body.error?.data?.code).toBe('risk-not-accepted');
    expect(body.error?.data?.refusal_id).toEqual(expect.any(String));
    // The text a client shows the model names the missing risk and the reference to ask with.
    expect(body.error?.message).toContain(`refusal_id=${String(body.error?.data?.refusal_id)}`);
    expect(body.error?.message).toMatch(/^Vaubaan refused the call: risk-not-accepted\. /);
    return String(body.error?.data?.refusal_id);
  }
  async function ask(refusalId: string) {
    return answer(
      await rig.call(mission, TOOL, {
        refusal_id: refusalId,
        reason: 'The assigned migration needs to write an item.',
      }),
    );
  }
  it('refuses without opening an inbox item; asking explicitly creates one and never executes', async () => {
    const id = await refusal();
    expect(await rig.root.requests.service.inbox(rig.ada)).toEqual([]);
    expect(rig.depot.calls).toHaveLength(0);
    const asked = await ask(id);
    expect(asked.state).toBe('open');
    expect(String(asked.request_url)).toContain('/r/');
    expect(await rig.root.requests.service.inbox(rig.ada)).toMatchObject([
      { kind: 'permission', risks: [{ risk_id: WRITE }] },
    ]);
    const view = await rig.root.requests.service.view(rig.ada, String(asked.request_id));
    expect(view).toMatchObject({
      outcome: 'ok',
      view: {
        kind: 'permission',
        reason: 'The assigned migration needs to write an item.',
        asker: { holder: `key of ${rig.ada.email}` },
      },
    });
    expect(rig.depot.calls).toHaveLength(0);
  });
  it('shows the refused call in clear on the request, as an approval request does', async () => {
    const asked = await ask(await refusal());
    expect(await rig.root.requests.service.view(rig.ada, String(asked.request_id))).toMatchObject({
      outcome: 'ok',
      view: {
        kind: 'permission',
        call: {
          tool: 'depot__write_item',
          arguments: { space: 'app-staging' },
          arguments_erased: false,
        },
      },
    });
  });
  it('asks again for the same permission with other arguments: a request is for one call', async () => {
    const first = await ask(await refusal());
    const other = await ask(await refusal({}));
    expect(other.request_id).not.toBe(first.request_id);
    expect(await rig.root.requests.service.openCount(rig.ada)).toBe(2);
  });
  it('a yes lets the exact call run once, uncounted, and changes neither the mission nor its label', async () => {
    await rig.call(mission, 'depot__read_item', { space: 'app-staging' });
    const stored = await rig.root.store.missions.getById(mission.mission.id);
    const before = budgetMissionOf(stored!).policy;
    const asked = await ask(await refusal());
    expect(
      await rig.root.requests.service.decide(rig.ada, String(asked.request_id), {
        resolution: 'grant',
      }),
    ).toMatchObject({ ok: true, request: { state: 'granted' } });
    expect(await rig.root.requests.service.openCount(rig.ada)).toBe(0);
    const after = await rig.root.store.missions.getById(mission.mission.id);
    expect(budgetMissionOf(after!).policy).toEqual(before);
    // The same tool with other arguments is not covered.
    expect((await rig.call(mission, 'depot__write_item', {})).error?.data?.code).toBe(
      'risk-not-accepted',
    );
    // The exact call runs once, then is refused again.
    expect(
      (await rig.call(mission, 'depot__write_item', { space: 'app-staging' })).error,
    ).toBeUndefined();
    expect(rig.depot.calls.map((c) => c.tool)).toContain('depot__write_item');
    expect(
      (await rig.call(mission, 'depot__write_item', { space: 'app-staging' })).error?.data?.code,
    ).toBe('risk-not-accepted');
    const { consumed } = await usage();
    expect(consumedOn(consumed, READ)).toBe(1);
    expect(consumedOn(consumed, WRITE)).toBeUndefined();
    const audit = await rig.root.store.audit.list({ kind: 'admin' });
    expect(audit.some((e) => e.kind === 'admin' && e.act === 'approval-granted')).toBe(true);
  });
  it('grants a request at most once, never after a refusal or past its end', async () => {
    const id = String((await ask(await refusal())).request_id);
    const answers = await Promise.all(
      [1, 2].map(() => rig.root.requests.service.decide(rig.ada, id, { resolution: 'grant' })),
    );
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(await rig.root.store.approvals.listActive(mission.mission.id)).toHaveLength(1);

    const refused = String(
      (await ask(await refusal({ space: 'app-staging', item: 'x' }))).request_id,
    );
    await rig.root.requests.service.decide(rig.ada, refused, { resolution: 'refuse' });
    expect(
      await rig.root.requests.service.decide(rig.ada, refused, { resolution: 'grant' }),
    ).toMatchObject({ ok: false });

    const late = String((await ask(await refusal({ space: 'app-staging', item: 'y' }))).request_id);
    rig.root.store.db
      .prepare('UPDATE requests SET expires_at = ? WHERE id = ?')
      .run('2000-01-01T00:00:00.000Z', late);
    expect(
      await rig.root.requests.service.decide(rig.ada, late, { resolution: 'grant' }),
    ).toMatchObject({ ok: false });
    expect(await rig.root.store.approvals.listActive(mission.mission.id)).toHaveLength(1);
  });
  it('deduplicates the reference and fresh refusals for the same holder and permission set', async () => {
    const id = await refusal();
    const first = await ask(id);
    expect((await ask(id)).request_id).toBe(first.request_id);
    expect((await ask(await refusal())).request_id).toBe(first.request_id);
    expect(await rig.root.requests.service.openCount(rig.ada)).toBe(1);
  });
  it('audits every request-tool call, including duplicates and invalid input, without storing the reason', async () => {
    const ref = await refusal();
    await ask(ref);
    await ask(ref);
    await rig.call(mission, TOOL, { refusal_id: ref, reason: '' });
    const entries = (await rig.root.store.audit.list({ kind: 'call' })).filter(
      (entry) => entry.kind === 'call' && entry.tool === TOOL,
    );
    expect(entries).toHaveLength(3);
    expect(
      entries.filter((entry) => entry.kind === 'call' && entry.decision === 'allowed'),
    ).toHaveLength(2);
    expect(
      entries.filter((entry) => entry.kind === 'call' && entry.decision === 'refused'),
    ).toHaveLength(1);
    expect(JSON.stringify(entries)).not.toContain('The assigned migration');
  });
  it('a right the owner adds to the label serves the same key at once, and what was used stays used', async () => {
    await rig.call(mission, 'depot__read_item', { space: 'app-staging' });
    await ask(await refusal());
    setRights([line(READ, 3), line(WRITE, 2)]);
    expect(
      (await rig.call(mission, 'depot__write_item', { space: 'app-staging' })).error,
    ).toBeUndefined();
    const { consumed } = await usage();
    expect(consumedOn(consumed, READ)).toBe(1);
    expect(consumedOn(consumed, WRITE)).toBe(1);
  });
  it('keeps consumed quota across removal and re-addition of a right', async () => {
    await rig.call(mission, 'depot__read_item', { space: 'app-staging' });
    setRights([]);
    expect(
      (await rig.call(mission, 'depot__read_item', { space: 'app-staging' })).error,
    ).toBeDefined();
    setRights([line(READ, 3)]);
    expect(consumedOn((await usage()).consumed, READ)).toBe(1);
  });
  it('retires an unused one-call approval when its right is removed', async () => {
    const gated = [line(READ, 3), line(WRITE, 2, { gate: 'approval' })];
    setRights(gated);
    const refused = await rig.call(mission, 'depot__write_item', { space: 'app-staging' });
    expect(refused.error?.data?.code).toBe('approval-required');
    const id = String(refused.error?.data?.approval_url).split('/').at(-1)!;
    expect(
      await rig.root.requests.service.decide(rig.ada, id, { resolution: 'grant' }),
    ).toMatchObject({ ok: true });
    expect(await rig.root.store.approvals.listActive(mission.mission.id)).toHaveLength(1);
    setRights([line(READ, 3)]);
    setRights(gated);
    expect(await rig.root.store.approvals.listActive(mission.mission.id)).toHaveLength(0);
    expect(
      (await rig.call(mission, 'depot__write_item', { space: 'app-staging' })).error?.data?.code,
    ).toBe('approval-required');
    expect(rig.depot.calls).toHaveLength(0);
  });
  it('only a validator of the account may read and refuse the request', async () => {
    const other = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'bob',
      email: 'bob@example.com',
    });
    const asked = await ask(await refusal());
    const id = String(asked.request_id);
    expect(await rig.root.requests.service.view(other, id)).toEqual({
      outcome: 'forbidden',
      answered_by: null,
    });
    expect(
      await rig.root.requests.service.decide(other, id, { resolution: 'refuse' }),
    ).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(
      await rig.root.requests.service.decide(rig.ada, id, { resolution: 'refuse' }),
    ).toMatchObject({ ok: true });
    expect(await rig.root.store.requests.getById(id)).toMatchObject({ state: 'refused' });
    // Refused: the mission's rights are untouched.
    expect(
      (await rig.call(mission, 'depot__write_item', { space: 'app-staging' })).error?.data?.code,
    ).toBe('risk-not-accepted');
  });
  it('returns a closed answer when the same reference is reused', async () => {
    const ref = await refusal();
    const asked = await ask(ref);
    await rig.root.requests.service.decide(rig.ada, String(asked.request_id), {
      resolution: 'refuse',
    });
    expect(await ask(ref)).toMatchObject({ request_id: asked.request_id, state: 'refused' });
    expect(await rig.root.requests.service.openCount(rig.ada)).toBe(0);
  });
  it('rejects forged, expired and another mission’s references and empty reasons', async () => {
    expect(await ask('invented')).toMatchObject({ error: 'invalid-refusal' });
    const ref = await refusal();
    const other = await rig.issue({ policy: [line(READ)], spaces: ['scratch'] });
    expect(
      answer(await rig.call(other, TOOL, { refusal_id: ref, reason: 'Need it' })),
    ).toMatchObject({ error: 'invalid-refusal' });
    expect(answer(await rig.call(mission, TOOL, { refusal_id: ref, reason: '   ' }))).toMatchObject(
      { error: 'invalid-request' },
    );
    rig.root.store.db
      .prepare('UPDATE permission_refusals SET expires_at = ? WHERE id = ?')
      .run('2000-01-01T00:00:00.000Z', ref);
    expect(await ask(ref)).toMatchObject({ error: 'invalid-refusal' });
  });
  it('caps new requests at ten per rolling day, while repeated references remain readable', async () => {
    let lastRef = '';
    for (let i = 0; i < 10; i++) {
      lastRef = await refusal();
      const asked = await ask(lastRef);
      await rig.root.requests.service.decide(rig.ada, String(asked.request_id), {
        resolution: 'refuse',
      });
    }
    expect(await ask(await refusal())).toMatchObject({ error: 'rate-limited' });
    expect(await ask(lastRef)).toMatchObject({ state: 'refused' });
  });
  it('binds a refusal to its token, even when another key belongs to the same mission', async () => {
    const ref = await refusal();
    const other = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'member',
      email: 'member@example.com',
    });
    await letReach(rig.root.store, mission.mission.id, other.id);
    const token = await rig.root.missions.tokens.createToken(other, mission.mission.id, 'other');
    if (!token.ok) throw new Error(JSON.stringify(token));
    const held = { ...mission, token: token.token.secret };
    expect(
      answer(await rig.call(held, TOOL, { refusal_id: ref, reason: 'Need it' })),
    ).toMatchObject({ error: 'invalid-refusal' });
  });
  it('deduplicates simultaneous requests', async () => {
    const ref = await refusal();
    const asked = await Promise.all([ask(ref), ask(ref), ask(ref)]);
    expect(new Set(asked.map((a) => a.request_id)).size).toBe(1);
    expect(await rig.root.requests.service.openCount(rig.ada)).toBe(1);
  });
  it('expires a request past its end, and the sweep closes it', async () => {
    const asked = await ask(await refusal());
    const id = String(asked.request_id);
    rig.root.store.db
      .prepare('UPDATE requests SET expires_at = ? WHERE id = ?')
      .run('2000-01-01T00:00:00.000Z', id);
    expect(
      await rig.root.requests.service.decide(rig.ada, id, { resolution: 'refuse' }),
    ).toMatchObject({ ok: false });
    await rig.root.requests.service.sweep();
    expect(await rig.root.store.requests.getById(id)).toMatchObject({ state: 'expired' });
  });
  it('refuses a removed right even when a call carries the mission as loaded before', async () => {
    const old = budgetMissionOf(mission.mission);
    setRights([]);
    await expect(
      rig.root.budget.recordCall({
        mission: old,
        tool: 'depot__read_item',
        args: {},
        risks_touched: [READ],
        now: new Date(),
      }),
    ).rejects.toThrow('absent from the mission policy');
    expect(rig.depot.calls).toHaveLength(0);
  });
  it('reads a stricter gate after removal and re-addition before a stale call decides', async () => {
    const old = budgetMissionOf(mission.mission);
    setRights([]);
    setRights([line(READ, 3, { gate: 'approval' })]);
    expect(
      await rig.root.budget.recordCall({
        mission: old,
        tool: 'depot__read_item',
        args: { space: 'app-staging' },
        risks_touched: [READ],
        now: new Date(),
      }),
    ).toMatchObject({ outcome: 'refused', refusal: { code: 'approval-required' } });
  });
});
