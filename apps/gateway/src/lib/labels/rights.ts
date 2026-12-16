/**
 * Each label's rights as the account's rules page holds them before saving, pure (spec §4.2:
 * "each with its rights (macro-actions at a trust level, opened line by line: action, gate,
 * quota and period)"; risk model §4.6; ADR each-label-carries-its-rights-a-mission-picks-labels).
 *
 * A macro-action opened at a trust level writes the lines the mission form's own functions
 * prefill (`prefillOfTrustLevels`), as an owner sees the account: the whole catalog granted,
 * every row resolvable; each line is then changed by hand. The lines of an action qualified by
 * the call (Vercel's production, preview, development) stay apart, production first, so a
 * label can let preview run freely while production asks first.
 */
import type { RiskId } from '@vaubaan/shared';

import type { MacroAction } from '@vaubaan/shared';

import {
  defaultLineOf,
  macroActionOfRisk,
  prefillOfTrustLevels,
  TRUST_LEVELS,
  type TrustLevel,
} from '../missions/macro-actions';
import type { CatalogRisk, LabelActionLine, LabelRight } from '../missions/model';

/**
 * The account's risks and macro-actions (Gmail's per label of a level that qualifies them),
 * and whether a call names its service labels (Vercel's `env[...]`): what a label's rights are
 * written from, the same catalog a mission reads.
 */
export interface SortingCatalogView {
  readonly risks: readonly CatalogRisk[];
  readonly macro_actions: readonly MacroAction[];
  readonly label_on_call: boolean;
  /**
   * The permissions each level of the plugin's tree decides (ADR
   * a-plugin-declares-its-resource-tree-from-root): root's, then each grant level's, the
   * permissions of the macro-actions the plugin declares at that level and the fallback where
   * it is offered. A label's card shows its level's only (`scopeOfLabel`). `null`: every
   * permission (no plugin loaded); absent likewise.
   */
  readonly level_scope?: Readonly<Record<string, readonly RiskId[]>> | null;
}

/** The period a quota is counted over when a trust level opens a line: a day. */
export const DAY_SECONDS = 86_400;

/** The periods a line's quota may be counted over, shortest first. */
export const RIGHT_PERIODS = [3600, DAY_SECONDS, 7 * DAY_SECONDS, 30 * DAY_SECONDS] as const;

export type RightGate = 'auto' | 'approval';

/** One line of a label's rights in the draft; `label` is the draft's key of the label. */
export interface DraftRight {
  readonly label: string;
  readonly riskId: RiskId;
  readonly gate: RightGate;
  readonly quota: number;
  readonly periodSeconds: number;
  readonly rateLimit: number;
  readonly rateWindowSeconds: number;
}

/** The environments read as production, which come first among an action's lines. */
const PRODUCTION = new Set(['prod', 'production', 'live']);

/**
 * The lines of every macro-action given here at a trust level, for the label `label`, as the
 * mission form prefills them on an account its owner holds whole.
 */
export function rightsAtTrustLevels(
  catalog: SortingCatalogView,
  levels: Readonly<Record<string, TrustLevel>>,
  label: string,
): DraftRight[] {
  const { lines } = prefillOfTrustLevels(
    {
      risks: catalog.risks,
      authority: catalog.risks.map((r) => r.risk_id),
      // An owner writes the rights of every environment, whatever the label holds today.
      label_on_call: true,
      macro_actions: catalog.macro_actions,
    },
    levels,
    [],
  );
  return lines.map((line) => ({
    label,
    riskId: line.risk_id,
    gate: line.gate === 'auto' ? 'auto' : 'approval',
    quota: line.quota,
    periodSeconds: DAY_SECONDS,
    rateLimit: line.rate_limit.max,
    rateWindowSeconds: line.rate_limit.window_seconds,
  }));
}

/**
 * The label's rights with one macro-action opened at a trust level: that action's lines
 * replaced by what the trust level writes, every other line kept; `null` closes it.
 */
export function withMacroAction(
  rights: readonly DraftRight[],
  catalog: SortingCatalogView,
  label: string,
  actionId: string,
  level: TrustLevel | null,
): DraftRight[] {
  const ofAction = new Set(
    catalog.risks
      .filter((risk) => macroActionOfRisk(catalog, risk)?.id === actionId)
      .map((risk) => risk.risk_id),
  );
  const kept = rights.filter((r) => r.label !== label || !ofAction.has(r.riskId));
  if (level === null) return kept;
  return [...kept, ...rightsAtTrustLevels(catalog, { [actionId]: level }, label)];
}

/** The label's rights with every macro-action at the same trust level. */
export function openedAt(
  rights: readonly DraftRight[],
  catalog: SortingCatalogView,
  label: string,
  level: TrustLevel,
): DraftRight[] {
  const levels = Object.fromEntries(catalog.macro_actions.map((a) => [a.id, level]));
  return [
    ...rights.filter((r) => r.label !== label),
    ...rightsAtTrustLevels(catalog, levels, label),
  ];
}

