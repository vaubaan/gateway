/**
 * One action for one call (spec §3.3 bis; intent "Allow one action the label does not grant,
 * for one call"). A validator's yes to a `risk-not-accepted` request lets that exact call run
 * once; it opens a hole in the label model on purpose, so its edges are pinned here:
 *
 *   1. bound   to the mission, the holder of the token that asked, the tool and the fingerprint
 *              of the arguments: another argument, another holder, asks again;
 *   2. once    consumed in the transaction that charges the call: of two concurrent identical
 *              replays, one runs;
 *   3. expiry  the approval machinery's own (`approvals.expiry`, `expires_at > now`);
 *   4. self    the instance's own resources stay out of reach: the resource stage refuses
 *              first, the yes is left unused;
 *   5. outside a resource in no label the mission holds, or the account as a whole when the
 *              mission does not pick "account", is refused as before: the yes covers actions
 *              of a label the mission holds, never a label or an account (step 9's request);
 *   6. sealed  the arguments are sealed as an approval request's are, read only by the
 *              account's validators while the request is open, erased once answered.
 *
 * The Depot rig: Ada's account, a label `mission-1` on `app-staging` accepting reads only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fingerprintArguments } from '@vaubaan/gateway-core';

import {
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { keyRotation } from '../../support/store/key-rotation';
import { sortAccount } from '../../support/store/labels';

const ASK = 'vaubaan__request_permission';
const WRITE_TOOL = 'depot__write_item';
const READ = 'depot.read';
/** What the agent wrote: in the arguments, and nowhere in clear in the database. */
const MARKER = 'one-call-marker-5e1d';
const ARGS = { space: 'app-staging', item: MARKER };

function answer(body: RpcBody): Record<string, unknown> {
  const content = body.result?.content as { text: string }[] | undefined;
  if (!content?.[0]) throw new Error(JSON.stringify(body));
  return JSON.parse(content[0].text) as Record<string, unknown>;
}

