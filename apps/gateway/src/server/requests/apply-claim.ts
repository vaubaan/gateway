/**
 * The creator's answer to a claim, applied inside the store's transaction (spec §3.4): the
 * check, the effect on the counter or on the expiry, and the mission log event.
 * Synchronous, as the transaction is. `RequestService.decideClaim` runs it and writes the
 * audit after the commit.
 */
import type { AdminAct } from '@vaubaan/gateway-core';
import type { RiskId } from '@vaubaan/shared';

import type { CurrentPeriod } from '../budget';
import type { Subject } from '../authority';
import { InvariantError } from '../store/errors';
import type { ClaimDecisionContext, ClaimDecisionOutcome } from '../store/repositories/requests';
import {
  checkClaimDecision,
  type ClaimDecision,
  type ClaimProblem,
  type ClaimSituation,
} from './claim';

/** Thrown inside the decision transaction to roll it back with a reason. */
export class ClaimProblemError extends Error {
  constructor(readonly problem: ClaimProblem) {
    super(problem.message);
    this.name = 'ClaimProblemError';
  }
}

export interface AppliedClaim extends ClaimDecisionOutcome {
  readonly act: AdminAct;
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown>;
}

export interface ApplyInput {
  readonly decision: ClaimDecision;
  readonly user: Subject;
  readonly period: CurrentPeriod;
  readonly situation: ClaimSituation;
}

/** Runs inside the store's transaction: check, effect, event. Synchronous. */
export function applyClaim(ctx: ClaimDecisionContext, input: ApplyInput): AppliedClaim {
  const { decision, user, period, situation } = input;
  const problem = checkClaimDecision(situation, decision);
  if (problem) throw new ClaimProblemError(problem);
  const riskId = ctx.request.riskId;
  // A claim is about one line (risk model §4.7): its risk in the set whose budget was spent.
  const line = ctx.request.lines.find((l) => l.riskId === riskId);
  if (!line) throw new InvariantError(`claim ${ctx.request.id} names no holding`);
  const holdingId = line.holdingId;
  const base = { request_id: ctx.request.id };
  const span = { period_start: period.start, period_end: period.end };

  switch (decision.resolution) {
    case 'reset-period': {
      // The claimed risk, and no other: a claim on one risk reopens nothing else.
      const given = ctx.resetCounter(period.start, line);
      const credits: Record<RiskId, number> = given > 0 ? { [riskId]: given } : {};
      ctx.recordEvent({
        kind: 'reset',
        riskId,
        holdingId,
        actorUserId: user.id,
        details: { ...base, ...span, credits },
      });
      return {
        state: 'granted',
        decision: { resolution: decision.resolution, ...span, credits },
        act: 'period-reset',
        before: { consumed: credits },
        after: { resolution: decision.resolution, ...span },
      };
    }
    case 'extend-quota': {
      if (!ctx.creditCounter(period.start, line, decision.amount)) {
        throw new ClaimProblemError({
          code: 'invalid-amount',
          message: `Fewer than ${decision.amount} actions were consumed on '${riskId}' in the current period.`,
        });
      }
      const credits = { [riskId]: decision.amount };
      ctx.recordEvent({
        kind: 'extension',
        riskId,
        holdingId,
        actorUserId: user.id,
        details: { ...base, dimension: 'quota', amount: decision.amount, ...span, credits },
      });
      return {
        state: 'granted',
        decision: { resolution: decision.resolution, amount: decision.amount, ...span },
        act: 'budget-extended',
        before: { consumed: situation.consumed },
        after: {
          resolution: decision.resolution,
          amount: decision.amount,
          consumed: situation.consumed - decision.amount,
          ...span,
        },
      };
    }
    case 'extend-expiry': {
      ctx.setMissionExpiry(decision.expires_at);
      const change = { expires_at_before: situation.expires_at, expires_at: decision.expires_at };
      ctx.recordEvent({
        kind: 'extension',
        riskId,
        actorUserId: user.id,
        details: { ...base, dimension: 'expiry', ...change },
      });
      return {
        state: 'granted',
        decision: { resolution: decision.resolution, ...change },
        act: 'expiry-extended',
        before: { expires_at: situation.expires_at },
        after: { resolution: decision.resolution, expires_at: decision.expires_at },
      };
    }
    case 'refuse': {
      ctx.recordEvent({
        kind: 'request',
        riskId,
        actorUserId: user.id,
        details: { ...base, request_kind: ctx.request.kind, state: 'refused' },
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
