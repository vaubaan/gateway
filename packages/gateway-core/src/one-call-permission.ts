/**
 * What a `risk-not-accepted` verdict says about the call, for the request the agent may ask
 * with and for a validator's yes to that one call (spec §3.3 bis).
 *
 * A yes covers only a call the risk stage placed in holdings the mission holds and refused
 * for actions their labels do not accept (`missing_risks`). A call reaching a label or an
 * account the mission does not hold, "no label" or the instance's own resources carries no
 * missing risk: nothing can be asked for it, and no yes covers it. The budget then charges
 * what the labels accept, in every holding judged, and consumes the yes with the charge.
 */
import type { RiskId } from '@vaubaan/shared';

import type { CallAuditEntry } from './audit.ts';
import type { CallVerdict } from './risk-gateway.ts';

type Denied = Extract<CallVerdict, { kind: 'deny' }>;

/** A risk a refused call needs, in one holding it was judged against. */
export interface MissingLine {
  readonly holding_id: string;
  readonly risk_id: RiskId;
}

/** The lines a `risk-not-accepted` verdict found missing. */
export function missingLinesOf(verdict: Denied): MissingLine[] {
  if (verdict.missing_by_set) {
    return verdict.missing_by_set.flatMap((set) =>
      set.missing_risks.map((risk_id) => ({ holding_id: set.holding_id, risk_id })),
    );
  }
  return (verdict.holding_ids ?? []).flatMap((holding_id) =>
    verdict.missing_risks.map((risk_id) => ({ holding_id, risk_id })),
  );
}

/** What the audit entry learns of the sets a verdict judged the call against. */
export function judgedFields(
  verdict: Pick<
    Extract<CallVerdict, { kind: 'allow' }>,
    'holding_ids' | 'accepted_risks' | 'holding_risks'
  >,
): Partial<Pick<CallAuditEntry, 'holding_ids' | 'accepted_risks_snapshot' | 'holding_risks'>> {
  return {
    ...(verdict.holding_ids ? { holding_ids: verdict.holding_ids } : {}),
    ...(verdict.holding_risks ? { holding_risks: verdict.holding_risks } : {}),
    ...(verdict.accepted_risks ? { accepted_risks_snapshot: verdict.accepted_risks } : {}),
  };
}

/**
 * The missing risks a one-call yes could cover, in every holding judged; empty for a call
 * placed nowhere the mission holds (no missing risk, or no holding).
 */
export function askableRisks(verdict: Denied): readonly RiskId[] {
  if (verdict.missing_risks.length === 0) return [];
  return [...new Set(missingLinesOf(verdict).map((line) => line.risk_id))];
}

/** The call the budget decides once a yes covers `missing`: what the labels accept is charged. */
export function coveredOnceCall(
  verdict: Denied,
  missing: readonly RiskId[],
  entry: CallAuditEntry,
): {
  readonly risks_touched: readonly RiskId[];
  readonly holding_ids?: readonly string[];
  readonly holding_risks?: Readonly<Record<string, readonly RiskId[]>>;
  readonly covered_once: readonly RiskId[];
  readonly entry: CallAuditEntry;
} {
  const covered = new Set(missing);
  const holdingRisks = verdict.holding_risks;
  return {
    risks_touched: verdict.risks_touched.filter((risk) => !covered.has(risk)),
    ...(verdict.holding_ids ? { holding_ids: verdict.holding_ids } : {}),
    ...(holdingRisks
      ? {
          holding_risks: Object.fromEntries(
            Object.entries(holdingRisks).map(([id, risks]) => [
              id,
              risks.filter((risk) => !covered.has(risk)),
            ]),
          ),
        }
      : {}),
    covered_once: missing,
    entry: {
      ...entry,
      slices_executed: verdict.executed_slices,
      risks_touched: verdict.risks_touched,
      ...judgedFields(verdict),
    },
  };
}
