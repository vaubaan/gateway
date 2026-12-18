/**
 * MissionLogService — the store-backed executor of the pure budget decision.
 *
 * Spec §3.3 (the mission log is born on the first call; the mission log is the source of
 * truth for the budget), §3.4 / §3.5 (the refusal drops a request into the creator's
 * inbox and carries its URL), §6 ("the budget decision and the decrement are a single
 * operation"). Plan §3.5. ADR atomic-budget-accounting.
 *
 * `recordCall` runs, inside one `BEGIN IMMEDIATE` transaction of the store
 * (`MissionLogsRepo.decideAndDecrement`): mission log get-or-create, counter read for the
 * current period, approval lookup for the gated risks, the pure `decide()`, then — on
 * allow — approval consumption, the rate-window push and the counter increments; on
 * refusal, the request drop or the reuse of the one already open (`refusal-requests.ts`).
 * The event of the call is written in the same transaction. Nothing here touches the audit: the pipeline writes the audit entry
 * from the decision this service returns.
 *
 * An approval and an approval request are bound to the call: the mission, the tool and
 * the canonical fingerprint of the arguments (`ApprovedCall`), and they list the gated
 * risks of that call they cover. The same arguments on another tool are another call.
 * A call that touches several gated risks drops ONE request listing them all, and the
 * approval its grant produces lets the identical replay through (spec §3.5).
 *
 * The limits that decide are the ones stored when the transaction runs, not the ones of
 * the mission the caller loaded: `DecideContext.limits` reads the policy rows of the
 * touched risks inside the transaction, so a limit the creator lowers is in force for
 * the very next decision, whatever was loaded before it (`livePolicy`). The same
 * read refreshes gates and rejects permissions removed since admission.
 *
 * The credit an allowed call consumes is never refunded: if the upstream call then
 * fails, the audit keeps `decision: allowed` with `upstream_error` and the counter keeps
 * its increment (spec §3.2 counts allowed calls; see the ADR).
 */

import { refuse, type Refusal, type UsualAnswerView } from '@vaubaan/gateway-core';
import {
  lineKeyOf,
  policyLineKey,
  type MissionPolicy,
  type PolicyLineKey,
  type RiskId,
  type TokenAttribution,
} from '@vaubaan/shared';
import { InvariantError } from '../store/errors.ts';
import type {
  DecideContext,
  DecisionOutcome,
  NewEvent,
  RequestRecord,
  RequestsRepo,
  MissionLogsRepo,
} from '../store/index.ts';
import type { NotificationEvents } from '../notifications/events.ts';
import type { PreparedArguments } from '../store/repositories/requests.ts';
import { holderKeyOf } from '../store/repositories/approvals.ts';
import { rateWindowKey, type SlidingWindows } from '../rate-limit/index.ts';
import {
  combineSetDecisions,
  decide,
  distinctRisks,
  type AllowAcrossSets,
  type BudgetOutcomeAcrossSets,
  type RateProbe,
  type RefuseAcrossSets,
} from './decide.ts';
import { fingerprintArguments } from './fingerprint.ts';
import type { BudgetMission } from './mapping.ts';
import type { MissionState } from './mission-state.ts';
import { readMissionUsage, type MissionUsage } from './mission-usage.ts';
import { currentPeriod, linePeriods, type CurrentPeriod } from './period.ts';
import { requestForRefusal, refusalOf } from './refusal-requests.ts';
import {
  livePolicy,
  setsOf,
  linesOf,
  risksOfSet,
  startsOf,
  periodsOfSet,
  countersOfSet,
  leastOfLines,
  leastRemaining,
  addSeconds,
  callDetails,
} from './mission-log-lines.ts';

const MS_PER_SECOND = 1000;

export interface RecordCallInput {
  readonly mission: BudgetMission;
  readonly tool: string;
  /** Call arguments: fingerprinted here, sealed for an approval request when needed. */
  readonly args: unknown;
  readonly risks_touched: readonly RiskId[];
  /**
   * The holdings the risk stage judged the call against (risk model §4.7): every
   * touched risk is checked and charged in each. Absent (a caller outside the
   * pipeline): every set whose policy names a touched risk. Empty: a broken risk stage,
   * refused.
   */
  readonly holding_ids?: readonly string[];
  /**
   * The touched risks the risk stage judged in each of those holdings: each is gated and
   * charged on its own (risk model §4.7). Absent: every touched risk in each.
   */
  readonly holding_risks?: Readonly<Record<string, readonly RiskId[]>>;
  /** Free-form attribution; recorded on the event, no effect on the decision. */
  readonly agent_label?: string | null;
  /**
   * The token the call presented and its holder (spec §8). Recorded on the event; no
   * effect on the decision: every token of a mission draws from the same counters
   * (spec §3.2 "one budget per mission, however many agents or tokens").
   */
  readonly token?: TokenAttribution | null;
  /**
   * Risks the call's labels do not accept that a user of the account let through for this one call
   * (spec §3.3 bis): the approval of this holder, tool and fingerprint covering them all is
   * consumed with the charge, or the call is refused `risk-not-accepted` and nothing is
   * written. Never charged.
   */
  readonly covered_once?: readonly RiskId[];
  readonly now: Date;
}

