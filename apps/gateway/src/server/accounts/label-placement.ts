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
 * What of a plugin's declaration says where a resource's fields are read; its `grant` gives
 * the type of a resource discovery listed without one on a plugin granting one level.
 */
export type FieldSources =
  | (Pick<PathsDeclaration, 'ruleFields' | 'serviceLabels'> &
      Partial<Pick<PathsDeclaration, 'grant'>>)
  | null;

/**
 * A resource's type as the rules read it: the level discovery listed it at; on a plugin
 * granting one level, that level when discovery gave none (a resource listed before types
 * were recorded), so a rule of a typed label still catches it.
 */
export function levelOfResource(
  sources: FieldSources,
  level: string | null | undefined,
): string | null {
  if (level != null) return level;
  const grant = sources?.grant ?? [];
  return grant.length === 1 ? (grant[0] ?? null) : null;
}

/**
 * A resource's value for a rule's field: its name, its identifier, the level discovery
 * listed it at, the field discovery gave it (SDK 6, `Resource.fields`), else the source its plugin declares for the field (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-14): the
 * service label discovery gave it at that level, else the field's stated default; or a
 * key of its metadata. A field neither given nor declared is unknown (`undefined`): a rule it
 * decides places nothing (risk model §6).
 */
export function fieldsOfResource(
  sources: FieldSources,
  resource: Pick<
    AccountResourceRecord,
    'ref' | 'displayName' | 'serviceLabel' | 'level' | 'metadata'
  > &
    Partial<Pick<AccountResourceRecord, 'fields'>>,
): FieldReader {
  return resourceFields(resource, (field) => {
    if (field === LEVEL_FIELD) return levelOfResource(sources, resource.level);
    // SDK 6: the rule fields discovery gave it (risk model §6 step 2).
    const discovered = resource.fields?.[field];
    if (discovered !== undefined) return discovered;
    const declared = sources?.ruleFields?.find((f) => f.name === field);
    // Neither given nor declared (a field of the parent type, a field the plugin does not
    // read): unknown, so a rule it decides is undecidable and places nothing (§6 step 3).
    if (!declared) return undefined;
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
 * type on an account with two: a rule catches only resources of that type; a rule into
 * Unsorted (`labelId` null), only resources of its Unsorted label's type.
 */
export function rulesOf(
  sorting: Pick<AccountSorting, 'labels' | 'rules'>,
  sources: GrantSource,
): SortingRule[] {
  const twoTypes = (sources?.grant?.length ?? 0) > 1;
  return withLabelLevels(
    sorting.rules.map((rule) => ({
      labelId: rule.labelId,
      operator: rule.operator,
      conditions: rule.conditions,
      ...(twoTypes && rule.labelId === null && rule.level !== null ? { level: rule.level } : {}),
    })),
    labelLevelsOf(sorting, sources),
  );
}

/** Where a plugin says which levels a mission ticks: its `paths`, or none. */
export type GrantSource = Partial<Pick<PathsDeclaration, 'grant'>> | null | undefined;

/**
 * The resource type each owner's label of the sorting holds, by id, on an account whose plugin
 * grants two types: there a rule catches only resources of its label's type. `null` on a plugin
 * granting one type, where every resource is of it, and for the built-in label root.
 */
export function labelLevelsOf(
  sorting: Pick<AccountSorting, 'labels'>,
  sources: GrantSource,
): (id: string) => string | null {
  if ((sources?.grant?.length ?? 0) < 2) return () => null;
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
  sources: FieldSources,
  sorting: AccountSorting,
  discovered: readonly AccountResourceRecord[],
  isSelf: (r: AccountResourceRecord) => boolean,
  rootType: string | undefined,
): Map<string, AccountResourceRecord[]> {
  const rules = rulesOf(sorting, sources);
  const unsortedOf = unsortedLabelsOf(sorting);
  const rootLabel = sorting.labels.find((l) => l.builtin === 'root')?.id;
  const byLabel = new Map<string, AccountResourceRecord[]>();
  for (const resource of discovered) {
    // A stale resource keeps its placement (risk model §8): the service says it is gone.
    if (isSelf(resource)) continue;
    const onRoot = rootType !== undefined && resource.level === rootType ? rootLabel : undefined;
    const placed = onRoot ?? labelOfResource(rules, fieldsOfResource(sources, resource));
    const labelId = placed ?? unsortedOf(levelOfResource(sources, resource.level));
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
  sources: FieldSources,
  resource: Parameters<typeof fieldsOfResource>[1],
): UndecidedRule | null {
  const rules = rulesOf(sorting, sources);
  const stop = undecidableRule(rules, fieldsOfResource(sources, resource));
  if (stop === null) return null;
  const labelId = rules[stop.index]?.labelId ?? null;
  const label = sorting.labels.find((l) => l.id === labelId)?.name ?? null;
  return { position: stop.index + 1, label, field: stop.field };
}
