/**
 * Who answers an account's requests (spec §3.6 "Validators"; intent "Choose who answers the
 * requests on my account").
 *
 *   - every owner of the account is a validator by default: the user who connected it, the
 *     current members of the group that owns it, and everyone an active share reaches;
 *   - its owners may name some of them instead (`account_validators`); the others keep every
 *     right of an owner and stop receiving the account's requests;
 *   - a validator is always a current owner: a named one who lost the account drops out,
 *     and when none of the named is an owner any more, every owner answers again.
 *
 * Read from the store at each question, never cached: an owner who leaves the group, a share
 * revoked, a validator named, all apply at the next request.
 */
import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import type { AccountRecord } from '../store/types';
import type { AuthorityService, Subject } from './authority-service';

export interface AccountValidatorsDeps {
  readonly store: Pick<
    Store,
    'accounts' | 'shares' | 'groups' | 'users' | 'accountValidators' | 'auditWriter'
  >;
  readonly authority: AuthorityService;
  readonly clock: Clock;
}

/** What `setValidators` did: what was named before and after (`null`: every owner), or why not. */
export type SetValidatorsResult =
  | {
      readonly ok: true;
      readonly before: readonly string[] | null;
      readonly after: readonly string[] | null;
    }
  | { readonly ok: false; readonly reason: 'forbidden' | 'invalid'; readonly message: string };

/** The validators of an account as the owners left them. */
export interface ValidatorsView {
  /** Every current owner, active, sorted by id. */
  readonly owners: readonly string[];
  /** Who answers now: the named owners, or every owner. */
  readonly validators: readonly string[];
  /** True when the owners named some of them (and one at least is still an owner). */
  readonly named: boolean;
}

export class AccountValidators {
  constructor(private readonly deps: AccountValidatorsDeps) {}

  /** Every active user who owns the account now, directly, through its group or a share. */
  async ownersOf(account: AccountRecord): Promise<string[]> {
    const { store } = this.deps;
    const ids = new Set<string>();
    const addGroup = async (groupId: string) => {
      for (const member of await store.groups.listMembers(groupId)) ids.add(member.id);
    };
    if (account.owner.kind === 'user') ids.add(account.owner.id);
    else await addGroup(account.owner.id);
    for (const share of await store.shares.listForAccount(account.id)) {
      if (share.status !== 'active') continue;
      if (share.target.kind === 'user') ids.add(share.target.id);
      else await addGroup(share.target.id);
    }
    const active: string[] = [];
    for (const id of ids) {
      const user = await store.users.getById(id);
      if (user?.status === 'active') active.push(id);
    }
    return active.sort();
  }

  /**
   * Whether `user` is an owner of the account now: its owner, a member of its owning group,
   * or someone an active share reaches, as `ownersOf` counts them. The one predicate of
   * "an owner" for naming validators and for writing the account's labels and rules.
   */
  async isOwner(user: Subject, account: AccountRecord): Promise<boolean> {
    return (await this.deps.authority.authorityOf(user, account)).basis !== 'none';
  }

  /** The owners, and who of them answers the account's requests now. */
  async viewOf(account: AccountRecord): Promise<ValidatorsView> {
    const owners = await this.ownersOf(account);
    const owning = new Set(owners);
    const stillOwners = (await this.deps.store.accountValidators.namedOf(account.id)).filter((id) =>
      owning.has(id),
    );
    return stillOwners.length > 0
      ? { owners, validators: stillOwners, named: true }
      : { owners, validators: owners, named: false };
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
    // Named, but none of them an owner any more: every owner answers again.
    for (const id of named) {
      const basis = (await this.deps.authority.authorityOf({ id }, account)).basis;
      if (basis !== 'none') return false;
    }
    return true;
  }

  /**
   * The accounts `user` can use now, owned or shared: what a mission they created may be
   * given (spec §3.3 bis, a request for one more account reaches those of its service).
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
   * An owner names who answers the account's requests: some of its owners, or `null` for
   * every owner. Refused for someone who is not an owner, for an empty list, and for a name
   * that is not an owner (the form offers no one else); nothing is written then.
   */
  async setValidators(
    actor: Subject,
    account: AccountRecord,
    userIds: readonly string[] | null,
  ): Promise<SetValidatorsResult> {
    if (!(await this.isOwner(actor, account))) {
      return {
        ok: false,
        reason: 'forbidden',
        message: 'only an owner of the account names its validators',
      };
    }
    if (userIds !== null && userIds.length === 0) {
      return {
        ok: false,
        reason: 'invalid',
        message: 'name at least one validator, or let every owner answer',
      };
    }
    const after = userIds === null ? null : [...new Set(userIds)].sort();
    if (after !== null) {
      const owners = new Set(await this.ownersOf(account));
      const strangers = after.filter((id) => !owners.has(id));
      if (strangers.length > 0) {
        return {
          ok: false,
          reason: 'invalid',
          message: `a validator is always an owner of the account: ${strangers.join(', ')} is not`,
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