export interface RecordCallAllowed {
  readonly outcome: 'allowed';
  readonly mission_log_id: string;
  readonly period: CurrentPeriod;
  readonly fingerprint: string;
  /** Distinct risks decremented, in call order (in each set charged). */
  readonly decrements: readonly RiskId[];
  /** The sets charged. */
  readonly holding_ids: readonly string[];
  /**
   * Remaining quota per touched risk after the decrement (from the stored counters): the
   * least left among the sets charged.
   */
  readonly remaining: Readonly<Record<RiskId, number>>;
  /** Approvals consumed by this call: one covers every gated risk it lists. */
  readonly approval_ids: readonly string[];
}

export interface RecordCallRefused {
  readonly outcome: 'refused';
  readonly mission_log_id: string;
  readonly period: CurrentPeriod;
  readonly fingerprint: string;
  readonly refusal: Refusal;
  /** The claim or approval request the refusal points to; null for `rate-limited`. */
  readonly request_id: string | null;
}

export type RecordCallResult = RecordCallAllowed | RecordCallRefused;

export interface MissionLogServiceDeps {
  readonly missionLogs: Pick<MissionLogsRepo, 'decideAndDecrement' | 'getByMission' | 'counters'>;
  readonly requests: Pick<RequestsRepo, 'prepareArguments'>;
  readonly rateWindows: SlidingWindows;
  /** `<public_url>/r/<request_id>` — built by the composition root from the configuration. */
  readonly requestUrl: (requestId: string) => string;
  /** Lifetime of a claim or approval request (`requests.expiry` in the configuration). */
  readonly requestExpirySeconds: number;
  /**
   * How long a granted approval stays usable (`approvals.expiry` in the configuration).
   * Only told to the executor here, in the `approval-required` refusal; the request
   * service applies it when the creator grants.
   */
  readonly approvalValiditySeconds: number;
  /**
   * Told of a claim or an approval request this service opened, after the transaction
   * committed and without waiting (spec §4.2 bis); never told of one already open.
   */
  readonly notifications?: Pick<NotificationEvents, 'requestOpened'>;
  /**
   * How long the mission's creator usually takes to answer now (spec §4.1), told in an
   * `approval-required` refusal; absent: not told.
   */
  readonly usualAnswer?: (
    request: Pick<RequestRecord, 'missionId' | 'accountId'>,
  ) => Promise<UsualAnswerView | null>;
}

/** The one-call yes a replay counted on is gone (used, expired): nothing written. */
interface OnceGone extends DecisionOutcome {
  readonly gone: true;
}

/** A preflight that found the limits clear: nothing written. */
interface PreflightPass extends DecisionOutcome {
  readonly pass: true;
}

/** What the transaction callback hands back, beyond the store's `allow` / `event`. */
interface TransactionOutcome extends DecisionOutcome {
  /** Typed here: the store takes any event, this service writes only known shapes. */
  readonly event: NewEvent;
  readonly decision: BudgetOutcomeAcrossSets;
  readonly request: RequestRecord | null;
  /** The request was created by this call, not found open. */
  readonly opened: boolean;
  readonly approvalIds: readonly string[];
  /** The policy the decision was taken with: the caller's, with the limits read now. */
  readonly policy: MissionPolicy;
}

export class MissionLogService {
  constructor(private readonly deps: MissionLogServiceDeps) {}

