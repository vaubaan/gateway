/**
 * What the store refused of a judged edit, in the words of the preview: a write the
 * judgement passed can still meet a store check (a rule broken, a permission no catalog
 * knows, an item no longer found, a race with the owner's labels). Such a refusal is an
 * issue the edit form shows under "Not saved", never a 500 (intent
 * scope-a-mission-with-my-own-labels, "Save an edit to a mission that already breaks a
 * rule").
 */
import { ruleRefusal } from '../../lib/labels/labels';
import type { PreviewIssue } from '../../lib/missions/model';
import type { MissionSnapshot } from '../../lib/missions/mission-edit';
import {
  InvariantError,
  NotFoundError,
  RuleBrokenError,
  StoreError,
  UnknownRiskIdError,
} from '../store';

/** The issue a store refusal of an edit stands for; `null` for anything else (a fault). */
export function storeRefusalIssue(err: unknown, snapshot: MissionSnapshot): PreviewIssue | null {
  if (!(err instanceof StoreError)) return null;
  if (err instanceof RuleBrokenError) {
    const account = snapshot.accounts.find((c) => c.account_id === err.accountId);
    return {
      code: 'rule-broken',
      message: ruleRefusal(account?.display_name ?? 'an account of the mission', {
        ruleId: '',
        held: err.labels,
        sentence: err.sentence,
      }),
      account_id: err.accountId,
    };
  }
  if (err instanceof UnknownRiskIdError) {
    return {
      code: 'unknown-risk',
      message: `No catalog knows these permissions any more: ${err.riskIds.join(', ')}. Remove them from the mission.`,
      risk_ids: err.riskIds,
    };
  }
  if (err instanceof NotFoundError && err.entity === 'account_resource') {
    return {
      code: 'resource-stale',
      message: `An item the mission names is no longer found (${err.id}). Remove it from its card.`,
      resource_refs: [err.id],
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
