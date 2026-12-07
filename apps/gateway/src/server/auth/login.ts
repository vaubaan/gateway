/**
 * What a successful IdP sign-in does to the store (plan §3.4):
 * `users` upsert, IdP-sourced memberships replaced, a pending administrator
 * address consumed. It revokes nothing: the setup ends by its own explicit step
 * (ADR administrators-live-in-the-instance, §8). Authority is never cached here: callers
 * recompute it with `currentAuthority()` on every check (spec §10).
 *
 * A user an operator deactivated does not sign in: the identity provider
 * still vouching for them is exactly the case deactivation exists for. The
 * refusal comes before anything is written (no row refreshed, no group
 * synced, no bootstrap revocation).
 */
import type { CeilingCheck } from '../limits';
import type { Logger } from '../logging';
import type { Store } from '../store';
import type { Clock } from '../store/clock';
import type { GroupRecord, UserRecord } from '../store/types';
import {
  isOperator,
  type AdministratorsService,
  type ResolvedAdministrators,
} from './administrators';
import type { BootstrapService } from './bootstrap';
import type { IdentityClaims } from './claims';
import { LoginError } from './errors';

export interface Authority {
  readonly groups: readonly GroupRecord[];
  readonly isOperator: boolean;
}

export interface LoginOutcome extends Authority {
  readonly user: UserRecord;
}

export interface LoginDeps {
  readonly store: Store;
  readonly bootstrap: BootstrapService;
  readonly logger: Logger;
  readonly clock?: Clock;
  /**
   * Called before the sign-in replaces the user's IdP-sourced memberships;
   * the function it returns is called once they are replaced. What the
   * change did is settled between the two: an account left without owner
   * becomes `unowned`, and the user's missions that a lost membership left
   * orphaned, or a regained one grounds again, are audited. A failure of
   * either call is logged and does not fail the sign-in: every authority
   * check reads the new memberships anyway.
   */
  readonly membershipsChanging?: (user: UserRecord) => Promise<MembershipsChanged>;
  /**
   * The `limits.users` ceiling (spec §4.3 bis): a first sign-in adds a user and is
   * refused at the ceiling (`user-limit-reached`); a user who exists always signs in.
   * Absent: no ceiling.
   */
  readonly ceilings?: CeilingCheck;
}

/** Called once the memberships are replaced (`LoginDeps.membershipsChanging`). */
export type MembershipsChanged = () => Promise<void>;

/** The user's authority right now, from the store (never from the session). */
export async function currentAuthority(
  store: Store,
  user: UserRecord,
  administrators: ResolvedAdministrators,
  signInProviderId: string | null = null,
): Promise<Authority> {
  const groups = await store.groups.groupsOf(user.id);
  // A designated group is a group of one sign-in provider: only a membership that
  // provider claimed counts (`isOperator`). A local group, kept by an operator in
  // Administration, never makes anyone an operator.
  return {
    groups,
    isOperator: isOperator(
      { id: user.id, email: user.email, signInProviderId, groups },
      administrators,
    ),
  };
}

/**
 * Replaces the user's IdP-sourced memberships with the claim list, in one
 * store transaction: a membership change is an authorization change, applied
 * whole or not at all. Local groups (operator-kept) are never touched: a claim
 * whose name collides with a local group is skipped with a warning rather
 * than silently granting it.
 */
export async function syncIdpGroups(
  store: Store,
  userId: string,
  claimedNames: readonly string[],
  logger: Logger,
  signInProviderId: string,
): Promise<void> {
  const { skipped } = await store.groups.syncIdpMemberships(userId, claimedNames, signInProviderId);
  for (const name of skipped) {
    logger.warn(
      'group claim collides with a local group or a group of another sign-in provider; claim ignored',
      { group: name, sign_in_provider: signInProviderId },
    );
  }
}

/**
 * Names the claimed groups with what the directory said of them (Entra ID, read at this
 * sign-in). Only the groups of the claim, never another: a failure is logged and the
 * sign-in goes on, with the names as they were.
 */
async function recordDirectoryNames(
  deps: Pick<LoginDeps, 'store' | 'logger'>,
  claims: IdentityClaims,
  signInProviderId: string,
): Promise<void> {
  if (!claims.directoryNames) return;
  try {
    await deps.store.groups.recordDirectoryNames(
      signInProviderId,
      claims.groups,
      claims.directoryNames,
    );
  } catch (err) {
    deps.logger.warn('could not record the names of the directory groups', {
      sign_in_provider: signInProviderId,
      err,
    });
  }
}

/** What the sign-in knows besides the identity: which sign-in provider, and who administers. */
export interface LoginContext {
  readonly signInProviderId: string;
  readonly administrators: Pick<AdministratorsService, 'consumeAtSignIn' | 'current'>;
}

/**
 * Throws the `LoginError` of the ceiling of users when one more person does not fit
 * (spec §4.3 bis). The count and the ceiling go to the log; the sign-in page says
 * the gateway is full without counting its people to whoever is not one of them.
 */
export async function refuseNewUserAtCeiling(
  deps: Pick<LoginDeps, 'ceilings' | 'logger'>,
): Promise<void> {
  const reached = await deps.ceilings?.refusal('users');
  if (!reached) return;
  deps.logger.warn('sign-in refused at the ceiling of users', {
    count: reached.count,
    ceiling: reached.limit,
  });
  throw new LoginError('user-limit-reached', reached.message);
}

export async function completeLogin(
  deps: LoginDeps,
  claims: IdentityClaims,
  context: LoginContext,
): Promise<LoginOutcome> {
  // A user is (issuer, subject): the same subject from another issuer is somebody else.
  const known = await deps.store.users.getByIdentity(claims.issuer, claims.subject);
  if (known && known.status !== 'active') {
    throw new LoginError(
      'account-deactivated',
      `user ${known.id} was deactivated on this instance (${known.removedAt ?? 'date unknown'}); ` +
        'an operator reactivates them under Administration → Users',
    );
  }
  if (!known) await refuseNewUserAtCeiling(deps);
  const user = await deps.store.users.upsertFromIdp({
    issuer: claims.issuer,
    subject: claims.subject,
    email: claims.email,
    displayName: claims.displayName,
  });
  // Deactivated between the read above and the upsert: the row says so, and nothing
  // of this sign-in is applied to it (the upsert never changes a status).
  if (user.status !== 'active') {
    throw new LoginError(
      'account-deactivated',
      `user ${user.id} was deactivated on this instance while signing in`,
    );
  }
  const settleFailed = (err: unknown): void => {
    deps.logger.error('could not settle the memberships changed by a sign-in', {
      user_id: user.id,
      err,
    });
  };
  let membershipsChanged: MembershipsChanged | undefined;
  try {
    membershipsChanged = await deps.membershipsChanging?.(user);
  } catch (err) {
    settleFailed(err);
  }
  await syncIdpGroups(deps.store, user.id, claims.groups, deps.logger, context.signInProviderId);
  await recordDirectoryNames(deps, claims, context.signInProviderId);
  try {
    await membershipsChanged?.();
  } catch (err) {
    settleFailed(err);
  }
  // A pending address that names this person becomes their own designation now.
  await context.administrators.consumeAtSignIn(user, context.signInProviderId);
  const authority = await currentAuthority(
    deps.store,
    user,
    await context.administrators.current(),
    context.signInProviderId,
  );

  deps.logger.info('user signed in', {
    user_id: user.id,
    sign_in_provider: context.signInProviderId,
    groups: authority.groups.length,
    operator: authority.isOperator,
  });
  return { user, ...authority };
}
