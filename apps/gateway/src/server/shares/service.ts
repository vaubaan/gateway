/**
 * Shares (spec §0 "Share"; §2.3; §3.1; §7.3; §7.8).
 *
 * A share is `(account, target)`: whoever holds an account lets a user or a
 * group use it in their missions, the whole of it, as they do (ADR
 * a-share-gives-the-whole-connection). There is one level of rights: a person
 * who holds the account through a share shares it on, and revokes, as its
 * owner does.
 *
 * Rules held here (spec §11.2 v1 assumptions):
 *
 *   - whoever holds the account now shares and revokes (`held`): its owner,
 *     or anyone `authorityOf` answers `share` for; anyone else reads "not
 *     found". A share stands on its own: revoking the giver's share leaves
 *     the shares they made in place;
 *   - never to someone who owns the account now — its owner, or a current
 *     member of the group that owns it: such a share grants nothing today and
 *     would only outlive the membership (see
 *     docs/spec/vaubaan-gateway.md);
 *   - one active share per `(account, target)`: sharing again to a target
 *     that holds it already changes nothing and writes nothing;
 *   - a share that is revoked leaves the missions it grounded without that
 *     account, `orphaned` when they had nothing else, at once; a share made
 *     again brings them back. The state is derived (`MissionGrounds`): this
 *     service only watches the missions of the account around its act, so
 *     that each change is audited;
 *   - a share that would bring orphaned missions back names them first
 *     (`forecast`): the dialog lists them and the owner confirms that list
 *     (spec §2.3; `handlers.ts` holds the confirmation).
 */
import type { GroupNaming } from '../../lib/groups/group-naming';
import type { GroupNames } from '../groups/group-names';
import type { AuditWriter } from '@vaubaan/gateway-core';
import { type PluginRegistry, type ServiceIcon, serviceIconOf } from '@vaubaan/plugin-sdk';

import {
  findActiveUserByEmail,
  principalLabel,
  type AuthorityService,
  type GroundsShift,
  type MissionGrounds,
} from '../authority';
import { ownerActRefusal, type Actor, type AccountService } from '../accounts';
import type { Logger } from '../logging';
import type { Store } from '../store';
import { toIso, type Clock } from '../store/clock';
import { InvariantError } from '../store/errors';
import type {
  AccountRecord,
  GroupRecord,
  Principal,
  ShareRecord,
  UserRecord,
} from '../store/types';
import { ShareError, type ShareErrorCode } from './errors';

/** Who a share is made to, as the owner names them: a user by email, or a group. */
export type ShareTargetInput =
  | { readonly kind: 'user'; readonly email: string }
  | { readonly kind: 'group'; readonly groupId: string };

export interface ShareInput {
  readonly target: ShareTargetInput;
}

export interface ShareView {
  readonly share: ShareRecord;
  readonly targetLabel: string;
}

/** What the Share dialog of one account needs. */
/** How the actor holds the account: as its owner, or through a share. Same rights either way. */
export type HoldBasis = 'owner' | 'share';

interface HeldAccount {
  readonly account: AccountRecord;
  readonly serviceLabel: string;
  readonly basis: HoldBasis;
}

export interface ShareContext {
  readonly account: AccountRecord;
  readonly serviceLabel: string;
  /** How the actor holds it: a holder through a share has no account page to go back to. */
  readonly basis: HoldBasis;
  /** Every group of the instance: a share may target any of them. */
  readonly groups: readonly GroupRecord[];
  /** How each of `groups` is named to a person, in their order. */
  readonly groupNamings: readonly GroupNaming[];
  /** The active shares of the account. */
  readonly shares: readonly ShareView[];
  /** Why `share` would refuse this account whatever is asked; `null` when it can be shared. */
  readonly unshareable: UnshareableReason | null;
}

/** The two refusals of `share` that depend on the account alone. */
export type UnshareableReason = Extract<
  ShareErrorCode,
  'account-revoked' | 'account-unowned' | 'account-personal'
>;

