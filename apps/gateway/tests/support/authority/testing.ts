/**
 * Test doubles of the authority module. Test files only.
 */
import type { MissionGrounds } from '../../../src/server/authority/mission-grounds';
import type { RequestValidators } from '../../../src/server/requests/request-shapes';
import type { Store } from '../../../src/server/store';
import type { AccountRecord } from '../../../src/server/store/types';

/**
 * `MissionGrounds` for a fixture that has no account, share or group to
 * read (a budget or request test over a bare store): every mission is
 * grounded, so its stored status is the one the reader sees. A test about
 * `orphaned` uses the real module (`createAuthorityModule`).
 */
export const alwaysGrounded: Pick<MissionGrounds, 'inspect' | 'derive'> = {
  inspect: async (mission) => ({ mission, orphan: null, lost: [] }),
  derive: async (mission) => mission,
};

/**
 * The validators of a fixture over a bare store, with no plugin registered (the real
 * `AccountValidators` reads the authority, which needs one): the user who owns the
 * account, or the members of the group that does, answer its requests. The validators
 * themselves are tested over the real module (`tests/integration/authority/validators`).
 */
export function ownersAnswer(store: Pick<Store, 'accounts' | 'groups'>): RequestValidators {
  const ownersOf = async (account: AccountRecord): Promise<string[]> =>
    account.owner.kind === 'user'
      ? [account.owner.id]
      : (await store.groups.listMembers(account.owner.id)).map((member) => member.id);
  return {
    ownersOf,
    isValidator: async (user, account) => (await ownersOf(account)).includes(user.id),
    accountsAnsweredBy: async (user) => {
      const answered: string[] = [];
      for (const account of await store.accounts.list()) {
        if ((await ownersOf(account)).includes(user.id)) answered.push(account.id);
      }
      return answered;
    },
    accountsUsableBy: async (user) => {
      const usable: AccountRecord[] = [];
      for (const account of await store.accounts.list()) {
        if ((await ownersOf(account)).includes(user.id)) usable.push(account);
      }
      return usable;
    },
  };
}
