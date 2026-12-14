/**
 * Who reads the arguments of an approval request (spec §3.5 "the arguments in clear",
 * §3.6 "a request reaches only the validators of the account it touches", §6): the
 * validators of its account — every owner by default, here Ada and Carol through the
 * group that owns it — and nobody else: not an operator, not another user, not an owner
 * the others narrowed out (who reads who answered, and nothing more), not the bootstrap
 * operator, not the executor holding the mission token. Over the real composition root
 * and its HTTP handlers.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SESSION_COOKIE } from '../../../src/server/auth';
import { seedAccount } from '../../support/missions/testing';
import { ADDRESSED_TO_VALIDATORS, type ApprovalView } from '../../../src/server/requests';
import type { AccountRecord, MissionRecord, UserRecord } from '../../../src/server/store/types';
import {
  ARGUMENT_MARKER,
  DAY_SECONDS,
  MERGE,
  openAuditRig,
  READ,
  seedCall,
  type OperatorRig,
} from '../audit/support';
import { PUBLIC_URL, sessionHeaders } from '../missions/support';
import { onlyLabel } from '../../support/store/labels';

const TOOL = 'github__merge_pull_request';
const MISSION_NAME = 'Ship the team repository';
const ARGS = { pull_number: 12, commit_title: ARGUMENT_MARKER };
const FORM = 'application/x-www-form-urlencoded';

describe('the arguments of an approval request are for the validators of its account only', () => {
  let rig: OperatorRig;
  let carol: UserRecord;
  let mission: MissionRecord;
  let accountRecord: AccountRecord;
  let token: string;
  let requestId: string;

  beforeEach(async () => {
    rig = await openAuditRig();
    const { root, seeded } = rig;
    // An account owned by a group: Ada and Carol both own it.
    carol = await root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|carol',
      email: 'carol@example.com',
    });
    const team = await root.store.groups.getOrCreate('platform', 'local', null);
    await root.store.groups.setMembers(team.id, [seeded.ada.id, carol.id]);
    const account = await seedAccount(root.store, {
      service: 'github',
      owner: { kind: 'group', id: team.id },
      displayName: 'team-org',
      resources: [{ ref: 'team/app', displayName: 'team/app' }],
    });
    accountRecord = account.account;
    const issued = await root.missions.service.issue(seeded.ada, {
      name: MISSION_NAME,
      // One label of the account, catching every repository, with the rights.
      accounts: [
        {
          account_id: account.account.id,
          labels: [
            onlyLabel(root.store, account.account.id, {
              [READ]: {
                quota: 5,
                rateLimit: 50,
                rateWindowSeconds: 60,
                periodSeconds: DAY_SECONDS,
              },
              [MERGE]: {
                gate: 'approval',
                quota: 2,
                rateLimit: 50,
                rateWindowSeconds: 60,
                periodSeconds: DAY_SECONDS,
              },
            }),
          ],
        },
      ],
      expires_at: null,
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    mission = issued.mission;
    token = issued.token.secret;
    requestId = await gatedCall();
  });
  afterEach(async () => {
    await rig.root.close();
  });

  /** A call on the gated risk, as the door records it; the id of the request it drops. */
  async function gatedCall(args: Record<string, unknown> = ARGS): Promise<string> {
    const seededCall = await seedCall(rig, mission, { tool: TOOL, risks: [MERGE], args });
    const { result } = seededCall;
    if (result.outcome !== 'refused' || !result.request_id) {
      throw new Error('expected an approval request');
    }
    return result.request_id;
  }

  const url = (id = requestId) => `${PUBLIC_URL}/r/${id}`;
  const get = (target: string, headers: Headers): Request =>
    new Request(target, { method: 'GET', headers });

  function decideRequest(headers: Headers, body: unknown, id = requestId): Request {
    const form = headers.get('content-type') === FORM;
    return new Request(`${PUBLIC_URL}/api/requests/${id}/decide`, {
      method: 'POST',
      headers,
      body: form
        ? new URLSearchParams(body as Record<string, string>).toString()
        : JSON.stringify(body),
    });
  }

  async function creatorView(id = requestId): Promise<ApprovalView> {
    const result = await rig.root.requests.service.view(rig.seeded.ada, id);
    if (result.outcome !== 'ok' || result.view.kind !== 'approval') {
      throw new Error('expected the creator to read the approval request');
    }
    return result.view;
  }

  /** What must never reach anyone but the creator. */
  const SECRETS = [ARGUMENT_MARKER, TOOL, MISSION_NAME, MERGE, 'ada@example.com'];

  async function stillSealed(): Promise<void> {
    expect(await rig.root.store.requests.getById(requestId)).toMatchObject({
      state: 'open',
      hasArguments: true,
    });
    expect(await rig.root.store.approvals.listActive(mission.id)).toEqual([]);
  }

  it('the creator reads the tool, the arguments in clear, and the budget of the risk', async () => {
    const view = await creatorView();
    expect(view.call).toMatchObject({
      tool: TOOL,
      arguments: ARGS,
      arguments_erased: false,
      // The audit rig records calls with no slice.
      slices: [],
      risks: [{ risk_id: MERGE, quota: 2, consumed: 0, remaining: 2, gate: 'approval' }],
    });
    // The catalog's label of the risk, from the plugin the image ships.
    expect(view.request.risk_label).not.toBe(MERGE);
    expect(view.request.risk_label.length).toBeGreaterThan(0);

    // The forwarded URL lets the creator through to the inbox entry.
    const opened = await rig.root.requests.handlers.open(
      get(url(), await sessionHeaders(rig.root, rig.seeded.ada)),
      requestId,
    );
    expect(opened.status).toBe(303);
    expect(opened.headers.get('location')).toBe(`/waiting/${requestId}`);
  });

  it('a co-owner through the owner group reads it and answers it: the request is not the creator’s', async () => {
    const view = await rig.root.requests.service.view(carol, requestId);
    if (view.outcome !== 'ok' || view.view.kind !== 'approval') throw new Error('expected a view');
    expect(view.view.call.arguments).toEqual(ARGS);
    expect((await rig.root.requests.service.inbox(carol)).map((r) => r.id)).toEqual([requestId]);
    const response = await rig.root.requests.handlers.decide(
      decideRequest(await sessionHeaders(rig.root, carol), { resolution: 'grant' }),
      requestId,
    );
    expect(response.status).toBe(200);
    expect(await rig.root.store.requests.getById(requestId)).toMatchObject({
      state: 'granted',
      decidedByUserId: carol.id,
    });
    expect(await rig.root.requests.service.inbox(rig.seeded.ada)).toEqual([]);
  });

  it('an owner narrowed out of the validators reads one sentence, then who answered, and decides nothing', async () => {
    const named = await rig.root.authority.validators.setValidators(rig.seeded.ada, accountRecord, [
      carol.id,
    ]);
    expect(named.ok).toBe(true);
    // Ada created the mission and still owns the account: neither makes her a validator.
    expect(await rig.root.requests.service.view(rig.seeded.ada, requestId)).toEqual({
      outcome: 'forbidden',
      answered_by: null,
    });
    expect(await rig.root.requests.service.inbox(rig.seeded.ada)).toEqual([]);
    const refused = await rig.root.requests.handlers.decide(
      decideRequest(await sessionHeaders(rig.root, rig.seeded.ada), { resolution: 'grant' }),
      requestId,
    );
    expect(refused.status).toBe(403);
    await stillSealed();

    await rig.root.requests.service.decide(carol, requestId, { resolution: 'refuse' });
    expect(await rig.root.requests.service.view(rig.seeded.ada, requestId)).toEqual({
      outcome: 'forbidden',
      answered_by: 'carol@example.com',
    });
    // Someone who owns nothing of the account never reads who answered.
    expect(await rig.root.requests.service.view(rig.seeded.bob, requestId)).toEqual({
      outcome: 'forbidden',
      answered_by: null,
    });
  });

  describe.each([
    ['an operator', () => rig.operator],
    ['another user', () => rig.seeded.bob],
  ] as const)('%s', (_who, userOf) => {
    it('gets no view from the service', async () => {
      expect(await rig.root.requests.service.view(userOf(), requestId)).toEqual({
        outcome: 'forbidden',
        answered_by: null,
      });
      expect(await rig.root.requests.service.inbox(userOf())).toEqual([]);
      expect(await rig.root.requests.service.openCount(userOf())).toBe(0);
    });

    it('gets one sentence at the forwarded URL, and nothing about the request', async () => {
      const response = await rig.root.requests.handlers.open(
        get(url(), await sessionHeaders(rig.root, userOf())),
        requestId,
      );
      expect(response.status).toBe(403);
      const page = await response.text();
      expect(page).toContain(ADDRESSED_TO_VALIDATORS);
      for (const secret of SECRETS) expect(page).not.toContain(secret);
    });

    it('has an empty inbox over HTTP', async () => {
      const response = await rig.root.requests.handlers.inbox(
        get(`${PUBLIC_URL}/api/requests`, await sessionHeaders(rig.root, userOf())),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ requests: [] });
    });

    it.each(['grant', 'open-gate', 'refuse'] as const)('cannot record "%s"', async (resolution) => {
      const response = await rig.root.requests.handlers.decide(
        decideRequest(await sessionHeaders(rig.root, userOf()), { resolution }),
        requestId,
      );
      expect(response.status).toBe(403);
      const body = await response.text();
      expect(JSON.parse(body)).toEqual({ error: 'forbidden', message: ADDRESSED_TO_VALIDATORS });
      for (const secret of SECRETS) expect(body).not.toContain(secret);
      await stillSealed();
    });

    it('reads nothing of it on the mission’s pages either', async () => {
      expect(await rig.root.missions.service.get(userOf(), mission.id)).toBeNull();
      expect(await rig.root.audit.missionLogs.get(userOf(), mission.id)).toBeNull();
    });
  });

  it('the bootstrap operator is nobody’s validator: 403 on the three routes', async () => {
    const session = await rig.root.auth.sessions.create({ kind: 'bootstrap' });
    const headers = new Headers({
      cookie: `${SESSION_COOKIE}=${session.id}`,
      origin: PUBLIC_URL,
      'content-type': 'application/json',
    });
    const opened = await rig.root.requests.handlers.open(get(url(), headers), requestId);
    expect(opened.status).toBe(403);
    const page = await opened.text();
    expect(page).toContain(ADDRESSED_TO_VALIDATORS);
    for (const secret of SECRETS) expect(page).not.toContain(secret);

    const inbox = await rig.root.requests.handlers.inbox(
      get(`${PUBLIC_URL}/api/requests`, headers),
    );
    expect(inbox.status).toBe(403);
    expect(await inbox.text()).not.toContain(ARGUMENT_MARKER);

    const decided = await rig.root.requests.handlers.decide(
      decideRequest(headers, { resolution: 'grant' }),
      requestId,
    );
    expect(decided.status).toBe(403);
    await stillSealed();
  });

  it('the executor cannot approve its own action: a mission token is refused by kind', async () => {
    for (const headers of [
      new Headers({ authorization: `Bearer ${token}`, 'content-type': 'application/json' }),
      // Even next to the creator's own session cookie.
      await sessionHeaders(rig.root, rig.seeded.ada, { authorization: `Bearer ${token}` }),
    ]) {
      const decided = await rig.root.requests.handlers.decide(
        decideRequest(headers, { resolution: 'grant' }),
        requestId,
      );
      expect(decided.status).toBe(403);
      expect(await decided.json()).toMatchObject({
        error: 'wrong-credential-kind',
        presented: 'mission-token',
        expected: 'human-session',
      });
      const opened = await rig.root.requests.handlers.open(get(url(), headers), requestId);
      expect(opened.status).toBe(403);
      expect(await opened.text()).not.toContain(ARGUMENT_MARKER);
    }
    await stillSealed();
  });

  describe('the creator decides over HTTP', () => {
    it('JSON: the answer is the summary — the tool, never the arguments', async () => {
      const headers = await sessionHeaders(rig.root, rig.seeded.ada);
      const inbox = await rig.root.requests.handlers.inbox(
        get(`${PUBLIC_URL}/api/requests`, headers),
      );
      const listed = await inbox.text();
      expect(JSON.parse(listed)).toMatchObject({
        requests: [{ id: requestId, kind: 'approval', tool: TOOL, risk_id: MERGE }],
      });
      expect(listed).not.toContain(ARGUMENT_MARKER);

      const decided = await rig.root.requests.handlers.decide(
        decideRequest(headers, { resolution: 'grant' }),
        requestId,
      );
      expect(decided.status).toBe(200);
      const body = await decided.text();
      expect(JSON.parse(body)).toMatchObject({
        request: { id: requestId, state: 'granted', tool: TOOL, decision: { resolution: 'grant' } },
      });
      expect(body).not.toContain(ARGUMENT_MARKER);

      // Decided: the creator's own view no longer holds them either.
      expect((await creatorView()).call).toMatchObject({ arguments: null, arguments_erased: true });
      expect(await rig.root.store.approvals.listActive(mission.id)).toMatchObject([
        { requestId, riskId: MERGE, tool: TOOL },
      ]);
    });

    it('the page’s form: 303 back to the request, with the outcome in the query', async () => {
      const headers = await sessionHeaders(rig.root, rig.seeded.ada, { 'content-type': FORM });
      const decided = await rig.root.requests.handlers.decide(
        decideRequest(headers, { resolution: 'grant' }),
        requestId,
      );
      expect(decided.status).toBe(303);
      expect(decided.headers.get('location')).toBe(`/waiting/${requestId}?decided=1`);
      const view = await creatorView();
      expect(view.request.state).toBe('granted');
      expect(await rig.root.store.approvals.listActive(mission.id)).toMatchObject([
        { requestId, riskId: MERGE, tool: TOOL },
      ]);
    });

    it('a decision the rules refuse comes back as ?problem=<code>; an unknown one as invalid-decision', async () => {
      const headers = await sessionHeaders(rig.root, rig.seeded.ada, { 'content-type': FORM });
      await rig.root.missions.service.revoke(rig.seeded.ada, mission.id);
      const refusedByRules = await rig.root.requests.handlers.decide(
        decideRequest(headers, { resolution: 'grant' }),
        requestId,
      );
      expect(refusedByRules.headers.get('location')).toBe(
        `/waiting/${requestId}?problem=mission-closed`,
      );
      // An unknown answer, or the gate opening an approver no longer has.
      for (const resolution of ['reset-period', 'open-gate']) {
        const unknown = await rig.root.requests.handlers.decide(
          decideRequest(headers, { resolution }),
          requestId,
        );
        expect(unknown.headers.get('location')).toBe(
          `/waiting/${requestId}?problem=invalid-decision`,
        );
      }
      const json = await rig.root.requests.handlers.decide(
        decideRequest(await sessionHeaders(rig.root, rig.seeded.ada), {
          resolution: 'grant',
          widen: true,
        }),
        requestId,
      );
      expect(json.status).toBe(422);
      expect(await json.json()).toMatchObject({ error: 'invalid-decision' });
      await stillSealed();
    });
  });

  it('after the decision, an operator searching the whole audit finds the act and no argument', async () => {
    await rig.root.requests.service.decide(rig.seeded.ada, requestId, { resolution: 'grant' });
    const everything = await rig.root.store.audit.list();
    expect(everything.some((e) => e.kind === 'admin' && e.act === 'approval-granted')).toBe(true);
    expect(JSON.stringify(everything)).not.toContain(ARGUMENT_MARKER);
    const missionLog = await rig.root.store.missionLogs.getByMission(mission.id);
    expect(
      JSON.stringify(await rig.root.store.missionLogs.listEvents(missionLog?.id ?? '')),
    ).not.toContain(ARGUMENT_MARKER);
  });
});
