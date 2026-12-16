/**
 * The pipeline's `BudgetStage` over the `MissionLogService`.
 *
 * `@vaubaan/gateway-core`'s `CallPipeline` calls `budget.decide(ctx, call,
 * { risks_touched, holding_ids, now })` after the risk stage allowed the call and expects a
 * `BudgetDecision`. This adapter maps the cached `MissionContext` to the budget's
 * `BudgetMission` and the service's result back to the pipeline's shape.
 *
 * The policy used is the context's own (`ctx.policy`): it is the enumeration the risk
 * stage just checked `risks_touched` against, so the two stages of one call always
 * agree. A recurring period is complete in the context; a one-off period has no
 * anchor in the shared `Period`, so the mission row is read for the anchor the store
 * recorded at issuance (the counters of a one-off mission are keyed by it).
 */

import {
  tokenAttributionOf,
  type BudgetDecision,
  type BudgetStage,
  type MissionContext,
} from '@vaubaan/gateway-core';
import type { MissionsRepo } from '../store/index.ts';
import { BudgetInvariantError } from './errors.ts';
import type { BudgetMission } from './mapping.ts';
import { periodSpecOf, type PeriodSpec } from './period.ts';
import type { MissionLogService } from './mission-log-service.ts';

export interface BudgetStageDeps {
  readonly service: MissionLogService;
  readonly missions: Pick<MissionsRepo, 'getById'>;
}

export function createBudgetStage(deps: BudgetStageDeps): BudgetStage {
  async function periodOf(ctx: MissionContext): Promise<PeriodSpec> {
    const { period } = ctx.mission;
    if (period.kind === 'recurring') return periodSpecOf(period, period.anchor_at);
    const record = await deps.missions.getById(ctx.mission.id);
    if (!record) throw new BudgetInvariantError(`mission ${ctx.mission.id} vanished mid-call`);
    return periodSpecOf(period, record.periodAnchor);
  }

  async function missionOf(ctx: MissionContext): Promise<BudgetMission> {
    return {
      id: ctx.mission.id,
      status: ctx.mission.status,
      expires_at: ctx.mission.expires_at,
      period: await periodOf(ctx),
      policy: ctx.policy,
      holdings: ctx.holdings.map((set) => ({
        id: set.id,
        account_id: set.account_id,
        position: set.position,
      })),
    };
  }

  return {
    async preflight(ctx, call, input) {
      return deps.service.preflightLimits({
        mission: await missionOf(ctx),
        tool: call.tool,
        args: call.args,
        risks_touched: input.risks_touched,
        ...(input.holding_ids ? { holding_ids: input.holding_ids } : {}),
        ...(input.holding_risks ? { holding_risks: input.holding_risks } : {}),
        ...(input.covered_once ? { covered_once: input.covered_once } : {}),
        agent_label: call.agent_label,
        token: tokenAttributionOf(ctx.token),
        now: input.now,
      });
    },
    async decide(ctx, call, input): Promise<BudgetDecision> {
      const mission = await missionOf(ctx);
      const result = await deps.service.recordCall({
        mission,
        tool: call.tool,
        args: call.args,
        risks_touched: input.risks_touched,
        ...(input.holding_ids ? { holding_ids: input.holding_ids } : {}),
        ...(input.holding_risks ? { holding_risks: input.holding_risks } : {}),
        ...(input.covered_once ? { covered_once: input.covered_once } : {}),
        agent_label: call.agent_label,
        // Who called, from the authenticated context: the event is attributed to
        // the token's holder whatever the caller declares.
        token: tokenAttributionOf(ctx.token),
        now: input.now,
      });
      if (result.outcome === 'refused') return { outcome: 'refused', refusal: result.refusal };
      return {
        outcome: 'allowed',
        mission_log_id: result.mission_log_id,
        remaining: result.remaining,
        holding_ids: result.holding_ids,
        // The audit entry carries one approval id; a call touching several gated
        // risks consumed one per risk, all listed on the mission log event.
        approval_id: result.approval_ids[0] ?? null,
      };
    },
  };
}
