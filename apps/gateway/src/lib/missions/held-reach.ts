/**
 * What a holding of a draft reaches now (`previewDraft`): its named items and the live items
 * carrying its label, every live item when the label is read on the path, or the items that
 * carry no label of the owner when it holds the unlabelled items (risk model §4.7). Pure.
 */
import { carriesUserLabel, isUnlabelled, UNLABELLED } from '../labels/labels';
import type { IssuanceAccount, IssuanceLabel, IssuanceResource } from './model';

/** The unlabelled items as a holding holds them, in place of one of the account's labels. */
export const UNLABELLED_HELD: IssuanceLabel = {
  name: UNLABELLED,
  word: 'unlabelled',
  kind: 'user',
  level: '',
  on_path: false,
};

/** Resolved again at each call; this is what the page shows. */
export function reachedBy(
  account: IssuanceAccount,
  named: readonly IssuanceResource[],
  label: IssuanceLabel | null,
): IssuanceResource[] {
  const ids = new Set(named.map((r) => r.id));
  const byLabel = (r: IssuanceResource): boolean => {
    if (label === null) return false;
    if (isUnlabelled(label.name)) return !carriesUserLabel(r.labels, account.labels);
    return label.on_path || r.labels.includes(label.name);
  };
  return account.resources.filter((r) => ids.has(r.id) || (!r.stale && !r.self && byLabel(r)));
}