/** A macro-action with the label's lines under it, in the catalog's order. */
export interface ActionLines {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly lines: readonly { readonly right: DraftRight; readonly risk: CatalogRisk }[];
}

/**
 * The label's lines grouped by macro-action, catalog order, the lines of one action qualified
 * by the call side by side with production first. A line whose risk the catalog no longer
 * lists is dropped from the view (the server refuses it).
 */
export function linesByAction(
  rights: readonly DraftRight[],
  catalog: SortingCatalogView,
  label: string,
): ActionLines[] {
  const index = new Map(catalog.risks.map((risk, i) => [risk.risk_id, i] as const));
  const firstOfBase = new Map<RiskId, number>();
  catalog.risks.forEach((risk, i) => {
    if (!firstOfBase.has(risk.base_id)) firstOfBase.set(risk.base_id, i);
  });
  const riskOf = new Map(catalog.risks.map((risk) => [risk.risk_id, risk] as const));
  const order = (risk: CatalogRisk): [number, number, number] => [
    firstOfBase.get(risk.base_id) ?? 0,
    risk.env !== null && PRODUCTION.has(risk.env) ? 0 : 1,
    index.get(risk.risk_id) ?? 0,
  ];
  const mine = rights
    .filter((r) => r.label === label)
    .flatMap((right) => {
      const risk = riskOf.get(right.riskId);
      return risk ? [{ right, risk }] : [];
    })
    .sort((a, b) => {
      const [x, y] = [order(a.risk), order(b.risk)];
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    });
  return catalog.macro_actions.flatMap((action) => {
    const lines = mine.filter(({ risk }) => macroActionOfRisk(catalog, risk)?.id === action.id);
    return lines.length === 0
      ? []
      : [{ id: action.id, label: action.label, description: action.description, lines }];
  });
}

/** One line changed by hand. */
export function withRight(
  rights: readonly DraftRight[],
  label: string,
  riskId: RiskId,
  change: Partial<Pick<DraftRight, 'gate' | 'quota' | 'periodSeconds'>> | null,
): DraftRight[] {
  if (change === null) return rights.filter((r) => r.label !== label || r.riskId !== riskId);
  return rights.map((r) => (r.label === label && r.riskId === riskId ? { ...r, ...change } : r));
}

/** "2 run freely, 3 ask first", or that the label is closed. */
export function rightsSummary(
  rights: readonly DraftRight[],
  label: string,
): {
  readonly free: number;
  readonly ask: number;
} {
  const mine = rights.filter((r) => r.label === label);
  return {
    free: mine.filter((r) => r.gate === 'auto').length,
    ask: mine.filter((r) => r.gate === 'approval').length,
  };
}

/** A right as `actionLinesOf` reads it: a label's, or a mission's line of that label. */
export type ActionRight = Pick<LabelRight, 'risk_id' | 'gate' | 'quota' | 'rate_limit'> & {
  readonly period_seconds?: number;
};

/** A line's identity as a trust level writes it: risk, gate, quota, period and rate. */
function lineKey(line: {
  readonly riskId: RiskId;
  readonly gate: string;
  readonly quota: number;
  readonly periodSeconds: number;
  readonly rateLimit: number;
  readonly rateWindowSeconds: number;
}): string {
  return [
    line.riskId,
    line.gate,
    line.quota,
    line.periodSeconds,
    line.rateLimit,
    line.rateWindowSeconds,
  ].join('|');
}

/**
 * A label's rights read per macro-action, catalog order (spec §4.2): for each action the label
 * has lines of, the trust level whose lines they are exactly (`rightsAtTrustLevels`, what the
 * rules page writes when an owner opens it), or `null` when an owner changed them by hand; and
 * its permissions that ask first. A line whose permission no action holds is not read here.
 */
export function actionLinesOf(
  catalog: SortingCatalogView,
  rights: readonly ActionRight[],
): LabelActionLine[] {
  const actionOf = new Map<RiskId, string>();
  for (const risk of catalog.risks) {
    const action = macroActionOfRisk(catalog, risk);
    if (action) actionOf.set(risk.risk_id, action.id);
  }
  return catalog.macro_actions.flatMap((action): LabelActionLine[] => {
    const mine = rights.filter((r) => actionOf.get(r.risk_id) === action.id);
    if (mine.length === 0) return [];
    const keys = new Set(
      mine.map((r) =>
        lineKey({
          riskId: r.risk_id,
          gate: r.gate === 'auto' ? 'auto' : 'approval',
          quota: r.quota,
          // No period never matches a trust level, which always counts over a day.
          periodSeconds: r.period_seconds ?? -1,
          rateLimit: r.rate_limit.max,
          rateWindowSeconds: r.rate_limit.window_seconds,
        }),
      ),
    );
    const level =
      TRUST_LEVELS.find((candidate) => {
        const written = rightsAtTrustLevels(catalog, { [action.id]: candidate }, '');
        return written.length === keys.size && written.every((line) => keys.has(lineKey(line)));
      }) ?? null;
    const asks = new Set(mine.filter((r) => r.gate === 'approval').map((r) => r.risk_id));
    const granted = new Set(mine.map((r) => r.risk_id));
    return [
      {
        id: action.id,
        label: action.label,
        description: action.description,
        trust_level: level,
        asks_first: catalog.risks.filter((risk) => asks.has(risk.risk_id)).map((r) => r.risk_id),
        risk_ids: catalog.risks.filter((risk) => granted.has(risk.risk_id)).map((r) => r.risk_id),
      },
    ];
  });
}

