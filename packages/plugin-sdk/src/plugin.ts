/**
 * The plugin contract — `ServicePlugin`.
 *
 * Spec : docs/spec/vaubaan-gateway.md §5 (plugins) ;
 *        docs/spec/gateway-risk-model.md §2–§4 (resource types, parts, actions), §7.
 * ADR  : docs/decisions/plugin-contract-and-credential-spec.md,
 *        docs/decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md.
 *
 * The plugin knows neither the mission, nor the rights, nor the budget. It
 * splits a call into parts (one resource, one action each), and it executes a
 * call with the credential the host hands it. The host (gateway) decides,
 * counts, audits.
 */

import type {
  IdentifierLabel,
  McpToolDeclaration,
  McpToolResult,
  Resource,
  Slice,
} from '@vaubaan/shared';

import type { AccountSetting, AccountSettingValues } from './account-settings.ts';
import type { ActionDeclaration } from './actions.ts';
import type { PartsAccount, PartsOutcome } from './parts.ts';
import type { ResourceType } from './resource-types.ts';
import type { CredentialSecret, CredentialSpec } from './credential.ts';
import type { DiscoveredResources } from './discovered.ts';
import type { ToolSamples } from './samples.ts';
import type { GitRemoteCapability } from './git/remote.ts';
import type { ObjectUploadCapability, OpenUploadLink } from './upload.ts';
import type { MissionCardInput, MissionCardSection } from './mission-card.ts';
import type { ToolResultPartSink } from './streaming.ts';

/**
 * Result of `classify`. `denied` is the plugin's own refusal, before any
 * risk is evaluated : unknown tool, retired tool, arguments that cannot be
 * mapped to a slice. The host audits it as a refused call.
 */
export type ClassifyOutcome = { readonly slices: readonly Slice[] } | { readonly denied: string };

/**
 * What `classify` may know of the account a call goes through : the
 * non-secret fields of the form the account was made with (a Fly
 * organization slug, a team id), as the account recorded them. Never a
 * secret, never the credential. Absent when the host has none to give
 * (catalog tooling, tests) : a classifier then cites what the resources say,
 * or a wildcard, and never anything narrower than it knows.
 * docs/handbook/plugin-sdk.md.
 */
export interface ClassifyAccount {
  readonly fields: Readonly<Record<string, string>>;
  /**
   * The account's current settings (`ServicePlugin.accountSettings`), by
   * name ; a setting left empty is absent. Absent when the host has none to
   * give. Read with `accountSettingOf`. Since SDK 1.2.0.
   */
  readonly settings?: AccountSettingValues;
  /**
   * The owner's labels of the account at the levels that qualify permissions
   * (`UserLabelLevel.qualifies`): the classifier names, at that level of the slices it
   * emits, the labels an identifier of the call carries (`labelsOfIdentifier`), or
   * `NOT_LABELLED`. Absent when the host has none to give: every identifier is then
   * not labelled. Since SDK 3.3.0.
   */
  readonly labels?: readonly IdentifierLabel[];
}

/** Minimal logger the host injects. No `console` in plugins. */
export interface PluginLogger {
  debug(message: string, data?: Readonly<Record<string, unknown>>): void;
  info(message: string, data?: Readonly<Record<string, unknown>>): void;
  warn(message: string, data?: Readonly<Record<string, unknown>>): void;
  error(message: string, data?: Readonly<Record<string, unknown>>): void;
}

/**
 * What a plugin receives whenever it talks to its service on behalf of an
 * account : the decrypted credential (in memory only) and the IO
 * primitives. The plugin never
 * reads `process.env`, never opens its own `fetch` : both are injected so
 * tests run with `mockFetch` and never reach a real service.
 */
export interface AccountContext {
  readonly credential: CredentialSecret;
  /**
   * The account's current settings (`ServicePlugin.accountSettings`), read
   * at each call ; a setting left empty is absent. Never part of the
   * credential. Read with `accountSettingOf`. Since SDK 1.2.0.
   */
  readonly settings?: AccountSettingValues;
  readonly fetch: typeof fetch;
  readonly signal?: AbortSignal;
  readonly logger?: PluginLogger;
}

/**
 * A small key/value cache the host scopes to ONE account and hands to
 * `execute`, for the short-lived upstream credential a plugin derives on
 * every call (a GitHub installation token minted from the App key). The
 * plugin chooses the key inside its account (`installation-token:<repo>`)
 * and the lifetime ; the host namespaces the entries per account, drops
 * them as soon as the service rejects a call or the account stops being
 * `active`, and never persists them. Absent : derive on every call.
 *
 * Only what `execute` itself needs goes in : a credential that is the
 * RESULT of a tool (handed to the executor) must be minted fresh, never
 * served from here.
 */
export interface UpstreamCredentialCache {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
}