/**
 * Why nobody shares this account (spec §2.3), or `null`. The account's own rule
 * (`ownerActRefusal`) under the share codes: `share` refuses on it and the Share
 * dialog reads it from `ShareContext.unshareable`.
 */
export function unshareableReason(
  account: Pick<AccountRecord, 'status' | 'metadata'>,
): UnshareableReason | null {
  return ownerActRefusal(account);
}

export interface ShareOutcome {
  readonly share: ShareRecord;
  readonly targetLabel: string;
  readonly basis: HoldBasis;
  /** False when the target held an active share of the account already: nothing changed. */
  readonly created: boolean;
  /**
   * Missions this share makes serve again: orphaned ones it grounds, and ones whose part
   * on this account it brings back (their other accounts kept serving meanwhile).
   */
  readonly restored: number;
}

/** One orphaned mission a share would ground again. */
export interface RestoredMission {
  readonly id: string;
  readonly name: string;
  /** Who issued it: the person whose agents would be served again. */
  readonly creatorLabel: string;
}

/** What a share would do, before it is made. */
export interface ShareForecast {
  readonly targetLabel: string;
  /** Orphaned missions the share would ground again, oldest first. */
  readonly restores: readonly RestoredMission[];
}

export interface RevokeOutcome {
  readonly share: ShareRecord;
  readonly targetLabel: string;
  readonly basis: HoldBasis;
  /** Missions that had nothing else to serve with: every call is refused. */
  readonly orphaned: number;
  /** Missions that lost this account and keep serving through their others. */
  readonly partsLost: number;
}

export interface ReceivedShare {
  readonly share: ShareRecord;
  readonly account: Pick<AccountRecord, 'id' | 'displayName' | 'service' | 'status' | 'metadata'>;
  readonly serviceLabel: string;
  /** The service's mark, path and colour (`serviceIconOf`); `null` when the plugin declares no icon or is gone. */
  readonly serviceIcon: ServiceIcon | null;
  readonly ownerLabel: string;
  /** How it reaches the user: `you`, or the group it was made to. */
  readonly via: string;
}

/**
 * Who holds an account, or a part of it, said in names: what the page of the
 * account prints under "Who has access". Owner only, like every read here.
 */
export interface HolderView {
  /** `unknown`: the user or the group no longer exists. */
  readonly kind: 'user' | 'group' | 'unknown';
  readonly id: string;
  /** A person's display name, else their email; a group's name. */
  readonly name: string;
  /** A person's email; `null` for a group. */
  readonly email: string | null;
  /** The reader is this person, or belongs to this group now. */
  readonly you: boolean;
  /** The people behind it now: the person, or the current members of the group. */
  readonly people: readonly HolderPerson[];
  /** A person who was deactivated and can no longer sign in; `false` for a group. */
  readonly inactive: boolean;
  /** A person's last sign-in; `null` for a group, and for someone who never signed in. */
  readonly lastLoginAt: string | null;
}

export interface HolderPerson {
  readonly id: string;
  readonly name: string;
  readonly you: boolean;
}

/** One active share with who holds it and who gave it. */
export interface HeldShare extends ShareView {
  readonly holder: HolderView;
  /** The owner who made the share, as a name; "unknown user" when their row is gone. */
  readonly givenBy: string;
}

export interface AccountHolders {
  readonly owner: HolderView;
  /** The active shares, oldest first. */
  readonly shares: readonly HeldShare[];
}

export interface ShareServiceDeps {
  readonly store: Pick<Store, 'shares' | 'accounts' | 'users' | 'groups'>;
  readonly registry: PluginRegistry;
  readonly accounts: Pick<AccountService, 'get' | 'isAccountHolder'>;
  /** The one definition of "owns the account now" (`basis: 'owner'`). */
  readonly authority: Pick<AuthorityService, 'authorityOf'>;
  readonly grounds: Pick<MissionGrounds, 'watchAccount' | 'forecastShare'>;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly logger: Logger;
  /** How a group is named to a person (`root.groupNames`). */
  readonly groupNames: Pick<GroupNames, 'text' | 'namings'>;
}

