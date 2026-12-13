/**
 * The mission screen in edit mode (ADR mission-editable-after-issuance): the accounts and
 * labels prefilled from a mission and the draft it sends back — pure, so they are unit-tested
 * without a browser. The judgement is `judgeEdit`, the function the server runs again when the
 * edit is saved; nothing is asked before saving.
 */
import type { IssuanceAccount, MissionDraft } from '@/lib/missions/model';
import { draftOfSnapshot, type MissionSnapshot } from '@/lib/missions/mission-edit';

import type { ServiceMarkIcon } from '@/components/ui';

import type { LostAccountView } from '../cards/lost-account-card';
import { draftOf, initialFormState, type AccountPick, type FormState } from './form-state';

/** What the edit form knows of the mission it edits. */
export interface EditSource {
  readonly missionId: string;
  readonly revision: string;
  readonly snapshot: MissionSnapshot;
  /**
   * The accounts of the mission that no longer serve it, worded: each drawn as a red card
   * with "Remove from mission"; absent or empty when every account serves.
   */
  readonly lost?: readonly (LostAccountView & { readonly icon: ServiceMarkIcon | null })[];
}

/**
 * The form on the mission as it stands: its name, the accounts the reader may use with the
 * labels picked on each, and its end date "as it is". A label is named as the mission stores
 * it, so one the account no longer offers stays ticked until the person unticks it.
 */
export function initialEditState(
  context: readonly IssuanceAccount[],
  snapshot: MissionSnapshot,
): FormState {
  const shown = new Set(context.map((c) => c.id));
  const accounts = snapshot.accounts
    .filter((c) => shown.has(c.account_id))
    .map((c): AccountPick => ({ accountId: c.account_id, labels: c.labels.map((l) => l.name) }));
  return {
    ...initialFormState(),
    name: snapshot.name,
    accounts,
    expiry: 'keep',
    keptExpiry: snapshot.expires_at,
  };
}

/**
 * The draft an edit sends: the form's, and the accounts the form cannot show (the creator no
 * longer holds them: lost) carried back as they are, so nothing is removed that the person did
 * not see — but the ones the person pressed "Remove from mission" on (`removed`).
 */
export function editDraftOf(
  context: readonly IssuanceAccount[],
  state: FormState,
  snapshot: MissionSnapshot,
  now: Date,
  removed: ReadonlySet<string> = new Set(),
): MissionDraft {
  const draft = draftOf(state, now);
  const shown = new Set(context.map((c) => c.id));
  const carried = draftOfSnapshot({
    ...snapshot,
    accounts: snapshot.accounts.filter(
      (c) => !shown.has(c.account_id) && !removed.has(c.account_id),
    ),
  }).accounts;
  return { ...draft, accounts: [...draft.accounts, ...carried] };
}
