/**
 * The answer to a request for one more label (spec §3.3 bis): a user of the label's
 * account adds it to the mission, or refuses. A yes is judged as that user's own edit
 * adding that label would be (`judgeLabelGrant`: the edit path's `judgeEdit`, under the
 * user's authority: a user adds only labels of accounts they are a user of), no more and
 * no less, and only from a user who reaches the mission (a user of each of its accounts:
 * `cannot-reach-mission` otherwise; any user of the label's account may still refuse). A yes
 * to a label of an account the mission does not hold brings that account too. It is written by
 * the edit's own writer, with a version that user authored
 * (`permission-request`) and an audit entry. A refusal changes nothing in the mission. Either way the agent's call runs only when it is sent again.
 * A yes to a label the mission already holds (an edit put it back meanwhile) writes nothing and
 * closes the request as moot (`refused`, resolution `moot`, spec §3.2): not the answerer's refusal.
 */
import type { Subject } from '../authority';
import { budgetMissionOf, deriveMissionState } from '../budget';
import { toIso } from '../store/clock';
import type { MissionRecord, RequestRecord } from '../store/types';
import { checkApprovalDecision, parseApprovalDecision } from './approval';
import { ApprovalProblemError } from './apply-approval';
import { notOpen } from './expiry';
import type { RequestReads } from './request-reads';
import type { DecideResult, RequestServiceDeps } from './request-shapes';

export async function decideLabelRequest(
  deps: RequestServiceDeps,
  reads: RequestReads,
  user: Subject,
  requestId: string,
  raw: unknown,
  tellAnswered: (request: RequestRecord) => void,
): Promise<DecideResult> {
  const owned = await reads.answerable(user, requestId);
  if (!owned) return { ok: false, reason: 'forbidden' };
  const parsed = parseApprovalDecision(raw);
  if (!parsed.ok) return { ok: false, reason: 'invalid', problem: parsed.problem };
  const { decision } = parsed;
  const { mission, request: asked } = owned;
  const now = deps.clock.now();
  const problem = checkApprovalDecision(
    {
      mission_state: deriveMissionState(budgetMissionOf(mission), [], now).kind,
      risks: [],
      tool: asked.tool ?? '',
      approval_valid_seconds: deps.approvalValiditySeconds,
      request_expires_at: asked.expiresAt,
    },
    decision,
  );
  if (problem) return { ok: false, reason: 'invalid', problem };
  if (!deps.labelGrants || asked.labelId === null || asked.accountId === null) {
    return { ok: false, reason: 'unsupported-sort', sort: asked.sort };
  }

  const { labelGrants } = deps;
  const { accountId, labelId } = asked;
  const holds = (current: MissionRecord): boolean =>
    current.accounts.some((c) => c.accountId === accountId && c.labelIds.includes(labelId));
  // A yes to a label the mission already holds: moot (spec §3.2). Nothing to judge or write;
  // the request closes `refused`, resolution `moot`, re-read in the transaction below.
  const moot = decision.resolution === 'grant' && holds(mission);
  if (decision.resolution === 'grant' && !moot && !(await reads.reachesMission(user, mission))) {
    return {
      ok: false,
      reason: 'invalid',
      problem: {
        code: 'cannot-reach-mission',
        message:
          'Only a user of every account of the mission may add a label to it; you may refuse.',
      },
    };
  }
  const grant =
    decision.resolution === 'grant' && !moot
      ? await labelGrants.judgeLabelGrant(user, mission.id, accountId, labelId)
      : null;
  if (grant && !grant.ok) {
    return { ok: false, reason: 'invalid', problem: { code: grant.code, message: grant.message } };
  }

  let result;
  try {
    result = await deps.store.requests.decideLabel(requestId, 'add-label', user.id, (ctx) => {
      const { request } = ctx;
      if (decision.resolution === 'grant' && holds(ctx.missionNow())) {
        // Moot: the label is there (already, or added meanwhile). No grant, nothing written.
        ctx.recordEvent({
          kind: 'request',
          riskId: null,
          actorUserId: user.id,
          details: {
            request_id: request.id,
            request_sort: 'add-label',
            state: 'refused',
            reason: 'moot',
          },
        });
        return { state: 'refused' as const, decision: { resolution: 'moot' } };
      }
      if (moot) {
        // Held when the yes was read, dropped since: the yes was never judged.
        throw new ApprovalProblemError({
          code: 'edit-refused',
          message: 'The mission changed while you answered: open the request and answer again.',
        });
      }
      const state = grant ? ('granted' as const) : ('refused' as const);
      if (grant) {
        if (!grant.unchanged(ctx.missionNow())) {
          throw new ApprovalProblemError({
            code: 'edit-refused',
            message: 'The mission changed while you answered: open the request and answer again.',
          });
        }
        ctx.writeAccounts(grant.accounts);
      }
      ctx.recordEvent({
        kind: 'request',
        riskId: null,
        actorUserId: user.id,
        details: { request_id: request.id, request_sort: 'add-label', state },
      });
      return { state, decision: { resolution: grant ? 'grant' : 'refuse' } };
    });
  } catch (err) {
    if (err instanceof ApprovalProblemError) {
      return { ok: false, reason: 'invalid', problem: err.problem };
    }
    throw err;
  }
  if (result.status === 'not-open') {
    // A yes finding the request already closed as moot (an edit, or a yes just before): the
    // same outcome again, nothing written.
    if (decision.resolution === 'grant' && result.request.decision?.resolution === 'moot') {
      return { ok: true, request: reads.summaryOf(result.request, mission, now) };
    }
    return notOpen(deps, result);
  }
  const { request, outcome } = result;
  await deps.store.auditWriter.write({
    kind: 'admin',
    ts: toIso(now),
    user_id: user.id,
    act: outcome.state === 'granted' ? 'label-request-granted' : 'request-refused',
    object: { type: 'request', id: request.id },
    before: null,
    after: {
      mission_id: mission.id,
      account_id: request.accountId,
      label_id: request.labelId,
      ...outcome.decision,
    },
  });
  tellAnswered(request);
  return { ok: true, request: reads.summaryOf(request, mission, now) };
}
