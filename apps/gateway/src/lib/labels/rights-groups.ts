/**
 * A label's rights as one list of groups, the same for the account page's label cards (edit)
 * and the mission's "Details" (read), pure (spec §4.2: "each with its rights (macro-actions at a
 * trust level, opened line by line: action, gate, quota and period)").
 *
 * A group is a macro-action of the catalog: its name and description, the trust level its lines
 * are exactly (`custom` once changed by hand, `null` when the label grants none of it), what runs
 * freely and what asks first, and each permission with its behaviour and limit. The edit mode
 * lists every permission of a group, those left out included; the read mode only what the label
 * grants (`granted`).
 */
import { ROOT_LEVEL, type RiskId } from '@vaubaan/shared';

import type { TrustLevel } from '../missions/macro-actions';
import type { CatalogRisk } from '../missions/model';
import { actionRowsOf, customLinesOf, type DraftRight, type SortingCatalogView } from './rights';

/** One permission of a group: its behaviour (`null`: left out) and its limit. */
export interface RightsLine {
  readonly riskId: RiskId;
  /** Its catalog label, with " · <env>" when the permission names one; its id once retired. */
  readonly name: string;
  readonly gate: 'auto' | 'approval' | null;
  /** `null` when left out. */
  readonly quota: number | null;
  /** The period its quota counts over; absent on a mission's line that counts over its own. */
  readonly periodSeconds?: number;
}

/** One macro-action of a label. */
export interface RightsGroup {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** The trust level its lines are exactly; `custom` when changed by hand; `null`: none granted. */
  readonly level: TrustLevel | 'custom' | null;
  readonly free: number;
  readonly ask: number;
  readonly lines: readonly RightsLine[];
}

function nameOf(risk: Pick<CatalogRisk, 'label' | 'env'>): string {
  return risk.env ? `${risk.label} · ${risk.env}` : risk.label;
}

/**
 * The permissions a label can decide: those of its level (`SortingCatalogView.level_scope`).
 * `level` is the label's (`root` for the built-in one); `null` for an owner's label whose level
 * is not set on a plugin granting two levels: every grant level's. `null` scope: every one.
 */
export function scopeOfLabel(
  catalog: Pick<SortingCatalogView, 'level_scope'>,
  level: string | null,
): ReadonlySet<RiskId> | null {
  const scope = catalog.level_scope;
  if (!scope) return null;
  if (level !== null) return new Set(scope[level] ?? []);
  return new Set(
    Object.entries(scope)
      .filter(([at]) => at !== ROOT_LEVEL)
      .flatMap(([, ids]) => ids),
  );
}

/** The catalog as a label can decide it: only the permissions of its scope, and their groups. */
export function catalogInScope(
  catalog: SortingCatalogView,
  scope: ReadonlySet<RiskId> | null,
): SortingCatalogView {
  if (scope === null) return catalog;
  return { ...catalog, risks: catalog.risks.filter((r) => scope.has(r.risk_id)) };
}

/**
 * The groups of a label being edited on the account page, catalog order: every macro-action
 * holding a permission of its scope, each with all of them.
 */
export function groupsOfDraft(
  rights: readonly DraftRight[],
  catalog: SortingCatalogView,
  labelKey: string,
  /** The label's level (`scopeOfLabel`). */
  level: string | null,
): RightsGroup[] {
  const scoped = catalogInScope(catalog, scopeOfLabel(catalog, level));
  const mine = rights.filter(
    (r) => r.label === labelKey && scoped.risks.some((risk) => risk.risk_id === r.riskId),
  );
  return actionRowsOf(mine, scoped, labelKey).flatMap((row): RightsGroup[] => {
    const lines = customLinesOf(mine, scoped, labelKey, row.id);
    if (lines.length === 0) return [];
    return [
      {
        id: row.id,
        label: row.label,
        description: row.description,
        level: row.level,
        free: row.free,
        ask: row.ask,
        lines: lines.map(({ risk, right }) => ({
          riskId: risk.risk_id,
          name: nameOf(risk),
          gate: right?.gate ?? null,
          quota: right?.quota ?? null,
          ...(right ? { periodSeconds: right.periodSeconds } : {}),
        })),
      },
    ];
  });
}

/** A label as the mission reads it: its rights, and its actions with their descriptions. */
export interface ReadLabel {
  readonly rights: readonly {
    readonly risk_id: RiskId;
    readonly gate: 'auto' | 'approval';
    readonly quota: number;
    readonly period_seconds?: number;
  }[];
  readonly actions: readonly {
    readonly id: string;
    readonly label: string;
    readonly description?: string;
    readonly risk_ids: readonly RiskId[];
  }[];
}

/**
 * The groups of a label a mission picks, catalog order: only what it grants. A right no
 * macro-action holds (a catalog that dropped it) falls in `other`, after what that group has.
 */
export function groupsOfLabel(
  risks: readonly Pick<CatalogRisk, 'risk_id' | 'label' | 'env'>[],
  label: ReadLabel,
  other: { readonly id: string; readonly label: string },
): RightsGroup[] {
  const rightOf = new Map(label.rights.map((r) => [r.risk_id, r] as const));
  const riskOf = new Map(risks.map((r) => [r.risk_id, r] as const));
  const groups = label.actions.map((a) => ({
    id: a.id,
    label: a.label,
    description: a.description ?? '',
    ids: [...a.risk_ids],
  }));
  const placed = new Set(groups.flatMap((g) => g.ids));
  const known = new Set(risks.map((r) => r.risk_id));
  const rest = [
    ...risks.filter((r) => rightOf.has(r.risk_id) && !placed.has(r.risk_id)).map((r) => r.risk_id),
    ...label.rights
      .filter((r) => !known.has(r.risk_id) && !placed.has(r.risk_id))
      .map((r) => r.risk_id),
  ];
  if (rest.length > 0) {
    const found = groups.find((g) => g.id === other.id);
    if (found) found.ids.push(...rest);
    else groups.push({ id: other.id, label: other.label, description: '', ids: rest });
  }
  return groups.flatMap((g): RightsGroup[] => {
    const lines = g.ids.flatMap((id): RightsLine[] => {
      const right = rightOf.get(id);
      if (!right) return [];
      const risk = riskOf.get(id);
      return [
        {
          riskId: id,
          name: risk ? nameOf(risk) : id,
          gate: right.gate,
          quota: right.quota,
          ...(right.period_seconds === undefined ? {} : { periodSeconds: right.period_seconds }),
        },
      ];
    });
    if (lines.length === 0) return [];
    const free = lines.filter((l) => l.gate === 'auto').length;
    return [
      {
        id: g.id,
        label: g.label,
        description: g.description,
        level: 'custom',
        free,
        ask: lines.length - free,
        lines,
      },
    ];
  });
}

/** What the read mode shows: the granted lines, the groups granting one. */
export function granted(groups: readonly RightsGroup[]): RightsGroup[] {
  return groups.flatMap((g) => {
    const lines = g.lines.filter((l) => l.gate !== null);
    return lines.length === 0 ? [] : [{ ...g, lines }];
  });
}

/** The tone of a group's summary chip: all free, all ask, both, or none granted. */
export type GroupTone = 'free' | 'ask' | 'mixed' | 'closed';

export function toneOf(group: Pick<RightsGroup, 'free' | 'ask'>): GroupTone {
  if (group.free + group.ask === 0) return 'closed';
  return group.ask === 0 ? 'free' : group.free === 0 ? 'ask' : 'mixed';
}
