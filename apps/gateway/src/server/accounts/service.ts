/**
 * Accounts (spec §0 "Account", "Resource"; §2.3 states; §7.2).
 *
 * One generic driver over the `CredentialSpec` kinds — the plugin declares one way of
 * connecting, the host runs the flow (`connect.ts`; ADR
 * one-place-to-authorize-services-token-first).
 *
 * The person who connects an account is its first user; any user adds and removes others,
 * all equals (spec §2.2, §7.3). An account no active user is left on is "without user" and
 * waits for an administrator to give it one (`giveUser`, the one act of administration on an
 * account — spec §2.3). Its credential is the serialized `CredentialSecret`, sealed by the
 * store with the account id as associated data. Resources are discovered by the plugin at
 * connect time and merged by `syncDiscoveredResources`, which never overwrites a user's edit
 * and never deletes a row.
 */
import type { Resource } from '@vaubaan/plugin-sdk';

import { toIso } from '../store/clock';
import type { AccountRecord, AccountResourceRecord } from '../store/types';
import { AccountReads } from './account-reads';
import { AccountSettings } from './account-settings';
import { AccountConnect } from './connect';
import { AccountCorrespondents } from './correspondents';
import { AccountDiscovery } from './discovery';
import { ConnectError } from './errors';
import { AccountOwnership } from './ownership';

export { CHECK_NOW_RATE_LIMIT, CHECK_NOW_RATE_WINDOW_MS, DISCOVERY_TIMEOUT_MS } from './discovery';
export { isHostAccount } from './host-account';
export type {
  Actor,
  TokenPermissionView,
  GuideFigureView,
  GuideStepView,
  TokenGuideView,
  AlternativeView,
  ConnectableService,
  DiscoveryRecord,
  DiscoveryAfterCallCause,
  AfterCallDiscovery,
  AutomaticRefreshCause,
  AutomaticRefresh,
  ServiceGrantView,
  AccountView,
  AccountDetail,
  AccountSettingView,
  StartInput,
  Connected,
  StartResult,
  ResourcePatch,
  AccountUserView,
  AccountServiceDeps,
  MissionResourceCheck,
} from './account-views';
import type {
  AccountUserView,
  Actor,
  ConnectableService,
  DiscoveryRecord,
  DiscoveryAfterCallCause,
  AfterCallDiscovery,
  AutomaticRefreshCause,
  AutomaticRefresh,
  ServiceGrantView,
  AccountView,
  AccountDetail,
  StartInput,
  Connected,
  StartResult,
  ResourcePatch,
  AccountServiceDeps,
  MissionResourceCheck,
} from './account-views';

/** The pages of the accounts a person can use ("accounts" in the spec and the store). */
export const ACCOUNTS_PATH = '/accounts';
/**
 * Where a service sends the browser back after an authorization. This path is
 * registered at the service (the redirect URI of the company's OAuth client):
 * it is part of the protocol, so it kept its name when the pages moved to
 * `/accounts`.
 */
export const CONNECT_CALLBACK_PATH = '/connections/callback';

/**
 * The accounts' one entry point. Each group of use cases lives in its own module and
 * the service delegates to it: the connect flows (`connect.ts`), the discovery of
 * resources (`discovery.ts`), a user's edits (`account-settings.ts`), revocation and the
 * account's users (`ownership.ts`), the reads of the pages (`account-reads.ts`). What they
 * share stays here: who is a user of an account, the callback URL, the clock.
 */
export class AccountService {
  /** The discovery of resources (`discovery.ts`). */
  readonly #discovery: AccountDiscovery;
  /** The connect flows (`connect.ts`). */
  readonly #connect: AccountConnect;
  /** What the pages read (`account-reads.ts`). */
  readonly #reads: AccountReads;
  /** A user's edits (`account-settings.ts`). */
  readonly #settings: AccountSettings;
  /** Revoke, the account's users (`ownership.ts`). */
  readonly #ownership: AccountOwnership;
  /**
   * The correspondent labels of an account (`correspondents.ts`, Gmail's): a public property
   * rather than methods forwarded one by one.
   */
  readonly correspondents: AccountCorrespondents;