export class ShareService {
  constructor(private readonly deps: ShareServiceDeps) {}

  /** A principal as a human reads it (`principalLabel`), its group named. */
  private label(principal: Principal): Promise<string> {
    return principalLabel(this.deps.store, principal, (group) => this.deps.groupNames.text(group));
  }

  /** Whoever holds the account. The possible group targets, the current shares. */
  async contextFor(actor: Actor, accountId: string): Promise<ShareContext> {
    const detail = await this.held(actor, accountId);
    const { account } = detail;
    const shares = (await this.deps.store.shares.listForAccount(account.id)).filter(
      (share) => share.status === 'active',
    );
    const groups = await this.deps.store.groups.list();
    return {
      account,
      serviceLabel: detail.serviceLabel,
      basis: detail.basis,
      groups,
      groupNamings: await this.deps.groupNames.namings(groups),
      shares: await Promise.all(shares.map((share) => this.view(share))),
      unshareable: unshareableReason(account),
    };
  }

  /**
   * What `share` would do with the same input, without doing it: the same refusals,
   * then the orphaned missions the share would bring back (spec §2.3: they serve calls
   * again with the token their agent holds, so the owner reads their names first).
   */
  async forecast(actor: Actor, accountId: string, input: ShareInput): Promise<ShareForecast> {
    const { account } = await this.held(actor, accountId);
    const unshareable = unshareableReason(account);
    if (unshareable) throw new ShareError(unshareable);
    if (!this.deps.registry.get(account.service)) throw new ShareError('service-unknown');
    const target = await this.targetOf(account, input.target);
    const restored = await this.deps.grounds.forecastShare({ accountId: account.id, target });
    const restores: RestoredMission[] = [];
    for (const mission of restored) {
      restores.push({
        id: mission.id,
        name: mission.name,
        creatorLabel: await this.label({ kind: 'user', id: mission.creatorUserId }),
      });
    }
    return {
      targetLabel: await this.label(target),
      restores,
    };
  }

  /**
   * Shares the account to a target. A target that holds an active share of it
   * already keeps it: nothing is stored, nothing audited (`created: false`).
   * Refused on an account that is revoked or has no owner (spec §2.3: "nobody
   * can share … until the operator reassigns an owner").
   */
  async share(actor: Actor, accountId: string, input: ShareInput): Promise<ShareOutcome> {
    const { account, basis } = await this.held(actor, accountId);
    const unshareable = unshareableReason(account);
    if (unshareable) throw new ShareError(unshareable);
    if (!this.deps.registry.get(account.service)) throw new ShareError('service-unknown');
    const target = await this.targetOf(account, input.target);

    const watch = await this.deps.grounds.watchAccount(account.id);
    const { share, created } = await this.deps.store.shares.createUnlessHeld({
      accountId: account.id,
      target,
      createdByUserId: actor.user.id,
    });
    const targetLabel = await this.label(share.target);
    if (!created) return { share, targetLabel, basis, created, restored: 0 };
    // The share is stored: what it did to the missions is settled whether or not its
    // own entry could be written (the failure, if any, still reaches the caller).
    // A share made again may ground missions that an earlier revocation orphaned.
    let settled: GroundsShift;
    try {
      await this.deps.audit.write({
        kind: 'admin',
        ts: this.nowIso(),
        user_id: actor.user.id,
        act: 'share-created',
        object: { type: 'share', id: share.id },
        before: null,
        after: { account_id: account.id, target: share.target },
      });
    } finally {
      settled = await watch.settle(actor.user.id);
    }
    const restored = [...settled.restored, ...settled.partsRestored];
    this.deps.logger.info('account shared', {
      account_id: account.id,
      share_id: share.id,
      target_kind: target.kind,
      missions_restored: restored.length,
    });
    return { share, targetLabel, basis, created, restored: restored.length };
  }

