/**
 * The answer to a request for one more account (spec §3.3 bis). A validator of one of the
 * accounts the request reaches now (`account-asks.ts`) says yes on that account with a label
 * of it they pick, or no. A yes is judged as the creator's own edit adding that account with
 * that label would be (`judgeLabelGrant`: `judgeEdit` under the creator's authority), and
 * written by the edit's own writer with a version the validator authored and an audit entry.
 * "No label" is not a label, and the instance's own resources are in none: neither can be
 * picked. Nor can the built-in "open": the creator's edit refuses it, so the yes does, with no
 * check of its own. A no changes nothing in the mission.
 */
import type { Subject } from '../authority';
import { toIso } from '../store/clock';
import type { RequestRecord } from '../store/types';
import { budgetMissionOf, deriveMissionState } from '../budget';
import { accountsAskedOf } from './account-asks';
import { checkApprovalDecision } from './approval';
import { ApprovalProblemError } from './apply-approval';
import { notOpen } from './expiry';
import type { RequestReads } from './request-reads';
import type { DecideResult, RequestServiceDeps } from './request-shapes';

export type AccountDecision =
  | { readonly resolution: 'grant'; readonly account_id: string; readonly label_id: string }
  | { readonly resolution: 'refuse' };

const invalid = (message: string): DecideResult => ({
  ok: false,
  reason: 'invalid',
  problem: { code: 'invalid-decision', message },
});

/** `{ resolution: 'refuse' }`, or `{ resolution: 'grant', account_id, label_id }`. */
export function parseAccountDecision(
  raw: unknown,
): { ok: true; decision: AccountDecision } | { ok: false; message: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, message: 'The decision is an object with a "resolution".' };
  }
  const input = raw as Record<string, unknown>;
  if (input.resolution === 'refuse') {
    const extra = Object.keys(input).filter((key) => key !== 'resolution');
    if (extra.length > 0) {
      return { ok: false, message: `Unexpected field(s) for refuse: ${extra.join(', ')}.` };
    }
    return { ok: true, decision: { resolution: 'refuse' } };
  }
  if (input.resolution !== 'grant') {
    return { ok: false, message: '"resolution" is one of: grant, refuse.' };
  }
  const extra = Object.keys(input).filter(
    (key) => !['resolution', 'account_id', 'label_id'].includes(key),
  );
  if (extra.length > 0) {
    return { ok: false, message: `Unexpected field(s) for grant: ${extra.join(', ')}.` };
  }
  const { account_id: accountId, label_id: labelId } = input;
  if (typeof accountId !== 'string' || accountId === '') {
    return { ok: false, message: 'A yes names the account it adds ("account_id").' };
  }
  if (typeof labelId !== 'string' || labelId === '') {
    return { ok: false, message: 'A yes names the label it adds the account with ("label_id").' };
  }
  return { ok: true, decision: { resolution: 'grant', account_id: accountId, label_id: labelId } };
}

export async function decideAccountRequest(
  deps: RequestServiceDeps,
  reads: RequestReads,
  user: Subject,
  requestId: string,
  raw: unknown,
  tellAnswered: (request: RequestRecord) => void,
): Promise<DecideResult> {
  const owned = await reads.answerable(user, requestId);
  if (!owned) return { ok: false, reason: 'forbidden' };
  const parsed = parseAccountDecision(raw);
  if (!parsed.ok) return invalid(parsed.message);
  const { decision } = parsed;
  const { mission, request: asked } = owned;
  const now = deps.clock.now();
  if (!deps.labelGrants) return { ok: false, reason: 'unsupported-kind', kind: asked.kind };

  let grant = null;
  if (decision.resolution === 'grant') {
    // A mission revoked, orphaned or expired since the ask takes no account: refused as a yes
    // to a label request is (`checkApprovalDecision`), before anything is judged or written.
    const ended = checkApprovalDecision(
      {
        mission_state: deriveMissionState(budgetMissionOf(mission), [], now).kind,
        risks: [],
        tool: asked.tool ?? '',
        approval_valid_seconds: deps.approvalValiditySeconds,
        request_expires_at: asked.expiresAt,
      },
      { resolution: 'grant' },
    );
    if (ended) return { ok: false, reason: 'invalid', problem: ended };
    // Only an account the request reaches now, and that this validator answers for.
    const answerable = await accountsAskedOf(deps, user, asked);
    if (!answerable.some((a) => a.id === decision.account_id)) {
      return invalid('That account is not one this request reaches and you answer for.');
    }
    const label = deps.store.accountSorting
      .sortingOf(decision.account_id)
      .labels.find((l) => l.id === decision.label_id);
    if (!label) {
      return invalid('Pick one of the account’s labels: the mission is given that label.');
    }
    grant = await deps.labelGrants.judgeLabelGrant(mission.id, decision.account_id, label.id);
    if (!grant.ok) {
      return {
        ok: false,
        reason: 'invalid',
        problem: { code: grant.code, message: grant.message },
      };
    }
  }

  let result;
  try {
    result = await deps.store.requests.decideAccount(requestId, user.id, (ctx) => {
      const state = grant?.ok ? ('granted' as const) : ('refused' as const);
      if (grant?.ok) {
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
        details: { request_id: ctx.request.id, request_kind: 'account', state },
      });
      return { state, decision: { ...decision } };
    });
  } catch (err) {
    if (err instanceof ApprovalProblemError) {
      return { ok: false, reason: 'invalid', problem: err.problem };
    }
    throw err;
  }
  if (result.status === 'not-open') return notOpen(deps, result);
  const { request, outcome } = result;
  await deps.store.auditWriter.write({
    kind: 'admin',
    ts: toIso(now),
    user_id: user.id,
    act: outcome.state === 'granted' ? 'account-request-granted' : 'request-refused',
    object: { type: 'request', id: request.id },
    before: null,
    after: { mission_id: mission.id, service: request.service, ...outcome.decision },
  });
  tellAnswered(request);
  return { ok: true, request: reads.summaryOf(request, mission, now) };
}
