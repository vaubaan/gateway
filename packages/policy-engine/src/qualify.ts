/**
 * RiskId qualification helpers (env qualifier).
 *
 * Spec : docs/spec/gateway-risk-model.md §4.4 ; docs/spec/vaubaan-gateway.md
 *        §0 "Resource" (environment-qualified RiskIds resolve against the
 *        environment label of the resource a call touches).
 *
 * Convention :
 *   `<service>[<env>].<name>`  — env-scoped (per-resource) form ;
 *   `<service>.<name>`         — account-scoped form.
 *
 * The catalog YAML stores the **non-qualified** id ; qualification happens
 * at issuance (one entry per labelled resource) and again at the runtime,
 * when `risks_touched` is compared with the mission's accepted risks.
 *
 * These helpers are PURE — no IO, no globals — and are reused by the
 * issuance UI, the issuance API and the gateway runtime, so the two sides
 * can never drift apart.
 */

import type { RiskEntry, RiskId, RiskVector } from '@vaubaan/shared';
// Value imports come from the browser-safe subpath : the barrel pulls in
// `api-key.ts` (node:crypto), which the issuance UI cannot bundle.
import { formatRiskId, parseRiskId } from '@vaubaan/shared/risk-id';

/** The narrow shape `qualifyRiskId` actually consumes — just the env list.
 *  Accepts `null` as well as `undefined` so UI projections (which use
 *  `readonly string[] | null`) can pass through without an adapter. */
export interface QualifiableRiskEntry {
  readonly acceptable_in_envs?: readonly string[] | null;
  /** The level whose labels qualify the risk, read on the call's path (`RiskEntry.qualified_by`). */
  readonly qualified_by?: string | null;
}

/**
 * Predicate : is this catalog entry env-scoped ? We use the presence of a
 * non-empty `acceptable_in_envs` as the marker. Account-scoped risks
 * (e.g. `github.mint-install-token`) leave the field absent and stay
 * non-qualified across resources.
 */
export function isEnvScopedEntry(entry: QualifiableRiskEntry | undefined): boolean {
  if (!entry) return false;
  if (typeof entry.qualified_by === 'string' && entry.qualified_by.length > 0) return true;
  if (!entry.acceptable_in_envs || entry.acceptable_in_envs.length === 0) return false;
  return true;
}

/**
 * The one rule for "may this risk be accepted or touched in this env" : an
 * entry that is not env-scoped (no list, or an empty one) is acceptable
 * anywhere ; an env-scoped entry only in a listed env, so never without an
 * env. The gateway's catalog readers call it.
 */
export function isAcceptableInEnv(
  entry: QualifiableRiskEntry | undefined,
  env: string | null | undefined,
): boolean {
  if (!isEnvScopedEntry(entry)) return true;
  if (typeof env !== 'string' || env.length === 0) return false;
  const envs = entry?.acceptable_in_envs ?? [];
  // Qualified by the labels of a level (risk model §4.4): the account's own words, which a
  // catalog cannot list. The host's resolver reads one only when the account has it, or
  // `NOT_LABELLED`; a catalog projected on an account (`withQualifierLabels`) lists them.
  if (entry?.qualified_by && envs.length === 0) return true;
  return envs.includes(env);
}

/**
 * Turn a non-env-qualified `RiskId` (e.g. `stripe.refund-create`) into
 * its env-qualified form (`stripe[live].refund-create`) when the
 * catalog entry declares the risk as env-scoped. Non-env-scoped entries
 * and null/empty envs return the input unchanged.
 *
 * Already-qualified ids are returned unchanged (defensive — callers should
 * not double-qualify, but we don't want to corrupt them either).
 *
 * Note : the entry parameter is `QualifiableRiskEntry`, NOT the full
 * `RiskEntry`. Callers in the UI carry slimmed-down catalog projections —
 * they can pass them in directly without fabricating a `matches` field.
 */
export function qualifyRiskId(
  baseId: RiskId,
  env: string | null | undefined,
  entry: QualifiableRiskEntry | undefined,
): RiskId {
  if (env === null || env === undefined || env.length === 0) return baseId;
  if (!isEnvScopedEntry(entry)) return baseId;
  const parsed = parseRiskId(baseId);
  if (!parsed) return baseId; // malformed ids never reach here ; stay defensive
  if (parsed.env !== null) return baseId;
  return formatRiskId({ service: parsed.service, env, name: parsed.name });
}

/**
 * Inverse of `qualifyRiskId` — strip the `[env]` qualifier to recover the
 * catalog lookup key. Returns the input unchanged when no env qualifier is
 * present or when the id is malformed.
 */
export function unqualifyRiskId(qualifiedId: RiskId): RiskId {
  const parsed = parseRiskId(qualifiedId);
  if (!parsed || parsed.env === null) return qualifiedId;
  return formatRiskId({ service: parsed.service, name: parsed.name });
}

/**
 * Resolve the effective `RiskVector` for a catalog entry in a given env.
 * When the entry declares `vector_overrides[env]`, the overridden axes
 * replace those in the base `vector` ; absent axes inherit from the base.
 * Returns the base vector unchanged when no override applies.
 */
export function resolveVector(
  entry: Pick<RiskEntry, 'vector' | 'vector_overrides'>,
  env: string | null | undefined,
): RiskVector {
  if (!env || !entry.vector_overrides?.[env]) return entry.vector;
  return { ...entry.vector, ...entry.vector_overrides[env] };
}
