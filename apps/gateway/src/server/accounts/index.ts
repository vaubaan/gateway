/**
 * Accounts (spec §0 "Account", "Resource"; §2.3; §4.2; §6 anti-replay;
 * §7.2): the generic connect driver over `CredentialSpec`, the resources of an
 * account, the credential broker with its generic OAuth refresh, and the
 * HTTP handlers. Built once by the composition root as `root.accounts`.
 * Handbook: docs/handbook/accounts.md.
 */
import { loopbackRedirectUri } from '../auth/loopback-uri';
import { InstalledClientBroker } from './installed-broker';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import type { Authenticator } from '../auth/authenticator';
import type { MissionGrounds } from '../authority';
import type { RateLimiter, SessionStore } from '../compose/ports';
import type { InstanceConfig } from '../config/types';
import { parsePrivateHosts, pluginFetch } from '../http/plugin-fetch';
import type { CeilingCheck } from '../limits';
import type { Logger } from '../logging';
import { bundledInventory, readConnectFile, type PluginInventoryEntry } from '../plugins';
import type { Store } from '../store';
import { systemClock, type Clock } from '../store/clock';
import { CredentialBroker } from './credentials';
import { DiscoveryAfterCall } from './discovery-after-call';
import { AccountRefresher, type RefreshTimers } from './account-refresh';
import { ItemsAtStart } from './items-at-start';
import { UnlabelledAtStart } from './unlabelled-at-start';
import { createAccountHandlers, type AccountHandlers } from './handlers';
import type { AccountBells } from '../authority';
import { createCorrespondentHandlers, type CorrespondentHandlers } from './correspondent-handlers';
import { AccountCorrespondents } from './correspondents';
import { createSortingHandlers, type SortingHandlers } from './sorting-handlers';
import { AccountSortingService } from './sorting-service';
import { SortingRequests } from './sorting-requests';
import { createBellHandlers, type BellHandlers } from './bell-handlers';
import { OAuth2Clients } from './oauth2-clients';
import { productionAttestationKit } from './attestation-kit';
import { OAuthBrokers } from './oauth-broker';
import { PendingConnectStore } from './pending';
import { AccountService } from './service';
import { NoticeStore } from '../notices';
import type { NotificationEvents } from '../notifications/events';

export interface AccountsModuleDeps {
  readonly config: InstanceConfig;
  readonly store: Store;
  readonly registry: PluginRegistry;
  /**
   * Every plugin known, bundled or pinned (`root.plugins.entries`): where the connect
   * guide's screenshots are read from. Absent (tests): every plugin bundled and enabled.
   */
  readonly pluginEntries?: readonly PluginInventoryEntry[];
  /** Services whose plugin this start could not load, with why; absent: none. */
  readonly notServed?: ReadonlyMap<string, string>;
  readonly sessions: SessionStore;
  readonly rateLimiter: RateLimiter;
  readonly authenticator: Authenticator;
  /** Watches the missions of an account across its revocation, transfer or reassignment. */
  readonly grounds: Pick<MissionGrounds, 'watchAccount'>;
  readonly logger: Logger;
  /** Outbound HTTP of the connect flows and of the plugins' discovery (tests inject a mock). */
  readonly fetch?: typeof fetch;
  readonly clock?: Clock;
  /** The `limits.accounts` ceiling (`root.limits`); absent, none. */
  readonly ceilings?: CeilingCheck;
  /** Told when an account needs reconnecting (spec §4.2 bis); default: nobody. */
  readonly notifications?: Pick<NotificationEvents, 'accountNeedsReconnecting'>;
  /** The automatic refresh's timers (tests drive them by hand). */
  readonly refreshTimers?: RefreshTimers;
  /** Tests: another deadline for each discovery of the start (`ITEMS_AT_START_TIMEOUT_MS`). */
  readonly itemsAtStartTimeoutMs?: number;
  /** Each account's bells, and who answers its requests: any of its users (spec §3.6). */
  readonly bells: Pick<AccountBells, 'setBell' | 'isUser' | 'accountIdsOf'>;
}

