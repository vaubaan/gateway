/**
 * Who a request for one more account reaches (spec §3.3 bis, §3.6). It names a service, never
 * an account: the accounts it reaches are read now, never stored — the accounts of that
 * service the mission's creator can use, the mission not holding them while it is open. Its
 * validators are the validators of those accounts; with none, nobody reads it.
 */
import type { Subject } from '../authority';
import type { Store } from '../store';
import type { AccountRecord, RequestRecord } from '../store/types';
import type { RequestValidators } from './request-shapes';

export interface AccountAskDeps {
  readonly store: Pick<Store, 'missions'>;
  readonly validators: Pick<RequestValidators, 'accountsUsableBy' | 'isValidator'>;
}

/** The accounts a request for one more account reaches now; `[]` for any other request. */
export async function accountsAsked(
  deps: AccountAskDeps,
  request: RequestRecord,
): Promise<AccountRecord[]> {
  if (request.kind !== 'account' || request.service === null) return [];
  const mission = await deps.store.missions.getById(request.missionId);
  if (!mission) return [];
  // Once answered, the account a yes added is held: the request still reaches it.
  const held = new Set(request.state === 'open' ? mission.accounts.map((c) => c.accountId) : []);
  const usable = await deps.validators.accountsUsableBy({ id: mission.creatorUserId });
  return usable.filter((a) => a.service === request.service && !held.has(a.id));
}

/** Of the accounts the request reaches, those `user` answers for. */
export async function accountsAskedOf(
  deps: AccountAskDeps,
  user: Subject,
  request: RequestRecord,
): Promise<AccountRecord[]> {
  const answered: AccountRecord[] = [];
  for (const account of await accountsAsked(deps, request)) {
    if (await deps.validators.isValidator(user, account)) answered.push(account);
  }
  return answered;
}