  constructor(private readonly deps: AccountServiceDeps) {
    this.#discovery = new AccountDiscovery(deps, this);
    this.#connect = new AccountConnect(deps, this, this.#discovery);
    this.#reads = new AccountReads(deps, this);
    this.#ownership = new AccountOwnership(deps, this);
    this.correspondents = new AccountCorrespondents(deps, {
      requireUser: (actor, id) => this.requireUser(actor, id),
      nowIso: () => this.nowIso(),
    });
    this.#settings = new AccountSettings(deps, {
      requireUser: (actor, id) => this.requireUser(actor, id),
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Discovery: discovery.ts
  // ───────────────────────────────────────────────────────────────────────────

  /** A person's "Refresh": the account's resources read again at its service. */
  discover(actor: Actor, accountId: string): Promise<DiscoveryRecord> {
    return this.#discovery.discover(actor, accountId);
  }

  /** "Check now" from a mission: its creator asks the account's service what is there. */
  checkForMission(
    actor: Actor,
    missionId: string,
    accountId: string,
  ): Promise<MissionResourceCheck> {
    return this.#discovery.checkForMission(actor, missionId, accountId);
  }

  /** The automatic refresh of an account, scheduled or when its page opens. */
  refreshOnItsOwn(
    accountId: string,
    cause: AutomaticRefreshCause,
  ): Promise<AutomaticRefresh | null> {
    return this.#discovery.refreshOnItsOwn(accountId, cause);
  }

  /** The discovery after a call that created a resource at the service. */
  discoverAfterCall(
    accountId: string,
    cause: DiscoveryAfterCallCause,
    createdRefs: readonly string[] = [],
  ): Promise<AfterCallDiscovery | null> {
    return this.#discovery.discoverAfterCall(accountId, cause, createdRefs);
  }

  /** The audit entry of a discovery after a call, once its attempts are over. */
  auditDiscoveryAfterCall(
    accountId: string,
    cause: DiscoveryAfterCallCause & { readonly userId: string },
    outcome: AfterCallDiscovery & { readonly attempts: number },
  ): Promise<void> {
    return this.#discovery.auditDiscoveryAfterCall(accountId, cause, outcome);
  }

  /** The URL the service sends the browser back to — always on `public_url`. */
  callbackUrl(serviceId: string): URL {
    return new URL(
      `${CONNECT_CALLBACK_PATH}/${encodeURIComponent(serviceId)}`,
      this.deps.publicUrl,
    );
  }

  // ── Services and reads: account-reads.ts ─────────────────────────────────

  /** Every registered plugin, in registry order. */
  services(): Promise<ConnectableService[]> {
    return this.#reads.services();
  }

  service(serviceId: string): Promise<ConnectableService | null> {
    return this.#reads.service(serviceId);
  }

  /** The accounts the actor is a user of. */
  listFor(actor: Actor): Promise<AccountView[]> {
    return this.#reads.listFor(actor);
  }

  get(actor: Actor, accountId: string): Promise<AccountDetail> {
    return this.#reads.get(actor, accountId);
  }

  /** Administrator: the accounts no active user is left on (spec §2.3). */
  listWithoutUser(): Promise<AccountView[]> {
    return this.#reads.listWithoutUser();
  }

  /** The account's users, active or not, as its page lists them. */
  usersOf(account: AccountRecord): Promise<AccountUserView[]> {
    return this.#reads.usersOf(account);
  }

  /** What the plugin of an account says about withdrawing its grant, with the service's label. */
  serviceGrantOf(
    account: Pick<AccountRecord, 'service'> & Partial<Pick<AccountRecord, 'metadata'>>,
  ): {
    readonly serviceLabel: string;
    readonly grant: ServiceGrantView;
  } {
    return this.#reads.serviceGrantOf(account);
  }

  // ── Connect: connect.ts ───────────────────────────────────────────────────

  start(actor: Actor, serviceId: string, input: StartInput = {}): Promise<StartResult> {
    return this.#connect.start(actor, serviceId, input);
  }

  /** The service's callback: the pending flow its `state` names, completed. */
  complete(actor: Actor, serviceId: string, query: URLSearchParams): Promise<Connected> {
    return this.#connect.complete(actor, serviceId, query);
  }

  // ── A user's edits: account-settings.ts ──────────────────────────────────

  updateResource(
    actor: Actor,
    accountId: string,
    resourceId: string,
    patch: ResourcePatch,
  ): Promise<AccountResourceRecord> {
    return this.#settings.updateResource(actor, accountId, resourceId, patch);
  }

  /** The account's settings (ADR account-settings-live-outside-the-key). */
  setSettings(
    actor: Actor,
    accountId: string,
    input: Readonly<Record<string, string>>,
  ): Promise<AccountRecord> {
    return this.#settings.setSettings(actor, accountId, input);
  }

  /** The account's name. */
  rename(actor: Actor, accountId: string, raw: string): Promise<AccountRecord> {
    return this.#settings.rename(actor, accountId, raw);
  }

  // ── Revoke and users: ownership.ts ────────────────────────────────────────

  /** Terminal: the credential erased, the grant withdrawn at the service when it says how. */
  revoke(actor: Actor, accountId: string): Promise<AccountRecord> {
    return this.#ownership.revoke(actor, accountId);
  }

  /** A user adds a person, by email, as a user of the account (spec §7.3). */
  addUser(actor: Actor, accountId: string, email: string): Promise<AccountRecord> {
    return this.#ownership.addUser(actor, accountId, email);
  }

  /** A user removes another; refused for the last active user (spec §2.3). */
  removeUser(actor: Actor, accountId: string, userId: string): Promise<AccountRecord> {
    return this.#ownership.removeUser(actor, accountId, userId);
  }

  /** The actor leaves the account; refused when they are its last active user. */
  leave(actor: Actor, accountId: string): Promise<AccountRecord> {
    return this.#ownership.leave(actor, accountId);
  }

  /** Administrator only: gives a user to an account left without one (spec §2.3). */
  giveUser(operatorId: string, accountId: string, email: string): Promise<AccountRecord> {
    return this.#ownership.giveUser(operatorId, accountId, email);
  }

  // ── Shared by the use cases ───────────────────────────────────────────────

  /**
   * Whether the actor is an active user of the account: the one check of every act on it,
   * its key and its users included (spec §2.2: all users are equals).
   */
  isUser(actor: Actor, account: AccountRecord): Promise<boolean> {
    return this.deps.store.accountUsers.isUser(account.id, actor.user.id);
  }

  /** The account when the actor is one of its users; any other is reported like a missing one. */
  async requireUser(actor: Actor, accountId: string): Promise<AccountRecord> {
    const account = await this.deps.store.accounts.getById(accountId);
    if (!account || !(await this.isUser(actor, account))) throw new ConnectError('not-found');
    return account;
  }

  nowIso(): string {
    return toIso(this.deps.clock.now());
  }
}

/** The plugin-facing `Resource` of a stored row (what `classify` and `execute` receive): `env` is the service label the discovery gave it. */

export function toPluginResource(service: string, record: AccountResourceRecord): Resource {
  return {
    service,
    ref: record.ref,
    env: record.serviceLabel,
    displayName: record.displayName,
    ...(record.metadata ? { metadata: record.metadata } : {}),
  };
}
