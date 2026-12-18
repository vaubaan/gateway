/**
 * `AuthorityService` — what a user may accept in a mission on one account
 * (spec §3.1 "The chain").
 *
 * One basis: the user is an active user of the account (`account_users`, spec §2.2; ADR
 * the-ideal-model-is-the-reference-target, A1 and A2). Every user holds the service's full
 * catalog, as an explicit enumeration; authority narrows once, from the user to each mission.
 * No group gives anything: only people are users of an account.
 *
 * Nothing is cached, in a session, in a mission or here: every answer reads the user's status
 * and the account's users from the store. A deactivated user holds nothing.
 *
 * Handbook: docs/handbook/authority.md.
 */
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import type { RiskId } from '@vaubaan/shared';

import type { AccountUsersRepo } from '../store/repositories/account-users';
import type { AccountsRepo } from '../store/repositories/accounts';
import type { LabelReads } from '../store/repositories/labels';
import type { UsersRepo } from '../store/repositories/users';
import type { AccountRecord } from '../store/types';
import { catalogOfAccount, fullCatalogRiskIds } from '../../lib/authority/catalog-authority';

/** Why the user holds this authority: they are a user of the account, or not. */
export type AuthorityBasis = 'user' | 'none';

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
   * The accounts the user is a user of — the candidates of an issuance. Every status is
   * returned: the caller decides what an `expired` account allows.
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
 * The re-check of an authority that was already granted (the execution door
 * asks it on every request, for the creator of the presented mission).
 */
export interface AuthorityRecheck {
  gapsOf(user: Subject, questions: readonly AuthorityQuestion[]): Promise<AuthorityGaps>;
}

export interface AccountAuthorityDeps {
  readonly registry: PluginRegistry;
  readonly users: Pick<UsersRepo, 'getById'>;
  readonly accounts: Pick<AccountsRepo, 'getById'>;
  readonly accountUsers: Pick<AccountUsersRepo, 'isUser' | 'accountIdsOf'>;
  /** The account's labels: those of a level that qualifies risks enumerate its catalog. */
  readonly labels?: Pick<LabelReads, 'labelsOf'>;
}

export class AccountAuthorityService implements AuthorityService, AuthorityRecheck {
  constructor(private readonly deps: AccountAuthorityDeps) {}

  async authorityOf(user: Subject, account: AccountRecord): Promise<AccountAuthority> {
    const base = { accountId: account.id, service: account.service };
    const none: AccountAuthority = { ...base, basis: 'none', riskIds: [] };
    const registered = this.deps.registry.get(account.service);
    // No plugin, no catalog, no authority: nothing can be enumerated.
    if (!registered || !(await this.isActive(user))) return none;
    if (!(await this.deps.accountUsers.isUser(account.id, user.id))) return none;
    const catalog = fullCatalogRiskIds(
      catalogOfAccount(registered.plugin.catalog, this.deps.labels?.labelsOf(account.id) ?? []),
    );
    return { ...base, basis: 'user', riskIds: catalog };
  }

  async accountsOf(user: Subject): Promise<AccountRecord[]> {
    if (!(await this.isActive(user))) return [];
    const accounts: AccountRecord[] = [];
    for (const id of await this.deps.accountUsers.accountIdsOf(user.id)) {
      const account = await this.deps.accounts.getById(id);
      if (account) accounts.push(account);
    }
    return accounts;
  }

  /**
   * The cheap path of the hot call: one read of the user's status, then one per account. No
   * catalog is enumerated: the question is whether the authority that grounded these ids
   * vanished, not whether the catalog still lists them. An account is held whole or not at all.
   */
  async gapsOf(user: Subject, questions: readonly AuthorityQuestion[]): Promise<AuthorityGaps> {
    if (!(await this.isActive(user))) {
      return {
        subjectRemoved: true,
        gaps: questions.map((q) => ({ accountId: q.account.id, uncovered: q.riskIds })),
      };
    }
    const gaps: AuthorityGap[] = [];
    for (const { account, riskIds } of questions) {
      if (await this.deps.accountUsers.isUser(account.id, user.id)) continue;
      gaps.push({ accountId: account.id, uncovered: riskIds });
    }
    return { subjectRemoved: false, gaps };
  }

  private async isActive(user: Subject): Promise<boolean> {
    const record = await this.deps.users.getById(user.id);
    return record !== null && record.status === 'active';
  }
}
