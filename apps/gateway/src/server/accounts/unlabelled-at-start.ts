/**
 * An account's items no longer found cleaned (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-10;
 * intent scope-a-mission-with-my-own-labels, "Reach every unlabelled item, now and
 * later"). For an account whose granted level sits under its one top, with that top known
 * (a GitHub account is one repository, its items its branches): its own top row and every
 * item no longer found go (`MissionsRepo.cleanGoneItems`). Migration 0050's rule, widened
 * by a user's decision, for the accounts whose top was not known when it ran (connected
 * before 2026-11-16, reconnected naming their repository) and the branches deleted since.
 *
 * Run at every start (`runAll`) and after each connection and reconnection
 * (`forAccount`). No label is created and none is touched (a hand-made `*` label stays).
 * Idempotent. It never stops the start: a failure would leave the account's missions
 * holding nothing, so it is logged at `error` with the account and the reason, and kept
 * (`failures`) for Administration › Plugins until the account's next repair succeeds.
 */
import {
  rootTypeOf,
  type PluginRegistry,
  type ResourceType,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';

import type { AccountsRepo, MissionsRepo } from '../store';
import type { AccountRecord } from '../store/types';
import type { Logger } from '../logging';
import { isHostAccount } from './host-account';
import { accountTopOf } from './input';
import { itemsUnderParentOf } from './items-at-start';
import { accountPublicFields } from './mapping';

/**
 * The plugins whose accounts were cleaned before SDK 6 and whose SDK 6 types no longer say
 * so: github-org (5.x: its secrets and variables qualified by their store). Kept cleaned
 * exactly as before, so that a secret or variable gone and made again is placed by the rules,
 * not by what its old row held.
 */
const CLEANED_BEFORE_SDK_6: ReadonlySet<string> = new Set(['github-org']);

/**
 * Whether a plugin's items sit under the account's one top: SDK 6, a type whose ref is
 * read under its parent's (`refUnderParent`: GitHub's branches, Railway's and Vercel's
 * environments; a correspondent type excepted, `itemsUnderParentOf`), or a plugin cleaned
 * before SDK 6 (`CLEANED_BEFORE_SDK_6`). Pure.
 */
export function underOneTop(
  plugin: Pick<ServicePlugin, 'id'> & { readonly resourceTypes?: readonly ResourceType[] },
): boolean {
  return itemsUnderParentOf(plugin) !== undefined || CLEANED_BEFORE_SDK_6.has(plugin.id);
}

/**
 * The account's top as its key's check named it (`metadata.top`), else its one public
 * form field (an account connected before the check named its top); `null`: unknown.
 */
export function accountTopName(account: Pick<AccountRecord, 'metadata'>): string | null {
  const top = accountTopOf(account.metadata?.['top']);
  if (top !== null) return top.name;
  const fields = Object.values(accountPublicFields(account)).filter((v) => v.trim() !== '');
  return fields.length === 1 ? fields[0]!.trim() : null;
}

/** An account this start or its last reconnection could not repair. */
export interface RepairFailure {
  readonly account_id: string;
  readonly display_name: string;
  readonly reason: string;
}

export interface UnlabelledAtStartDeps {
  readonly accounts: Pick<AccountsRepo, 'list' | 'getById'>;
  readonly missions: Pick<MissionsRepo, 'cleanGoneItems'>;
  readonly registry: Pick<PluginRegistry, 'get'>;
  readonly logger: Logger;
}

/** The routine on the account service's store (`connect.ts` after each connection). */
export function unlabelledAtStartOf(
  deps: Pick<UnlabelledAtStartDeps, 'registry' | 'logger'> & {
    readonly store: { readonly accounts: UnlabelledAtStartDeps['accounts'] } & {
      readonly missions: UnlabelledAtStartDeps['missions'];
    };
  },
): UnlabelledAtStart {
  return new UnlabelledAtStart({
    accounts: deps.store.accounts,
    missions: deps.store.missions,
    registry: deps.registry,
    logger: deps.logger,
  });
}

const failureOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The key of a failure to list the accounts: no account to name. */
const EVERY_ACCOUNT = '*';

/**
 * Per store (one per gateway): account id → the repair that failed, until one succeeds.
 * Shared by the start's routine and the one a connection builds.
 */
const failedByStore = new WeakMap<object, Map<string, RepairFailure>>();

export class UnlabelledAtStart {
  private readonly failed: Map<string, RepairFailure>;

  constructor(private readonly deps: UnlabelledAtStartDeps) {
    const known = failedByStore.get(deps.missions);
    this.failed = known ?? new Map<string, RepairFailure>();
    if (!known) failedByStore.set(deps.missions, this.failed);
  }

  /** The accounts whose repair failed and has not succeeded since, for an administrator. */
  failures(): readonly RepairFailure[] {
    return [...this.failed.values()];
  }

  /** Every account, once, at the start. Never throws. */
  async runAll(): Promise<void> {
    let accounts: readonly AccountRecord[];
    try {
      accounts = await this.deps.accounts.list();
    } catch (err) {
      const failure = failureOf(err);
      this.deps.logger.error('items no longer found: the accounts could not be listed', {
        failure,
      });
      this.failed.set(EVERY_ACCOUNT, {
        account_id: EVERY_ACCOUNT,
        display_name: 'every account',
        reason: failure,
      });
      return;
    }
    this.failed.delete(EVERY_ACCOUNT);
    for (const account of accounts) await this.run(account);
  }

  /** One account, after it was connected or reconnected. Never throws. */
  async forAccount(accountId: string): Promise<void> {
    const account = await this.deps.accounts.getById(accountId).catch(() => null);
    if (account) await this.run(account);
  }

  private async run(account: AccountRecord): Promise<void> {
    if (account.status === 'revoked' || isHostAccount(account)) return;
    const plugin = this.deps.registry.get(account.service)?.plugin;
    const top = accountTopName(account);
    if (!plugin || !underOneTop(plugin) || top === null) return;
    try {
      const root = rootTypeOf(plugin.resourceTypes ?? [])?.id ?? null;
      const { removed } = await this.deps.missions.cleanGoneItems(account.id, top, root);
      this.failed.delete(account.id);
      if (removed > 0) {
        this.deps.logger.info('items no longer found: cleaned', {
          account_id: account.id,
          removed,
        });
      }
    } catch (err) {
      const failure = failureOf(err);
      this.deps.logger.error('items no longer found: not cleaned', {
        account_id: account.id,
        failure,
      });
      this.failed.set(account.id, {
        account_id: account.id,
        display_name: account.displayName ?? account.id,
        reason: failure,
      });
    }
  }
}
