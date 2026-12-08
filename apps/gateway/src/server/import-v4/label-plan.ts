/**
 * What the import does with the v4 labels of each item it binds (handbook
 * import-from-v4): the label a v4 environment becomes, and when it is left as it is.
 * Pure.
 */
import type { IssuanceAccount } from '../../lib/missions/model';
import type { AccountResourceRecord } from '../store/types';

export type LabelStatus =
  | 'to-label'
  | 'labelled'
  | 'already-labelled'
  | 'label-set-by-plugin'
  | 'kept-owner-label'
  | 'not-a-v5-label'
  | 'conflicting-labels'
  | 'not-owned';

export interface LabelPlan {
  readonly accountId: string;
  readonly service: string;
  readonly resourceId: string;
  readonly ref: string;
  readonly status: LabelStatus;
  readonly v4Labels: readonly string[];
  readonly env: string | null;
}

/**
 * The status of one item bound with the v5 words `v5`, and the label it shows. A word
 * the service has is its own: read on the call's path (every item carries it there),
 * or given by discovery, never by hand. Any other becomes a label of the owner's.
 */
export function labelStatusOf(
  v5: readonly string[],
  record: Pick<AccountResourceRecord, 'labels' | 'serviceLabel'>,
  account: Pick<IssuanceAccount, 'labels' | 'basis'>,
): Pick<LabelPlan, 'status' | 'env'> {
  // The label the item carries now: the service's, else the first of the owner's.
  const env = record.serviceLabel ?? record.labels[0] ?? null;
  const [word] = v5;
  const service = account.labels.find((label) => label.kind === 'service' && label.name === word);
  if (word === undefined) return { status: 'not-a-v5-label', env };
  if (v5.length > 1) return { status: 'conflicting-labels', env };
  if (record.labels.includes(word) || service?.on_path) {
    return { status: 'already-labelled', env: word };
  }
  if (service || record.serviceLabel !== null) return { status: 'label-set-by-plugin', env };
  if (env !== null) return { status: 'kept-owner-label', env };
  // Shared with the owner: only the account's owner labels its resources.
  if (account.basis !== 'owner') return { status: 'not-owned', env };
  return { status: 'to-label', env: word };
}

/** The labels the run would set, by resource id. */
export function plannedEnvs(plans: readonly LabelPlan[]): Map<string, string> {
  return new Map(
    plans.flatMap((p) =>
      p.status === 'to-label' && p.env !== null ? [[p.resourceId, p.env] as const] : [],
    ),
  );
}