/** A row of a label's rights card: a macro-action, its trust level, and its lines' gates. */
export interface ActionRow {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** The trust level its lines are exactly, `custom` when changed by hand, `null`: none. */
  readonly level: TrustLevel | 'custom' | null;
  readonly free: number;
  readonly ask: number;
}

/**
 * The label's rights as the account page's card reads them (the mission card of 2.0.0-alpha.47):
 * one row per macro-action of the catalog, ticked when the label has a line of it, at the trust
 * level whose lines they are (`actionLinesOf`), else Custom.
 */
export function actionRowsOf(
  rights: readonly DraftRight[],
  catalog: SortingCatalogView,
  label: string,
): ActionRow[] {
  const mine = rights.filter((r) => r.label === label);
  const read = actionLinesOf(
    catalog,
    mine.map((r) => ({
      risk_id: r.riskId,
      gate: r.gate,
      quota: r.quota,
      rate_limit: { max: r.rateLimit, window_seconds: r.rateWindowSeconds },
      period_seconds: r.periodSeconds,
    })),
  );
  const byAction = linesByAction(rights, catalog, label);
  return catalog.macro_actions.map((action) => {
    const lines = byAction.find((a) => a.id === action.id)?.lines ?? [];
    const line = read.find((l) => l.id === action.id);
    return {
      id: action.id,
      label: action.label,
      description: action.description,
      level: line ? (line.trust_level ?? 'custom') : null,
      free: lines.filter((l) => l.right.gate === 'auto').length,
      ask: lines.filter((l) => l.right.gate === 'approval').length,
    };
  });
}

/** Every permission of a macro-action with the label's line of it, `null` when left out. */
export interface CustomLine {
  readonly risk: CatalogRisk;
  readonly right: DraftRight | null;
}

/**
 * A macro-action opened as Custom: each of its permissions, in the catalog's order with
 * production first, and the label's line of it or `null`. A deprecated permission is listed
 * only while the label still has a line of it.
 */
export function customLinesOf(
  rights: readonly DraftRight[],
  catalog: SortingCatalogView,
  label: string,
  actionId: string,
): CustomLine[] {
  const mine = new Map(rights.filter((r) => r.label === label).map((r) => [r.riskId, r] as const));
  const index = new Map(catalog.risks.map((risk, i) => [risk.risk_id, i] as const));
  const firstOfBase = new Map<RiskId, number>();
  catalog.risks.forEach((risk, i) => {
    if (!firstOfBase.has(risk.base_id)) firstOfBase.set(risk.base_id, i);
  });
  const key = (risk: CatalogRisk): [number, number, number] => [
    firstOfBase.get(risk.base_id) ?? 0,
    risk.env !== null && PRODUCTION.has(risk.env) ? 0 : 1,
    index.get(risk.risk_id) ?? 0,
  ];
  return catalog.risks
    .filter(
      (risk) =>
        macroActionOfRisk(catalog, risk)?.id === actionId &&
        (!risk.deprecated || mine.has(risk.risk_id)),
    )
    .sort((a, b) => {
      const [x, y] = [key(a), key(b)];
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    })
    .map((risk) => ({ risk, right: mine.get(risk.risk_id) ?? null }));
}

/**
 * One permission set by hand from Custom: runs freely, asks first, or left out (`null`). A
 * permission left out until now starts at the catalog's base budget, counted over a day.
 */
export function withBehaviour(
  rights: readonly DraftRight[],
  catalog: SortingCatalogView,
  label: string,
  risk: CatalogRisk,
  gate: RightGate | null,
): DraftRight[] {
  if (gate === null) return withRight(rights, label, risk.risk_id, null);
  if (rights.some((r) => r.label === label && r.riskId === risk.risk_id)) {
    return withRight(rights, label, risk.risk_id, { gate });
  }
  const start = defaultLineOf(catalog, {}, risk);
  if (start === null) return [...rights];
  return [
    ...rights,
    {
      label,
      riskId: risk.risk_id,
      gate,
      quota: start.quota,
      periodSeconds: DAY_SECONDS,
      rateLimit: start.rate_limit.max,
      rateWindowSeconds: start.rate_limit.window_seconds,
    },
  ];
}
