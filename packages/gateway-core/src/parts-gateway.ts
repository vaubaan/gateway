/**
 * The decision on parts (SDK 6; pure functions).
 *
 * Spec: docs/spec/gateway-risk-model.md §1 (the decision), §3 (parts), §4.3 (no catch-all),
 * §8 (the decision table). ADR: fallback-risk-only-when-uncategorized ("No fallback").
 *
 * A plugin that declares `parts` splits a call into its parts, one resource and one action
 * each; the host judges each part in the label its resource is in, against that label's
 * rights, whose keys are action ids. A plugin's own refusal, a split that throws and a split
 * into no part are all `call-declined`: no part is ever sent to a catch-all action, which no
 * plugin has. Parts land in the same holdings and verdict as the SDK 5.x slices did, the
 * action id where the risk id was, so the budget, the requests and the audit read them as
 * they are.
 */
import type { RiskId } from '@vaubaan/shared';
import {
  rootTypeOf,
  type Part,
  type PartsAccount,
  type PartsOutcome,
  type Resource,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';

import { holdingsLabel, type CallVerdict, type HoldingToJudge } from './risk-gateway.ts';

/** What of a plugin the decision on parts reads. */
export type PartsSplitter = Required<Pick<ServicePlugin, 'parts' | 'resourceTypes'>>;

/** Whether a plugin decides its calls on parts (SDK 6): it declares `parts` and its tree. */
export function splitsIntoParts(
  plugin: Pick<ServicePlugin, 'parts' | 'resourceTypes'>,
): plugin is PartsSplitter {
  return typeof plugin.parts === 'function' && plugin.resourceTypes !== undefined;
}

/** The reason of `call-declined` for a call the plugin split into no part (risk model §8). */
export const NO_PART_REASON =
  'the plugin split this call into no part, so nothing on the account can allow it: a gap of the plugin, never sent to a catch-all action';

/**
 * The plugin's split of a call: its parts, or its refusal. A split that throws is the
 * plugin's refusal, never trusted (`parts` is pure and total by contract); a split into no
 * part is declined with `NO_PART_REASON`.
 */
export function splitCall(
  plugin: PartsSplitter,
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
): PartsOutcome {
  let outcome: PartsOutcome;
  try {
    outcome = plugin.parts(tool, args, resources, account);
  } catch (err) {
    return { declined: `the plugin failed to split the call: ${errorText(err)}` };
  }
  if ('declined' in outcome) return outcome;
  return outcome.parts.length === 0 ? { declined: NO_PART_REASON } : outcome;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** One holding of the account, as the decision on parts reads it. */
export type PartHolding = Pick<
  HoldingToJudge,
  'id' | 'position' | 'refs' | 'root' | 'accepted_risks'
> & {
  /** The label it holds, by name, for the hints. Absent: the holding's position is said. */
  readonly label?: string;
  /**
   * Whether its label holds a resource the account does not list yet, placed by the rules of
   * its type on the fields the call gives (risk model §3.1, §6). Absent: none.
   */
  readonly reaches_part?: (part: Part) => boolean;
};

/**
 * The verdict of a call split into parts, judged against the holdings of its account
 * (risk model §8, in order, over every part):
 *
 *   - declined by the plugin, or split into no part: `classify-denied`, answered
 *     `call-declined` with the reason;
 *   - a part on the root goes to the built-in label root; the mission not holding it is
 *     `label-not-in-mission` (`missing_root`);
 *   - a part on a resource goes to the holding whose label holds it (the account lists it,
 *     or the rules of its type place it, `reaches_part`); none is `label-not-in-mission`;
 *   - a holding whose label's rights lack the action of a part placed there is
 *     `action-not-granted`, listing every missing action;
 *   - else allowed: each holding is charged once per action of its parts (§10).
 *
 * Unsorted is the resource stage's answer, before this one: a part reaching it here was
 * already refused there.
 */
export function evaluatePartsForHoldings(input: {
  readonly outcome: PartsOutcome;
  readonly holdings: readonly PartHolding[];
  readonly resourceTypes: PartsSplitter['resourceTypes'];
}): CallVerdict {
  const { outcome, holdings } = input;
  if ('declined' in outcome) return { kind: 'classify-denied', reason: outcome.declined };
  if (outcome.parts.length === 0) return { kind: 'classify-denied', reason: NO_PART_REASON };
  const rootType = rootTypeOf(input.resourceTypes)?.id;
  const actions = unique(outcome.parts.map((part) => part.action));
  const byHolding = new Map<PartHolding, RiskId[]>();
  for (const part of outcome.parts) {
    const placed = holdingsOf(part, holdings, rootType);
    if (placed.length === 0) {
      const onRoot = part.type === rootType;
      return {
        kind: 'deny',
        code: 'label-not-in-mission',
        missing_risks: [],
        risks_touched: actions,
        executed_slices: [],
        hint: onRoot
          ? 'This call acts on the account as a whole, which only the root label of the account allows, and this mission does not hold it.'
          : `This call reaches '${part.resource}' on this account, in a label this mission does not hold.`,
        ...(onRoot ? { missing_root: true as const } : {}),
        holding_ids: [],
        accepted_risks: [],
      };
    }
    for (const holding of placed) {
      const list = byHolding.get(holding) ?? [];
      if (!list.includes(part.action)) list.push(part.action);
      byHolding.set(holding, list);
    }
  }
  const judged = holdings.filter((h) => byHolding.has(h));
  const holding_ids = judged.map((h) => h.id);
  const holding_risks: Record<string, readonly RiskId[]> = {};
  for (const h of judged) holding_risks[h.id] = byHolding.get(h) ?? [];
  const accepted_risks = actions.filter((action) =>
    judged.every(
      (h) => !holding_risks[h.id]?.includes(action) || h.accepted_risks.includes(action),
    ),
  );
  const refused = judged.flatMap((h) => {
    const missing = (holding_risks[h.id] ?? []).filter((a) => !h.accepted_risks.includes(a));
    return missing.length > 0 ? [{ holding: h, missing }] : [];
  });
  if (refused.length === 0) {
    return {
      kind: 'allow',
      risks_touched: actions,
      executed_slices: [],
      holding_ids,
      accepted_risks,
      holding_risks,
    };
  }
  const missing_risks = unique(refused.flatMap((r) => r.missing));
  const hint = refused
    .map(
      ({ holding, missing }) =>
        `${labelOf(holding)} of this account does not grant ${missing.map((a) => `'${a}'`).join(', ')}.`,
    )
    .join(' ');
  return {
    kind: 'deny',
    code: 'action-not-granted',
    missing_risks,
    risks_touched: actions,
    executed_slices: [],
    hint,
    holding_ids,
    accepted_risks,
    holding_risks,
    ...(refused.length > 1
      ? {
          missing_by_set: refused.map(({ holding, missing }) => ({
            holding_id: holding.id,
            missing_risks: missing,
          })),
        }
      : {}),
  };
}

/** The holdings a part lands in: root for the root, else the label holding its resource. */
function holdingsOf(
  part: Part,
  holdings: readonly PartHolding[],
  rootType: string | undefined,
): PartHolding[] {
  if (part.type === rootType) return holdings.filter((h) => h.root === true);
  const listed = holdings.filter((h) => h.root !== true && h.refs.includes(part.resource));
  if (listed.length > 0) return listed;
  return holdings.filter((h) => h.root !== true && h.reaches_part?.(part) === true);
}

function labelOf(holding: PartHolding): string {
  return holding.label !== undefined ? `The label "${holding.label}"` : holdingsLabel([holding]);
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
