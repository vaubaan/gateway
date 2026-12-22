/**
 * The explicit enumeration of a catalog entry (spec §3.1 "Enumeration": no stage expresses
 * "everything"): what the catalog view lists (`enumerateCatalog`).
 *
 * An account-scoped entry contributes its id (`github.merge-protected`); a
 * label-scoped entry contributes one id per service label it is acceptable in
 * (`vercel[preview].deploy`, `vercel[prod].deploy`).
 *
 * Pure and browser-safe: values come from `@vaubaan/shared/risk-id`, never
 * from the server-only barrel.
 */
import { isEnvScopedEntry } from '@vaubaan/policy-engine';
import type { RiskEntry, RiskId } from '@vaubaan/shared';
import { formatRiskId, parseRiskId } from '@vaubaan/shared/risk-id';

/** The explicit ids one catalog entry stands for, in the order of `acceptable_in_envs`. */
export function explicitRiskIdsOf(entry: RiskEntry): RiskId[] {
  if (!isEnvScopedEntry(entry)) return [entry.id];
  const parsed = parseRiskId(entry.id);
  if (!parsed) return [];
  return (entry.acceptable_in_envs ?? []).map((env) =>
    formatRiskId({ service: parsed.service, env, name: parsed.name }),
  );
}
