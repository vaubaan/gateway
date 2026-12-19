/**
 * The pure pieces of an edit of an account's sorting (`sorting-service.ts`): the draft read over
 * the sorting now, the rights kept through a rename, the type a label is written with, the
 * sorting as the audit keeps it, and the catalog the rights are written from.
 */
import { readsLabelsOnPath, type PathsDeclaration, type PluginRegistry } from '@vaubaan/plugin-sdk';
import { hasQualifiedEntries } from '@vaubaan/policy-engine';

import { catalogOfAccount } from '../../lib/authority/catalog-authority';
import { enumerateCatalog } from '../../lib/missions/catalog-view';
import { macroActionsOf } from '../../lib/missions/macro-actions';
import type { SortingCatalogView } from '../../lib/labels/rights';
import { newLabelKey, type PreviewRules } from '../../lib/labels/sorting-preview';
import type { Store } from '../store';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { AccountRecord } from '../store/types';
import { catalogOfPlugin, levelScopeOfActions } from './actions-catalog';
import { levelScopeOf } from './level-scope';
import type { SortingDraft, SortingDraftRight } from './sorting-service';

/** A draft the account's sorting cannot take: its message is the user's. */
export class DraftError extends Error {}

/**
 * The type an owner's label is written with: the one the draft names on a plugin granting two
 * levels (`draftLevelIssue` checked it), the grant's one level on a plugin granting one; `null`
 * only when the plugin is not loaded (the next start writes it).
 */
export function writtenLevel(
  paths: Pick<PathsDeclaration, 'grant'> | null | undefined,
  drafted: string | null,
): string {
  const grant = paths?.grant ?? [];
  const level = grant.length > 1 ? drafted : (grant[0] ?? null);
  // draftLevelIssue refused the draft before: a label always gets its type.
  if (level === null) throw new Error('a label is saved without its type');
  return level;
}

export function labelNames(sorting: AccountSorting): Map<string, string> {
  return new Map(sorting.labels.map((l) => [l.id, l.name]));
}

export function namedRights(sorting: AccountSorting): SortingDraftRight[] {
  const nameOf = labelNames(sorting);
  return sorting.rights.flatMap(({ labelId, ...right }) => {
    const label = nameOf.get(labelId);
    return label === undefined ? [] : [{ ...right, label }];
  });
}

/** The rights of the sorting now, under each label's name in the draft; a deleted label's go. */
export function keptRights(sorting: AccountSorting, draft: SortingDraft): SortingDraftRight[] {
  const nameOf = new Map<string, string>(
    sorting.labels.filter((l) => l.builtin !== null).map((l) => [l.id, l.name]),
  );
  for (const label of draft.labels) {
    const id =
      label.id ?? sorting.labels.find((l) => l.builtin === null && l.name === label.name)?.id;
    if (id !== undefined) nameOf.set(id, label.name);
  }
  return sorting.rights.flatMap(({ labelId, ...right }) => {
    const label = nameOf.get(labelId);
    return label === undefined ? [] : [{ ...right, label }];
  });
}

/**
 * The draft's rules over label keys, and each draft label's key: its id when it has one or
 * keeps a name, `new:<name>` otherwise. Refuses a rule naming no label of the draft, a field
 * the plugin does not declare, an id that is not one of the account's user labels.
 */
export function draftRules(
  sorting: AccountSorting,
  draft: SortingDraft,
  fields: ReadonlySet<string>,
): { rules: PreviewRules; keyOf: Map<string, string> } {
  const userIds = new Set(sorting.labels.filter((l) => l.builtin === null).map((l) => l.id));
  const keyOf = new Map<string, string>();
  for (const label of sorting.labels) if (label.builtin !== null) keyOf.set(label.name, label.id);
  const claimed = new Set(draft.labels.flatMap((l) => (l.id === undefined ? [] : [l.id])));
  for (const label of draft.labels) {
    if (label.id !== undefined && !userIds.has(label.id)) {
      throw new DraftError(`${label.id} is not a label of this account`);
    }
    const byName = sorting.labels.find(
      (l) => l.builtin === null && l.name === label.name && !claimed.has(l.id),
    );
    keyOf.set(label.name, label.id ?? byName?.id ?? newLabelKey(label.name));
  }
  const levelOfName = new Map(draft.labels.map((l) => [l.name, l.level ?? null]));
  const rules = draft.rules.map((rule) => {
    for (const c of rule.conditions) {
      if (!fields.has(c.field)) throw new DraftError(`a condition cannot test "${c.field}" here`);
    }
    if (rule.label !== null && !keyOf.has(rule.label)) {
      throw new DraftError(`no label is named ${rule.label}`);
    }
    const level =
      rule.label === null ? (rule.level ?? null) : (levelOfName.get(rule.label) ?? null);
    return {
      labelId: rule.label === null ? null : (keyOf.get(rule.label) as string),
      operator: rule.operator,
      conditions: rule.conditions,
      ...(level === null ? {} : { level }),
    };
  });
  return { rules, keyOf };
}

/** The sorting as the audit keeps it: labels by name, rules in order, rights by label name. */
export function auditedSorting(sorting: AccountSorting) {
  const nameOf = labelNames(sorting);
  return {
    labels: sorting.labels
      .filter((l) => l.builtin === null)
      .map((l) => ({ id: l.id, name: l.name })),
    rules: sorting.rules.map((r) => ({
      label: r.labelId === null ? null : (nameOf.get(r.labelId) ?? null),
      operator: r.operator,
      conditions: r.conditions,
    })),
    rights: namedRights(sorting),
  };
}

/** An account's catalog as the rights editor reads it; empty when its plugin is not loaded. */
export function sortingCatalogOf(
  registry: Pick<PluginRegistry, 'get'>,
  labels: Pick<Store['labels'], 'labelsOf'>,
  account: Pick<AccountRecord, 'id' | 'service'>,
): SortingCatalogView {
  const plugin = registry.get(account.service)?.plugin;
  if (!plugin) return { risks: [], macro_actions: [], label_on_call: false, level_scope: null };
  if (plugin.actions !== undefined && plugin.resourceTypes !== undefined) {
    // SDK 6: the actions, one group each, by type (`actions-catalog.ts`).
    const catalog = catalogOfPlugin(plugin);
    return {
      risks: enumerateCatalog(catalog),
      macro_actions: macroActionsOf(catalog),
      label_on_call: false,
      level_scope: levelScopeOfActions({
        actions: plugin.actions,
        resourceTypes: plugin.resourceTypes,
      }),
    };
  }
  const catalog = hasQualifiedEntries(plugin.catalog)
    ? catalogOfAccount(plugin.catalog, labels.labelsOf(account.id))
    : plugin.catalog;
  const risks = enumerateCatalog(catalog);
  return {
    risks,
    macro_actions: macroActionsOf(catalog),
    label_on_call: readsLabelsOnPath(plugin.paths),
    level_scope: levelScopeOf(plugin, risks),
  };
}
