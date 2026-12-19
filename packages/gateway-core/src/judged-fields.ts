/** What the audit entry of a call learns of the holdings a risk verdict judged it against. */
import type { CallAuditEntry } from './audit.ts';
import type { CallVerdict } from './risk-gateway.ts';

/** What the audit entry learns of the sets a verdict judged the call against. */
export function judgedFields(
  verdict: Pick<
    Extract<CallVerdict, { kind: 'allow' }>,
    'holding_ids' | 'accepted_risks' | 'holding_risks' | 'parts'
  >,
): Partial<
  Pick<CallAuditEntry, 'holding_ids' | 'accepted_risks_snapshot' | 'holding_risks' | 'parts'>
> {
  return {
    ...(verdict.parts ? { parts: verdict.parts } : {}),
    ...(verdict.holding_ids ? { holding_ids: verdict.holding_ids } : {}),
    ...(verdict.holding_risks ? { holding_risks: verdict.holding_risks } : {}),
    ...(verdict.accepted_risks ? { accepted_risks_snapshot: verdict.accepted_risks } : {}),
  };
}