export interface AccountsModule {
  readonly service: AccountService;
  /** Decrypted credentials and their refresh — the hook the execution door calls. */
  readonly credentials: CredentialBroker;
  readonly notices: NoticeStore;
  /**
   * The form handlers of `handlers.ts`, the JSON ones of labels and rules
   * (`sorting-handlers.ts`) and of correspondent labels (`correspondent-handlers.ts`), and the
   * bells (`bell-handlers.ts`).
   */
  readonly handlers: AccountHandlers & CorrespondentHandlers & BellHandlers & SortingHandlers;
  /** An account's labels, ordered rules and rights as its users preview and save them. */
  readonly sorting: AccountSortingService;
  /**
   * An account's correspondent labels (`correspondents.ts`): SDK 6, the sorting's labels at
   * the plugin's correspondent type; SDK 5.x, its `account_labels`.
   */
  readonly correspondents: AccountCorrespondents;
  /**
   * What the answers to "grant this action" and "sort this resource" read and write: an edit of
   * the account's sorting by the user who answers (`sorting-requests.ts`).
   */
  readonly sortingRequests: SortingRequests;
  /**
   * Runs an account's discovery after a call that created one of its
   * resources (ADR created-resources-join-the-mission): the execution door's
   * hook, stopped by `root.close()`.
   */
  readonly discoveryAfterCall: DiscoveryAfterCall;
  /**
   * The automatic refresh of the accounts: hourly, and on a page that shows one stale
   * (`accounts.refresh_interval`); `start()` by the root.
   */
  readonly refresher: AccountRefresher;
  /**
   * The discovery, at the start, of the accounts whose plugin qualifies its items and that
   * list none (GitHub's branches after migration 0050); `start()` by the root, and what a
   * call refused meanwhile says (`pendingSentence`).
   */
  readonly itemsAtStart: ItemsAtStart;
  /**
   * The items no longer found cleaned, the holdings they leave empty on the unlabelled
   * items (`unlabelled-at-start.ts`); `runAll()` by the root at the start, before
   * `itemsAtStart`.
   */
  readonly unlabelledAtStart: UnlabelledAtStart;
}

