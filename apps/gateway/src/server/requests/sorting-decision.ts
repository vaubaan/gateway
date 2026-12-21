/**
 * The answers to "grant this action" and "sort this resource" (spec §3.4): a user of the
 * account gives the label the right, with the limit, period and ask they set, or puts the
 * resource in a label of its type with an exact rule; or refuses. A yes is that user's own edit
 * of the account's sorting (`SortingRequests`: checked, written and audited as a save on the
 * rules page), written inside the transaction that decides the request, so the first answer
 * settles it and a second finds it answered with nothing written. A refusal changes nothing.
 * Either way the agent's call runs only when it is sent again.
 */
import type { Subject } from '../authority';
import { budgetMissionOf, deriveMissionState } from '../budget';
import { toIso } from '../store/clock';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { RequestRecord } from '../store/types';
import type { RightGate } from '../../lib/labels/rights';
import type { PreparedSortingWrite, SortingRefusal } from '../accounts/sorting-service';
import type { SortingRequestProblem } from '../accounts/sorting-requests';
import { APPROVAL_RESOLUTIONS, type ApprovalProblem, type ApprovalResolution } from './approval';
import { notOpen } from './expiry';
import type { RequestReads } from './request-reads';
import type { DecideResult, RequestServiceDeps } from './request-shapes';

/** A yes to "grant this action": the right as the user set it. */
export interface GrantDecision {
  readonly resolution: ApprovalResolution;
  readonly right?: {
    readonly quota: number;
    readonly periodSeconds: number;
    readonly gate: RightGate;
  };
}

/** A yes to "sort this resource": the label the user picked. */
export interface SortDecision {
  readonly resolution: ApprovalResolution;
  readonly labelId?: string;
}

type Parsed<T> =
  | { readonly ok: true; readonly decision: T }
  | { readonly ok: false; readonly problem: ApprovalProblem };

const invalid = (message: string): { ok: false; problem: ApprovalProblem } => ({
  ok: false,
  problem: { code: 'invalid-decision', message },
});

/** The body as an object of fields, its resolution read; the fields a yes takes, `fields`. */
function fieldsOf(
  raw: unknown,
  fields: readonly string[],
): Parsed<{ resolution: ApprovalResolution; input: Record<string, unknown> }> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return invalid('The decision is an object with a "resolution".');
  }
  const input = raw as Record<string, unknown>;
  const resolution = APPROVAL_RESOLUTIONS.find((r) => r === input.resolution);
  if (resolution === undefined) {
    return invalid(`"resolution" is one of: ${APPROVAL_RESOLUTIONS.join(', ')}.`);
  }
  const allowed = new Set(['resolution', ...(resolution === 'grant' ? fields : [])]);
  const extra = Object.keys(input).filter((key) => !allowed.has(key));
  if (extra.length > 0) {
    return invalid(`Unexpected field(s) for ${resolution}: ${extra.join(', ')}.`);
  }
  return { ok: true, decision: { resolution, input } };
}

/** A whole number sent as a number (JSON) or as its digits (a form). */
function wholeOf(value: unknown): number {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN;
}

/** `{ resolution, quota, period_seconds, gate }`, the last three for a yes only. */
export function parseGrantDecision(raw: unknown): Parsed<GrantDecision> {
  const parsed = fieldsOf(raw, ['quota', 'period_seconds', 'gate']);
  if (!parsed.ok) return parsed;
  const { resolution, input } = parsed.decision;
  if (resolution === 'refuse') return { ok: true, decision: { resolution } };
  const gate = input.gate === 'auto' || input.gate === 'approval' ? input.gate : null;
  if (gate === null) {
    return {
      ok: false,
      problem: { code: 'invalid-right', message: 'The ask is “runs freely” or “asks first”.' },
    };
  }
  return {
    ok: true,
    decision: {
      resolution,
      right: { quota: wholeOf(input.quota), periodSeconds: wholeOf(input.period_seconds), gate },
    },
  };
}

/** `{ resolution, label_id }`, the label for a yes only. */
export function parseSortDecision(raw: unknown): Parsed<SortDecision> {
  const parsed = fieldsOf(raw, ['label_id']);
  if (!parsed.ok) return parsed;
  const { resolution, input } = parsed.decision;
  if (resolution === 'refuse') return { ok: true, decision: { resolution } };
  if (typeof input.label_id !== 'string' || input.label_id === '') {
    return { ok: false, problem: { code: 'invalid-label', message: 'Pick a label.' } };
  }
  return { ok: true, decision: { resolution, labelId: input.label_id } };
}

/** What each sort's yes writes, prepared for the user who answers. */
type Prepare = (
  deps: RequestServiceDeps,
  user: Subject,
  request: RequestRecord,
) => Promise<
  { ok: true; value: PreparedSortingWrite } | { ok: false; problem: ApprovalProblem } | null
>;

/** Reads a refusal of the accounts' side as the request page's problem. */
export function problemOf(
  refusal: SortingRefusal | SortingRequestProblem,
  goneCode: ApprovalProblem['code'],
  invalidCode: ApprovalProblem['code'],
): ApprovalProblem | null {
  switch (refusal.reason) {
    case 'not-found':
      return null;
    case 'gone':
      return { code: goneCode, message: refusal.message };
    case 'invalid':
      return { code: invalidCode, message: refusal.message };
    case 'stale':
      return { code: 'sorting-changed', message: SORTING_CHANGED };
    case 'held':
    case 'already-open':
      return { code: 'edit-refused', message: refusal.message };
  }
}

const SORTING_CHANGED =
  "Another user changed this account's labels while you answered: open the request and answer again.";