  async recordCall(input: RecordCallInput): Promise<RecordCallResult> {
    const { mission, now } = input;
    const risks = distinctRisks(input.risks_touched);
    const sets = setsOf(input);
    const period = currentPeriod(mission.period, now);
    const periods = linePeriods(mission.period, mission.policy, now);
    const fingerprint = fingerprintArguments(input.args);
    const prepared = await this.prepareApprovalArguments(input, risks);

    const result = await this.deps.missionLogs.decideAndDecrement(
      {
        missionId: mission.id,
        lines: linesOf(input, sets, risks),
        periodStart: period.start,
        periodStarts: startsOf(periods),
      },
      (ctx): TransactionOutcome | OnceGone => {
        // Read in this very transaction: of two identical replays, one consumes it.
        const once = this.onceApproval(ctx, input, fingerprint);
        if (once === null) return { allow: false, event: null, gone: true };
        const live: BudgetMission = {
          ...mission,
          policy: livePolicy(mission.policy, ctx.limits, linesOf(input, sets, risks)),
        };
        const decision = this.decideSets(
          ctx,
          input,
          live,
          sets,
          risks,
          period,
          periods,
          fingerprint,
        );
        const decided = { ...input, mission: live };
        return decision.kind === 'allow'
          ? this.applyAllow(ctx, decided, decision, fingerprint, now, once)
          : this.applyRefusal(ctx, decided, decision, fingerprint, prepared, now);
      },
    );

    if ('gone' in result.outcome) {
      return {
        outcome: 'refused',
        mission_log_id: result.missionLog.id,
        period,
        fingerprint,
        refusal: refuse.riskNotAccepted({
          missing_risks: input.covered_once ?? [],
          executed_slices: [],
          hint: 'The yes a user of the account gave for this one call was used or has expired: ask again.',
        }),
        request_id: null,
      };
    }
    const { decision, request, approvalIds, policy } = result.outcome;
    this.notifyOpened(result.outcome, mission.id, input.tool);
    if (decision.kind === 'allow') {
      return {
        outcome: 'allowed',
        mission_log_id: result.missionLog.id,
        period,
        fingerprint,
        decrements: risks,
        holding_ids: sets,
        remaining: leastRemaining(policy, result.counters, sets, risks),
        approval_ids: approvalIds,
      };
    }
    return {
      outcome: 'refused',
      mission_log_id: result.missionLog.id,
      period,
      fingerprint,
      refusal: refusalOf(
        this.deps,
        mission,
        decision,
        request,
        await this.usualAnswerOf(request, decision),
      ),
      request_id: request?.id ?? null,
    };
  }

  /**
   * The decision of each candidate set over its own lines, counters, rate windows and
   * opened gates, combined (`combineSetDecisions`). In-transaction, pure apart from the
   * reads of `ctx`.
   */
  private decideSets(
    ctx: DecideContext,
    input: RecordCallInput,
    live: BudgetMission,
    sets: readonly string[],
    risks: readonly RiskId[],
    period: CurrentPeriod,
    periods: ReadonlyMap<PolicyLineKey, CurrentPeriod>,
    fingerprint: string,
  ): BudgetOutcomeAcrossSets {
    const gated = live.policy.filter(
      (entry) =>
        entry.gate === 'approval' &&
        sets.includes(entry.holding_id ?? '') &&
        risksOfSet(input, entry.holding_id ?? '', risks).includes(entry.risk_id),
    );
    const needed = distinctRisks(gated.map((entry) => entry.risk_id));
    const approvals = this.lookupApprovals(ctx, input, needed, fingerprint);
    return combineSetDecisions(
      sets.map((holdingId) => {
        const own = risksOfSet(input, holdingId, risks);
        const policy = live.policy.filter((entry) => entry.holding_id === holdingId);
        return {
          holding_id: holdingId,
          outcome: decide({
            policy,
            risks_touched: own,
            counters: countersOfSet(ctx.counters, holdingId, own),
            rate_windows: this.probeWindows(live.id, holdingId, policy, own, input.now),
            period,
            periods: periodsOfSet(periods, holdingId, own),
            fingerprint,
            approvals,
          }),
        };
      }),
    );
  }

