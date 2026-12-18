/**
 * Users administration: the operator deactivates a user, and reactivates them
 * (spec §2.3 "creator removed from the IdP"; ADR operator-deactivates-a-user).
 *
 * The instance stores no directory: a user exists once they have signed in,
 * and the identity provider decides who may sign in. That leaves offboarding
 * to the IdP alone, and to its delays: a person removed there keeps their
 * web session until it expires, and their missions for ever. Deactivation is the operator's
 * answer on the instance itself, without the IdP:
 *
 *   status        `users.status = 'removed'`: every authority check answers
 *                 "holds nothing" from the next read on
 *   sign-in       refused (`account-deactivated`) although the IdP vouches
 *   sessions      every web session of the user is over at their next request
 *                 (`users.sessions_ended_at`), and stays over after a
 *                 reactivation
 *   tokens        nothing is written on them: a key is a name, not a person, and
 *                 a mission's keys keep working while somebody reaches it
 *   memberships   removed from every group, local and IdP-sourced
 *   accounts      nothing is written on them: the user stays a user of each but
 *                 counts as none while deactivated; an account they were the last
 *                 active user of is "without user", derived, and an administrator
 *                 gives it a user (spec §2.3). Never blocked by it (D10)
 *   missions      nothing happens to them: a mission is reached through the users
 *                 of its accounts (spec §2.2), and its tokens keep working whoever
 *                 made them (A3)
 *
 * Reactivation first closes again whatever a half-failed deactivation left open
 * (`closeHeldBy`: nothing to do when the deactivation completed, and a failure
 * there stops the reactivation), then restores the status and nothing else: the user
 * reaches again the missions whose accounts they are still a user of, and an account
 * they were the last active user of has a user again; IdP groups return at the next
 * sign-in; local groups do not come back by themselves.
 *
 * This service does not authorize: its callers do
 * (`guardMutation(…, 'operator')`), and `actor` is who the entries name.
 */
import type { AuditWriter } from '@vaubaan/gateway-core';

import type { CeilingCheck } from '../limits';
import type { Logger } from '../logging';
import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import type { GroupRecord, UserRecord } from '../store/types';
import { UserAdminError, userLimitError } from './errors';

/** Who acts: the audit actor, and their own user id (`null` for the bootstrap operator). */
export interface UserAdminActor {
  readonly actorId: string;
  readonly userId: string | null;
}

export interface UserView {
  readonly user: UserRecord;
  /** Names of the groups the user belongs to now, local and IdP-sourced. */
  readonly groups: readonly string[];
  /** The same groups as records: the admin rule reads their source and provider. */
  readonly groupRecords: readonly GroupRecord[];
}

export interface Deactivation {
  readonly user: UserRecord;
  /** Names of the groups the user was removed from. */
  readonly groupsLeft: readonly string[];
  /** Accounts no active user is left on with this deactivation: an administrator gives them one. */
  readonly withoutUser: number;
  /** Accounts whose only lit bell was the user's: every remaining user's is lit now (D10). */
  readonly bellsRelit: number;
}

export interface Reactivation {
  readonly user: UserRecord;
}

export interface UserAdminServiceDeps {
  readonly store: Pick<Store, 'users' | 'groups' | 'accountUsers'>;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly logger: Logger;
  /**
   * The `limits.users` ceiling (spec §4.3 bis): a reactivation and an administrator
   * created at the setup add a person. Absent: no ceiling.
   */
  readonly ceilings?: CeilingCheck;
}

export class UserAdminService {
  constructor(private readonly deps: UserAdminServiceDeps) {}

  /** One user by id, or `null`. */
  async get(id: string): Promise<UserRecord | null> {
    return this.deps.store.users.getById(id);
  }

  /**
   * The user of an identity, created when absent without counting as a sign-in: the
   * setup names an administrator before they ever signed in.
   */
  async ensureIdentity(input: {
    readonly issuer: string;
    readonly subject: string;
    readonly email: string;
  }): Promise<UserRecord> {
    return this.deps.store.users.ensureIdentity(input);
  }

  /** Throws the `limit-reached` refusal when one more person does not fit (spec §4.3 bis). */
  async refuseNewUser(): Promise<void> {
    const reached = await this.deps.ceilings?.refusal('users');
    if (!reached) return;
    this.deps.logger.warn('person refused at the ceiling of users', {
      count: reached.count,
      ceiling: reached.limit,
    });
    throw userLimitError(reached);
  }

  /** Every user the instance knows, in sign-up order, with their current groups. */
  async list(): Promise<UserView[]> {
    const views: UserView[] = [];
    for (const user of await this.deps.store.users.list()) {
      const groups = await this.deps.store.groups.groupsOf(user.id);
      views.push({ user, groups: groups.map((group) => group.name), groupRecords: groups });
    }
    return views;
  }

