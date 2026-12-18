/**
 * Who is rung by an account's requests, and who answers them (spec §2.3, §3.6; ADR
 * a-bell-per-account-and-user-rings-any-user-answers):
 *
 *   - any active user of the account answers its requests, rung or not;
 *   - a request rings the active users whose bell on the account is lit;
 *   - an account keeps one bell lit: a user cannot turn off the last one; a user may light
 *     anyone's, and turns off only their own.
 *
 * Read from the store at each question, never cached: a user removed, a bell switched, all apply
 * at the next request.
 */
import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import type { AccountRecord } from '../store/types';
import type { AuthorityService, Subject } from './authority-service';

export interface AccountBellsDeps {
  readonly store: Pick<Store, 'accountUsers' | 'auditWriter'>;
  readonly authority: AuthorityService;
  readonly clock: Clock;
}

/** What `setBell` did, or why not. */
export type SetBellResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly reason: 'forbidden' | 'invalid' | 'last-bell';
      readonly message: string;
    };

/** One active user of an account and their bell. */
export interface BellView {
  readonly userId: string;
  readonly bell: boolean;
}

export class AccountBells {
  constructor(private readonly deps: AccountBellsDeps) {}

  /** Every active user of the account now, sorted by id. */
  async usersOf(account: AccountRecord): Promise<string[]> {
    return (await this.deps.store.accountUsers.usersOf(account.id))
      .filter((u) => u.active)
      .map((u) => u.userId)
      .sort();
  }

  /**
   * Whether `user` is an active user of the account now: the one predicate for answering its
   * requests, switching its bells and writing its labels and rules.
   */
  async isUser(user: Subject, account: AccountRecord): Promise<boolean> {
    return (await this.deps.authority.authorityOf(user, account)).basis !== 'none';
  }

  /** The active users of the account with their bells, sorted by id. */
  async bellsOf(account: AccountRecord): Promise<BellView[]> {
    return (await this.deps.store.accountUsers.usersOf(account.id))
      .filter((u) => u.active)
      .map((u) => ({ userId: u.userId, bell: u.bell }))
      .sort((a, b) => a.userId.localeCompare(b.userId));
  }

  /**
   * Whom the account's requests ring now: the active users whose bell is lit. Every active user
   * when none is (a store the departure rule has not seen yet): a request is never rung to
   * nobody.
   */
  async rungOf(account: AccountRecord): Promise<readonly string[]> {
    const bells = await this.bellsOf(account);
    const lit = bells.filter((b) => b.bell).map((b) => b.userId);
    return lit.length > 0 ? lit : bells.map((b) => b.userId);
  }

  /**
   * The accounts `user` is a user of now: the accounts whose requests they answer, and what a
   * mission they reach may be given (spec §3.3 bis).
   */
  async accountsOf(user: Subject): Promise<AccountRecord[]> {
    return this.deps.authority.accountsOf(user);
  }

  /** The ids of the accounts whose requests `user` answers now: every account they use. */
  async accountIdsOf(user: Subject): Promise<string[]> {
    return (await this.accountsOf(user)).map((a) => a.id);
  }

  /**
   * A user switches a bell on the account: anyone's on, only their own off, never the last one
   * lit off. Refused for someone who is not a user, and for a bell of someone who is not one;
   * nothing is written then.
   */
  async setBell(
    actor: Subject,
    account: AccountRecord,
    userId: string,
    on: boolean,
  ): Promise<SetBellResult> {
    if (!(await this.isUser(actor, account))) {
      return {
        ok: false,
        reason: 'forbidden',
        message: 'only a user of the account switches its bells',
      };
    }
    if (!on && userId !== actor.id) {
      return { ok: false, reason: 'invalid', message: 'a user turns off only their own bell' };
    }
    const before = (await this.bellsOf(account)).find((b) => b.userId === userId);
    if (!before) {
      return { ok: false, reason: 'invalid', message: 'a bell belongs to a user of the account' };
    }
    if (before.bell === on) return { ok: true, changed: false };
    const outcome = await this.deps.store.accountUsers.setBell(account.id, userId, on);
    if (outcome === 'last-bell') {
      return {
        ok: false,
        reason: 'last-bell',
        message: 'an account keeps one bell on: turn someone else’s on first',
      };
    }
    if (outcome === 'not-a-user') {
      return { ok: false, reason: 'invalid', message: 'a bell belongs to a user of the account' };
    }
    await this.deps.store.auditWriter.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: actor.id,
      act: 'account-bell-set',
      object: { type: 'account', id: account.id },
      before: { user_id: userId, bell: before.bell },
      after: { user_id: userId, bell: on },
    });
    return { ok: true, changed: true };
  }
}
