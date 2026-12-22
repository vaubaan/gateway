/**
 * Where an account's rules put its resources now (ADR
 * each-label-carries-its-rights-a-mission-picks-labels; risk model §4.7): first match wins,
 * labels are disjoint. Read by the engine (`execution/label-holdings.ts`), issuance and the
 * mission page (`missions/mission-lookups.ts`); pure.
 */
import type { Part, PathsDeclaration } from '@vaubaan/plugin-sdk';
import { ROOT_LEVEL } from '@vaubaan/shared';

import {
  IDENTIFIER_FIELD,
  LEVEL_FIELD,
  NAME_FIELD,
  labelOfResource,
  undecidableRule,
  resourceFields,
  withLabelLevels,
  type FieldReader,
  type SortingRule,
} from '../../lib/labels/sorting';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { AccountResourceRecord } from '../store/types';

/**
 * A resource's value for a rule's field: its name, its identifier, its type (the level discovery
 * listed it at), or the field discovery gave it (SDK 6, `Resource.fields`). Nothing else: a
 * field discovery did not give is unknown (`undefined`), so a rule it decides places nothing
 * (risk model §6 step 3). The plugin's 5.x `paths` is never read (Lot 7, step 17b).
 */
export function fieldsOfResource(
  resource: Pick<AccountResourceRecord, 'ref' | 'displayName' | 'level'> &
    Partial<Pick<AccountResourceRecord, 'fields'>>,
): FieldReader {
  return resourceFields(resource, (field) =>
    field === LEVEL_FIELD ? resource.level : resource.fields?.[field],
  );
}

/**
 * The rules of an account as the sorting function reads them, each with its label's resource
 * type: a rule catches only resources of that type, whatever its conditions (risk model §4.7);
 * a rule into Unsorted (`labelId` null), only resources of its Unsorted label's type.
 */
export function rulesOf(sorting: Pick<AccountSorting, 'labels' | 'rules'>): SortingRule[] {
  return withLabelLevels(
    sorting.rules.map((rule) => ({
      labelId: rule.labelId,
      operator: rule.operator,
      conditions: rule.conditions,
      ...(rule.labelId === null && rule.level !== null ? { level: rule.level } : {}),
    })),
    labelLevelsOf(sorting),
  );
}

/**
 * The resource type each owner's label of the sorting holds, by id (`labels.level`, required
 * since migration 0073); `null` for a built-in label, whose rules no type bounds.
 */
export function labelLevelsOf(
  sorting: Pick<AccountSorting, 'labels'>,
): (id: string) => string | null {
  const levels = new Map(
    sorting.labels.map((label) => [label.id, label.builtin === null ? label.level : null]),
  );
  return (id) => levels.get(id) ?? null;
}

/**
 * The resources of an account by the label its rules put them in now (risk model §4.7): one
 * of the instance's own hosting is in no label at all; a stale one keeps its placement and is
 * judged on its label like any other (§8: the service says it no longer exists); a resource no
 * rule places is in the Unsorted label of its type, which carries no rights and no mission
 * picks. The account itself, an SDK 6 account's root resource (`rootType`,
 * `labelledRootTypeOf`), is in the built-in label root whatever the rules say (§2.3): the
 * label the engine judges a part on it by. The one placement the engine, issuance and the
 * mission page read.
 */
export function resourcesByLabel(
  sorting: AccountSorting,
  discovered: readonly AccountResourceRecord[],
  isSelf: (r: AccountResourceRecord) => boolean,
  rootType: string | undefined,
): Map<string, AccountResourceRecord[]> {
  const rules = rulesOf(sorting);
  const unsortedOf = unsortedLabelsOf(sorting);
  const rootLabel = sorting.labels.find((l) => l.builtin === 'root')?.id;
  const byLabel = new Map<string, AccountResourceRecord[]>();
  for (const resource of discovered) {
    // A stale resource keeps its placement (risk model §8): the service says it is gone.
    if (isSelf(resource)) continue;
    const onRoot = rootType !== undefined && resource.level === rootType ? rootLabel : undefined;
    const placed = onRoot ?? labelOfResource(rules, fieldsOfResource(resource));
    const labelId = placed ?? unsortedOf(resource.level);
    if (labelId === null) continue;
    byLabel.set(labelId, [...(byLabel.get(labelId) ?? []), resource]);
  }
  return byLabel;
}

/** The id of the Unsorted label of a resource type, by type; `null`: the account has none. */
export function unsortedLabelsOf(
  sorting: Pick<AccountSorting, 'unsorted'>,
): (level: string | null) => string | null {
  const byLevel = new Map(sorting.unsorted.map((u) => [u.level, u.id]));
  return (level) => (level === null ? null : (byLevel.get(level) ?? null));
}

/** The types a plugin's labels hold, root left out: one Unsorted label each (risk model §4.7). */
export function unsortedLevelsOf(
  paths: Pick<PathsDeclaration, 'grant'> | null | undefined,
): string[] {
  return (paths?.grant ?? []).filter((level) => level !== ROOT_LEVEL);
}

/**
 * How a rule reads the resource of a part the account does not list yet (risk model §6): its
 * type, its ref, the name the call gives; a rule field the call does not give is unknown
 * (`undefined`), so a rule it decides places nothing until discovery lists the resource.
 */
export function partFieldReader(
  part: Pick<Part, 'type' | 'resource'> & { readonly fields?: Part['fields'] | null },
): FieldReader {
  return (field) =>
    field === LEVEL_FIELD
      ? part.type
      : field === IDENTIFIER_FIELD
        ? part.resource
        : field === NAME_FIELD
          ? (part.fields?.[NAME_FIELD] ?? part.resource)
          : part.fields?.[field];
}

/** The rule that leaves a listed resource in Unsorted because it cannot decide (§6), or `null`. */
export interface UndecidedRule {
  /** Its position in the account's rules, from 1. */
  readonly position: number;
  /** The label it fills; `null`: a rule into no label. */
  readonly label: string | null;
  /** The field it tests that the gateway cannot read on this resource. */
  readonly field: string;
}

/**
 * The undecidable rule before the one that would catch `resource`, named as the refusal and
 * the "sort this resource" page show it: a field neither its row nor its plugin gives, or a
 * parent's name the placement does not read yet (risk model §6, §16).
 */
export function undecidedRuleOf(
  sorting: Pick<AccountSorting, 'labels' | 'rules'>,
  resource: Parameters<typeof fieldsOfResource>[0],
): UndecidedRule | null {
  const rules = rulesOf(sorting);
  const stop = undecidableRule(rules, fieldsOfResource(resource));
  if (stop === null) return null;
  const labelId = rules[stop.index]?.labelId ?? null;
  const label = sorting.labels.find((l) => l.id === labelId)?.name ?? null;
  return { position: stop.index + 1, label, field: stop.field };
}