describe('one action for one call: a validator’s yes to a risk-not-accepted request', () => {
  let rig: ExecutionInstance;
  let mission: IssuedMission;

  beforeEach(async () => {
    rig = await executionInstance();
    mission = await rig.issue({ policy: [line(READ, 3)], spaces: ['app-staging'] });
  });
  afterEach(async () => {
    await rig.close();
  });

  /** The refused write, asked for: the open request's id. */
  async function asked(
    by: IssuedMission = mission,
    args: Record<string, unknown> = ARGS,
  ): Promise<string> {
    const refused = await rig.call(by, WRITE_TOOL, args);
    expect(refused.error?.data?.code).toBe('risk-not-accepted');
    const reply = answer(
      await rig.call(by, ASK, {
        refusal_id: String(refused.error?.data?.refusal_id),
        reason: 'The migration writes its marker item once.',
      }),
    );
    return String(reply.request_id);
  }

  async function granted(
    by: IssuedMission = mission,
    args: Record<string, unknown> = ARGS,
  ): Promise<string> {
    const requestId = await asked(by, args);
    const decided = await rig.root.requests.service.decide(rig.ada, requestId, {
      resolution: 'grant',
    });
    expect(decided).toMatchObject({ ok: true, request: { state: 'granted' } });
    return requestId;
  }

  const approvalOf = async (requestId: string) => rig.root.store.approvals.getByRequest(requestId);

  it('the identical replay runs once; the same call again asks again; the label is unchanged', async () => {
    const labels = () => JSON.stringify(rig.root.store.labels.labelsOf(rig.account.id));
    const labelsBefore = labels();
    const requestId = await granted();
    const before = rig.depot.calls.length;

    expect((await rig.call(mission, WRITE_TOOL, ARGS)).error).toBeUndefined();
    expect(rig.depot.calls.length).toBe(before + 1);
    expect((await approvalOf(requestId))?.consumedAt).not.toBeNull();

    const again = await rig.call(mission, WRITE_TOOL, ARGS);
    expect(again.error?.data?.code).toBe('risk-not-accepted');
    expect(rig.depot.calls.length).toBe(before + 1);
    // The label still accepts reads only: nothing a request answers changes it.
    expect(labels()).toBe(labelsBefore);
  });

  it('edge 1: a replay with any argument changed asks again, and the yes stays unused', async () => {
    const requestId = await granted();
    const before = rig.depot.calls.length;

    const changed = await rig.call(mission, WRITE_TOOL, { ...ARGS, item: `${MARKER}-2` });
    expect(changed.error?.data?.code).toBe('risk-not-accepted');
    expect(changed.error?.data?.refusal_id).toEqual(expect.any(String));
    expect(rig.depot.calls.length).toBe(before);
    expect((await approvalOf(requestId))?.consumedAt).toBeNull();
  });

  it('edge 1: another holder of the mission replaying the same call asks again', async () => {
    const requestId = await granted();
    const ci = await rig.root.missions.team.createNamedToken(
      rig.ada,
      mission.mission.id,
      'CI runner',
    );
    if (!ci.ok) throw new Error('named token refused');
    const other: IssuedMission = { ...mission, token: ci.token.secret, prefix: ci.token.prefix };
    const before = rig.depot.calls.length;

    const replay = await rig.call(other, WRITE_TOOL, ARGS);
    expect(replay.error?.data?.code).toBe('risk-not-accepted');
    expect(rig.depot.calls.length).toBe(before);
    expect((await approvalOf(requestId))?.consumedAt).toBeNull();
    // The holder that asked still has it.
    expect((await rig.call(mission, WRITE_TOOL, ARGS)).error).toBeUndefined();
  });

  it('edge 2: two concurrent identical replays, and only one passes', async () => {
    await granted();
    const before = rig.depot.calls.length;

    const replays = await Promise.all([
      rig.call(mission, WRITE_TOOL, ARGS),
      rig.call(mission, WRITE_TOOL, ARGS),
    ]);
    const codes = replays.map((reply) => reply.error?.data?.code ?? 'allowed').sort();
    expect(codes).toEqual(['allowed', 'risk-not-accepted']);
    expect(rig.depot.calls.length).toBe(before + 1);
  });

  it('edge 3: the yes expires as any approval does; an expired one runs nothing', async () => {
    const requestId = await granted();
    const approval = await approvalOf(requestId);
    // Valid `approvals.expiry` from the answer, like the yes to an approval request.
    expect(Date.parse(approval!.expiresAt) - Date.parse(approval!.createdAt)).toBe(
      rig.root.config.approvals.expirySeconds * 1000,
    );
    rig.root.store.db
      .prepare('UPDATE approvals SET expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 1000).toISOString(), approval!.id);
    const before = rig.depot.calls.length;

    const late = await rig.call(mission, WRITE_TOOL, ARGS);
    expect(late.error?.data?.code).toBe('risk-not-accepted');
    expect(rig.depot.calls.length).toBe(before);
  });

  /**
   * A yes forged for `args`, of the holder that asked: on an open request of the mission (each
   * approval hangs on its own request), covering the missing write and more.
   */
  async function forgedFor(args: Record<string, unknown>, requestArgs: Record<string, unknown>) {
    const requestId = await asked(mission, requestArgs);
    const request = await rig.root.store.requests.getById(requestId);
    const holder = (await rig.root.store.requests.permissionDetails(requestId))!.holder;
    return rig.root.store.approvals.create({
      missionId: mission.mission.id,
      requestId,
      riskIds: [...request!.riskIds, 'depot.write', 'depot.account.read', 'depot[prod].write'],
      tool: String(args.tool),
      fingerprint: fingerprintOf(args.args as Record<string, unknown>),
      holder,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
  }
  const stillActive = async (id: string) =>
    (await rig.root.store.approvals.listActive(mission.mission.id)).some((a) => a.id === id);

  it('edge 5: a resource in no label the mission holds stays refused, whatever yes exists', async () => {
    // `scratch` is in no label this mission holds.
    const outside = { space: 'scratch', item: MARKER };
    const forged = await forgedFor({ tool: WRITE_TOOL, args: outside }, ARGS);
    const before = rig.depot.calls.length;

    const refused = await rig.call(mission, WRITE_TOOL, outside);
    expect(refused.error).toBeDefined();
    expect(refused.error?.data?.refusal_id).toBeUndefined();
    expect(rig.depot.calls.length).toBe(before);
    expect(await stillActive(forged.id)).toBe(true);
  });

  it('edge 5: the account as a whole, which the mission does not pick, stays refused', async () => {
    const forged = await forgedFor({ tool: 'depot__whoami', args: {} }, ARGS);
    const before = rig.depot.calls.length;

    const refused = await rig.call(mission, 'depot__whoami', {});
    expect(refused.error?.data?.code).toBe('risk-not-accepted');
    // Nothing to ask with here: that is a request for the label "account" (step 9's).
    expect(refused.error?.data?.refusal_id).toBeUndefined();
    expect(rig.depot.calls.length).toBe(before);
    expect(await stillActive(forged.id)).toBe(true);
  });

  it('edge 6: the arguments are sealed, read only by the account’s validators, erased once answered', async () => {
    const requestId = await asked();
    const raw = (sql: string) => JSON.stringify(rig.root.store.db.prepare(sql).all());
    // Sealed in the request; the refusal it came from keeps none any more.
    expect(raw('SELECT args_blob FROM requests')).not.toContain(MARKER);
    expect(raw('SELECT * FROM permission_refusals')).not.toContain(MARKER);
    expect(
      rig.root.store.db
        .prepare<[string], { n: number }>(
          'SELECT count(*) AS n FROM permission_refusals WHERE request_id = ? AND args_blob IS NOT NULL',
        )
        .get(requestId)?.n,
    ).toBe(0);

    // A validator reads them in clear.
    const seen = await rig.root.requests.service.view(rig.ada, requestId);
    expect(JSON.stringify(seen)).toContain(MARKER);
    // Someone who does not own the account reads one sentence, nothing of the call.
    const dan = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|dan',
      email: 'dan@example.com',
    });
    const refused = await rig.root.requests.service.view(dan, requestId);
    expect(refused).toEqual({ outcome: 'forbidden', answered_by: null });

    await rig.root.requests.service.decide(rig.ada, requestId, { resolution: 'refuse' });
    const after = await rig.root.requests.service.view(rig.ada, requestId);
    expect(JSON.stringify(after)).not.toContain(MARKER);
    expect(after).toMatchObject({ view: { call: { arguments_erased: true } } });
    expect(
      rig.root.store.db
        .prepare<[string], { n: number }>(
          'SELECT count(*) AS n FROM requests WHERE id = ? AND args_blob IS NOT NULL',
        )
        .get(requestId)?.n,
    ).toBe(0);
  });
});

describe('one action for one call: never on the instance’s own resources (edge 4)', () => {
  const SELF = 'app-prod';
  let rig: ExecutionInstance;

  beforeEach(async () => {
    rig = await executionInstance({ env: { VAUBAAN_SELF_RESOURCES: `depot:${SELF}` } });
    // "any" catches every space by its rule, the instance's own included, yet never holds it.
    sortAccount(rig.root.store, rig.account.id, {
      labels: { any: { when: ['name *'], rights: { [READ]: 'auto' } } },
    });
  });
  afterEach(async () => {
    await rig.close();
  });

  it('the self-resource refusal comes first: a yes for that very call is left unused', async () => {
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Picks any',
      accounts: [{ account_id: rig.account.id, labels: ['any'] }],
      expires_at: null,
    });
    if (!issued.ok) throw new Error('issue refused');
    const mission: IssuedMission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    // A real yes, on the label's own space, gives the request the forged one hangs on.
    const refused = await rig.call(mission, WRITE_TOOL, ARGS);
    const reply = answer(
      await rig.call(mission, ASK, {
        refusal_id: String(refused.error?.data?.refusal_id),
        reason: 'The migration writes its marker item once.',
      }),
    );
    const requestId = String(reply.request_id);
    const holder = (await rig.root.store.requests.permissionDetails(requestId))!.holder;
    const onSelf = { space: SELF, item: MARKER };
    const forged = await rig.root.store.approvals.create({
      missionId: issued.mission.id,
      requestId,
      riskIds: ['depot[prod].write', 'depot[staging].write', 'depot.write'],
      tool: WRITE_TOOL,
      fingerprint: fingerprintOf(onSelf),
      holder,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    const before = rig.depot.calls.length;

    const self = await rig.call(mission, WRITE_TOOL, onSelf);
    expect(self.error?.data).toMatchObject({ code: 'resource-not-in-mission', cited_ref: SELF });
    expect(rig.depot.calls.length).toBe(before);
    expect(
      (await rig.root.store.approvals.listActive(issued.mission.id)).map((a) => a.id),
    ).toContain(forged.id);
  });
});

describe('one action for one call across a master-key rotation', () => {
  it('re-seals the refused call on the refusal and on the request: the validator reads it, the replay runs', async () => {
    const rotation = await keyRotation();
    const rig = await executionInstance({ deps: rotation.deps });
    try {
      const mission = await rig.issue({ policy: [line(READ, 3)], spaces: ['app-staging'] });
      const refused = await rig.call(mission, WRITE_TOOL, ARGS);
      expect(refused.error?.data?.code).toBe('risk-not-accepted');
      // Sealed on the refusal under the old key, opened under the new one alone.
      await rotation.rotate(rig.root.store);
      const reply = answer(
        await rig.call(mission, ASK, {
          refusal_id: String(refused.error?.data?.refusal_id),
          reason: 'The migration writes its marker item once.',
        }),
      );
      const requestId = String(reply.request_id);
      // Sealed on the request, rotated again before the validator reads it.
      await rotation.rotate(rig.root.store);
      expect(await rig.root.requests.service.view(rig.ada, requestId)).toMatchObject({
        outcome: 'ok',
        view: { kind: 'permission', call: { arguments: ARGS, arguments_erased: false } },
      });
      expect(
        await rig.root.requests.service.decide(rig.ada, requestId, { resolution: 'grant' }),
      ).toMatchObject({ ok: true, request: { state: 'granted' } });
      expect((await rig.call(mission, WRITE_TOOL, ARGS)).error).toBeUndefined();
    } finally {
      await rig.close();
    }
  });
});

/** The fingerprint the door computes for these arguments. */
function fingerprintOf(args: Record<string, unknown>): string {
  return fingerprintArguments(args);
}
