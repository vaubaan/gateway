/**
 * A mission's part of one account, read from the account's labels (batch 3 of the labels
 * refactor; ADR each-label-carries-its-rights-a-mission-picks-labels; risk model §4.7).
 *
 * The account's ordered rules sort its resources into disjoint labels: the first rule that
 * matches a resource places it. Each label the mission picks becomes one of the pipeline's
 * holdings, and that label's rights are its policy lines, so the existing machinery judges
 * a call as the model says:
 *
 *   - a call reaching resources of several labels is judged against each of them on what
 *     it does there (its slices placed in that label, a root slice in root): each label
 *     must grant those risks, any one gate asking first asks, and each label's counter is
 *     charged for its own (`evaluateCallForHoldings`, the budget's per-set decision);
 *   - a slice naming no resource (a creation, a list across labels, a repository-wide
 *     GitHub tool) goes to the built-in label root (`root`), the account itself;
 *   - an item the account does not know yet (a branch made since the last discovery) is
 *     placed by the rules (`places`), only by a rule whose new ones go in at once (`auto`);
 *   - a resource a rule's `never` or `approval` held out when it was first recorded is in
 *     no label (`resourcesByLabel`, `AccountSorting.holds`).
 *
 * The mission reaches the live resources of the labels it picks: a stale one, or one of
 * the instance's own hosting, is left out; a hidden one stays. Root reaches no resource, and
 * grants what its rights grant, nothing until a user opens it.
 * Each right's quota restarts with its own period, counted from the mission's anchor.
 */
import type { MissionHolding } from '@vaubaan/gateway-core';
import type { MissionPolicyEntry } from '@vaubaan/shared';

import { IDENTIFIER_FIELD, LEVEL_FIELD, NAME_FIELD, catchingRule } from '../../lib/labels/sorting';
import {
  levelOfResource,
  resourcesByLabel,
  rulesOf,
  type FieldSources,
} from '../accounts/label-placement';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { AccountResourceRecord } from '../store/types';

export interface LabelHoldings {
  readonly holdings: MissionHolding[];
  /** The resources the mission reaches on the account, in discovery order. */
  readonly reached: AccountResourceRecord[];
  readonly policy: MissionPolicyEntry[];
}

export function labelHoldingsOf(input: {
  readonly accountId: string;
  /** Where the account's plugin reads a resource's rule fields (its `paths`). */
  readonly sources: FieldSources;
  readonly sorting: AccountSorting;
  /** The ids of the labels the mission picks on the account (`mission_labels`). */
  readonly picks: readonly string[];
  readonly discovered: readonly AccountResourceRecord[];
  readonly isSelf: (r: AccountResourceRecord) => boolean;
}): LabelHoldings {
  const { accountId, sorting } = input;
  const picked = new Set(input.picks);
  const rules = rulesOf(sorting, input.sources);
  const placed = resourcesByLabel(input.sources, sorting, input.discovered, input.isSelf);
  const reachedBy = new Map([...placed].filter(([labelId]) => picked.has(labelId)));
  const holdings: MissionHolding[] = [];
  const policy: MissionPolicyEntry[] = [];
  let position = 0;
  for (const label of sorting.labels) {
    if (!picked.has(label.id)) continue;
    position += 1;
    const root = label.builtin === 'root';
    holdings.push({
      id: label.id,
      account_id: accountId,
      position,
      resource_ids: (reachedBy.get(label.id) ?? []).map((r) => r.id),
      label: null,
      ...(root
        ? { root: true }
        : {
            // Placed only by a rule whose new ones go in at once: under `never` or
            // `approval` an item discovery has not recorded yet is in no label until it
            // is recorded (and held, or asked about) at its first sight.
            places: (item) => {
              const index = catchingRule(rules, (field) =>
                field === NAME_FIELD
                  ? item.ident
                  : field === IDENTIFIER_FIELD
                    ? item.ref
                    : field === LEVEL_FIELD
                      ? levelOfResource(input.sources, item.level)
                      : null,
              );
              const rule = sorting.rules[index];
              return rule?.labelId === label.id && rule.future === 'auto';
            },
          }),
    });
    for (const right of sorting.rights) {
      if (right.labelId !== label.id) continue;
      policy.push({
        holding_id: label.id,
        risk_id: right.riskId,
        gate: right.gate,
        quota: right.quota,
        rate_limit: { max: right.rateLimit, window_seconds: right.rateWindowSeconds },
        period_seconds: right.periodSeconds,
      });
    }
  }
  const reachedIds = new Set([...reachedBy.values()].flat().map((r) => r.id));
  return {
    holdings,
    reached: input.discovered.filter((r) => reachedIds.has(r.id)),
    policy,
  };
}
