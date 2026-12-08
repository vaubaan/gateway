/**
 * `AuthorityService` — what a user may accept in a mission on one account
 * (spec §3.1 "The chain").
 *
 * Two bases, one interface, one answer:
 *
 *   owner   the user who owns the account, or any *current* member of the
 *           group that owns it. "The owner needs no share."
 *   share   everyone else reached by an active share of that account, made
 *           to the user or to one of their current groups.
 *
 * Either way the user holds the service's full catalog, as an explicit
 * enumeration: a share gives the whole account (ADR
 * a-share-gives-the-whole-connection). Authority narrows once, from the holder
 * to each mission.
 *
 * Nothing is cached, in a session, in a mission or here: every answer reads
 * the user's status, their group memberships and the active shares from the
 * store (spec §10 "a user's authority on an account is recomputed from
 * their current group membership, never from a snapshot"). A user the IdP
 * removed holds nothing.
 *
 * Handbook: docs/handbook/authority.md.
 */
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import type { RiskId } from '@vaubaan/shared';

import type { AccountsRepo } from '../store/repositories/accounts';
import type { GroupsRepo } from '../store/repositories/groups';
import type { LabelReads } from '../store/repositories/labels';
import type { SharesRepo } from '../store/repositories/shares';
import type { UsersRepo } from '../store/repositories/users';
import type { AccountRecord, Principal } from '../store/types';
import { catalogOfAccount, fullCatalogRiskIds } from '../../lib/authority/catalog-authority';

/** Why the user holds this authority. */
export type AuthorityBasis = 'owner' | 'share' | 'none';

export interface AccountAuthority {
  readonly accountId: string;
  readonly service: string;
  readonly basis: AuthorityBasis;
  /** Explicit enumeration, catalog order. Empty means "may accept nothing". */
  readonly riskIds: readonly RiskId[];
}

/**
 * The person acting — the session's user, a mission's creator, whoever reads
 * or answers — trusted by id only: every service that needs more (their
 * authority, their missions, their requests) reads it from the store. The one
 * type for it in missions, requests, the audit and here. Not an `Actor`
 * (accounts), which carries the user's current groups.
 */
export interface Subject {
  readonly id: string;
}

export interface AuthorityService {
  authorityOf(user: Subject, account: AccountRecord): Promise<AccountAuthority>;
  /**
   * The accounts on which the user may hold some authority — the candidates
   * of an issuance: the ones they own and the ones shared with them. Every
   * status is returned: the caller decides what an `expired` account allows.
   */
  accountsOf(user: Subject): Promise<AccountRecord[]>;
}

/** "Do these ids of this account still fall within the user's authority?" */
export interface AuthorityQuestion {
  readonly account: AccountRecord;
  readonly riskIds: readonly RiskId[];
}

/** One account on which the user holds nothing any more: every id asked is uncovered. */
export interface AuthorityGap {
  readonly accountId: string;
  /** The ids asked, in the order asked. */
  readonly uncovered: readonly RiskId[];
}

export interface AuthorityGaps {
  /** The user is unknown or was removed from the IdP: they hold nothing anywhere. */
  readonly subjectRemoved: boolean;
  readonly gaps: readonly AuthorityGap[];
}

/**
 * A share that is not stored: "what would this user hold if it were made?". Only a
 * forecast passes one; the execution door never does.
 */
export interface SupposedShare {
  readonly accountId: string;
  readonly target: Principal;
}

/**
 * The re-check of an authority that was already granted (the execution door
 * asks it on every request, for the creator of the presented mission).
 */
export interface AuthorityRecheck {
  gapsOf(
    user: Subject,
    questions: readonly AuthorityQuestion[],
    supposing?: SupposedShare,
  ): Promise<AuthorityGaps>;
}

export interface AccountAuthorityDeps {
  readonly registry: PluginRegistry;
  readonly users: Pick<UsersRepo, 'getById'>;
  readonly groups: Pick<GroupsRepo, 'groupsOf'>;
  readonly accounts: Pick<AccountsRepo, 'listOwnedBy' | 'getById'>;
  readonly shares: Pick<SharesRepo, 'listActiveForTargets'>;
  /** The account's labels: those of a level that qualifies risks enumerate its catalog. */
  readonly labels?: Pick<LabelReads, 'labelsOf'>;
}

/** The user and their current groups, read lazily and at most once per question. */
type Principals = () => Promise<Principal[]>;

