/**
 * The answer to "reach this resource" (spec §3.4; ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it). The yes is read anew on the
 * answerer's own accounts (`RequestReads.reachFindingOf`), never taken from the page:
 * - in a label the mission does not hold: that label is added, judged as that user's own edit
 *   adding it (`judgeLabelGrant`), and only from a user who reaches the mission;
 * - in Unsorted: it is sorted into the label the user picks with an exact rule, as a save of the
 *   rules page (`SortingRequests.prepareSort`);
 * - reached by the mission already: nothing is written, the request is granted;
 * - on several of the user's accounts the mission does not hold: the yes names the one the user
 *   picked (`account_id`), which must be one of them, and touches that account alone;
 * - not found on the user's accounts, or a resource of this instance: only a refusal.
 * A refusal changes nothing. The first answer settles it; either way the agent's call runs only
 * when it is sent again.
 */
import type { Subject } from '../authority';
import { budgetMissionOf, deriveMissionState } from '../budget';
import { toIso } from '../store/clock';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { MissionRecord, RequestRecord } from '../store/types';
import type { PreparedSortingWrite } from '../accounts/sorting-service';
import { APPROVAL_RESOLUTIONS, type ApprovalProblem, type ApprovalResolution } from './approval';
import { ApprovalProblemError } from './apply-approval';
import { notOpen } from './expiry';
import { problemOf } from './sorting-decision';
import type { RequestReads } from './request-reads';
import type { DecideResult, ReachFinding, ReachFound, RequestServiceDeps } from './request-shapes';

const CHANGED: ApprovalProblem = {
  code: 'edit-refused',
  message: 'The mission changed while you answered: open the request and answer again.',
};

/**
 * The body: a resolution; for a yes on a resource in Unsorted, the label picked; for a yes on a
 * resource several of the user's accounts list, the account picked.
 */
function parseReachDecision(raw: unknown):
  | {
      ok: true;
      resolution: ApprovalResolution;
      labelId: string | null;
      accountId: string | null;
    }
  | { ok: false; problem: ApprovalProblem } {
  const input = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : null;
  const fields = (input ?? {}) as Record<string, unknown>;
  const resolution = APPROVAL_RESOLUTIONS.find((r) => r === fields.resolution);
  if (input === null || resolution === undefined) {
    return {
      ok: false,
      problem: {
        code: 'invalid-decision',
        message: `The decision is an object whose "resolution" is one of: ${APPROVAL_RESOLUTIONS.join(', ')}.`,
      },
    };
  }
  const labelId = typeof fields.label_id === 'string' && fields.label_id ? fields.label_id : null;
  const accountId =
    typeof fields.account_id === 'string' && fields.account_id ? fields.account_id : null;
  return { ok: true, resolution, labelId, accountId };
}

const invalid = (problem: ApprovalProblem): DecideResult => ({
  ok: false,
  reason: 'invalid',
  problem,
});

export async function decideReachRequest(
  deps: RequestServiceDeps,
  reads: RequestReads,
  user: Subject,
  requestId: string,
  raw: unknown,
  tellAnswered: (request: RequestRecord) => void,
): Promise<DecideResult> {
  const owned = await reads.answerable(user, requestId);
  if (!owned) return { ok: false, reason: 'forbidden' };
  const parsed = parseReachDecision(raw);
  if (!parsed.ok) return invalid(parsed.problem);
  const { mission } = owned;
  const now = deps.clock.now();
  if (parsed.resolution === 'refuse') {
    return decided(deps, reads, user, mission, requestId, tellAnswered, null, {});
  }
  if (deriveMissionState(budgetMissionOf(mission), [], now).kind === 'revoked') {
    return invalid({
      code: 'mission-closed',
      message: 'The mission is revoked: only a refusal can be recorded on it.',
    });
  }
  const { finding: read } = await reads.reachFindingOf(user, owned.request, mission);
  const finding = picked(read, parsed.accountId);
  if (finding === null) {
    return invalid({
      code: 'invalid-account',
      message: 'Pick one of the accounts that list this resource.',
    });
  }
  switch (finding.kind) {
    case 'not-found':
    case 'instance':
      return invalid({
        code: 'nothing-to-grant',
        message:
          finding.kind === 'instance'
            ? 'A resource of this instance: it cannot be granted; you may refuse.'
            : 'Not found on your accounts: there is nothing to grant; you may refuse.',
      });
    case 'reached':
      return decided(deps, reads, user, mission, requestId, tellAnswered, finding, {
        account_id: finding.account.id,
        resource_id: finding.facts.resource.id,
      });
    case 'unsorted':
      return sortInto(deps, reads, user, mission, requestId, tellAnswered, finding, parsed.labelId);
    case 'label':
      return addLabel(deps, reads, user, mission, requestId, tellAnswered, finding);
  }
}

type Found = ReachFound;

/**
 * The finding a yes applies to: the candidate the user picked among several, which must be one
 * of them (`null` otherwise), or the one finding, which a stale pick of another account changes
 * into `null` too: the page is read anew, never trusted.
 */
function picked(
  finding: ReachFinding,
  accountId: string | null,
): Exclude<ReachFinding, { kind: 'choose' }> | null {
  if (finding.kind === 'choose') {
    return finding.candidates.find((c) => c.account.id === accountId) ?? null;
  }
  if (accountId !== null && 'account' in finding && finding.account.id !== accountId) return null;
  return finding;
}