/** The context of one allowed `tools/call`. */
export interface ExecuteContext extends AccountContext {
  /** The resources of this account the mission may touch. */
  readonly resources: readonly Resource[];
  /**
   * SDK 6: the account's root resource (`rootResourceOf` over what discovery listed), whether
   * or not the mission picks the root label; `null` when it is missing or ambiguous. Read only:
   * `execute` may read it to resolve where a call goes (a calendar home, a mailbox), never act
   * on it. It is not in `resources` and carries no right: what the call does was decided on its
   * parts (guide plugin-sdk-6-porting, "The root").
   */
  readonly root: Resource | null;
  /** Free-form agent label carried by the call ; attribution only. */
  readonly agentLabel?: string | null;
  /**
   * The owner's labels of the account at the levels that qualify permissions, as
   * `classify` received them (`ClassifyAccount.labels`). Absent when the host has none
   * to give. Since SDK 3.3.0.
   */
  readonly labels?: readonly IdentifierLabel[];
  /** Account-scoped cache for derived upstream credentials ; see `UpstreamCredentialCache`. */
  readonly credentialCache?: UpstreamCredentialCache;
  /**
   * Hands the caller one part of the result as soon as the service
   * delivered it, for a tool whose service answers progressively. Optional
   * for both sides : a plugin that never calls it is unaffected, and a host
   * that does not provide it gets the complete result alone. `execute` still
   * returns the whole `McpToolResult` ; see `streaming.ts` for the rules
   * (`streamToolResult` applies them).
   */
  readonly emitPart?: ToolResultPartSink;
  /**
   * Makes a one-time upload link of the host (`upload.ts`), given to the plugin's
   * `objectUpload.linkTool` only, after that call was decided. Absent on any other tool, and
   * on a host older than SDK 6.2.0: the tool then answers that this gateway offers no upload
   * link yet.
   */
  readonly openUploadLink?: OpenUploadLink;
}

export interface ServicePlugin {
  /** Service id : lowercase slug (`github`, `cloudflare-dns`). Prefixes every tool name. */
  readonly id: string;
  /** Label shown in the UI (`GitHub`, `Cloudflare DNS`). */
  readonly displayName: string;
  /**
   * The brand icon of the service : the `d` of one SVG path on a 24×24 grid,
   * drawn to be filled with `currentColor`. The web interface shows it in
   * the brand colour of `iconColor` on a neutral fill, beside the service's
   * name (ADR service-icons-declared-by-the-plugin). Vendor the path in the
   * plugin (Simple Icons, CC0 1.0, is the usual source ; say so in a
   * comment) ; never a runtime dependency on an icon package. Optional in
   * the contract — a plugin without one is shown by two letters of its name ;
   * every plugin shipped with the gateway declares one (structural test).
   */
  readonly icon?: string;
  /**
   * The colour the icon is drawn in, `#RRGGBB` : the brand's own (Simple
   * Icons publishes one per icon), or one chosen for a service without a
   * brand. The interface draws a near-black colour in the ink of the dark
   * theme, so the mark stays visible there. Optional ; without it the icon is
   * drawn in the secondary ink. Every shipped plugin declares one (structural
   * test).
   */
  readonly iconColor?: string;
  /** Semver of the plugin. Reported by telemetry ; bump on every published change. */
  readonly version: string;
  /** One-line description for the services page. */
  readonly description?: string;
  /**
   * A short paragraph in plain words for the service reference of the web
   * interface (`/services/<id>`) : what one account is, what one
   * resource is, and where the environment of a call comes from. Two to
   * four sentences, no markup. Optional in the contract ; every plugin
   * shipped with the gateway fills it (structural test).
   */
  readonly summary?: string;
  /**
   * What each tool does, in a few words a person reads at a glance : a verb
   * and its object, sentence case, no final period (`github__merge_pull_request`
   * → "Merge a pull request"). Keyed by tool name. The web interface puts it
   * at the head of an approval request, before the resource the call resolves
   * to ("Merge a pull request · acme-org/app") : a person decides on what the
   * agent wants to do, not on the name of a permission. A tool without a
   * title is shown by its name. For people only : it is not part of
   * `tools/list` and the host decides nothing from it. Optional in the
   * contract ; every tool of a plugin shipped with the gateway has one
   * (structural test).
   */
  readonly toolTitles?: Readonly<Record<string, string>>;
  /**
   * Arguments whose values are secrets, by tool : the names of top-level
   * arguments of that tool (`fly__set_secrets` → `['values']`). The host never
   * shows such a value to a person : the approval view replaces each string it
   * holds — the argument itself, every value of an object, every item of a
   * list — with a short fingerprint, and keeps the keys (the secret names).
   * The call itself is unchanged. Each name must be a declared argument of
   * the tool (`definePlugin`). Absent : every argument is shown as it is.
   */
  readonly secretArguments?: Readonly<Record<string, readonly string[]>>;
  /** URL of the plugin's modelling handbook, when published. */
  readonly docsUrl?: string;
  /**
   * Tools whose effect cannot be bound to one resource (a free-text request to
   * the service's own agent, say), each with one sentence saying why. The host
   * makes them unavailable on an account that can reach a resource hosting
   * the gateway itself (`self_resources`): no mission resource check could keep
   * such a tool away from it (SEC 2026-10-15 re-check M-1). Keys are tool names
   * of the plugin.
   */
  readonly unboundTools?: Readonly<Record<string, string>>;