  /**
   * Would the call be refused for its limits — `budget-exhausted` or
   * `rate-limited` — whatever its approvals? Nothing is counted. A limit
   * refusal is recorded exactly as `recordCall` records it (the refused event,
   * the claim request); any other outcome writes nothing and answers `null`.
   * The git door asks it before a push's pack leaves for the service: a push
   * its limits refuse costs no upload. The authoritative decision stays
   * `recordCall`'s.
   */
  async preflightLimits(input: RecordCallInput): Promise<Refusal | null> {
    const { mission, now } = input;
    const risks = distinctRisks(input.risks_touched);
    const sets = setsOf(input);
    const period = currentPeriod(mission.period, now);
    const periods = linePeriods(mission.period, mission.policy, now);
    const fingerprint = fingerprintArguments(input.args);
    const result = await this.deps.missionLogs.decideAndDecrement(
      {
        missionId: mission.id,
        lines: linesOf(input, sets, risks),
        periodStart: period.start,
        periodStarts: startsOf(periods),
      },
      (ctx): TransactionOutcome | PreflightPass => {
        const live: BudgetMission = {
          ...mission,
          policy: livePolicy(mission.policy, ctx.limits, linesOf(input, sets, risks)),
        };
        const decision = combineSetDecisions(
          sets.map((holdingId) => {
            const own = risksOfSet(input, holdingId, risks);
            const policy = live.policy.filter((entry) => entry.holding_id === holdingId);
            return {
              holding_id: holdingId,
              outcome: decide({
                policy,
                risks_touched: own,
                counters: countersOfSet(ctx.counters, holdingId, own),
                rate_windows: this.probeWindows(live.id, holdingId, policy, own, now),
                period,
                periods: periodsOfSet(periods, holdingId, own),
                fingerprint,
                // Approvals are not this question: only the limits are, which `decide`
                // checks before the gates.
                approvals: new Map(),
              }),
            };
          }),
        );
        if (
          decision.kind === 'refuse' &&
          (decision.code === 'budget-exhausted' || decision.code === 'rate-limited')
        ) {
          return this.applyRefusal(
            ctx,
            { ...input, mission: live },
            decision,
            fingerprint,
            null,
            now,
          );
        }
        return { allow: false, event: null, pass: true };
      },
    );
    const outcome = result.outcome;
    if ('pass' in outcome) return null;
    this.notifyOpened(outcome, mission.id, input.tool);
    const { decision, request } = outcome;
    return decision.kind === 'allow'
      ? null
      : refusalOf(
          this.deps,
          mission,
          decision,
          request,
          await this.usualAnswerOf(request, decision),
        );
  }

  /** Read for an `approval-required` refusal only; a failure tells nothing, never refuses. */
  private async usualAnswerOf(
    request: RequestRecord | null,
    decision: { readonly kind: string; readonly code?: string },
  ): Promise<UsualAnswerView | null> {
    if (decision.kind === 'allow' || decision.code !== 'approval-required') return null;
    if (!this.deps.usualAnswer || !request) return null;
    try {
      return await this.deps.usualAnswer(request);
    } catch {
      // expected: a hint only; the refusal leaves without it
      return null;
    }
  }

  /** Mission state with the rollover applied on read (spec §2.3, §3.3). */
  async stateOf(mission: BudgetMission, now: Date): Promise<MissionState> {
    return (await this.usageOf(mission, now)).state;
  }

  /**
   * The current period of a mission, what it consumed in it and the state that follows.
   * The single "load counters, derive state" read; only the current period is loaded.
   */
  async usageOf(mission: BudgetMission, now: Date): Promise<MissionUsage> {
    return readMissionUsage(this.deps.missionLogs, mission, now);
  }

  /** Seals the arguments ahead of the transaction when a touched risk may need an
   *  approval request (the encryptor is asynchronous, the transaction is not). */
  private async prepareApprovalArguments(
    input: RecordCallInput,
    risks: readonly RiskId[],
  ): Promise<PreparedArguments | null> {
    // A gate can change while encryption awaits; prepare for the policy read in the transaction.
    return risks.length > 0 ? this.deps.requests.prepareArguments(input.args ?? {}) : null;
  }

  /** The rate windows of one set's lines among the touched risks. */
  private probeWindows(
    missionId: string,
    holdingId: string,
    policy: MissionPolicy,
    risks: readonly RiskId[],
    now: Date,
  ): Map<RiskId, RateProbe> {
    const probes = new Map<RiskId, RateProbe>();
    for (const entry of policy) {
      if (!risks.includes(entry.risk_id)) continue;
      const probe = this.deps.rateWindows.peek(
        rateWindowKey(missionId, holdingId, entry.risk_id),
        entry.rate_limit.window_seconds * MS_PER_SECOND,
        now.getTime(),
      );
      probes.set(entry.risk_id, {
        count: probe.count,
        retry_after_seconds: Math.ceil(probe.retryAfterMs / MS_PER_SECOND),
      });
    }
    return probes;
  }

