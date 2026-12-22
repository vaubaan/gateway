/**
 * The facts the site's drawings are drawn from (`apps/website/drawings/`):
 * for the services of the two worked projects, every macro-action with its
 * permissions, their row, base budget and gates by trust level; for the whole
 * catalog, the counts. `scripts/drawing-facts.ts` writes them to
 * `drawings/facts.json`, which `drawings/gen.py` reads; a test fails when the
 * committed file no longer matches the catalogs, so a drawing never shows a
 * permission, a row or a limit the catalog has changed.
 *
 * The drawings still tell the SDK 5 model (macro-actions, permissions, planes): these facts
 * are read from each loaded plugin's own risk catalog here, not from the service page's
 * data, which is SDK 6 only (website spec §2.3). They go when the drawings are redrawn.
 */
import type { RiskEntry, ServicePlugin } from '@vaubaan/plugin-sdk';
import {
  ANYTHING_ELSE_MACRO_ACTION,
  macroActionsOf,
  reasonOf,
  resolveVector,
  rowOf,
  TRUST_LEVEL_GATES,
} from '@vaubaan/policy-engine';

/** The services the two worked projects use (website spec §2.1). */
export const DRAWN_SERVICES = ['github', 'supabase', 'gmail', 'notion', 'google-calendar'] as const;

export const DRAWING_FACTS_FILE = 'apps/website/drawings/facts.json';

export interface DrawnEntry {
  readonly id: string;
  readonly row: number;
  /** The branch of the tree that put it on its row; null in row 1. */
  readonly reason: string | null;
  readonly quota: number;
  readonly careful: string | null;
  readonly trusting: string | null;
  readonly autonomous: string | null;
  readonly envs: readonly string[] | null;
  /**
   * The labels whose own vector (`vector_overrides`) puts the permission on
   * another row, with that row and its gates (`gmail[unlabelled].draft-to`);
   * null when none does.
   */
  readonly byLabel: Readonly<Record<string, DrawnRow>> | null;
}

/** A row and the gate each trust level gives it. */
export interface DrawnRow {
  readonly row: number;
  readonly reason: string | null;
  readonly careful: string | null;
  readonly trusting: string | null;
  readonly autonomous: string | null;
}

export interface DrawnService {
  readonly name: string;
  readonly permissions: number;
  readonly planes: readonly string[];
  readonly macroActions: readonly {
    readonly id: string;
    readonly label: string;
    readonly description: string;
    readonly entries: readonly DrawnEntry[];
  }[];
}

export interface DrawingFacts {
  readonly totals: {
    readonly services: number;
    readonly planes: number;
    readonly permissions: number;
    readonly macroActions: number;
  };
  readonly services: Readonly<Record<string, DrawnService>>;
}

/** The labels a catalog entry names: its `acceptable_in_envs`, then its `vector_overrides`. */
function labelsNamedBy(entry: RiskEntry): string[] {
  return [
    ...new Set([...(entry.acceptable_in_envs ?? []), ...Object.keys(entry.vector_overrides ?? {})]),
  ];
}

function gatesOf(row: ReturnType<typeof rowOf>) {
  return {
    careful: TRUST_LEVEL_GATES.careful[row],
    trusting: TRUST_LEVEL_GATES.trusting[row],
    autonomous: TRUST_LEVEL_GATES.autonomous[row],
  };
}

function byLabelOf(risk: RiskEntry | undefined): Readonly<Record<string, DrawnRow>> | null {
  if (!risk) return null;
  const row = rowOf(risk.vector);
  const variants = labelsNamedBy(risk)
    .map((label) => ({ label, vector: resolveVector(risk, label) }))
    .filter((v) => rowOf(v.vector) !== row);
  if (variants.length === 0) return null;
  return Object.fromEntries(
    variants.map((v) => [
      v.label,
      { row: rowOf(v.vector), reason: reasonOf(v.vector), ...gatesOf(rowOf(v.vector)) },
    ]),
  );
}

/** The catalog's own macro-actions ("Anything else" left out). */
function ownMacroActions(plugin: ServicePlugin) {
  return macroActionsOf(plugin.catalog).filter((a) => a.id !== ANYTHING_ELSE_MACRO_ACTION);
}

/** The catalog's live permissions: not the fallback, not retired. */
function permissionCount(plugin: ServicePlugin): number {
  return plugin.catalog.risks.filter((r) => r.fallback !== true && r.deprecated !== true).length;
}

export function drawingFacts(plugins: readonly ServicePlugin[]): DrawingFacts {
  const services: Record<string, DrawnService> = {};
  for (const id of DRAWN_SERVICES) {
    const plugin = plugins.find((p) => p.id === id);
    if (!plugin) throw new Error(`the drawings need the plugin '${id}'`);
    const risks = new Map(plugin.catalog.risks.map((r) => [r.id, r]));
    const order = new Map(plugin.catalog.risks.map((r, i) => [r.id, i]));
    const rank = (riskId: string): number => order.get(riskId) ?? Number.MAX_SAFE_INTEGER;
    services[id] = {
      name: plugin.displayName,
      permissions: permissionCount(plugin),
      planes: plugin.dataModel.planes.map((p) => p.slug),
      macroActions: ownMacroActions(plugin).map((m) => ({
        id: m.id,
        label: m.label,
        description: m.description,
        entries: m.entries
          .filter((e) => risks.get(e.risk_id)?.deprecated !== true)
          .sort((a, b) => rank(a.risk_id) - rank(b.risk_id))
          .map((e) => {
            const risk = risks.get(e.risk_id);
            const row = risk ? rowOf(risk.vector) : 0;
            return {
              id: e.risk_id,
              row,
              reason: risk ? reasonOf(risk.vector) : null,
              quota: e.quota,
              ...(risk
                ? gatesOf(rowOf(risk.vector))
                : { careful: null, trusting: null, autonomous: null }),
              envs: risk?.acceptable_in_envs ? [...risk.acceptable_in_envs] : null,
              byLabel: byLabelOf(risk),
            };
          }),
      })),
    };
  }
  return {
    totals: {
      services: plugins.length,
      planes: plugins.reduce((n, p) => n + p.dataModel.planes.length, 0),
      permissions: plugins.reduce((n, p) => n + permissionCount(p), 0),
      macroActions: plugins.reduce((n, p) => n + ownMacroActions(p).length, 0),
    },
    services,
  };
}