export function createAccountsModule(deps: AccountsModuleDeps): AccountsModule {
  const clock = deps.clock ?? systemClock;
  const logger = deps.logger.child({ component: 'accounts' });
  // The services' side (plugins, their token endpoints): the public internet and what
  // `plugins.private_hosts` lists, never the rest of the network (ADR
  // plugins-reach-the-public-internet-only). The OAuth brokers are the operator's own
  // addresses and keep the plain fetch. Tests and the demo inject their own.
  const plain: typeof fetch = (input, init) => fetch(input, init);
  const outbound: typeof fetch =
    deps.fetch ??
    pluginFetch({ privateHosts: parsePrivateHosts(deps.config.plugins.privateHosts) });
  const clients = new OAuth2Clients({
    config: deps.store.config,
    publicUrl: deps.config.publicUrl,
    fetch: outbound,
    clock,
    logger,
  });
  // In local mode, Vaubaan's installed-app clients serve the providers no configured
  // broker serves (ADR local-instance-carries-installed-oauth-clients).
  const installedClients = deps.config.local ? (deps.config.installedClients ?? []) : [];
  const installed =
    installedClients.length > 0
      ? new InstalledClientBroker({
          clients: installedClients,
          redirectUri: loopbackRedirectUri(deps.config.publicUrl),
          store: deps.sessions,
          fetch: deps.fetch ?? plain,
          now: () => clock.now(),
        })
      : null;
  const brokers = new OAuthBrokers(
    deps.config.oauthBrokers,
    {
      fetch: deps.fetch ?? plain,
      attestation: productionAttestationKit({ fetch: deps.fetch ?? plain }),
    },
    installed,
  );
  const credentials = new CredentialBroker({
    accounts: deps.store.accounts,
    registry: deps.registry,
    clients,
    brokers,
    fetch: outbound,
    clock,
    logger,
    notifications: deps.notifications,
  });
  const service = new AccountService({
    store: deps.store,
    registry: deps.registry,
    clients,
    brokers,
    broker: credentials,
    grounds: deps.grounds,
    pending: new PendingConnectStore(deps.sessions),
    rateLimiter: deps.rateLimiter,
    audit: deps.store.auditWriter,
    publicUrl: deps.config.publicUrl,
    fetch: outbound,
    clock,
    logger,
    ceilings: deps.ceilings,
    notServed: deps.notServed ?? new Map(),
  });
  const notices = new NoticeStore(deps.sessions);
  const refresher = new AccountRefresher({
    accounts: deps.store.accounts,
    missions: deps.store.missions,
    service,
    logger,
    clock,
    intervalMs: deps.config.accounts.refreshIntervalSeconds * 1000,
    timers: deps.refreshTimers,
  });
  const unlabelledAtStart = new UnlabelledAtStart({
    accounts: deps.store.accounts,
    missions: deps.store.missions,
    registry: deps.registry,
    logger,
  });
  const itemsAtStart = new ItemsAtStart({
    accounts: deps.store.accounts,
    registry: deps.registry,
    service,
    logger,
    timeoutMs: deps.itemsAtStartTimeoutMs,
  });
  const formHandlers = createAccountHandlers({
    publicUrl: deps.config.publicUrl,
    installed,
    authenticator: deps.authenticator,
    accounts: service,
    notices,
    logger,
    refresher,
    rateLimiter: deps.rateLimiter,
    // The accounts the person is a user of: the ones a page may ask to refresh.
    reachOf: async (actor) => new Set((await service.listFor(actor)).map((v) => v.account.id)),
    connectFile: (serviceId, file) =>
      readConnectFile(
        {
          registry: deps.registry,
          inventory:
            deps.pluginEntries ?? bundledInventory(deps.registry.all().map((r) => r.plugin)),
        },
        serviceId,
        file,
      ),
  });
  const bellHandlers = createBellHandlers({
    publicUrl: deps.config.publicUrl,
    authenticator: deps.authenticator,
    notices,
    accounts: deps.store.accounts,
    bells: deps.bells,
  });
  const sorting = new AccountSortingService({
    store: deps.store,
    registry: deps.registry,
    audit: deps.store.auditWriter,
    clock,
    selfResources: deps.config.selfResources,
    // The account's active users: who reads and writes its labels and rules.
    owned: async (actor, accountId) => {
      const account = await deps.store.accounts.getById(accountId);
      return account && (await deps.bells.isUser(actor.user, account)) ? account : null;
    },
  });
  const correspondents = new AccountCorrespondents(
    { store: deps.store, registry: deps.registry, audit: deps.store.auditWriter },
    {
      requireUser: (actor, id) => service.requireUser(actor, id),
      nowIso: () => service.nowIso(),
    },
    sorting,
  );
  const correspondentHandlers = createCorrespondentHandlers({
    publicUrl: deps.config.publicUrl,
    authenticator: deps.authenticator,
    correspondents,
    logger,
  });
  const sortingRequests = new SortingRequests({
    store: deps.store,
    registry: deps.registry,
    sorting,
    selfResources: deps.config.selfResources,
  });
  const sortingHandlers = createSortingHandlers({
    publicUrl: deps.config.publicUrl,
    authenticator: deps.authenticator,
    sorting,
    logger,
  });
  const handlers = {
    ...formHandlers,
    ...correspondentHandlers,
    ...bellHandlers,
    ...sortingHandlers,
  };
  const discoveryAfterCall = new DiscoveryAfterCall({
    registry: deps.registry,
    service,
    logger,
  });
  const unserved = deps.registry
    .brokerProviders()
    .filter((service) => brokers.forProvider(service) === null);
  if (unserved.length > 0) {
    logger.info('plugins need an OAuth broker that is not configured; listed as not configured', {
      broker_providers: unserved,
    });
  }
  return {
    service,
    sorting,
    correspondents,
    sortingRequests,
    credentials,
    notices,
    handlers,
    discoveryAfterCall,
    refresher,
    itemsAtStart,
    unlabelledAtStart,
  };
}