export async function decideGrantAction(
  deps: RequestServiceDeps,
  reads: RequestReads,
  user: Subject,
  requestId: string,
  raw: unknown,
  tellAnswered: (request: RequestRecord) => void,
): Promise<DecideResult> {
  const parsed = parseGrantDecision(raw);
  if (!parsed.ok) return { ok: false, reason: 'invalid', problem: parsed.problem };
  const { right } = parsed.decision;
  return decideSorting(
    deps,
    reads,
    user,
    requestId,
    'grant-action',
    parsed.decision.resolution,
    tellAnswered,
    async (_deps, who, request) => {
      if (
        !deps.sortingRequests ||
        request.labelId === null ||
        request.accountId === null ||
        request.riskId === null ||
        !right
      ) {
        return null;
      }
      const prepared = await deps.sortingRequests.prepareGrant(
        { user: who },
        request.accountId,
        request.labelId,
        request.riskId,
        right,
      );
      if (prepared.ok) return prepared;
      const problem = problemOf(prepared, 'label-gone', 'invalid-right');
      return problem ? { ok: false, problem } : null;
    },
    right ? { quota: right.quota, period_seconds: right.periodSeconds, gate: right.gate } : {},
  );
}

export async function decideSortResource(
  deps: RequestServiceDeps,
  reads: RequestReads,
  user: Subject,
  requestId: string,
  raw: unknown,
  tellAnswered: (request: RequestRecord) => void,
): Promise<DecideResult> {
  const parsed = parseSortDecision(raw);
  if (!parsed.ok) return { ok: false, reason: 'invalid', problem: parsed.problem };
  const { labelId } = parsed.decision;
  return decideSorting(
    deps,
    reads,
    user,
    requestId,
    'sort-resource',
    parsed.decision.resolution,
    tellAnswered,
    async (_deps, who, request) => {
      if (
        !deps.sortingRequests ||
        request.resourceId === null ||
        request.accountId === null ||
        !labelId
      ) {
        return null;
      }
      const prepared = await deps.sortingRequests.prepareSort(
        { user: who },
        request.accountId,
        request.resourceId,
        labelId,
      );
      if (prepared.ok) return prepared;
      const problem = problemOf(prepared, 'resource-gone', 'invalid-label');
      return problem ? { ok: false, problem } : null;
    },
    labelId ? { label_id: labelId } : {},
  );
}

/**
 * The shared answer: the yes prepared for the user (nothing written yet), then one transaction
 * deciding the request and writing the edit, then the edit's own audit and holds, the request's
 * audit entry and the bells.
 */
async function decideSorting(
  deps: RequestServiceDeps,
  reads: RequestReads,
  user: Subject,
  requestId: string,
  sort: 'grant-action' | 'sort-resource',
  resolution: ApprovalResolution,
  tellAnswered: (request: RequestRecord) => void,
  prepare: Prepare,
  answer: Record<string, unknown>,
): Promise<DecideResult> {
  const owned = await reads.answerable(user, requestId);
  if (!owned) return { ok: false, reason: 'forbidden' };
  const { mission, request: asked } = owned;
  const now = deps.clock.now();
  let prepared: PreparedSortingWrite | null = null;
  if (resolution === 'grant') {
    if (deriveMissionState(budgetMissionOf(mission), [], now).kind === 'revoked') {
      return {
        ok: false,
        reason: 'invalid',
        problem: {
          code: 'mission-closed',
          message: 'The mission is revoked: only a refusal can be recorded on it.',
        },
      };
    }
    const ready = await prepare(deps, user, asked);
    if (ready === null) return { ok: false, reason: 'unsupported-sort', sort };
    if (!ready.ok) return { ok: false, reason: 'invalid', problem: ready.problem };
    prepared = ready.value;
  }

  let after: AccountSorting | null = null;
  let result;
  try {
    result = await deps.store.requests.decideSorting(requestId, sort, user.id, (ctx) => {
      if (prepared) {
        after = prepared.run();
        return { state: 'granted' as const, decision: { resolution: 'grant', ...answer } };
      }
      ctx.recordEvent({
        kind: 'request',
        riskId: ctx.request.riskId,
        actorUserId: user.id,
        details: { request_id: ctx.request.id, request_sort: sort, state: 'refused' },
      });
      return { state: 'refused' as const, decision: { resolution: 'refuse' } };
    });
  } catch (err) {
    const refusal = deps.sortingRequests?.refusalOf(err);
    if (!refusal) throw err;
    const problem = problemOf(
      refusal,
      'label-gone',
      sort === 'grant-action' ? 'invalid-right' : 'invalid-label',
    );
    return problem ? { ok: false, reason: 'invalid', problem } : { ok: false, reason: 'forbidden' };
  }
  if (result.status === 'not-open') return notOpen(deps, result);
  if (prepared && after) await prepared.finish(after);
  const { request, outcome } = result;
  await deps.store.auditWriter.write({
    kind: 'admin',
    ts: toIso(now),
    user_id: user.id,
    act:
      outcome.state === 'refused'
        ? 'request-refused'
        : sort === 'grant-action'
          ? 'action-request-granted'
          : 'sort-request-granted',
    object: { type: 'request', id: request.id },
    before: null,
    after: {
      mission_id: mission.id,
      account_id: request.accountId,
      label_id: sort === 'grant-action' ? request.labelId : (answer.label_id ?? null),
      ...(sort === 'grant-action'
        ? { risk_id: request.riskId }
        : { resource_id: request.resourceId }),
      ...outcome.decision,
    },
  });
  tellAnswered(request);
  return { ok: true, request: reads.summaryOf(request, mission, now) };
}