  /**
   * Terminal for the share (spec §2.3). A mission it grounded loses its part on this
   * account and serves through its others; one with nothing else reads `orphaned`.
   * Both serve again on this account when a new share covers them.
   */
  async revoke(actor: Actor, shareId: string, accountId: string): Promise<RevokeOutcome> {
    // The route names the account in its URL: a share of another account is not there.
    const share = await this.deps.store.shares.get({ accountId, shareId });
    if (!share) throw new ShareError('not-found');
    const { basis } = await this.held(actor, share.accountId);
    const targetLabel = await this.label(share.target);
    if (share.status === 'revoked') return { share, targetLabel, basis, orphaned: 0, partsLost: 0 };

    const watch = await this.deps.grounds.watchAccount(share.accountId);
    let revoked: ShareRecord;
    try {
      revoked = await this.deps.store.shares.revoke({ accountId, shareId: share.id });
    } catch (err) {
      // Another revocation won between the read above and the conditional UPDATE: the
      // share is revoked, by the act that wrote its entry. Same answer as a repeat.
      const current =
        err instanceof InvariantError
          ? await this.deps.store.shares.get({ accountId, shareId: share.id })
          : null;
      if (current?.status !== 'revoked') throw err;
      return { share: current, targetLabel, basis, orphaned: 0, partsLost: 0 };
    }
    // The revocation is stored: the missions it orphaned are settled whether or not
    // its own entry could be written (the failure, if any, still reaches the caller).
    let settled: GroundsShift;
    try {
      await this.deps.audit.write({
        kind: 'admin',
        ts: this.nowIso(),
        user_id: actor.user.id,
        act: 'share-revoked',
        object: { type: 'share', id: share.id },
        before: { account_id: share.accountId, target: share.target },
        after: { status: 'revoked' },
      });
    } finally {
      settled = await watch.settle(actor.user.id);
    }
    const { orphaned, partsLost } = settled;
    this.deps.logger.info('share revoked', {
      account_id: share.accountId,
      share_id: share.id,
      missions_orphaned: orphaned.length,
      missions_part_lost: partsLost.length,
    });
    return {
      share: revoked,
      targetLabel,
      basis,
      orphaned: orphaned.length,
      partsLost: partsLost.length,
    };
  }

  /**
   * Who holds the account: its owner and every active share, each with the people
   * behind it. Whoever holds the account. Read-only: nothing here decides — `authorityOf` does.
   */
  async holders(actor: Actor, accountId: string): Promise<AccountHolders> {
    const { account } = await this.held(actor, accountId);
    const shares = (await this.deps.store.shares.listForAccount(account.id)).filter(
      (share) => share.status === 'active',
    );
    const held: HeldShare[] = [];
    for (const share of shares) {
      const giver = await this.deps.store.users.getById(share.createdByUserId);
      held.push({
        ...(await this.view(share)),
        holder: await this.holderOf(actor, share.target),
        givenBy: giver ? nameOf(giver) : 'unknown user',
      });
    }
    return {
      owner: await this.holderOf(actor, account.owner),
      shares: held.sort((a, b) =>
        a.share.createdAt < b.share.createdAt ? -1 : a.share.createdAt > b.share.createdAt ? 1 : 0,
      ),
    };
  }

  private async holderOf(actor: Actor, principal: Principal): Promise<HolderView> {
    if (principal.kind === 'user') {
      const user = await this.deps.store.users.getById(principal.id);
      const you = principal.id === actor.user.id;
      if (!user) {
        return {
          kind: 'unknown',
          id: principal.id,
          name: 'unknown user',
          email: null,
          you,
          people: [],
          inactive: true,
          lastLoginAt: null,
        };
      }
      return {
        kind: 'user',
        id: user.id,
        name: nameOf(user),
        email: user.email,
        you,
        people: [{ id: user.id, name: nameOf(user), you }],
        inactive: user.status !== 'active',
        lastLoginAt: user.lastLoginAt,
      };
    }
    const group = await this.deps.store.groups.getById(principal.id);
    if (!group) {
      return {
        kind: 'unknown',
        id: principal.id,
        name: 'unknown group',
        email: null,
        you: false,
        people: [],
        inactive: false,
        lastLoginAt: null,
      };
    }
    const members = await this.deps.store.groups.listMembers(group.id);
    const people = members.map((member) => ({
      id: member.id,
      name: nameOf(member),
      you: member.id === actor.user.id,
    }));
    return {
      kind: 'group',
      id: group.id,
      name: await this.deps.groupNames.text(group),
      email: null,
      you: people.some((person) => person.you),
      people,
      inactive: false,
      lastLoginAt: null,
    };
  }

