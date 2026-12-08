/**
 * A catalog projected on one account's labels at the levels that qualify risks (risk
 * model §4.4, §4.6; ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths,
 * amendment "Gmail's correspondents qualify its permissions").
 *
 * An entry `qualified_by` a level (Gmail's `correspondent`) is accepted per label of that
 * level of the account, and for what no label is given to (`NOT_LABELLED`): the catalog
 * cannot list the owner's words, so the projection writes them in `acceptable_in_envs`,
 * and every reader of a label-scoped entry (enumeration, issuance, the authority) reads
 * the account's ids. A macro-action holding such entries is offered once per label, under
 * its `per_label` name ("Draft to partners"), each with its own trust level; the entries
 * it holds that no label qualifies stay in a macro-action of its own name.
 *
 * Pure and browser-safe.
 */
import type { MacroAction, RiskCatalog, RiskEntry } from '@vaubaan/shared';
import { NOT_LABELLED } from '@vaubaan/shared/label-pattern';

/** How a person reads `NOT_LABELLED` in a macro-action's name: "Send to anyone not labelled". */
export const NOT_LABELLED_WORDS = 'anyone not labelled';

/** The id of the macro-action offered for one label: `draft[partners]`. */
export function perLabelMacroActionId(actionId: string, label: string): string {
  return `${actionId}[${label}]`;
}

/** The labels of the account at one level, by name, in the account's order. */
export type QualifierLabelsOf = (level: string) => readonly string[];

/** Whether some entry of the catalog is qualified by the labels of a level. Pure. */
export function hasQualifiedEntries(catalog: Pick<RiskCatalog, 'risks'>): boolean {
  return catalog.risks.some((entry) => typeof entry.qualified_by === 'string');
}

/**
 * The catalog as one account reads it: each `qualified_by` entry acceptable for every
 * label `labelsOf` gives its level and for `NOT_LABELLED`; each macro-action holding such
 * entries split into one per label. A catalog without such an entry is returned as is.
 * Pure.
 */
export function withQualifierLabels(
  catalog: RiskCatalog,
  labelsOf: QualifierLabelsOf,
): RiskCatalog {
  if (!hasQualifiedEntries(catalog)) return catalog;
  const qualifiersOf = (level: string): string[] => [
    ...labelsOf(level).filter((name) => name !== NOT_LABELLED),
    NOT_LABELLED,
  ];
  const risks = catalog.risks.map((entry): RiskEntry =>
    typeof entry.qualified_by === 'string'
      ? { ...entry, acceptable_in_envs: qualifiersOf(entry.qualified_by) }
      : entry,
  );
  const levelOf = new Map(
    catalog.risks.flatMap((entry) =>
      typeof entry.qualified_by === 'string' ? [[entry.id, entry.qualified_by] as const] : [],
    ),
  );
  const macro_actions = (catalog.macro_actions ?? []).flatMap((action): MacroAction[] => {
    const qualified = action.entries.filter((entry) => levelOf.has(entry.risk_id));
    if (qualified.length === 0) return [action];
    const plain = action.entries.filter((entry) => !levelOf.has(entry.risk_id));
    const level = levelOf.get(qualified[0]!.risk_id)!;
    const { per_label: perLabel, ...rest } = action;
    const name = perLabel ?? `${action.label} {label}`;
    return [
      ...(plain.length > 0 ? [{ ...rest, entries: plain }] : []),
      ...qualifiersOf(level).map((label) => ({
        ...rest,
        id: perLabelMacroActionId(action.id, label),
        label: name.replace('{label}', label === NOT_LABELLED ? NOT_LABELLED_WORDS : label),
        qualifier: label,
        entries: qualified,
      })),
    ];
  });
  return { ...catalog, risks, macro_actions };
}
