/**
 * `RequestService` — what happens to a request after the refusal dropped it
 * (spec §2.3 Request, §3.4, §3.5, §4.2 "Request inbox", §6 "requests are
 * granted only in a human session", §7.6, §7.7).
 *
 * The budget's `MissionLogService.recordCall` inserts the row — a `claim`, or an
 * `approval` request with the call's arguments sealed — inside the refusal
 * transaction and puts `<public_url>/r/<id>` in the refusal; this service
 * owns the rest: the inbox, the creator's view, the decision and its events,
 * the expiry sweep.
 *
 * Access rule, the same everywhere: a request is addressed to the creator of
 * its mission. Any other identity — another user, an owner of the same
 * account, an operator — gets `forbidden`, and so does an unknown id, so
 * the answer says nothing about what exists. The arguments of an approval
 * request are opened in one place, `view()`, after that check and only while
 * the request is open: the creator is the only reader they ever have.
 *
 * One decide entry point per request kind: `decideClaim` and
 * `decideApproval`; `decide()` dispatches on the kind of the request.
 */

import { budgetMissionOf, deriveMissionState } from '../budget';
import type { Subject } from '../authority';
import { revivesEndedMission } from '../limits';
import { toIso } from '../store/clock';
import { InvariantError, NotFoundError } from '../store/errors';
import type { RequestRecord } from '../store/types';
import { type ApprovalDecision, parseApprovalDecision } from './approval';
import { parseClaimDecision, type ClaimDecision } from './claim';
import { applyApproval, ApprovalProblemError } from './apply-approval';
import { auditExpired, notOpen } from './expiry';
import {
  type RequestServiceDeps,
  type RequestSummary,
  type WaitingItem,
  type ViewResult,
  type DecideResult,
} from './request-shapes';
import {
  claimPeriodOf,
  decidedMissionOf,
  requestLines,
  situationOf,
  approvalSituationOf,
} from './request-lines';
import { ClaimProblemError, applyClaim } from './apply-claim';
import { RequestReads } from './request-reads';
import {
  applyPermission,
  parsePermissionDecision,
  PermissionProblemError,
} from './permission-decision';

const MS_PER_SECOND = 1000;

export class RequestService {
  private readonly reads: RequestReads;