  /**
   * "Shared with you" (spec §4.2): the active shares made to the user or to a
   * group they belong to now, each giving the whole account.
   */
  async received(actor: Actor): Promise<ReceivedShare[]> {
    const principals: Principal[] = [
      { kind: 'user', id: actor.user.id },
      ...actor.groups.map((g): Principal => ({ kind: 'group', id: g.id })),
    ];
    const received: ReceivedShare[] = [];
    for (const share of await this.deps.store.shares.listActiveForTargets(principals)) {
      const account = await this.deps.store.accounts.getById(share.accountId);
      if (!account) continue;
      const registered = this.deps.registry.get(account.service);
      received.push({
        share,
        account,
        serviceLabel: registered?.plugin.displayName ?? account.service,
        serviceIcon: registered ? serviceIconOf(registered.plugin) : null,
        ownerLabel: await this.label(account.owner),
        via: share.target.kind === 'user' ? 'you' : await this.label(share.target),
      });
    }
    return received;
  }

  /**
   * The account when the actor holds it now, and how: its holder (owner or owning-group
   * member, `AccountService.isAccountHolder`, then the owner's own reading) or through a
   * share, as `authorityOf` answers it at every call. Anyone else reads "not found". Never
   * from `AccountService.get` alone: a share co-owner opens the account page too, and is
   * still no holder.
   */
  private async held(actor: Actor, accountId: string): Promise<HeldAccount> {
    const account = await this.deps.store.accounts.getById(accountId);
    if (account && this.deps.accounts.isAccountHolder(actor, account)) {
      const detail = await this.deps.accounts.get(actor, accountId);
      return { account: detail.account, serviceLabel: detail.service_label, basis: 'owner' };
    }
    if (account) {
      const { basis } = await this.deps.authority.authorityOf({ id: actor.user.id }, account);
      if (basis === 'share') {
        const serviceLabel =
          this.deps.registry.get(account.service)?.plugin.displayName ?? account.service;
        return { account, serviceLabel, basis };
      }
    }
    throw new ShareError('not-found');
  }

  private async targetOf(account: AccountRecord, input: ShareTargetInput): Promise<Principal> {
    let target: Principal;
    if (input.kind === 'user') {
      const lookup = await findActiveUserByEmail(this.deps.store.users, input.email);
      if (!lookup.found) {
        throw new ShareError(lookup.reason === 'unknown' ? 'target-unknown' : 'target-ambiguous');
      }
      target = { kind: 'user', id: lookup.user.id };
    } else {
      const group = await this.deps.store.groups.getById(input.groupId);
      if (!group) throw new ShareError('target-unknown');
      target = { kind: 'group', id: group.id };
    }
    // The owner holds the full catalog already: a share to the owner would grant nothing.
    if (target.kind === account.owner.kind && target.id === account.owner.id) {
      throw new ShareError('target-is-owner');
    }
    // Neither would a share to a current member of the owner group — except later: it
    // would keep the member's authority alive after they leave the group. Asked to the
    // authority itself, so "owner" has one meaning here and at every check.
    if (
      target.kind === 'user' &&
      (await this.deps.authority.authorityOf({ id: target.id }, account)).basis === 'owner'
    ) {
      throw new ShareError('target-is-owner');
    }
    return target;
  }

  private async view(share: ShareRecord): Promise<ShareView> {
    return { share, targetLabel: await this.label(share.target) };
  }

  private nowIso(): string {
    return toIso(this.deps.clock.now());
  }
}

/** What a page prints for a person: the name the identity provider gave, else the email. */
function nameOf(user: Pick<UserRecord, 'displayName' | 'email'>): string {
  return user.displayName?.trim() || user.email;
}
