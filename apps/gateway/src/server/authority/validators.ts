/**
 * Who answers an account's requests (spec §3.6; replaced by the bell in lot 4).
 *
 *   - every active user of the account is a validator by default;
 *   - its users may name some of them instead (`account_validators`); the others keep every
 *     right of a user and stop receiving the account's requests;
 *   - a validator is always a current user: a named one who left the account drops out,
 *     and when none of the named is a user any more, every user answers again.
 *
 * Read from the store at each question, never cached: a user removed, a validator named, all
 * apply at the next request.
 */
import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import type { AccountRecord } from '../store/types';
import type { AuthorityService, Subject } from './authority-service';

export interface AccountValidatorsDeps {
  readonly store: Pick<Store, 'accountUsers' | 'accountValidators' | 'auditWriter'>;
  readonly authority: AuthorityService;
  readonly clock: Clock;
}

/** What `setValidators` did: what was named before and after (`null`: every user), or why not. */
export type SetValidatorsResult =
  | {
      readonly ok: true;
      readonly before: readonly string[] | null;
      readonly after: readonly string[] | null;
    }
  | { readonly ok: false; readonly reason: 'forbidden' | 'invalid'; readonly message: string };

/** The validators of an account as its users left them. */
export interface ValidatorsView {
  /** Every active user of the account, sorted by id. */
  readonly users: readonly string[];
  /** Who answers now: the named users, or every user. */
  readonly validators: readonly string[];
  /** True when the users named some of them (and one at least is still a user). */
  readonly named: boolean;
}

export class AccountValidators {
  constructor(private readonly deps: AccountValidatorsDeps) {}

  /** Every active user of the account now, sorted by id. */
  async usersOf(account: AccountRecord): Promise<string[]> {
    return (await this.deps.store.accountUsers.usersOf(account.id))
      .filter((u) => u.active)
      .map((u) => u.userId)
      .sort();
  }

  /**
   * Whether `user` is an active user of the account now: the one predicate of "a user" for
   * naming validators and for writing the account's labels and rules.
   */
  async isUser(user: Subject, account: AccountRecord): Promise<boolean> {
    return (await this.deps.authority.authorityOf(user, account)).basis !== 'none';
  }

  /** The users, and who of them answers the account's requests now. */
  async viewOf(account: AccountRecord): Promise<ValidatorsView> {
    const users = await this.usersOf(account);
    const current = new Set(users);
    const stillUsers = (await this.deps.store.accountValidators.namedOf(account.id)).filter((id) =>
      current.has(id),
    );
    return stillUsers.length > 0
      ? { users, validators: stillUsers, named: true }
      : { users, validators: users, named: false };
  }

  /** The users who answer the account's requests now. */
  async validatorsOf(account: AccountRecord): Promise<readonly string[]> {
    return (await this.viewOf(account)).validators;
  }

  /** Whether `user` answers the account's requests now. */
  async isValidator(user: Subject, account: AccountRecord): Promise<boolean> {
    const authority = await this.deps.authority.authorityOf(user, account);
    if (authority.basis === 'none') return false;
    const named = await this.deps.store.accountValidators.namedOf(account.id);
    if (named.length === 0 || named.includes(user.id)) return true;
    // Named, but none of them a user any more: every user answers again.
    for (const id of named) {
      const basis = (await this.deps.authority.authorityOf({ id }, account)).basis;
      if (basis !== 'none') return false;
    }
    return true;
  }

  /**
   * The accounts `user` is a user of now: what a mission they created may be given (spec
   * §3.3 bis, a request for one more account reaches those of its service).
   */
  async accountsUsableBy(user: Subject): Promise<AccountRecord[]> {
    return this.deps.authority.accountsOf(user);
  }

  /** The ids of the accounts whose requests `user` answers now. */
  async accountsAnsweredBy(user: Subject): Promise<string[]> {
    const answered: string[] = [];
    for (const account of await this.deps.authority.accountsOf(user)) {
      if (await this.isValidator(user, account)) answered.push(account.id);
    }
    return answered;
  }

  /**
   * A user names who answers the account's requests: some of its users, or `null` for every
   * user. Refused for someone who is not a user, for an empty list, and for a name that is
   * not a user (the form offers no one else); nothing is written then.
   */
  async setValidators(
    actor: Subject,
    account: AccountRecord,
    userIds: readonly string[] | null,
  ): Promise<SetValidatorsResult> {
    if (!(await this.isUser(actor, account))) {
      return {
        ok: false,
        reason: 'forbidden',
        message: 'only a user of the account names its validators',
      };
    }
    if (userIds !== null && userIds.length === 0) {
      return {
        ok: false,
        reason: 'invalid',
        message: 'name at least one validator, or let every user answer',
      };
    }
    const after = userIds === null ? null : [...new Set(userIds)].sort();
    if (after !== null) {
      const users = new Set(await this.usersOf(account));
      const strangers = after.filter((id) => !users.has(id));
      if (strangers.length > 0) {
        return {
          ok: false,
          reason: 'invalid',
          message: `a validator is always a user of the account: ${strangers.join(', ')} is not`,
        };
      }
    }
    const named = await this.deps.store.accountValidators.namedOf(account.id);
    await this.deps.store.accountValidators.replace(account.id, after);
    await this.deps.store.auditWriter.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: actor.id,
      act: 'account-validators-set',
      object: { type: 'account', id: account.id },
      before: { validators: named.length > 0 ? named : null },
      after: { validators: after },
    });
    return { ok: true, before: named.length > 0 ? named : null, after };
  }
}