  async deactivate(actor: UserAdminActor, userId: string): Promise<Deactivation> {
    const { store } = this.deps;
    const user = await store.users.getById(userId);
    if (!user) throw new UserAdminError('not-found');
    if (user.status !== 'active') throw new UserAdminError('already-deactivated');
    if (actor.userId === user.id) throw new UserAdminError('cannot-deactivate-self');

    const removed = await store.users.markRemoved(user.id);
    // From here on the user holds nothing. What follows closes what they still held.
    // Each step is attempted whatever happened to the one before — a failure to
    // leave the groups must not leave a failed entry — and the first failure
    // reaches the caller once all have run.
    const failures: unknown[] = [];
    const attempt = async <T>(fallback: T, step: () => Promise<T>): Promise<T> => {
      try {
        return await step();
      } catch (err) {
        failures.push(err);
        return fallback;
      }
    };
    const groupsLeft = await attempt<string[]>([], async () =>
      (await store.groups.removeAllMemberships(user.id)).map((group) => group.name),
    );
    await attempt(undefined, () =>
      this.deps.audit.write({
        kind: 'admin',
        ts: toIso(this.deps.clock.now()),
        user_id: actor.actorId,
        act: 'user-deactivated',
        object: { type: 'user', id: user.id },
        before: { status: 'active', email: user.email },
        after: { status: 'removed', groups_left: groupsLeft },
      }),
    );
    const withoutUser = await attempt(0, async () => {
      const left = new Set(await store.accountUsers.withoutUser());
      return (await store.accountUsers.accountIdsOf(user.id)).filter((id) => left.has(id)).length;
    });
    // The account keeps a bell lit: when the user's was the only one, every remaining user's.
    const bellsRelit = await attempt(
      0,
      async () => (await store.accountUsers.relightAfter(user.id)).length,
    );
    if (failures.length > 0) {
      this.deps.logger.error('user deactivated, but not everything they held was closed', {
        user_id: user.id,
        actor_id: actor.actorId,
        failed_steps: failures.length,
        err: failures[0],
      });
      throw failures[0];
    }
    this.deps.logger.warn('user deactivated', {
      user_id: user.id,
      actor_id: actor.actorId,
      groups_left: groupsLeft.length,
      accounts_without_user: withoutUser,
      bells_relit: bellsRelit,
    });
    return {
      user: removed,
      groupsLeft,
      withoutUser,
      bellsRelit,
    };
  }

  /**
   * Closes what a user holds that outlives their status: their group memberships.
   * Idempotent; throws on the first step that fails.
   */
  private async closeHeldBy(userId: string): Promise<void> {
    await this.deps.store.groups.removeAllMemberships(userId);
  }

  async reactivate(actor: UserAdminActor, userId: string): Promise<Reactivation> {
    const { store } = this.deps;
    const user = await store.users.getById(userId);
    if (!user) throw new UserAdminError('not-found');
    if (user.status === 'active') throw new UserAdminError('not-deactivated');
    // A removed person counts again once reactivated.
    await this.refuseNewUser();

    // A deactivation whose closing steps half-failed left things open that only the
    // user's status keeps dead (a group membership).
    // They are closed again here, BEFORE the status returns: each step is a no-op when
    // the deactivation completed, and a step that fails stops the reactivation — the
    // user stays deactivated and the operator tries again.
    await this.closeHeldBy(user.id);
    const restoredUser = await store.users.reactivate(user.id);
    // Another operator reactivated them between the read and the write: their entry stands.
    if (!restoredUser) throw new UserAdminError('not-deactivated');
    await this.deps.audit.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: actor.actorId,
      act: 'user-reactivated',
      object: { type: 'user', id: user.id },
      before: { status: 'removed', removed_at: user.removedAt },
      after: { status: 'active', email: user.email },
    });
    this.deps.logger.info('user reactivated', { user_id: user.id, actor_id: actor.actorId });
    return { user: restoredUser };
  }
  /**
   * "Sign out everywhere": every web session of the user ends at its next request
   * (`users.sessions_ended_at`), nothing else changes — keys, connected apps and
   * missions stay. Done by the user for themselves, or by an operator for anyone
   * active (security review 2026-10-15, auth L1). Audited `user-sessions-ended`.
   */
  async endSessions(actor: UserAdminActor, userId: string): Promise<UserRecord> {
    const { store } = this.deps;
    const user = await store.users.getById(userId);
    if (!user) throw new UserAdminError('not-found');
    if (!(await store.users.endSessions(user.id))) throw new UserAdminError('already-deactivated');
    await this.deps.audit.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: actor.actorId,
      act: 'user-sessions-ended',
      object: { type: 'user', id: user.id },
      before: null,
      after: { email: user.email, by: actor.userId === user.id ? 'self' : 'operator' },
    });
    this.deps.logger.info('user sessions ended', { user_id: user.id, actor_id: actor.actorId });
    return user;
  }
}