export {
  CredentialBroker,
  REFRESH_SKEW_MS,
  type CredentialBrokerDeps,
  type ResolvedCredential,
} from './credentials';
export {
  CredentialFormatError,
  parseSecret,
  parseStoredCredential,
  serializeSecret,
  type BrokerGrant,
  type StoredCredential,
} from './credential-codec';
export {
  OAUTH_CLIENT_KEY_PREFIX,
  OAuth2ClientMissing,
  OAuth2Clients,
  REGISTERED_CLIENT_NAME,
  registeredClientKey,
} from './oauth2-clients';
export {
  ITEMS_AT_START_TIMEOUT_MS,
  ItemsAtStart,
  itemsPendingSentence,
  type ItemsAtStartState,
} from './items-at-start';
export {
  AccountRefresher,
  DEFAULT_REFRESH_INTERVAL_MS,
  STALE_AFTER_MS,
  type AccountRefresherDeps,
  type OnOpenRefresh,
  type RefreshRun,
  type RefreshTimers,
} from './account-refresh';
export {
  DISCOVERY_AFTER_CALL_RETRY_DELAYS_MS,
  DiscoveryAfterCall,
  type AnsweredCall,
  type DiscoveryAfterCallDeps,
  type ScheduledCause,
} from './discovery-after-call';
export {
  CONNECT_ERROR_CODES,
  CONNECT_ERROR_MESSAGES,
  ConnectError,
  AccountUnavailableError,
  isConnectError,
  OAuthBrokerUnavailableError,
  ServiceUnreachableError,
  type ConnectErrorCode,
} from './errors';
export {
  BROKER_REQUEST_TIMEOUT_MS,
  brokerNotConfiguredReason,
  challengeOf,
  OAuthBrokerClient,
  OAuthBrokerError,
  OAuthBrokers,
  type BrokerCall,
  type FlowRequest,
  type FreshToken,
  type RedeemedGrant,
} from './oauth-broker';
export type { CorrespondentLabelView, CorrespondentsView } from './correspondents';
export {
  actorOf,
  connectPagePath,
  accountLabelsPath,
  CONNECT_STEP_PARAM,
  connectLabelsPath,
  ALTERNATIVE_FIELD,
  FIELD_PREFIX,
  METADATA_PREFIX,
  SETTING_PREFIX,
  NEW_ACCOUNT_PATH,
  NOTICE_PARAM,
  type AccountHandlers,
} from './handlers';
export {
  WITHOUT_USER_ACCOUNTS_PAGE,
  accountPath,
  addUserPath,
  giveUserPath,
  leavePath,
  removeUserPath,
} from './user-paths';
export {
  askedFields,
  chooseAlternative,
  cleanName,
  echoOfForm,
  editableMetadataKeys,
  serviceLabelOf,
  parseListValue,
  readCredentialFields,
  readCredentialForm,
  resolveReturnTo,
  type FormFields,
} from './input';
export {
  buildAuthorizationUrl,
  codeChallengeS256,
  exchangeCode,
  newCodeVerifier,
  newState,
  OAuth2TokenError,
  refreshGrant,
  type OAuth2Client,
} from './oauth2';
export { CONNECT_TTL_MS, PendingConnectStore, type PendingConnect } from './pending';
export { CONNECT_RATE_LIMIT, CONNECT_RATE_WINDOW_MS } from './connect';
export { userActRefusal } from './ownership';
export {
  ACCOUNTS_PATH,
  AccountService,
  toPluginResource,
  type Actor,
  type ConnectableService,
  type AlternativeView,
  type GuideFigureView,
  type GuideStepView,
  type TokenGuideView,
  type TokenPermissionView,
  type Connected,
  type AccountDetail,
  type AccountSettingView,
  type AccountView,
  type AfterCallDiscovery,
  type DiscoveryAfterCallCause,
  type DiscoveryRecord,
  type MissionResourceCheck,
  type AccountUserView,
  type ResourcePatch,
  type StartInput,
  type StartResult,
} from './service';
export {
  accountCredentialKind,
  activeUserEmailsOf,
  accountSummaryOf,
  type AccountSummary,
} from './mapping';
export { generateEd25519KeyPair, type SshKeyPair } from './ssh-keypair';