  /**
   * Which usable approval of this call covers each risk that needs one. An approval
   * that covers them all is preferred — it is the one a request "covering the call"
   * produced —, so one grant is consumed by one replay; otherwise each risk takes the
   * soonest-expiring approval that lists it (approvals granted risk by risk before a
   * request covered the call).
   */
  private lookupApprovals(
    ctx: DecideContext,
    input: Pick<RecordCallInput, 'tool' | 'token'>,
    needed: readonly RiskId[],
    fingerprint: string,
  ): Map<RiskId, string> {
    const approvals = new Map<RiskId, string>();
    if (needed.length === 0) return approvals;
    const usable = this.usableApprovals(ctx, input, fingerprint);
    const whole = usable.find((approval) => needed.every((r) => approval.riskIds.includes(r)));
    for (const riskId of needed) {
      const approval = whole ?? usable.find((candidate) => candidate.riskIds.includes(riskId));
      if (approval) approvals.set(riskId, approval.id);
    }
    return approvals;
  }

  /** The approvals this caller may replay the call with: any holder's, or its own. */
  private usableApprovals(
    ctx: DecideContext,
    input: Pick<RecordCallInput, 'tool' | 'token'>,
    fingerprint: string,
  ) {
    return ctx.findApprovals({
      tool: input.tool,
      fingerprint,
      holder: input.token ? holderKeyOf(input.token) : null,
    });
  }

  /**
   * The one-call yes a replay counts on (spec §3.3 bis): `[]` when it counts on none, the
   * id of a usable approval of this holder covering every risk of `covered_once`, or `null`
   * when there is none any more (consumed by another replay, expired).
   */
  private onceApproval(
    ctx: DecideContext,
    input: RecordCallInput,
    fingerprint: string,
  ): readonly string[] | null {
    const covered = input.covered_once ?? [];
    if (covered.length === 0) return [];
    const found = this.usableApprovals(ctx, input, fingerprint).find(
      (approval) =>
        approval.holder !== null && covered.every((risk) => approval.riskIds.includes(risk)),
    );
    return found ? [found.id] : null;
  }

  private applyAllow(
    ctx: DecideContext,
    input: RecordCallInput,
    decision: AllowAcrossSets,
    fingerprint: string,
    now: Date,
    once: readonly string[],
  ): TransactionOutcome {
    // One approval may stand under several risks: it is consumed once.
    const approvalIds = [
      ...new Set([...decision.approvals_to_consume.map((a) => a.approval_id), ...once]),
    ];
    for (const approvalId of approvalIds) {
      if (!ctx.consumeApproval(approvalId)) {
        // Found a moment ago in this very transaction: anything else is a store bug.
        throw new InvariantError(`approval ${approvalId} vanished mid-transaction`);
      }
    }
    const charged = new Set(
      decision.decrements.map((line) => policyLineKey(line.holding_id, line.risk_id)),
    );
    for (const entry of input.mission.policy) {
      if (!charged.has(lineKeyOf(entry))) continue;
      this.deps.rateWindows.push(
        rateWindowKey(input.mission.id, entry.holding_id ?? '', entry.risk_id),
        entry.rate_limit.window_seconds * MS_PER_SECOND,
        now.getTime(),
      );
    }
    return {
      allow: true,
      decision,
      request: null,
      opened: false,
      approvalIds,
      policy: input.mission.policy,
      event: {
        kind: 'call-allowed',
        details: {
          ...callDetails(input, fingerprint),
          remaining: leastOfLines(decision.remaining, setsOf(input), input.risks_touched),
          approval_ids: approvalIds,
        },
      },
    };
  }

  private applyRefusal(
    ctx: DecideContext,
    input: RecordCallInput,
    decision: RefuseAcrossSets,
    fingerprint: string,
    prepared: PreparedArguments | null,
    now: Date,
  ): TransactionOutcome {
    const expiresAt = addSeconds(now, this.deps.requestExpirySeconds);
    const asked = requestForRefusal(ctx, input, decision, fingerprint, prepared, expiresAt);
    const request = asked?.record ?? null;
    return {
      allow: false,
      decision,
      request,
      opened: asked?.opened ?? false,
      approvalIds: [],
      policy: input.mission.policy,
      event: {
        kind: 'call-refused',
        riskId: decision.risk_id,
        holdingId: decision.holding_id,
        details: {
          ...callDetails(input, fingerprint),
          refusal_code: decision.code,
          request_id: request?.id ?? null,
        },
      },
    };
  }

  /** After commit: the creator hears of a request this call opened; nothing is awaited. */
  private notifyOpened(
    outcome: Pick<TransactionOutcome, 'request' | 'opened'>,
    missionId: string,
    tool: string,
  ): void {
    if (!outcome.opened || outcome.request === null) return;
    this.deps.notifications?.requestOpened({
      requestId: outcome.request.id,
      missionId,
      request: outcome.request.kind,
      tool,
    });
  }
}