  /**
   * Tools of the service the plugin deliberately does not expose, each with
   * one sentence saying why (GitHub's workflow dispatch: it runs whatever the
   * workflow does, with the repository's secrets). Shown on the plugin's
   * public page next to "Anything else" (ADR plugin-contract-and-credential-spec,
   * amendment 2026-11-05). A name here is never a declared tool
   * (`definePlugin`), and `parts` keeps refusing it by name. Absent : the
   * plugin names no left-out tool.
   */
  readonly excludedTools?: Readonly<Record<string, string>>;

  /**
   * Representative calls of every tool, keyed by tool name : `definePlugin`
   * splits each one (`parts`) and refuses a sample that is declined or yields
   * an undeclared part, unless it says `expectDenied`. Each key is a tool of
   * the plugin and each list is non-empty. Absent : nothing is split at load.
   */
  readonly examples?: ToolSamples;

  /**
   * The tools whose `parts` may say what the call creates (`creates`): something
   * `discoverResources` returns as a new ref afterwards. A `creates` from a tool not listed is
   * a plugin error: refused by `definePlugin` on the samples, answered `call-declined` by the
   * host. After such a call succeeds, the host records what `createdResources` reads from the
   * answer and runs the account's discovery again, off the request path (ADR
   * created-resources-join-the-mission, ADR
   * plugin-sdk-6-declares-resource-types-actions-and-parts). Each name is an MCP tool of the
   * plugin, once; `createdResources` is required with it. Absent: no call creates a resource.
   */
  readonly creatingTools?: readonly string[];

  /**
   * The tools whose success may reveal resources the account does not know
   * yet, without creating them : a listing of a project's preview branches,
   * each a resource `discoverResources` returns. After such a call succeeds
   * through the execution door, the host runs the account's discovery off the
   * request path, as after a creating tool, once : it adds nothing to the
   * mission by itself — a revealed resource reaches a mission like any
   * discovered one (ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths). Each name
   * is an MCP tool of the plugin, never one of `creatingTools`
   * (`definePlugin`). Absent : no listing triggers a discovery. A host older
   * than SDK 1.1 ignores it ; the hourly refresh still finds the resources.
   */
  readonly resourceRevealingTools?: readonly string[];

  /**
   * The instance as this service's git remote (spec vaubaan-gateway §4.1 ter) :
   * `git clone` / `git push` against
   * `https://<instance>/git/<service id>/<repository>.git` with the mission key
   * as the password, decided and audited like a tool call. Absent for a
   * service whose agents have no git to speak. Any number of plugins may
   * declare it : the path names the service (ADR
   * protocol-doors-belong-to-the-host).
   */
  readonly gitRemote?: GitRemoteCapability;

  /**
   * A file larger than an MCP call, sent up a one-time link of the host (spec vaubaan-gateway
   * §4.1 quinquies; ADR an-upload-link-is-a-door-of-the-host): `linkTool` makes the link, the
   * host streams the body to `put`. Absent for a service that takes no file. Since SDK 6.2.0.
   */
  readonly objectUpload?: ObjectUploadCapability;

  /** The MCP tools the plugin exposes, named `<prefix>__<local>`. */
  readonly tools: readonly McpToolDeclaration[];
  /**
   * How an account to this service is obtained, stored and refreshed :
   * the one way of connecting, the simplest the service offers — a token a
   * person makes by hand whenever the service has one, OAuth only where it
   * has none (ADR one-place-to-authorize-services-token-first).
   */
  readonly credential: CredentialSpec;
  /**
   * What the owner may change on the account at any time, apart from its
   * key (ADR account-settings-live-outside-the-key) : never secret, kept in
   * clear on the account, handed to `parts` and to every `AccountContext`.
   * Optional ; without it the account page offers no setting.
   */
  readonly accountSettings?: readonly AccountSetting[];

