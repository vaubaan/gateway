/**
 * Where an account's rules put its resources now (ADR
 * each-label-carries-its-rights-a-mission-picks-labels; risk model §4.7): first match wins,
 * labels are disjoint. Read by the engine (`execution/label-holdings.ts`), issuance and the
 * mission page (`missions/mission-lookups.ts`); pure.
 */
import {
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
export function rulesOf(sorting: AccountSorting): SortingRule[] {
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
