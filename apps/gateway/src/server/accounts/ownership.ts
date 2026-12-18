/**
 * The users of an account and its end (spec §2.2, §2.3, §7.3): any user revokes it, adds a
 * person as a user, removes a user or leaves; the last active user can do neither of the last
 * two ("Never alone", invariant 5). An administrator gives a user to an account left without
 * one, the one act of administration on an account (D10). The account service delegates these
 * acts here and lends the check that the actor is a user (`AccountOwnershipHost`).
 */
import { findActiveUserByEmail } from '../authority';
import type { AccountRecord } from '../store/types';
import { auditAccountAct } from './account-audit';
import type { AccountServiceDeps, Actor } from './account-views';
import { ConnectError } from './errors';
import { isHostAccount } from './host-account';

/**
 * Why this account takes no act on its users or its key (add a user, reconnect), or `null`
 * when it does (spec §2.3): revocation is final, and a Vaubaan account (host) is its person's
 * own, never given another user and with nothing to reconnect (ADR
 * platform-management-is-a-plugin-on-the-execution-door). The one statement of the rule: the
 * service's own refusals and the pages read it here.
 */
export function userActRefusal(
  account: Pick<AccountRecord, 'status' | 'metadata'>,
): 'account-revoked' | 'account-personal' | null {
  if (account.status === 'revoked') return 'account-revoked';
  if (isHostAccount(account)) return 'account-personal';
  return null;
}

/** What the acts read of the account service: an account the actor is a user of. */
export interface AccountOwnershipHost {
  requireUser(actor: Actor, accountId: string): Promise<AccountRecord>;
}

export class AccountOwnership {
  constructor(
    private readonly deps: AccountServiceDeps,
    private readonly host: AccountOwnershipHost,
  ) {}

  // ── Revoke ────────────────────────────────────────────────────────────────

  /**
   * Terminal. The sealed credential is erased, and the missions that carry
   * the account lose their part on it for good: they keep serving through
   * their other accounts, and one with no other part left is `orphaned`
   * and stays so — a revoked account never comes back (spec §2.3, §7.8).
   *
   * The grant at the service is withdrawn too when the service documents
   * how (`CredentialBroker.withdrawAtService`). In this order, on purpose:
   * the credential is read, the account is revoked here, and only then is
   * the service asked — the local revocation never waits for the service
   * and never depends on its answer. What the service answered is stored on
   * the account (`serviceGrant`) and written in the entry, so that a
   * grant that still stands stays visible until somebody removes it by hand.
   */
  async revoke(actor: Actor, accountId: string): Promise<AccountRecord> {
    const account = await this.host.requireUser(actor, accountId);
    if (account.status === 'revoked') return account;
    const watch = await this.deps.grounds.watchAccount(account.id);
    // Read before the erase: the service's endpoint wants the token the store is about to drop.
    const held = await this.deps.broker.forRevocation(account.id);
    let revoked = await this.deps.store.accounts.revoke(account.id);
    const serviceGrant = await this.deps.broker.withdrawAtService(revoked, held);
    try {
      revoked =
        (await this.deps.store.accounts.recordServiceGrant(revoked.id, serviceGrant)) ?? revoked;
    } catch (err) {
      // The revocation stands and the entry below still says what the service answered.
      this.deps.logger.error('service grant outcome not stored', {
        account_id: revoked.id,
        service_grant: serviceGrant,
        error_class: err instanceof Error ? err.name : typeof err,
      });
    }
    // Settled whatever happens to the act's own entry: the revocation is committed, and
    // the entries that say which missions stopped serving must not depend on it.
    try {
      await auditAccountAct(
        this.deps,
        actor.user.id,
        'account-revoked',
        revoked,
        { status: account.status },
        { service_grant: serviceGrant },
      );
    } finally {
      await watch.settle(actor.user.id);
    }
    this.deps.logger.info('account revoked', {
      account_id: revoked.id,
      service: revoked.service,
      user_id: actor.user.id,
      service_grant: serviceGrant,
    });
    return revoked;
  }

  // ── Users ─────────────────────────────────────────────────────────────────

  /**
   * A user adds a person, by email, as a user of the account (spec §7.3): the account is
   * given whole, and they manage it as an equal. Only a person who signed in once can be
   * named (`findActiveUserByEmail`); a Vaubaan account takes nobody else.
   */
  async addUser(actor: Actor, accountId: string, email: string): Promise<AccountRecord> {
    const account = await this.host.requireUser(actor, accountId);
    const refusal = userActRefusal(account);
    if (refusal) throw new ConnectError(refusal);
    return this.give(actor.user.id, 'user', account, email);
  }

  /**
   * A user removes another user, or themselves (`leave`). Refused while they are its last
   * active user: the page says to add someone first (spec §2.3).
   */
  async removeUser(actor: Actor, accountId: string, userId: string): Promise<AccountRecord> {
    const account = await this.host.requireUser(actor, accountId);
    const removed = await this.deps.store.users.getById(userId);
    const watch = await this.deps.grounds.watchAccount(account.id);
    const outcome = await this.deps.store.accountUsers.remove(account.id, userId);
    if (outcome === 'not-a-user') throw new ConnectError('not-a-user');
    if (outcome === 'last-user') throw new ConnectError('last-user');
    try {
      await auditAccountAct(
        this.deps,
        actor.user.id,
        'account-user-removed',
        account,
        { user_id: userId, email: removed?.email ?? null },
        { by: userId === actor.user.id ? 'self' : 'user' },
      );
    } finally {
      await watch.settle(actor.user.id);
    }
    this.deps.logger.info('account user removed', {
      account_id: account.id,
      user_id: userId,
      actor_id: actor.user.id,
    });
    return account;
  }

  /** The actor leaves the account: `removeUser` on themselves. */
  leave(actor: Actor, accountId: string): Promise<AccountRecord> {
    return this.removeUser(actor, accountId, actor.user.id);
  }

  /**
   * Administrator only (the caller authorizes; `operatorId` is the audit actor): gives a
   * user to an account no active user is left on (spec §2.3, D10). Nothing else of the
   * account is reachable from here: no credential, no label, no mission. Refused for an
   * account that still has an active user, and for a revoked or Vaubaan account.
   */
  async giveUser(operatorId: string, accountId: string, email: string): Promise<AccountRecord> {
    const account = await this.deps.store.accounts.getById(accountId);
    if (!account) throw new ConnectError('not-found');
    const refusal = userActRefusal(account);
    if (refusal) throw new ConnectError(refusal);
    if (!(await this.deps.store.accountUsers.withoutUser()).includes(account.id)) {
      throw new ConnectError('not-without-user');
    }
    return this.give(operatorId, 'administrator', account, email);
  }

  private async give(
    actorId: string,
    by: 'user' | 'administrator',
    account: AccountRecord,
    email: string,
  ): Promise<AccountRecord> {
    const lookup = await findActiveUserByEmail(this.deps.store.users, email);
    if (!lookup.found) throw new ConnectError('user-unknown');
    const watch = await this.deps.grounds.watchAccount(account.id);
    const outcome = await this.deps.store.accountUsers.add(account.id, lookup.user.id);
    if (outcome === 'host') throw new ConnectError('account-personal');
    if (outcome === 'already') return account;
    try {
      await auditAccountAct(this.deps, actorId, 'account-user-added', account, null, {
        user_id: lookup.user.id,
        email: lookup.user.email,
        by,
      });
    } finally {
      await watch.settle(actorId);
    }
    this.deps.logger.info('account user added', {
      account_id: account.id,
      user_id: lookup.user.id,
      actor_id: actorId,
      by,
    });
    return account;
  }
}
