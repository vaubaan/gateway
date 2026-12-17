/**
 * Where an account's rules put its resources now (ADR
 * each-label-carries-its-rights-a-mission-picks-labels; risk model §4.7): first match wins,
 * labels are disjoint. Read by the engine (`execution/label-holdings.ts`), issuance and the
 * mission page (`missions/mission-lookups.ts`); pure.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

import {
  LEVEL_FIELD,
  labelOfResource,
  resourceFields,
  withLabelLevels,
  type FieldReader,
  type SortingRule,
} from '../../lib/labels/sorting';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { AccountResourceRecord } from '../store/types';

/** What of a plugin's declaration says where a resource's fields are read. */
export type FieldSources = Pick<PathsDeclaration, 'ruleFields' | 'serviceLabels'> | null;

/**
 * A resource's value for a rule's field: its name, its identifier, the level discovery
 * listed it at, else the source its plugin declares for the field (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-14): the
 * service label discovery gave it at that level, else the field's stated default; or a
 * key of its metadata. A field the plugin does not declare reads nothing.
 */
export function fieldsOfResource(
  sources: FieldSources,
  resource: Pick<
    AccountResourceRecord,
    'ref' | 'displayName' | 'serviceLabel' | 'level' | 'metadata'
  >,
): FieldReader {
  return resourceFields(resource, (field) => {
    if (field === LEVEL_FIELD) return resource.level;
    const declared = sources?.ruleFields?.find((f) => f.name === field);
    if (!declared) return null;
    const from = declared.from;
    if ('metadata' in from) {
      const value = resource.metadata?.[from.metadata];
      return typeof value === 'string' ? value : null;
    }
    const given = sources?.serviceLabels?.some(
      (label) => label.name === resource.serviceLabel && label.level === from.serviceLabelLevel,
    );
    return given ? resource.serviceLabel : (from.otherwise ?? null);
  });
}

/**
 * The rules of an account as the sorting function reads them, each with its label's resource
 * type on an account with two: a rule catches only resources of that type.
 */
export function rulesOf(sorting: AccountSorting): SortingRule[] {
  return withLabelLevels(
    sorting.rules.map((rule) => ({
      labelId: rule.labelId,
      operator: rule.operator,
      conditions: rule.conditions,
    })),
    labelLevelsOf(sorting),
  );
}

/** The resource type each label of the sorting holds, by id; `null`: none set (one type). */
export function labelLevelsOf(
  sorting: Pick<AccountSorting, 'labels'>,
): (id: string) => string | null {
  const levels = new Map(sorting.labels.map((label) => [label.id, label.level]));
  return (id) => levels.get(id) ?? null;
}

/**
 * The live resources of an account by the label its rules put them in now: a stale
 * resource, or one of the instance's own hosting, is in none; a resource no rule matches
 * is in none ("no label"); nor is one a rule's `never` or `approval` holds out
 * (`AccountSorting.holds`, written when it was first seen). The one placement the engine,
 * issuance and the mission page read.
 */
export function resourcesByLabel(
  sources: FieldSources,
  sorting: AccountSorting,
  discovered: readonly AccountResourceRecord[],
  isSelf: (r: AccountResourceRecord) => boolean,
): Map<string, AccountResourceRecord[]> {
  const rules = rulesOf(sorting);
  const held = new Set(sorting.holds.map((h) => h.resourceId));
  const byLabel = new Map<string, AccountResourceRecord[]>();
  for (const resource of discovered) {
    if (resource.staleSince !== null || isSelf(resource) || held.has(resource.id)) continue;
    const labelId = labelOfResource(rules, fieldsOfResource(sources, resource));
    if (labelId === null) continue;
    byLabel.set(labelId, [...(byLabel.get(labelId) ?? []), resource]);
  }
  return byLabel;
}

/**
 * The one resource of an account its plugin declares single (`paths.singleResource`: a
 * mailbox): a call naming no resource is a call on it, and "account" is not shown (risk
 * model, "Single-resource accounts"). Only while the account holds exactly one live resource
 * and it is not the instance's own; otherwise `null`, and the general rule holds. Read at
 * each call and each page: nothing is written.
 */
export function singleResourceOf(
  paths: Pick<PathsDeclaration, 'singleResource'> | null | undefined,
  discovered: readonly AccountResourceRecord[],
  isSelf: (resource: AccountResourceRecord) => boolean,
): AccountResourceRecord | null {
  if (paths?.singleResource !== true) return null;
  const live = discovered.filter((r) => r.staleSince === null);
  const [only] = live;
  return live.length === 1 && only !== undefined && !isSelf(only) ? only : null;
}
