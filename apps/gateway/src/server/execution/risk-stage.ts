/**
 * Risk stage — the decision on parts of an SDK 6 plugin (risk model §8: its parts judged in
 * their labels, `call-declined` when it splits a call into none, no fallback), else the SDK
 * 5.x decision core over the plugin registry
 * (spec §4.1 "classification by the plugin, intersection with the catalog,
 * check `risks_touched ⊆ accepted_risks`"), once per holding the call is
 * judged against (risk model §4.7).
 *
 * The classifier, the catalog and the service labels read on the path all come
 * from the registered plugin of the target account's service; the resources
 * are the mission's on that account, every holding together, so a label-qualified
 * risk the mission accepted (`stripe[live].refund-create`) matches through the
 * service label discovery gave the resource the call touches (`envResolverFor`,
 * gateway-core's default). The holdings choose only the policy: each slice goes to
 * the holdings that reach what it names, matched now, and is judged in each of them
 * (`evaluateCallForHoldings`).
 */
import {
  evaluateCallForHoldings,
  evaluatePartsForHoldings,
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

import { reachesLater } from './later-items';
import { classifyAccountOf, partsAccountOf, withRoot } from './resource-stage';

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
      path_label: holding.label?.on_path === true ? holding.label.name : null,
      ...(holding.places && !hostsInstance ? { reaches_later: holding.places } : {}),
      ...(holding.label?.pattern && !hostsInstance
        ? { reaches_later: reachesLater(holding.label.pattern) }
        : {}),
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
      return evaluateCallForHoldings({
        tool: call.tool,
        args: call.args,
        resources: ctx.resources.filter((r) => r.account_id === target.account.id),
        account: classifyAccountOf(target.account),
        // v5 missions carry no explicit denies: each set's policy is the enumeration.
        holdings: holdingsToJudge(ctx, target.account.id),
        adapter: registered.plugin,
        catalog: registered.catalog,
        ...(target.account.sorted_by_labels === true ? { sortedByLabels: true } : {}),
        ...(target.account.single_resource !== undefined
          ? { singleResource: target.account.single_resource }
          : {}),
      });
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
