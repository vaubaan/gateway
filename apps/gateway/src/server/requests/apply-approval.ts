/**
 * The creator's answer to an approval request, applied inside the store's transaction
 * (spec §3.5): the check, the effect (an approval bound to the call, the gates opened for the
 * period, or nothing) and the mission log event. Synchronous, as the transaction is.
 * `RequestService.decideApproval` runs it and writes the audit after the commit.
 */
import type { AdminAct } from '@vaubaan/gateway-core';
import type { Iso8601 } from '@vaubaan/shared';

import type { Subject } from '../authority';
import type { CurrentPeriod } from '../budget';
import { InvariantError } from '../store/errors';
import type {
  ApprovalDecisionContext,
  RequestDecisionOutcome,
} from '../store/repositories/requests';
import {
  type ApprovalDecision,
  type ApprovalProblem,
  type ApprovalSituation,
  checkApprovalDecision,
  closedGateLines,
  closedGates,
} from './approval';

/** The same, for an approval request: nothing is written, the arguments stay sealed. */
export class ApprovalProblemError extends Error {
  constructor(readonly problem: ApprovalProblem) {
    super(problem.message);
    this.name = 'ApprovalProblemError';
  }
}

export interface AppliedApproval extends RequestDecisionOutcome {
  readonly act: AdminAct;
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown>;
}

export interface ApplyApprovalInput {
  readonly decision: ApprovalDecision;
  readonly user: Subject;
  readonly period: CurrentPeriod;
  /** When the approval of a grant stops being usable. */
  readonly expiresAt: Iso8601;
  readonly situation: ApprovalSituation;
}

/** Runs inside the store's transaction: check, effect, event. Synchronous. */
export function applyApproval(
  ctx: ApprovalDecisionContext,
  input: ApplyApprovalInput,
): AppliedApproval {
  const { decision, user, period, situation } = input;
  const problem = checkApprovalDecision(situation, decision);
  if (problem) throw new ApprovalProblemError(problem);
  const { request } = ctx;
  const { riskId, tool, fingerprint } = request;
  if (!tool || !fingerprint) {
    throw new InvariantError(`approval request ${request.id} has no tool or fingerprint`);
  }

  switch (decision.resolution) {
    case 'grant': {
      // One approval for the call: it covers every gated risk the request lists.
      const approval = ctx.createApproval(input.expiresAt);
      const granted = {
        approval_id: approval.id,
        approval_expires_at: approval.expiresAt,
        risk_ids: approval.riskIds,
      };
      ctx.recordEvent({
        kind: 'approval',
        riskId,
        actorUserId: user.id,
        details: {
          request_id: request.id,
          approval_id: approval.id,
          tool,
          fingerprint,
          expires_at: approval.expiresAt,
          risk_ids: approval.riskIds,
        },
      });
      return {
        state: 'granted',
        decision: { resolution: decision.resolution, ...granted },
        act: 'approval-granted',
        before: null,
        after: { resolution: decision.resolution, ...granted },
      };
    }
    case 'open-gate': {
      // `checkApprovalDecision` refused a mission whose period never ends.
      if (period.end === null) throw new InvariantError('a gate is opened until a period end');
      const span = { period_start: period.start, period_end: period.end };
      // Every gate of the request that is still closed, one event per line: an opening
      // is read per line (`openedGatesOf`), and `checkApprovalDecision` found one at least.
      const lines = closedGateLines(situation);
      const opened = closedGates(situation);
      for (const line of lines) {
        const recorded = ctx.recordEvent({
          kind: 'gate-opened',
          riskId: line.risk_id,
          holdingId: line.holding_id,
          actorUserId: user.id,
          details: { request_id: request.id, ...span },
        });
        // The event is the opening: without a mission log to carry it nothing was opened.
        if (!recorded) throw new InvariantError(`request ${request.id} has no mission log`);
      }
      if (opened.length === 0) throw new InvariantError(`request ${request.id} opens no gate`);
      return {
        state: 'granted',
        decision: { resolution: decision.resolution, ...span, opened_risk_ids: opened },
        act: 'gate-opened',
        before: { gate: 'approval' },
        after: { resolution: decision.resolution, gate: 'auto', ...span, opened_risk_ids: opened },
      };
    }
    case 'refuse': {
      ctx.recordEvent({
        kind: 'request',
        riskId,
        actorUserId: user.id,
        details: { request_id: request.id, request_kind: request.kind, state: 'refused' },
      });
      return {
        state: 'refused',
        decision: { resolution: decision.resolution },
        act: 'request-refused',
        before: null,
        after: { resolution: decision.resolution },
      };
    }
  }
}
