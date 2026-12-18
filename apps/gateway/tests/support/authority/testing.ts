/**
 * Test doubles of the authority module. Test files only.
 */
import type { RequestAnswerers } from '../../../src/server/requests/request-shapes';
import type { Store } from '../../../src/server/store';
import type { AccountRecord } from '../../../src/server/store/types';

/**
 * The users of a fixture over a bare store, with no plugin registered (the real
 * `AccountBells` reads the authority, which needs one): the active users of the
 * account answer its requests. The bells themselves are tested over the real module
 * (`tests/integration/authority/bells.test.ts`).
 */
export function usersAnswer(store: Pick<Store, 'accounts' | 'accountUsers'>): RequestAnswerers {
  const usersOf = async (account: AccountRecord): Promise<string[]> =>
    (await store.accountUsers.usersOf(account.id)).filter((u) => u.active).map((u) => u.userId);
  return {
    isUser: async (user, account) => (await usersOf(account)).includes(user.id),
    accountIdsOf: async (user) => {
      const answered: string[] = [];
      for (const account of await store.accounts.list()) {
        if ((await usersOf(account)).includes(user.id)) answered.push(account.id);
      }
      return answered;
    },
    accountsOf: async (user) => {
      const usable: AccountRecord[] = [];
      for (const account of await store.accounts.list()) {
        if ((await usersOf(account)).includes(user.id)) usable.push(account);
      }
      return usable;
    },
  };
}
