/**
 * Risk stage — the unchanged decision core over the plugin registry
 * (spec §4.1 "classification by the plugin, intersection with the catalog,
 * check `risks_touched ⊆ accepted_risks`"), once per holding the call is
 * judged against (risk model §4.7).
 *
 * The classifier, the catalog and the service labels read on the path all come
 * from the registered plugin of the target account's service; the resources
 * are the mission's on that account, every holding together, so a label-qualified
 * risk the mission accepted (`stripe[live].refund-create`) matches through the
 * service label discovery gave the resource the call touches (`envResolverFor`,
 * gateway-core's default). The holdings choose only the policy: the call goes to
 * the holdings that reach what each slice names, matched now, and a call that cannot
 * be placed in one must be accepted in every candidate (`evaluateCallForHoldings`).
 */
import {
  evaluateCallForHoldings,
  type CallVerdict,
  type MissionContext,
  type HoldingToJudge,
  type RiskStage,
} from '@vaubaan/gateway-core';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import { reachesLater } from './later-items';
import { classifyAccountOf } from './resource-stage';

/** The holdings of one account of the mission, each with its refs and its accepted risks. */
export function holdingsToJudge(
  ctx: Pick<MissionContext, 'holdings' | 'resources' | 'policy' | 'accounts'>,
  accountId: string,
): HoldingToJudge[] {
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
      ...(holding.account_wide === true ? { account_wide: true } : {}),
      ...(holding.open === true ? { open: true } : {}),
      accepted_risks: ctx.policy
        .filter((entry) => entry.holding_id === holding.id)
        .map((entry) => entry.risk_id),
    }));
}

export function createRiskStage(deps: { readonly registry: PluginRegistry }): RiskStage {
  return {
    async evaluate(ctx, call, target): Promise<CallVerdict> {
      const registered = deps.registry.get(target.account.service);
      if (!registered) return { kind: 'no-catalog', service: target.account.service };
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
