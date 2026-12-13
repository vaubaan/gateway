/**
 * What the store refused of a judged edit, in the words of the preview: a write the
 * judgement passed can still meet a store check (a label removed from its account meanwhile,
 * an account gone). Such a refusal is an issue the edit form shows under "Not saved", never
 * a 500.
 */
import type { PreviewIssue } from '../../lib/missions/model';
import type { MissionSnapshot } from '../../lib/missions/mission-edit';
import { InvariantError, LabelNotOfAccountError, NotFoundError, StoreError } from '../store';

/** The issue a store refusal of an edit stands for; `null` for anything else (a fault). */
export function storeRefusalIssue(err: unknown, snapshot: MissionSnapshot): PreviewIssue | null {
  if (!(err instanceof StoreError)) return null;
  if (err instanceof LabelNotOfAccountError) {
    const account = snapshot.accounts.find((c) => c.account_id === err.accountId);
    return {
      code: 'unknown-label',
      message: `A label picked on ${account?.display_name ?? 'an account of the mission'} is no longer one of its labels. Pick again.`,
      account_id: err.accountId,
    };
  }
  if (err instanceof NotFoundError && err.entity === 'account') {
    return {
      code: 'account-unknown',
      message: `An account of the mission is no longer found (${err.id}). Remove it from the mission.`,
      account_id: err.id,
    };
  }
  if (err instanceof InvariantError) {
    return { code: 'store-refused', message: `The mission was not saved: ${err.message}.` };
  }
  return null;
}