  /**
   * The tree of resource types from root, the account itself (ADR
   * plugin-sdk-6-declares-resource-types-actions-and-parts). Declared with `actions`,
   * `toolActions` and `parts`: the host decides every call on its parts.
   */
  readonly resourceTypes: readonly ResourceType[];
  /** The actions on the types, loaded from `src/actions.yaml` (`loadActionsYaml`). */
  readonly actions: readonly ActionDeclaration[];
  /** The actions each tool's parts may carry; the host filters `tools/list` on it. */
  readonly toolActions: Readonly<Record<string, readonly string[]>>;
  /**
   * SDK 6: actions no tool carries, which the host itself decides a call on (the vaubaan
   * plugin's account import, decided at `POST /api/accounts/import`). Absent: none.
   */
  readonly hostActions?: readonly string[];

  /**
   * Split a call into its parts, one resource and one action each, with what a creating call
   * makes. Pure: no IO, no credential, nothing of labels or missions. `resources` are the
   * account's resources the host knows, the root among them. `account` carries the account's
   * public form fields and settings (`PartsAccount`).
   */
  parts(
    tool: string,
    args: Readonly<Record<string, unknown>>,
    resources: readonly Resource[],
    account?: PartsAccount,
  ): PartsOutcome;

  /**
   * Execute an allowed call against the service. Throws
   * `UpstreamAuthError` when the service rejects the credential (the host
   * then tries `refresh`, and marks the account `expired` if that fails).
   */
  execute(
    ctx: ExecuteContext,
    tool: string,
    args: Readonly<Record<string, unknown>>,
  ): Promise<McpToolResult>;

  /**
   * List the resources reachable through a freshly connected credential
   * (repositories, projects, zones…). Called when the account is connected, on the
   * owner's "refresh resources", and after a call of one of
   * `creatingTools` succeeded. Returned refs are the ones `parts`
   * will see in `resources`. A list cut by the service (a page limit) is returned as
   * `{ resources, truncated: true }` (`DiscoveredResources`): the host then adds and updates
   * what it saw but marks nothing as gone. Read both forms with `discoveredList`.
   */
  discoverResources(ctx: AccountContext): Promise<readonly Resource[] | DiscoveredResources>;

  /**
   * The resource(s) a successful call of one of `creatingTools`
   * created, read from the call's answer and described exactly as
   * `discoverResources` would describe them (same ref, display name and
   * metadata shape). Pure : no IO, no credential. The host calls it on the
   * request path, after an allowed call whose result is not `isError`, upserts
   * what it returns into the account's resources and adds it to the
   * mission that made the call, so the mission reaches what it created at once
   * (ADR created-resources-join-the-mission). The answer is untrusted : read
   * every ref through the grammar discovery uses, and return `[]` when the
   * answer cannot be read — the discovery that follows the call still runs.
   * `args` are the call's arguments, already split and allowed.
   * Required when `creatingTools` is declared (`definePlugin`).
   */
  createdResources?(
    tool: string,
    args: Readonly<Record<string, unknown>>,
    result: McpToolResult,
  ): readonly Resource[];

  /**
   * Override of the credential refresh for a non-standard flow (a re-minted
   * installation token, a service whose refresh is not the RFC 6749
   * `refresh_token` grant). The host refreshes a standard `oauth2`
   * credential itself from the spec — `tokenUrl`, `clientAuthMethod`,
   * `resourceIndicator` — so a plugin whose service follows the standard
   * declares `refreshable: true` and nothing else. When present, the host
   * calls it instead of the generic refresh ; it returns a new
   * `CredentialSecret` and must not mutate its input.
   */
  refresh?(ctx: AccountContext): Promise<CredentialSecret>;

  /**
   * Withdraw at the service the grant this account holds, when the owner
   * revokes the account (spec vaubaan-gateway §2.3). For a service whose
   * revocation is not one of the declarative `OAuth2CredentialSpec.revocation`
   * shapes. The host calls it once, with the credential it is about to erase,
   * after the account is revoked locally : the local revocation never
   * depends on it. Resolve when the service confirmed ; throw otherwise
   * (the host then tells the person to remove the grant by hand). When
   * present it takes precedence over `credential.revocation`. No agent
   * argument ever reaches it.
   */
  revoke?(ctx: AccountContext): Promise<void>;

  /**
   * A section of the plugin's own on a mission's card of this service (the Git remote
   * address of each repository held): plain lines of text and values to copy, never the
   * rights the card already shows. Pure : no IO, no credential. The host calls it with
   * what the card holds and drops a section that breaks `MISSION_CARD_LIMITS` or throws.
   * `null`: nothing to add for these items. Since SDK 3.1.0.
   */
  missionCard?(input: MissionCardInput): MissionCardSection | null;

  /**
   * One or two plain sentences telling a person where, at the service, they
   * remove the grant themselves : shown when the gateway cannot withdraw it
   * (no `revoke`, no `credential.revocation`) or tried and was not answered.
   * Names the place in the service's interface ; no markup. Optional in the
   * contract ; every plugin shipped with the gateway fills it (structural
   * test).
   */
  readonly manualRevocation?: string;
}