export class AccountAuthorityService implements AuthorityService, AuthorityRecheck {
  constructor(private readonly deps: AccountAuthorityDeps) {}

  async authorityOf(user: Subject, account: AccountRecord): Promise<AccountAuthority> {
    const base = { accountId: account.id, service: account.service };
    const none: AccountAuthority = { ...base, basis: 'none', riskIds: [] };
    const registered = this.deps.registry.get(account.service);
    // No plugin, no catalog, no authority: nothing can be enumerated.
    if (!registered || !(await this.isActive(user))) return none;

    const catalog = fullCatalogRiskIds(
      catalogOfAccount(registered.plugin.catalog, this.deps.labels?.labelsOf(account.id) ?? []),
    );
    const principals = this.principalsOf(user);
    if (await this.owns(account, user, principals)) {
      return { ...base, basis: 'owner', riskIds: catalog };
    }
    if (!(await this.sharedOn(account, principals))) return none;
    return { ...base, basis: 'share', riskIds: catalog };
  }

  async accountsOf(user: Subject): Promise<AccountRecord[]> {
    if (!(await this.isActive(user))) return [];
    const principals = await this.principalsOf(user)();
    const owned = await this.deps.accounts.listOwnedBy(principals);
    const byId = new Map(owned.map((c) => [c.id, c]));
    for (const share of await this.deps.shares.listActiveForTargets(principals)) {
      if (byId.has(share.accountId)) continue;
      const account = await this.deps.accounts.getById(share.accountId);
      if (account) byId.set(account.id, account);
    }
    return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /**
   * The cheap path of the hot call. An account the user owns in their own
   * name costs no read beyond the user's status; the groups are read once,
   * and only when an account is not owned in the user's name; the shares
   * only when the user is not an owner at all. No catalog is enumerated: the
   * question is whether the authority that grounded these ids vanished, not
   * whether the catalog still lists them. A share covers what an owner covers,
   * so an account is either held whole or not at all.
   */
  async gapsOf(
    user: Subject,
    questions: readonly AuthorityQuestion[],
    supposing?: SupposedShare,
  ): Promise<AuthorityGaps> {
    if (!(await this.isActive(user))) {
      return {
        subjectRemoved: true,
        gaps: questions.map((q) => ({
          accountId: q.account.id,
          uncovered: q.riskIds,
        })),
      };
    }
    const principals = this.principalsOf(user);
    const gaps: AuthorityGap[] = [];
    for (const { account, riskIds } of questions) {
      if (riskIds.length === 0) continue;
      if (await this.owns(account, user, principals)) continue;
      if (await this.sharedOn(account, principals, supposing)) continue;
      gaps.push({ accountId: account.id, uncovered: riskIds });
    }
    return { subjectRemoved: false, gaps };
  }

  private async isActive(user: Subject): Promise<boolean> {
    const record = await this.deps.users.getById(user.id);
    return record !== null && record.status === 'active';
  }

  private principalsOf(user: Subject): Principals {
    let pending: Promise<Principal[]> | null = null;
    return () => {
      pending ??= this.deps.groups
        .groupsOf(user.id)
        .then((groups) => [
          { kind: 'user', id: user.id } satisfies Principal,
          ...groups.map((g): Principal => ({ kind: 'group', id: g.id })),
        ]);
      return pending;
    };
  }

  private async owns(
    account: AccountRecord,
    user: Subject,
    principals: Principals,
  ): Promise<boolean> {
    if (account.owner.kind === 'user') return account.owner.id === user.id;
    const ownerGroupId = account.owner.id;
    return (await principals()).some((p) => p.kind === 'group' && p.id === ownerGroupId);
  }

  /**
   * Whether an active share of the account reaches the user. With `supposing` on
   * this account, the supposed share counts as made.
   */
  private async sharedOn(
    account: AccountRecord,
    principals: Principals,
    supposing?: SupposedShare,
  ): Promise<boolean> {
    const reached = await principals();
    if (
      supposing?.accountId === account.id &&
      reached.some((principal) => samePrincipal(principal, supposing.target))
    ) {
      return true;
    }
    return (await this.deps.shares.listActiveForTargets(reached, account.id)).length > 0;
  }
}

function samePrincipal(a: Principal, b: Principal): boolean {
  return a.kind === b.kind && a.id === b.id;
}
