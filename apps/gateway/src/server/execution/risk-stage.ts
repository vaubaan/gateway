/**
 * Risk stage — the decision on parts of an SDK 6 plugin (risk model §8: its parts judged in
 * their labels, `call-declined` when it splits a call into none, no fallback). A plugin that does
 * not split its calls into parts (an SDK 5.x shape, which the contract keeps until step 17b of
 * lot 7) has every call declined with one fixed reason (`NO_PARTS_PLUGIN_REASON`), whatever it
 * names (P852); the host is told once per plugin (`onNoParts`).
 */
import {
  evaluatePartsForHoldings,
  NO_PARTS_PLUGIN_REASON,
  splitCall,
  splitsIntoParts,
  type CallRequest,
  type CallVerdict,
  type MissionContext,
  type HoldingToJudge,
  type PartHolding,
  type RiskStage,
} from '@vaubaan/gateway-core';
import type { PluginRegistry, Resource } from '@vaubaan/plugin-sdk';

import type { AccountsRepo } from '../store/repositories/accounts';
import { missionResourceOf } from './mission-context';

import { partsAccountOf, withRoot } from './resource-stage';

/** The holdings of one account of the mission, each with its refs and its accepted risks. */
export function holdingsToJudge(
  ctx: Pick<MissionContext, 'holdings' | 'resources' | 'policy' | 'accounts'>,
  accountId: string,
): (HoldingToJudge & PartHolding)[] {
  const hostsInstance = ctx.accounts.some((a) => a.id === accountId && a.hosts_instance === true);
  const refOf = new Map(ctx.resources.map((r) => [r.id, r.ref]));
  return ctx.holdings
    .filter((holding) => holding.account_id === accountId)
    .sort((a, b) => a.position - b.position)
    .map((holding) => ({
      id: holding.id,
      position: holding.position,
      refs: holding.resource_ids.flatMap((id) => {
        const ref = refOf.get(id);
        return ref === undefined ? [] : [ref];
      }),
      ...(holding.root === true ? { root: true } : {}),
      ...(holding.name !== undefined ? { label: holding.name } : {}),
      ...(holding.places_part && !hostsInstance ? { reaches_part: holding.places_part } : {}),
      accepted_risks: ctx.policy
        .filter((entry) => entry.holding_id === holding.id)
        .map((entry) => entry.risk_id),
    }));
}

export interface RiskStageDeps {
  readonly registry: PluginRegistry;
  /**
   * The account's resources, the root among them, which an SDK 6 plugin splits a call on
   * (`ServicePlugin.parts`). Absent: the mission's resources on the account alone.
   */
  readonly accounts?: Pick<AccountsRepo, 'getById' | 'listResources'>;
  /**
   * Told what an SDK 6 plugin's split threw, the call answered `call-declined`: the host
   * writes the line of a decision stage that failed (`CallPipelineDeps.onStageError`).
   */
  readonly onSplitError?: (error: unknown, call: CallRequest) => void;
  /**
   * Told that a plugin with no `parts` was called, its call declined: the host warns the
   * operator once per plugin that such a plugin is loaded (transitional, step 17b of lot 7).
   */
  readonly onNoParts?: (pluginId: string) => void;
}

export function createRiskStage(deps: RiskStageDeps): RiskStage {
  return {
    async evaluate(ctx, call, target): Promise<CallVerdict> {
      const registered = deps.registry.get(target.account.service);
      if (!registered) return { kind: 'no-catalog', service: target.account.service };
      const plugin = registered.plugin;
      if (splitsIntoParts(plugin)) {
        // SDK 6: the decision on parts (risk model §8); no catalog, no fallback.
        const outcome = splitCall(
          plugin,
          call.tool,
          call.args,
          withRoot(await accountResourcesOf(deps, ctx, target.account.id), plugin, target.account),
          partsAccountOf(target.account),
        );
        // A log line that throws leaves this stage throwing: the pipeline still refuses the call.
        if ('thrown' in outcome) deps.onSplitError?.(outcome.thrown, call);
        const placeOnAccount = ctx.accounts.find((a) => a.id === target.account.id)?.place_part;
        return evaluatePartsForHoldings({
          outcome,
          holdings: holdingsToJudge(ctx, target.account.id),
          resourceTypes: plugin.resourceTypes,
          ...(call.confirm_create === true ? { confirmCreate: true } : {}),
          ...(placeOnAccount ? { placeOnAccount } : {}),
        });
      }
      deps.onNoParts?.(registered.plugin.id);
      return {
        kind: 'parts-declined',
        reason: NO_PARTS_PLUGIN_REASON,
        audited: NO_PARTS_PLUGIN_REASON,
      };
    },
  };
}

/**
 * The account's resources a plugin splits a call on: every resource it lists, the root among
 * them (risk model §3.1), not only the mission's. Without the store, the mission's own.
 */
export async function accountResourcesOf(
  deps: Pick<RiskStageDeps, 'accounts'>,
  ctx: Pick<MissionContext, 'resources'>,
  accountId: string,
): Promise<Resource[]> {
  const mine = ctx.resources.filter((r) => r.account_id === accountId);
  if (!deps.accounts) return mine;
  const account = await deps.accounts.getById(accountId);
  if (!account) return mine;
  const listed = await deps.accounts.listResources(accountId);
  return listed.map((record) => missionResourceOf(account, record));
}