  constructor(private readonly deps: RequestServiceDeps) {
    this.reads = new RequestReads(deps);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Reads: request-reads.ts
  // ───────────────────────────────────────────────────────────────────────────

  /** Open requests awaiting this user as creator, oldest first (spec §4.2). */
  inbox(user: Subject): Promise<RequestSummary[]> {
    return this.reads.inbox(user);
  }

  /** How many requests await this user (the inbox count). */
  openCount(user: Subject): Promise<number> {
    return this.reads.openCount(user);
  }

  /** The open requests with the budget of the permissions each is about. */
  waiting(user: Subject): Promise<WaitingItem[]> {
    return this.reads.waiting(user);
  }

  /** The requests answered or expired since `since`, most recent first. */
  answered(user: Subject, since: Date): Promise<RequestSummary[]> {
    return this.reads.answered(user, since);
  }

  /** The creator's view of one request. */
  view(user: Subject, requestId: string): Promise<ViewResult> {
    return this.reads.view(user, requestId);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Decisions — one entry point per kind
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Decides a request from an untrusted body (JSON or form fields),
   * dispatching on the request's kind.
   */
  async decide(user: Subject, requestId: string, raw: unknown): Promise<DecideResult> {
    const owned = await this.reads.answerable(user, requestId);
    if (!owned) return { ok: false, reason: 'forbidden' };
    switch (owned.request.kind) {
      case 'permission': {
        const parsed = parsePermissionDecision(raw);
        if (!parsed.ok) return { ok: false, reason: 'invalid', problem: parsed.problem };
        const { mission } = owned;
        const now = this.deps.clock.now();
        const expiresAt = toIso(
          new Date(now.getTime() + this.deps.approvalValiditySeconds * MS_PER_SECOND),
        );
        let result;
        try {
          result = await this.deps.store.requests.decidePermission(requestId, user.id, (ctx) =>
            applyPermission(ctx, {
              resolution: parsed.resolution,
              user,
              expiresAt,
              missionState: deriveMissionState(decidedMissionOf(mission, ctx.mission), [], now)
                .kind,
            }),
          );
        } catch (err) {
          if (err instanceof PermissionProblemError) {
            return { ok: false, reason: 'invalid', problem: err.problem };
          }
          throw err;
        }
        if (result.status === 'not-open') return notOpen(this.deps, result);
        const { outcome, request } = result;
        // The tool and the fingerprint, never the arguments (spec §3.5, §6).
        await this.deps.store.auditWriter.write({
          kind: 'admin',
          ts: toIso(now),
          user_id: user.id,
          act: outcome.act,
          object: { type: 'request', id: requestId },
          before: null,
          after: {
            mission_id: mission.id,
            risk_ids: request.riskIds,
            tool: request.tool,
            fingerprint: request.fingerprint,
            ...outcome.after,
          },
        });
        this.tellAnswered(request);
        return { ok: true, request: this.reads.summaryOf(request, mission, now) };
      }
      case 'claim': {
        const parsed = parseClaimDecision(raw);
        if (!parsed.ok) return { ok: false, reason: 'invalid', problem: parsed.problem };
        return this.decideClaim(user, requestId, parsed.decision);
      }
      case 'approval': {
        const parsed = parseApprovalDecision(raw);
        if (!parsed.ok) return { ok: false, reason: 'invalid', problem: parsed.problem };
        return this.decideApproval(user, requestId, parsed.decision);
      }
    }
  }

  /**
   * The creator's answer to an approval request (spec §3.5). One transaction of
   * the store holds the state change, the erasure of the sealed arguments and
   * the effect: an approval bound to the call (`grant`), or nothing (`refuse`). The executor
   * replays its call; the budget decides it again, quota and rate included.
   */
  async decideApproval(
    user: Subject,
    requestId: string,
    decision: ApprovalDecision,
  ): Promise<DecideResult> {
    const owned = await this.reads.answerable(user, requestId);
    if (!owned) return { ok: false, reason: 'forbidden' };
    const { mission } = owned;
    if (owned.request.kind !== 'approval') {
      return { ok: false, reason: 'unsupported-kind', kind: owned.request.kind };
    }
    const now = this.deps.clock.now();
    const validitySeconds = this.deps.approvalValiditySeconds;

    let result;
    try {
      result = await this.deps.store.requests.decideApproval(requestId, user.id, (ctx) => {
        // The mission's status and expiry are read inside the transaction: the check and
        // the write see the same rows.
        const budget = decidedMissionOf(mission, ctx.mission);
        const { tool } = ctx.request;
        if (!tool) throw new InvariantError(`approval request ${ctx.request.id} has no tool`);
        return applyApproval(ctx, {
          decision,
          user,
          expiresAt: toIso(new Date(now.getTime() + validitySeconds * MS_PER_SECOND)),
          situation: approvalSituationOf(
            budget,
            deriveMissionState(budget, [], now).kind,
            { ...ctx.request, tool },
            validitySeconds,
            requestLines(budget, ctx.request),
          ),
        });
      });
    } catch (err) {
      if (err instanceof ApprovalProblemError) {
        return { ok: false, reason: 'invalid', problem: err.problem };
      }
      if (err instanceof NotFoundError) return { ok: false, reason: 'forbidden' };
      throw err;
    }
    if (result.status === 'not-open') return notOpen(this.deps, result);

    const { outcome, request } = result;
    await this.deps.store.auditWriter.write({
      kind: 'admin',
      ts: toIso(now),
      user_id: user.id,
      act: outcome.act,
      object: { type: 'request', id: request.id },
      before: outcome.before,
      // The tool and the fingerprint, never the arguments (spec §3.5, §6).
      after: {
        mission_id: mission.id,
        risk_id: request.riskId,
        risk_ids: request.riskIds,
        tool: request.tool,
        fingerprint: request.fingerprint,
        ...outcome.after,
      },
    });
    this.tellAnswered(request);
    this.deps.logger.info('approval request decided', {
      request_id: request.id,
      mission_id: mission.id,
      risk_id: request.riskId,
      tool: request.tool,
      resolution: decision.resolution,
      user_id: user.id,
    });
    return { ok: true, request: this.reads.summaryOf(request, mission, now) };
  }

  /**
   * The creator's answer to a claim. The state change, the effect on the
   * counters or on the expiry, and the mission log event are one transaction of
   * the store; the token does not change and the executor replays its call.
   */
  async decideClaim(
    user: Subject,
    requestId: string,
    decision: ClaimDecision,
  ): Promise<DecideResult> {
    const owned = await this.reads.answerable(user, requestId);
    if (!owned) return { ok: false, reason: 'forbidden' };
    const { mission } = owned;
    if (owned.request.kind !== 'claim') {
      return { ok: false, reason: 'unsupported-kind', kind: owned.request.kind };
    }
    const now = this.deps.clock.now();
    // A claim is about one right: its own period, counted from the mission's anchor.
    const period = claimPeriodOf(budgetMissionOf(mission), owned.request, now);
    if (
      decision.resolution === 'extend-expiry' &&
      revivesEndedMission(mission, decision.expires_at, now)
    ) {
      const reached = await this.deps.ceilings?.refusal('active-missions');
      if (reached) {
        return {
          ok: false,
          reason: 'invalid',
          problem: { code: 'limit-reached', message: reached.message },
        };
      }
    }

    let result;
    try {
      result = await this.deps.store.requests.decideClaim(requestId, user.id, (ctx) => {
        // The mission's status and expiry and the counters are read inside the
        // transaction: the check and the write see the same rows and numbers. Two
        // `extend-expiry` decisions cannot each be checked against the old expiry.
        const budget = decidedMissionOf(mission, ctx.mission);
        return applyClaim(ctx, {
          decision,
          user,
          period,
          situation: situationOf(
            budget,
            deriveMissionState(budget, [], now).kind,
            period,
            ctx.request,
            ctx.counters(period.start),
            now,
          ),
        });
      });
    } catch (err) {
      if (err instanceof ClaimProblemError) {
        return { ok: false, reason: 'invalid', problem: err.problem };
      }
      if (err instanceof NotFoundError) return { ok: false, reason: 'forbidden' };
      throw err;
    }
    if (result.status === 'not-open') return notOpen(this.deps, result);

    const { outcome, request } = result;
    await this.deps.store.auditWriter.write({
      kind: 'admin',
      ts: toIso(now),
      user_id: user.id,
      act: outcome.act,
      object: { type: 'request', id: request.id },
      before: outcome.before,
      after: { mission_id: mission.id, risk_id: request.riskId, ...outcome.after },
    });
    this.tellAnswered(request);
    this.deps.logger.info('claim decided', {
      request_id: request.id,
      mission_id: mission.id,
      risk_id: request.riskId,
      resolution: decision.resolution,
      user_id: user.id,
    });
    return { ok: true, request: this.reads.summaryOf(request, mission, now) };
  }

  /**
   * Flips every open request past its expiry to `expired` (spec §2.3
   * "unanswered after a configured delay"). A claim that expires changes
   * nothing else: the risk stays exhausted until the next period (§3.4).
   * Each one leaves a `request-expired` line in the audit (`expiry.ts`).
   */
  async sweep(): Promise<number> {
    const expired = await this.deps.store.requests.sweepExpired();
    await auditExpired(this.deps, expired);
    if (expired.length > 0) {
      this.deps.logger.info('requests expired', {
        count: expired.length,
        request_ids: expired.map((request) => request.id),
      });
    }
    return expired.length;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Internals
  // ───────────────────────────────────────────────────────────────────────────

  /** After a decision committed: the creator's generic addresses hear how it ended. */
  private tellAnswered(request: RequestRecord): void {
    if (request.state !== 'granted' && request.state !== 'refused') return;
    this.deps.notifications?.requestAnswered({
      requestId: request.id,
      missionId: request.missionId,
      request: request.kind,
      state: request.state,
    });
  }
}
