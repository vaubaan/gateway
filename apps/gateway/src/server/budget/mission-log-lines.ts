/**
 * Pure readings of a call against the mission's policy lines for `MissionLogService`: the
 * live policy of the touched lines, the sets and lines of a call, each set's periods and
 * counters, what is left of each line, and the details every call event carries.
 */
import {
  lineKeyOf,
  policyLineKey,
  type CallAllowedEventDetails,
  type Iso8601,
  type MissionPolicy,
  type PolicyLineKey,
  type RiskId,
} from '@vaubaan/shared';
import { InvariantError } from '../store/errors.ts';
import type { RequestRecord, StoredLimits } from '../store/index.ts';
import type { RequestLine } from '../store/types.ts';
import { distinctRisks } from './decide.ts';
import { BudgetInvariantError } from './errors.ts';
import type { CurrentPeriod } from './period.ts';
import type { RecordCallInput } from './mission-log-service.ts';

const MS_PER_SECOND = 1000;

/**
 * Reread the quota, rate and gate of the touched lines inside the decision transaction.
 * A touched line that was removed is dropped, so the decision fails closed instead of
 * executing with stale authority. Untouched lines stay available to the caller.
 */
export function livePolicy(
  policy: MissionPolicy,
  limits: ReadonlyMap<PolicyLineKey, StoredLimits>,
  touched: readonly RequestLine[] = [],
): MissionPolicy {
  const touchedKeys = new Set(touched.map((l) => policyLineKey(l.holdingId, l.riskId)));
  return policy
    .filter((entry) => !touchedKeys.has(lineKeyOf(entry)) || limits.has(lineKeyOf(entry)))
    .map((entry) => {
      const stored = limits.get(lineKeyOf(entry));
      if (!stored) return entry;
      return {
        ...entry,
        gate: stored.gate ?? entry.gate,
        quota: stored.quota,
        rate_limit: { max: stored.rateLimit, window_seconds: stored.rateWindowSeconds },
      };
    });
}

/** The distinct candidate sets of a call; a call judged against none is a broken risk stage. */
export function setsOf(
  input: Pick<RecordCallInput, 'holding_ids' | 'mission' | 'risks_touched'>,
): string[] {
  const named =
    input.holding_ids ??
    input.mission.policy
      .filter((entry) => input.risks_touched.includes(entry.risk_id))
      .map((entry) => entry.holding_id ?? '');
  const sets = [...new Set(named)];
  if (sets.length === 0) {
    throw new BudgetInvariantError(
      'a call reached the budget without the holdings it was judged against',
    );
  }
  return sets;
}

/** Each touched risk in each set: the lines a call is charged on. */
export function linesOf(sets: readonly string[], risks: readonly RiskId[]): RequestLine[] {
  return sets.flatMap((holdingId) => risks.map((riskId) => ({ holdingId, riskId })));
}

/**
 * The lines a call is read and charged on: every touched risk in every set, but a risk no
 * label of the mission gives in a set, covered by a one-call approval (spec §3.3 bis), has
 * no line there and is neither counted nor rate-limited.
 */
export function chargedLinesOf(
  input: Pick<RecordCallInput, 'mission' | 'approved_missing'>,
  sets: readonly string[],
  risks: readonly RiskId[],
): RequestLine[] {
  const missing = new Set(input.approved_missing ?? []);
  if (missing.size === 0) return linesOf(sets, risks);
  const held = new Set(input.mission.policy.map(lineKeyOf));
  return linesOf(sets, risks).filter(
    (line) => !missing.has(line.riskId) || held.has(policyLineKey(line.holdingId, line.riskId)),
  );
}

/** The start of each line's own current period, as the store counts it. */
export function startsOf(
  periods: ReadonlyMap<PolicyLineKey, CurrentPeriod>,
): Map<PolicyLineKey, Iso8601> {
  return new Map([...periods].map(([key, p]) => [key, p.start]));
}

/** One set's current period per risk, as `decide()` words an exhausted quota. */
export function periodsOfSet(
  periods: ReadonlyMap<PolicyLineKey, CurrentPeriod>,
  holdingId: string,
  risks: readonly RiskId[],
): Map<RiskId, CurrentPeriod> {
  return new Map(
    risks.flatMap((riskId) => {
      const p = periods.get(policyLineKey(holdingId, riskId));
      return p ? [[riskId, p] as const] : [];
    }),
  );
}

/** One set's consumed counts, by risk, as `decide()` reads them. */
export function countersOfSet(
  counters: ReadonlyMap<PolicyLineKey, number>,
  holdingId: string,
  risks: readonly RiskId[],
): Map<RiskId, number> {
  return new Map(
    risks.map((riskId) => [riskId, counters.get(policyLineKey(holdingId, riskId)) ?? 0]),
  );
}

/** Per risk, the least of the values of its lines in the sets. */
export function leastOfLines(
  values: Readonly<Record<PolicyLineKey, number>>,
  sets: readonly string[],
  risks: readonly RiskId[],
): Record<RiskId, number> {
  const least: Record<RiskId, number> = {};
  for (const riskId of distinctRisks(risks)) {
    const found = sets
      .map((set) => values[policyLineKey(set, riskId)])
      .filter((v): v is number => v !== undefined);
    if (found.length > 0) least[riskId] = Math.min(...found);
  }
  return least;
}

/** Remaining quota per touched risk after the call: the least left among the sets charged. */
export function leastRemaining(
  policy: MissionPolicy,
  counters: ReadonlyMap<PolicyLineKey, number>,
  sets: readonly string[],
  risks: readonly RiskId[],
): Record<RiskId, number> {
  const left: Record<PolicyLineKey, number> = {};
  for (const entry of policy) {
    const key = lineKeyOf(entry);
    if (counters.has(key)) left[key] = entry.quota - (counters.get(key) ?? 0);
  }
  return leastOfLines(left, sets, risks);
}

export function requireRequest(request: RequestRecord | null, code: string): RequestRecord {
  if (!request) throw new InvariantError(`a '${code}' refusal must carry a request`);
  return request;
}

export function addSeconds(instant: Date, seconds: number): Iso8601 {
  return new Date(instant.getTime() + seconds * MS_PER_SECOND).toISOString();
}

/** What a call event carries whether the call is allowed or refused. */
export type CallDetails = Pick<
  CallAllowedEventDetails,
  | 'tool'
  | 'fingerprint'
  | 'risk_ids'
  | 'holding_ids'
  | 'agent_label'
  | 'token_id'
  | 'token_kind'
  | 'holder'
>;

export function callDetails(input: RecordCallInput, fingerprint: string): CallDetails {
  return {
    tool: input.tool,
    fingerprint,
    risk_ids: distinctRisks(input.risks_touched),
    holding_ids: setsOf(input),
    agent_label: input.agent_label ?? null,
    token_id: input.token?.token_id ?? null,
    token_kind: input.token?.token_kind ?? null,
    holder: input.token?.holder ?? null,
  };
}
