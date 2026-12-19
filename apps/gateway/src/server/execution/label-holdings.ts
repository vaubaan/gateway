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
 *     placed by the rules (`places`), as a discovered one would be.
 *
 * The mission reaches the resources of the labels it picks: a stale one stays (judged on its
 * label, the service says it is gone), one of the instance's own hosting is left out; a
 * hidden one stays. Root reaches no resource, and
 * grants what its rights grant, nothing until a user opens it.
 * Each right's quota restarts with its own period, counted from the mission's anchor.
 */
import type { MissionHolding } from '@vaubaan/gateway-core';
import type { MissionPolicyEntry } from '@vaubaan/shared';
import type { Part } from '@vaubaan/plugin-sdk';

import { IDENTIFIER_FIELD, LEVEL_FIELD, NAME_FIELD, catchingRule } from '../../lib/labels/sorting';
import {
  levelOfResource,
  resourcesByLabel,
  rulesOf,
  type FieldSources,
} from '../accounts/label-placement';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { AccountResourceRecord } from '../store/types';

/** The built-in root label as a person and an agent read it. */
const ROOT_LABEL_NAME = 'root';

export interface LabelHoldings {
  readonly holdings: MissionHolding[];
  /** The resources the mission reaches on the account, in discovery order. */
  readonly reached: AccountResourceRecord[];
  readonly policy: MissionPolicyEntry[];
  /** The label of the account the rules put a part's resource in, by name; `null`: Unsorted. */
  readonly placePart: (part: Part) => string | null;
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
      // The built-in root is stored `*root`; it is "root" to a person and an agent.
      name: root ? ROOT_LABEL_NAME : label.name,
      ...(root
        ? { root: true }
        : {
            // SDK 6: a part's resource not listed yet, read on its type and the call's fields;
            // a field the call does not give matches nothing (risk model §6 step 3).
            places_part: (part) => {
              const index = catchingRule(rules, partField(part));
              return sorting.rules[index]?.labelId === label.id;
            },
            // An item discovery has not recorded yet goes to the label of the first rule
            // that catches it, in memory only; no rule catches it: Unsorted.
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
              return rule?.labelId === label.id;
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
        period_seconds: right.periodSeconds,
      });
    }
  }
  const reachedIds = new Set([...reachedBy.values()].flat().map((r) => r.id));
  const nameOf = new Map(sorting.labels.map((l) => [l.id, l.name]));
  const placePart = (part: Part): string | null => {
    const index = catchingRule(rules, partField(part));
    const labelId = sorting.rules[index]?.labelId;
    return labelId === undefined || labelId === null ? null : (nameOf.get(labelId) ?? null);
  };
  return {
    placePart,
    holdings,
    reached: input.discovered.filter((r) => reachedIds.has(r.id)),
    policy,
  };
}

/** How a rule reads a part's resource: its type, its ref, the name the call gives, its fields. */
function partField(part: Part): (field: string) => string | null {
  return (field) =>
    field === LEVEL_FIELD
      ? part.type
      : field === IDENTIFIER_FIELD
        ? part.resource
        : field === NAME_FIELD
          ? (part.fields?.[NAME_FIELD] ?? part.resource)
          : (part.fields?.[field] ?? null);
}