/** A yes on a resource in Unsorted: sorted into the label the user picked. */
async function sortInto(
  deps: RequestServiceDeps,
  reads: RequestReads,
  user: Subject,
  mission: MissionRecord,
  requestId: string,
  tellAnswered: (request: RequestRecord) => void,
  finding: Found,
  labelId: string | null,
): Promise<DecideResult> {
  if (!deps.sortingRequests)
    return { ok: false, reason: 'unsupported-sort', sort: 'reach-resource' };
  if (labelId === null) {
    return invalid({
      code: 'invalid-label',
      message: 'Pick one of the account’s labels of this resource’s type.',
    });
  }
  const prepared = await deps.sortingRequests.prepareSort(
    { user },
    finding.account.id,
    finding.facts.resource.id,
    labelId,
  );
  if (!prepared.ok) {
    const problem = problemOf(prepared, 'resource-gone', 'invalid-label');
    return problem ? invalid(problem) : { ok: false, reason: 'forbidden' };
  }
  return decided(
    deps,
    reads,
    user,
    mission,
    requestId,
    tellAnswered,
    finding,
    {
      account_id: finding.account.id,
      resource_id: finding.facts.resource.id,
      label_id: labelId,
    },
    prepared.value,
  );
}

/** A yes on a resource in a label the mission does not hold: that label is added. */
async function addLabel(
  deps: RequestServiceDeps,
  reads: RequestReads,
  user: Subject,
  mission: MissionRecord,
  requestId: string,
  tellAnswered: (request: RequestRecord) => void,
  finding: Found,
): Promise<DecideResult> {
  const label = finding.facts.placed;
  if (!deps.labelGrants || label === null) {
    return { ok: false, reason: 'unsupported-sort', sort: 'reach-resource' };
  }
  if (!(await reads.reachesMission(user, mission))) {
    return invalid({
      code: 'cannot-reach-mission',
      message: 'Only a user of every account of the mission may add a label to it; you may refuse.',
    });
  }
  const accountId = finding.account.id;
  const grant = await deps.labelGrants.judgeLabelGrant(user, mission.id, accountId, label.id);
  if (!grant.ok) return invalid({ code: grant.code, message: grant.message });
  const answer = {
    account_id: accountId,
    resource_id: finding.facts.resource.id,
    label_id: label.id,
  };
  let result;
  try {
    result = await deps.store.requests.decideLabel(requestId, 'reach-resource', user.id, (ctx) => {
      if (!grant.unchanged(ctx.missionNow())) throw new ApprovalProblemError(CHANGED);
      ctx.writeAccounts(grant.accounts);
      ctx.recordEvent(eventOf(user, ctx.request, 'granted'));
      return { state: 'granted' as const, decision: { resolution: 'grant', ...answer } };
    });
  } catch (err) {
    if (err instanceof ApprovalProblemError) return invalid(err.problem);
    throw err;
  }
  return closed(deps, reads, user, mission, result, tellAnswered);
}

/**
 * A refusal (no finding), or a yes that sorts the resource (`prepared`) or writes nothing (the
 * mission reaches it already), in the sorting transaction of the store.
 */
async function decided(
  deps: RequestServiceDeps,
  reads: RequestReads,
  user: Subject,
  mission: MissionRecord,
  requestId: string,
  tellAnswered: (request: RequestRecord) => void,
  finding: Found | null,
  answer: Record<string, string>,
  prepared: PreparedSortingWrite | null = null,
): Promise<DecideResult> {
  let after: AccountSorting | null = null;
  let result;
  try {
    result = await deps.store.requests.decideSorting(
      requestId,
      'reach-resource',
      user.id,
      (ctx) => {
        const state = finding ? ('granted' as const) : ('refused' as const);
        if (prepared) after = prepared.run();
        ctx.recordEvent(eventOf(user, ctx.request, state));
        return {
          state,
          decision: { resolution: finding ? 'grant' : 'refuse', ...answer },
        };
      },
    );
  } catch (err) {
    const refusal = deps.sortingRequests?.refusalOf(err);
    if (!refusal) throw err;
    const problem = problemOf(refusal, 'label-gone', 'invalid-label');
    return problem ? invalid(problem) : { ok: false, reason: 'forbidden' };
  }
  if (result.status === 'decided' && prepared && after) await prepared.finish(after);
  return closed(deps, reads, user, mission, result, tellAnswered);
}

function eventOf(user: Subject, request: RequestRecord, state: 'granted' | 'refused') {
  return {
    kind: 'request' as const,
    riskId: null,
    actorUserId: user.id,
    details: { request_id: request.id, request_sort: 'reach-resource', state },
  };
}

/** After the transaction: the request's audit entry and the bells. */
async function closed(
  deps: RequestServiceDeps,
  reads: RequestReads,
  user: Subject,
  mission: MissionRecord,
  result: Awaited<ReturnType<RequestServiceDeps['store']['requests']['decideSorting']>>,
  tellAnswered: (request: RequestRecord) => void,
): Promise<DecideResult> {
  if (result.status === 'not-open') return notOpen(deps, result);
  const { request, outcome } = result;
  const now = deps.clock.now();
  await deps.store.auditWriter.write({
    kind: 'admin',
    ts: toIso(now),
    user_id: user.id,
    act: outcome.state === 'granted' ? 'reach-request-granted' : 'request-refused',
    object: { type: 'request', id: request.id },
    before: null,
    after: { mission_id: mission.id, ...outcome.decision },
  });
  tellAnswered(request);
  return { ok: true, request: reads.summaryOf(request, mission, now) };
}
