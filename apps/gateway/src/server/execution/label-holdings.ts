/**
 * A mission's part of one account, read from the account's labels (batch 3 of the labels
 * refactor; ADR each-label-carries-its-rights-a-mission-picks-labels; risk model §4.7).
 *
 * The account's ordered rules sort its resources into disjoint labels: the first rule that
 * matches a resource places it. Each label the mission picks becomes one of the pipeline's
 * holdings, and that label's rights are its policy lines, so the existing machinery judges
 * a call as the model says:
 *
 *   - a call reaching resources of several labels is judged against each of them: every
 *     touched risk must be granted by each, any one gate asking first asks, and each
 *     label's counter is charged (`evaluateCallForHoldings`, the budget's per-set decision);
 *   - a slice naming no resource (a creation, a list across labels, a repository-wide
 *     GitHub tool) goes to the built-in label "account" (`account_wide`);
 *   - an item the account does not know yet (a branch made since the last discovery) is
 *     placed by the rules (`places`).
 *
 * The mission reaches the live resources of the labels it picks: a stale one, or one of
 * the instance's own hosting, is left out; a hidden one stays. The label "open" (tools
 * touching no data of the account) waits for the plugins to mark those tools (batch 7).
 * Each right's quota restarts with its own period, counted from the mission's anchor.
 */
import type { MissionHolding } from '@vaubaan/gateway-core';
import type { MissionPolicyEntry } from '@vaubaan/shared';

import {
  IDENTIFIER_FIELD,
  NAME_FIELD,
  labelOfResource,
  resourceFields,
  type FieldReader,
  type SortingRule,
} from '../../lib/labels/sorting';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { AccountResourceRecord } from '../store/types';

/**
 * TEMPORARY (until the catalog publishes the plugins declaring `paths.ruleFields`, batch 7):
 * the value of a field a discovery label gives when discovery gave none, as the migration
 * command reads it.
 */
const FIELD_DEFAULTS: Readonly<Record<string, string>> = { 'supabase:type': 'main' };

/** A resource's value for a rule's field: name, identifier, else the label discovery gave it. */
export function fieldsOfResource(
  service: string,
  resource: Pick<AccountResourceRecord, 'ref' | 'displayName' | 'serviceLabel'>,
): FieldReader {
  return resourceFields(
    resource,
    (field) => resource.serviceLabel ?? FIELD_DEFAULTS[`${service}:${field}`] ?? null,
  );
}

/** The rules of an account as the sorting function reads them. */
function rulesOf(sorting: AccountSorting): SortingRule[] {
  return sorting.rules.map((rule) => ({
    labelId: rule.labelId,
    operator: rule.operator,
    conditions: rule.conditions,
  }));
}

/**
 * The live resources of an account by the label its rules put them in now: a stale
 * resource, or one of the instance's own hosting, is in none; a resource no rule matches
 * is in none ("no label"). The one placement the engine, issuance and the mission page read.
 */
export function resourcesByLabel(
  service: string,
  sorting: AccountSorting,
  discovered: readonly AccountResourceRecord[],
  isSelf: (r: AccountResourceRecord) => boolean,
): Map<string, AccountResourceRecord[]> {
  const rules = rulesOf(sorting);
  const byLabel = new Map<string, AccountResourceRecord[]>();
  for (const resource of discovered) {
    if (resource.staleSince !== null || isSelf(resource)) continue;
    const labelId = labelOfResource(rules, fieldsOfResource(service, resource));
    if (labelId === null) continue;
    byLabel.set(labelId, [...(byLabel.get(labelId) ?? []), resource]);
  }
  return byLabel;
}

export interface LabelHoldings {
  readonly holdings: MissionHolding[];
  /** The resources the mission reaches on the account, in discovery order. */
  readonly reached: AccountResourceRecord[];
  readonly policy: MissionPolicyEntry[];
}

export function labelHoldingsOf(input: {
  readonly accountId: string;
  readonly service: string;
  readonly sorting: AccountSorting;
  /** The ids of the labels the mission picks on the account. */
  readonly picks: readonly string[];
  readonly discovered: readonly AccountResourceRecord[];
  readonly isSelf: (r: AccountResourceRecord) => boolean;
}): LabelHoldings {
  const { accountId, service, sorting } = input;
  const picked = new Set(input.picks);
  const rules = rulesOf(sorting);
  const placed = resourcesByLabel(service, sorting, input.discovered, input.isSelf);
  const reachedBy = new Map([...placed].filter(([labelId]) => picked.has(labelId)));
  const holdings: MissionHolding[] = [];
  const policy: MissionPolicyEntry[] = [];
  let position = 0;
  for (const label of sorting.labels) {
    // "open" holds no resource and no tool yet: its tools are marked in batch 7.
    if (!picked.has(label.id) || label.builtin === 'open') continue;
    position += 1;
    const accountWide = label.builtin === 'account';
    holdings.push({
      id: label.id,
      account_id: accountId,
      position,
      resource_ids: (reachedBy.get(label.id) ?? []).map((r) => r.id),
      label: null,
      ...(accountWide
        ? { account_wide: true }
        : {
            places: (item) =>
              labelOfResource(rules, (field) =>
                field === NAME_FIELD ? item.ident : field === IDENTIFIER_FIELD ? item.ref : null,
              ) === label.id,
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
