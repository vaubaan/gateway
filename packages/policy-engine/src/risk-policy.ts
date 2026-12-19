/**
 * Risk catalog validation.
 *
 * Spec : docs/spec/gateway-risk-model.md §4, §9.
 * SDK 5.x only: removed with the 5.x contract (lot 7, last step).
 *
 * The policy layer has a single structural guardrail : `acceptable_in_envs`
 * on a catalog entry restricts which service labels can ever accept the risk
 * (`isAcceptableInEnv`). There is no project-level override and no 3-gate
 * resolution — a risk is either accepted by the mission (allow) or it isn't
 * (deny at runtime).
 */

import type { RiskCatalog } from '@vaubaan/shared';
import { isRiskId } from '@vaubaan/shared/risk-id';

import { hasFallbackRisk, indexCatalog, type IndexedRiskCatalog } from './risk-evaluator.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Catalog boot helper
// ─────────────────────────────────────────────────────────────────────────────

export interface PrepareCatalogOptions {
  /** Receives non-fatal findings (missing fallback). Defaults to `console.warn`. */
  readonly warn?: (message: string) => void;
}

/** One-call helper combining `indexCatalog` (patterns parsed, ids unique)
 *  + sanity checks (RiskId grammar, fallback risk present — see
 *  `isFallbackEntry` in risk-evaluator.ts). Used at boot by the plugin
 *  SDK's catalog loader and registry. */
export function prepareCatalog(
  catalog: RiskCatalog,
  options: PrepareCatalogOptions = {},
): IndexedRiskCatalog {
  const warn = options.warn ?? ((message: string) => console.warn(message));
  const indexed = indexCatalog(catalog);
  for (const { entry } of indexed.entries) {
    if (!isRiskId(entry.id)) {
      throw new Error(
        `Risk id '${entry.id}' in catalog '${catalog.service}' does not match expected format ` +
          `'<service>[<env>].<name>' or '<service>.<name>'`,
      );
    }
  }
  // A catalog SHOULD have a fallback risk (`fallback: true`, or detected by
  // `isFallbackEntry`). The SDK loader turns this into a hard error ; here
  // it stays a warning so partial catalogs can be indexed in tests and
  // tooling.
  if (!hasFallbackRisk(catalog)) {
    warn(
      `[risk-policy] catalog '${catalog.service}' has no '<service>.uncategorized-*' fallback ` +
        `risk — concrete slices not matching any catalog entry will silently produce empty ` +
        `risks_touched, which the runtime treats as 'deny' (safe-by-default). Add a fallback.`,
    );
  }
  return indexed;
}
