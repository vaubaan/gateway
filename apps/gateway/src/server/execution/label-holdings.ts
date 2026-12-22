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
 *     it does there (its parts placed in that label, a part on the root in root): each label
 *     must grant those actions, any one gate asking first asks, and each label's counter is
 *     charged for its own (`evaluatePartsForHoldings`, the budget's per-set decision);
 *   - a part naming no resource (a creation, a list across labels, a repository-wide
 *     GitHub tool) goes to the built-in label root (`root`), the account itself;
 *   - a resource the account does not list yet (a branch made since the last discovery) is
 *     placed by the rules on its type and the call's fields (`places_part`), as a listed one
 *     would be.
 *
 * The mission reaches the resources of the labels it picks: a stale one stays (judged on its
 * label, the service says it is gone), one of the instance's own hosting is left out; a
 * hidden one stays. Root reaches no resource, and
 * grants what its rights grant, nothing until a user opens it.
 * Each right's quota restarts with its own period, counted from the mission's anchor.
 */
import type { CatalogLabelsOfType, CatalogRule, MissionHolding } from '@vaubaan/gateway-core';
import type { MissionPolicyEntry } from '@vaubaan/shared';
import type { Part } from '@vaubaan/plugin-sdk';

import { catchingRule, placementUndecided } from '../../lib/labels/sorting';
import {
  partFieldReader,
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
  /**
   * The label of the account the rules put a part's resource in, by name; `null`: Unsorted;
   * `undefined`: undecidable until discovery reads a field the call does not give.
   */
  readonly placePart: (part: Part) => string | null | undefined;
  /** The account's rules as the mission's catalog shows them (`catalogLabelsOf`). */
  readonly catalogLabels: readonly CatalogLabelsOfType[];
}

/**
 * What the mission's catalog shows of the account's sorting (spec §4.1 "Catalog", P893): for
 * each resource type a picked label is of, the picked labels by name and the type's rules in the
 * account's order, ranked from 1 within the type. A rule into a picked label shows its label and
 * conditions; a rule into any other label, or into Unsorted, standing above the last of those is
 * a marker with its rank alone; one below is left out. The built-in root has no rule.
 */
export function catalogLabelsOf(
  sorting: Pick<AccountSorting, 'labels' | 'rules'>,
  picks: readonly string[],
): CatalogLabelsOfType[] {
  const picked = new Set(picks);
  const labelOf = new Map(sorting.labels.map((l) => [l.id, l]));
  const out: CatalogLabelsOfType[] = [];
  const types: string[] = [];
  for (const label of sorting.labels) {
    if (label.builtin === 'root' || !picked.has(label.id)) continue;
    if (!types.includes(label.level)) types.push(label.level);
  }
  const ordered = [...sorting.rules].sort((a, b) => a.position - b.position);
  for (const type of types) {
    const ofType = ordered.filter(
      (rule) => (rule.labelId === null ? rule.level : labelOf.get(rule.labelId)?.level) === type,
    );
    let last = 0;
    ofType.forEach((rule, index) => {
      if (rule.labelId !== null && picked.has(rule.labelId)) last = index + 1;
    });
    const rules: CatalogRule[] = ofType.slice(0, last).map((rule, index) => {
      const label = rule.labelId === null ? undefined : labelOf.get(rule.labelId);
      if (label === undefined || !picked.has(label.id)) {
        return { rank: index + 1, outside_mission: true };
      }
      return {
        rank: index + 1,
        label: label.name,
        operator: rule.operator,
        when: rule.conditions.map((c) => ({ field: c.field, glob: c.glob, negated: c.negated })),
      };
    });
    out.push({
      type,
      labels: sorting.labels
        .filter((l) => l.level === type && l.builtin !== 'root' && picked.has(l.id))
        .map((l) => l.name),
      rules,
    });
  }
  return out;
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
  /** The account itself, in the built-in label root (`labelledRootTypeOf`); `undefined`: none. */
  readonly rootType: string | undefined;
}): LabelHoldings {
  const { accountId, sorting } = input;
  const picked = new Set(input.picks);
  const rules = rulesOf(sorting, input.sources);
  const placed = resourcesByLabel(
    input.sources,
    sorting,
    input.discovered,
    input.isSelf,
    input.rootType,
  );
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
            // a field the call does not give is unknown: a rule it decides places nothing
            // (risk model §6 step 3).
            places_part: (part) => {
              const index = catchingRule(rules, partFieldReader(part));
              return sorting.rules[index]?.labelId === label.id;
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
  const placePart = (part: Part): string | null | undefined => {
    if (placementUndecided(rules, partFieldReader(part))) return undefined;
    const index = catchingRule(rules, partFieldReader(part));
    const labelId = sorting.rules[index]?.labelId;
    return labelId === undefined || labelId === null ? null : (nameOf.get(labelId) ?? null);
  };
  return {
    placePart,
    catalogLabels: catalogLabelsOf(sorting, input.picks),
    holdings,
    reached: input.discovered.filter((r) => reachedIds.has(r.id)),
    policy,
  };
}
