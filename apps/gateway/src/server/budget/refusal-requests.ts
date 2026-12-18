/**
 * What a refused call leaves behind (spec §3.4, §3.5): the request it drops into the
 * creator's inbox — a claim on the spent line, or one approval request covering every gated
 * risk of the call — or the one already open for the same ask, and the refusal the executor
 * is told, with that request's URL. Runs inside `MissionLogService.recordCall`'s
 * transaction; a `rate-limited` refusal asks nothing of the creator.
 */
import { refuse, type Refusal, type UsualAnswerView } from '@vaubaan/gateway-core';
import type { Iso8601 } from '@vaubaan/shared';
import { InvariantError } from '../store/errors.ts';
import type { DecideContext, NewEvent, RequestRecord } from '../store/index.ts';
import type { RequestLine } from '../store/types.ts';
import type { RaisedRequest } from '../store/repositories/request-raise.ts';
import type { PreparedArguments } from '../store/repositories/requests.ts';
import type { RefuseAcrossSets } from './decide.ts';
import { holdingLabelOf, type BudgetMission } from './mapping.ts';
import type { MissionLogServiceDeps, RecordCallInput } from './mission-log-service.ts';
import { requireRequest } from './mission-log-lines.ts';

/** The request a refusal points to, and whether this call opened it. */
export interface AskedRequest {
  readonly record: RequestRecord;
  readonly opened: boolean;
}

/** The request a refusal points to: the one already open for the same ask, or a
 *  new one. `rate-limited` asks nothing of the creator. */
export function requestForRefusal(
  ctx: DecideContext,
  input: Pick<RecordCallInput, 'tool'>,
  decision: RefuseAcrossSets,
  fingerprint: string,
  prepared: PreparedArguments | null,
  /** When a request opened now expires (`requests.expiry`). */
  expiresAt: Iso8601,
): AskedRequest | null {
  if (decision.code === 'rate-limited') return null;
  if (decision.code === 'budget-exhausted') {
    // A claim is about one line: the risk in the set whose budget is spent.
    const line: RequestLine = {
      holdingId: decision.holding_id,
      riskId: decision.risk_id,
    };
    const claim = raised(
      ctx.raiseRequest({
        sort: 'reset-counter',
        riskId: decision.risk_id,
        lines: [line],
        expiresAt,
      }),
    );
    if (claim.opened) {
      ctx.recordEvent({
        kind: 'request',
        riskId: decision.risk_id,
        holdingId: decision.holding_id,
        details: {
          request_id: claim.record.id,
          request_sort: 'reset-counter',
          tool: input.tool,
          fingerprint,
        },
      } satisfies NewEvent);
    }
    return claim;
  }

  // One request covers the call: every gated risk it touches, not only the first.
  const gatedRisks = decision.details.gated_risks;
  const [firstRisk] = gatedRisks;
  if (firstRisk === undefined) {
    throw new InvariantError('an approval-required refusal names the gated risks of the call');
  }
  // Every gated line of every set the call was judged against (risk model §4.7).
  const lines: RequestLine[] = decision.gated_lines.map((line) => ({
    holdingId: line.holding_id,
    riskId: line.risk_id,
  }));
  const request = raised(
    ctx.raiseRequest({
      sort: 'approve-call',
      riskId: firstRisk,
      riskIds: gatedRisks,
      lines,
      tool: input.tool,
      fingerprint,
      prepared,
      expiresAt,
    }),
  );
  if (request.opened) {
    ctx.recordEvent({
      kind: 'request',
      riskId: firstRisk,
      holdingId: lines[0]?.holdingId ?? null,
      details: {
        request_id: request.record.id,
        request_sort: 'approve-call',
        tool: input.tool,
        fingerprint,
        risk_ids: gatedRisks,
      },
    } satisfies NewEvent);
  }
  return request;
}

/** A reset or an approval is never capped (spec §3.3 bis): the cap bounds the other sorts. */
function raised(result: RaisedRequest): AskedRequest {
  if (result.status === 'capped') {
    throw new InvariantError('a reset or an approval is raised whatever the daily cap');
  }
  return { record: result.record, opened: result.opened };
}

/** What the executor is told of a refused call, with the URL of the request it dropped. */
export function refusalOf(
  deps: Pick<MissionLogServiceDeps, 'requestUrl' | 'approvalValiditySeconds'>,
  mission: BudgetMission,
  decision: RefuseAcrossSets,
  request: RequestRecord | null,
  usualAnswer: UsualAnswerView | null = null,
): Refusal {
  const label = holdingLabelOf(mission.holdings, decision.holding_id);
  const where = label === null ? {} : { holding: label };
  switch (decision.code) {
    case 'budget-exhausted':
      return refuse.budgetExhausted({
        risk_id: decision.risk_id,
        quota: decision.details.quota,
        consumed: decision.details.consumed,
        period_end: decision.details.period_end,
        claim_url: deps.requestUrl(requireRequest(request, decision.code).id),
        ...where,
      });
    case 'rate-limited':
      return refuse.rateLimited({
        risk_id: decision.risk_id,
        limit: decision.details.limit,
        retry_after_seconds: decision.details.retry_after_seconds,
        ...where,
      });
    case 'approval-required': {
      const approvalRequest = requireRequest(request, decision.code);
      return refuse.approvalRequired({
        // What the request covers, which is what the creator will be asked about.
        risk_id: approvalRequest.riskId ?? decision.risk_id,
        risk_ids: approvalRequest.riskIds,
        fingerprint: decision.details.fingerprint,
        approval_url: deps.requestUrl(approvalRequest.id),
        expires_at: approvalRequest.expiresAt,
        approval_valid_seconds: deps.approvalValiditySeconds,
        ...(usualAnswer ? { usual_answer: usualAnswer } : {}),
      });
    }
  }
}
