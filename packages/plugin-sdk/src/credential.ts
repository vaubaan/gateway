/**
 * Credential declaration — how a plugin tells the host to connect a service.
 *
 * Spec : docs/spec/vaubaan-gateway.md §0 "Account", §2.4 (the executor
 *        never sees a service credential), §7.2 (connect a service).
 * ADR  : docs/decisions/plugin-contract-and-credential-spec.md.
 *
 * Three types, three moments :
 *   - `CredentialSpec`   : static declaration shipped by the plugin, one way
 *                          of connecting per plugin (ADR
 *                          one-place-to-authorize-services-token-first). The
 *                          host drives the flow generically from it (form,
 *                          OAuth dance, key pair) ; the plugin writes no HTTP
 *                          handler.
 *   - `CredentialSecret` : the decrypted material, in memory only, handed to
 *                          `execute`, `discoverResources` and `refresh`.
 *   - `Credential`       : the encrypted envelope the store keeps
 *                          (`@vaubaan/shared`).
 */

import type { CredentialKind } from '@vaubaan/shared';

import type { AccountContext } from './plugin.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Form fields — shared by api-key and ssh-key forms
// ─────────────────────────────────────────────────────────────────────────────

export interface CredentialField {
  /** Key in the resulting record (`api_key`, `account_id`). */
  readonly name: string;
  readonly label: string;
  /** Secret fields are masked in the UI and never logged. */
  readonly secret: boolean;
  /** Defaults to true. */
  readonly required?: boolean;
  readonly placeholder?: string;
  /** One line shown under the field. */
  readonly help?: string;
  /** Regex source the value must match (validated by the host before any call). */
  readonly pattern?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// CredentialSpec — one variant per kind
// ─────────────────────────────────────────────────────────────────────────────

/** Access a token permission grants at the service, in the service's own two words. */
export const TOKEN_PERMISSION_ACCESS = ['read', 'read-write'] as const;
export type TokenPermissionAccess = (typeof TOKEN_PERMISSION_ACCESS)[number];

/**
 * One permission (GitHub "Contents", Supabase "Database") the person ticks
 * when they create the token, or one OAuth scope the sign-in asks, with the
 * tools of the plugin it serves. The connect page lists these; nothing about
 * permissions is written in the page. A plugin asks exactly what its tools
 * use (`definePlugin`): no permission without a tool, no tool without a
 * permission, and `read-write` only when one of its tools writes (a sample
 * of `examples` classifies to a `W` slice).
 */
export interface TokenPermission {
  /** The permission's name as the service's token page shows it. */
  readonly name: string;
  readonly access: TokenPermissionAccess;
  /** Tools of the plugin that need it ; at least one. */
  readonly tools: readonly string[];
  /**
   * The group the service's token page files it under (Supabase "Database",
   * "Application services"), in its words. Set on every permission of a guide
   * or on none: the connect page then lists them group by group, the groups in
   * the order their first permission comes, so the plugin lists them in the
   * service's order. Since SDK 3.5.0.
   */
  readonly category?: string;
}

/**
 * The service's own words for the two accesses (Supabase "Read only", "Read and
 * write"), which the connect page shows instead of its own. Since SDK 3.5.0.
 */
export interface TokenAccessWords {
  readonly read: string;
  readonly readWrite: string;
}

/**
 * An OAuth scope no tool calls with, that the sign-in itself needs
 * (`offline_access`: the refresh token; `openid`, `email`: the ID token that
 * names the account; Microsoft's `User.Read`: the `/me` that names the
 * mailbox). `signIn` says what for, in one sentence.
 */
export interface SignInScope {
  readonly name: string;
  readonly signIn: string;
}

/**
 * What one scope of an `oauth2` way is for: the tools it serves at the access
 * they need (`TokenPermission`), or what the sign-in needs it for
 * (`SignInScope`). `scopeUses` holds one per scope of `scopes`.
 */
export type OAuth2ScopeUse = TokenPermission | SignInScope;

/** Whether a scope serves the sign-in rather than a tool. */
export function isSignInScope(use: OAuth2ScopeUse): use is SignInScope {
  return 'signIn' in use;
}

/**
 * One thing the person does at the service, in the imperative ("Open the
 * page and start a new fine-grained token."). One plain sentence, no markup:
 * the menus to follow go in `path`, a command to type in `code`, a page to
 * open in `url`, a picture of the hard screen in `screenshot`; the connect
 * page renders them as highlighted path chips, a copyable block, a link and a
 * figure with its provenance (ADR plugin-contract-and-credential-spec,
 * amendment 2026-11-13). The sentence never carries the path.
 */
export interface GuideStep {
  readonly do: string;
  /**
   * The application path the person follows at the service, in the
   * service's own menu labels: `['Settings', 'Developer settings', 'Personal
   * access tokens']`. 1 to `GUIDE_PATH_MAX_SEGMENTS` segments of at most
   * `GUIDE_PATH_SEGMENT_MAX_LENGTH` characters each.
   */
  readonly path?: readonly string[];
  /** The service page this step happens on (https). */
  readonly url?: string;
  /** A command or a value to type, shown as code the person can copy. */
  readonly code?: string;
  /** The file name of a screenshot declared in the guide's `screenshots` (`token-form.webp`). */
  readonly screenshot?: string;
}

/** At most this many segments in a step's `path`. */
export const GUIDE_PATH_MAX_SEGMENTS = 8;

/** At most this many characters in one segment of a step's `path`. */
export const GUIDE_PATH_SEGMENT_MAX_LENGTH = 40;

/**
 * The folder of a plugin, beside its `package.json`, that holds the files its
 * guide's `screenshots` declare. Fixed, like `risk-catalog.yaml`: the host
 * serves them from there and the bundle script copies it beside `index.js`.
 */
export const GUIDE_SCREENSHOT_DIR = 'docs/connect';

/** A screenshot's file name: a lowercase slug, `.png` or `.webp`. */
export const GUIDE_SCREENSHOT_FILE_PATTERN = /^[a-z0-9][a-z0-9-]*\.(png|webp)$/;

/**
 * The licences a screenshot may ship under: each allows redistribution with
 * attribution. `ours` is a capture the Vaubaan team took itself. A
 * NonCommercial or NoDerivatives licence never ships.
 */
export const SCREENSHOT_LICENCES = ['CC-BY-4.0', 'MIT', 'Apache-2.0', 'ours'] as const;
export type ScreenshotLicence = (typeof SCREENSHOT_LICENCES)[number];

/** When a screenshot was taken: `YYYY-MM`. */
export const SCREENSHOT_TAKEN_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Upper bound of a screenshot's `alt` text. */
export const SCREENSHOT_ALT_MAX_LENGTH = 200;

/**
 * Where a screenshot comes from, declared beside the guide: the page it was
 * taken from and under which licence, or `ours`. The words under the image
 * are derived from it (`screenshotAttribution`), never written.
 */
export interface Screenshot {
  /** The https URL of the documentation page the image illustrates, or `'ours'`. */
  readonly source: string;
  readonly licence: ScreenshotLicence;
  /** `YYYY-MM`: when it was taken, so that a stale one can be found. */
  readonly taken: string;
  /** What the image shows, for a person who cannot see it (1 to 200 characters). */
  readonly alt: string;
}

/** The licence as people read it: `CC BY 4.0`, `MIT`, `Apache 2.0`. */
const LICENCE_WORDS: Readonly<Record<Exclude<ScreenshotLicence, 'ours'>, string>> = {
  'CC-BY-4.0': 'CC BY 4.0',
  MIT: 'MIT',
  'Apache-2.0': 'Apache 2.0',
};

/**
 * The line under a screenshot, the same on the site and on the gateway:
 * "Taken by the Vaubaan team, 2026-11" for a capture of ours, else
 * "<service> docs, 2026-11 · from docs.github.com (CC BY 4.0)".
 */
export function screenshotAttribution(service: string, screenshot: Screenshot): string {
  if (screenshot.source === 'ours' || screenshot.licence === 'ours') {
    return `Taken by the Vaubaan team, ${screenshot.taken}`;
  }
  return `${service} docs, ${screenshot.taken} · from ${screenshotSourceHost(screenshot)} (${screenshotLicenceWords(screenshot.licence)})`;
}

/** A licence as people read it ("CC BY 4.0"); `ours` reads "taken by the Vaubaan team". */
export function screenshotLicenceWords(licence: ScreenshotLicence): string {
  return licence === 'ours' ? 'taken by the Vaubaan team' : LICENCE_WORDS[licence];
}

/** The host of a screenshot's source (`docs.github.com`), or `null` for one of ours. */
export function screenshotSourceHost(screenshot: Pick<Screenshot, 'source'>): string | null {
  if (screenshot.source === 'ours') return null;
  try {
    return new URL(screenshot.source).host;
  } catch {
    return null;
  }
}

/**
 * How wide the grant is at the service (ADR
 * one-place-to-authorize-services-token-first, amendments 2026-10-31 and
 * 2026-12-07): over resources, the person grants the widest the service
 * offers for what this account connects (every zone, every project), once,
 * and each mission narrows it — except where the token picks the resources
 * it reaches (amendment 2026-11-13: GitHub asks for the repositories the
 * missions will use), and where the key has alternatives, listed narrowest
 * first (amendment 2026-11-14: a key per project keeps a leak or a mistake
 * inside it). Over permissions, never wider than the tools use: the guide's
 * `permissions`, best effort: where the narrow grant means ticking permissions one
 * by one, the coarser grant the service offers, said in one line. The connect page
 * shows it above the steps.
 */
export interface TokenReach {
  /** What the token reaches, in the service's words: "Repository access", "Zone Resources". */
  readonly what: string;
  /** What to pick there: "All zones", "Full access", "Only select repositories: the ones the missions will use". */
  readonly grant: string;
  /**
   * Why this breadth, in one sentence, the gateway's argument: each mission narrows a wide grant;
   * with alternatives, why the narrowest key that fits the missions comes first.
   */
  readonly why: string;
}

/**
 * Who knows when the token stops working:
 *
 *   `service-reports` `verify` reads the expiry from the service, so the
 *                      account page shows the date and warns before it;
 *   `person-types`     the person picks a lifetime at the service, which the
 *                      gateway cannot read back: the page says so;
 *   `none`             the service's tokens do not expire; `reason` says how
 *                      the person ends one.
 */
export type TokenExpiry =
  | { readonly kind: 'service-reports' }
  | { readonly kind: 'person-types'; readonly recommendedDays: number }
  | { readonly kind: 'none'; readonly reason: string };

export const TOKEN_EXPIRY_KINDS = ['service-reports', 'person-types', 'none'] as const;
export type TokenExpiryKind = TokenExpiry['kind'];

/**
 * How a person creates the token by hand at the service: the guide the
 * connect page shows, derived from this declaration. Required of every
 * `api-key` way: the instructions are part of the plugin contract.
 */
export interface TokenGuide {
  /** Where to click at the service, in order, ending with the copy. */
  readonly steps: readonly GuideStep[];
  /** How wide to grant, and why wide. */
  readonly reach: TokenReach;
  /**
   * The permissions to grant, exactly what the tools use: every tool of the
   * plugin that this way of connecting can run is served by at least one of
   * them, and each serves at least one tool (`definePlugin`). Empty only
   * with `noPermissionChoice`.
   */
  readonly permissions: readonly TokenPermission[];
  /**
   * Set, with empty `permissions`, when the service's token carries no
   * permission choice (a Railway token, a Gmail app password): said in so
   * many words, never by an empty list alone. The sentence the guide shows:
   * what the token opens, and that the service offers nothing narrower.
   */
  readonly noPermissionChoice?: string;
  /**
   * The preset of the service's token page the steps choose (Supabase "Full
   * access"), which sets every permission at once: `permissions` are then what
   * the preset covers that the tools use, shown for reference, never as a list
   * to tick (ADR one-place-to-authorize-services-token-first, amendment
   * 2026-12-07: the coarser grant where the narrow one means ticking rows one by
   * one). Never with `noPermissionChoice`. Since SDK 3.5.0.
   */
  readonly preset?: string;
  /** The service's words for the accesses; the gateway's own when absent. */
  readonly accessWords?: TokenAccessWords;
  readonly expiry: TokenExpiry;
  /** The service's documentation of this kind of token (https). */
  readonly docsUrl: string;
  /**
   * The screenshots the steps name, by file name, each with its provenance.
   * The files live in `GUIDE_SCREENSHOT_DIR` of the plugin folder; every one
   * declared is named by exactly one step. One, on the hard screen of the
   * service, is the rule; absent when the sentences are enough.
   */
  readonly screenshots?: Readonly<Record<string, Screenshot>>;
}

/**
 * What the service says about a pasted credential, read by `verify` before
 * anything is stored: who it belongs to and when it stops working.
 */
export interface CredentialCheck {
  /** The account the credential acts as, in the service's words (`octocat`, `acme, beta`) ; `null` when not exposed. */
  readonly account: string | null;
  /** ISO-8601 ; `null` when the credential does not expire or the service does not say. */
  readonly expiresAt: string | null;
  /**
   * The permission names (`TokenPermission.name`) the service confirmed the
   * token holds, for a plugin that can read them; absent when it cannot.
   */
  readonly granted?: readonly string[];
  /**
   * What one account of the service is, at the top of its paths, in the service's word:
   * `{ word: 'team', name: 'acme' }`, `{ word: 'repository', name: 'acme-org/web' }`. The
   * account page opens on it ("team acme"). Absent when the key does not say; the page then
   * names the kind of key. Since SDK 3.1.0.
   */
  readonly top?: AccountTop;
}

/** The top level of an account in the service's word, and its name there. */
export interface AccountTop {
  /** Lowercase, singular, a few words (`team`, `organization`, `repository`). */
  readonly word: string;
  /** Its name or identifier at the service (`acme`, `acme-org/web`). */
  readonly name: string;
}

/**
 * One of several shapes the same key can take at the service (Vercel: a token
 * scoped to a team, or to one project of it). The connect page shows the
 * alternatives as a radio before the guide's steps; the person picks one, and
 * the host asks and keeps only the fields shared by every alternative plus
 * the chosen one's. The choice itself is not stored: the plugin reads which
 * field is there (ADR plugin-contract-and-credential-spec, amendment
 * 2026-11-11). List the narrowest shape that fits the person's missions first
 * and the wide one after it: the first is checked when the page opens (ADR
 * one-place-to-authorize-services-token-first, amendment 2026-11-14).
 */
export interface CredentialAlternative {
  /** A lowercase slug (`team`, `project`): what the form sends. */
  readonly id: string;
  /** What the radio says, in a few words ("Team", "One project"). */
  readonly label: string;
  /** One sentence under the radio: when to choose it. */
  readonly help?: string;
  /**
   * Names of the spec's `fields` only this alternative asks for ; at least
   * one, each in one alternative at most. A field no alternative names is
   * asked whatever the choice (the token).
   */
  readonly fields: readonly string[];
  /** What to do at the service for this alternative, shown before the guide's own steps. */
  readonly steps: readonly GuideStep[];
  /**
   * The tools a key of this shape cannot run, whatever the mission allows
   * (Vercel's MCP server refuses a key scoped to one project). The host leaves
   * them out of `tools/list` when no account of the mission runs them, and
   * refuses a call `tool-unavailable` before the budget (spec §4.1). It tells
   * the shape from the fields it keeps in clear, so this alternative's own
   * fields are not secret.
   */
  readonly unavailableTools?: UnavailableTools;
}

/** Tools one shape of a key cannot run, why, and what runs them. */
export interface UnavailableTools {
  /** Tool names of the plugin, at least one. */
  readonly tools: readonly string[];
  /** One sentence: why this shape cannot run them. */
  readonly reason: string;
  /** One sentence: the account that runs them (the shape to connect). */
  readonly next: string;
}

/**
 * The alternative an account was connected with, read from the fields the
 * host keeps in clear (`public_fields`): the one whose own fields are all
 * there and not empty. `undefined` when the key has one shape, or when none
 * or several match.
 */
export function alternativeOfFields(
  spec: CredentialSpec,
  publicFields: Readonly<Record<string, string>>,
): CredentialAlternative | undefined {
  if (spec.kind !== 'api-key' || spec.alternatives === undefined) return undefined;
  const matching = spec.alternatives.filter((alt) =>
    alt.fields.every((name) => (publicFields[name] ?? '').length > 0),
  );
  return matching.length === 1 ? matching[0] : undefined;
}

/**
 * Why an account connected this way cannot run `tool`, or `null`: its
 * alternative's `unavailableTools`.
 */
export function unavailableOnAccount(
  spec: CredentialSpec,
  publicFields: Readonly<Record<string, string>>,
  tool: string,
): { readonly reason: string; readonly next: string } | null {
  const declared = alternativeOfFields(spec, publicFields)?.unavailableTools;
  if (declared === undefined || !declared.tools.includes(tool)) return null;
  return { reason: declared.reason, next: declared.next };
}

/** At most this many alternatives per spec: a radio a person reads at a glance. */
export const CREDENTIAL_ALTERNATIVES_MAX = 4;

/** An alternative's id: a lowercase slug, at most 32 characters. */
export const CREDENTIAL_ALTERNATIVE_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** The user pastes one or more values (API token, account id). */
export interface ApiKeyCredentialSpec {
  readonly kind: 'api-key';
  readonly fields: readonly CredentialField[];
  /**
   * Two to `CREDENTIAL_ALTERNATIVES_MAX` shapes of the key, one chosen at
   * connect, the narrowest first ; absent when the key has one shape.
   */
  readonly alternatives?: readonly CredentialAlternative[];
  /** URL of the service page where the user creates the key: the token page itself, not a dashboard. */
  readonly createUrl: string;
  /**
   * What the person creates, in the service's words, lower case
   * ("fine-grained personal access token"). Shown on the connect page.
   */
  readonly label: string;
  /** How to create it by hand ; the connect page renders it. */
  readonly guide: TokenGuide;
  /**
   * Ask the service about the pasted values before anything is stored. A
   * cause the plugin can name throws `CredentialRefusal` with its own
   * sentence ; a rejection otherwise throws `UpstreamAuthError` (nothing is
   * stored) ; an expiry in the past is refused by the host.
   */
  verify(ctx: AccountContext): Promise<CredentialCheck>;
}

export type OAuth2ClientAuthMethod = 'client_secret_basic' | 'client_secret_post' | 'none';

/**
 * Authorization-code flow for a service that offers no key a person can
 * make. The spec declares exactly one source for the OAuth client (ADR
 * google-calendar-through-an-oauth-broker D3):
 *
 *   - `OAuth2RegisteredClientSpec` — the gateway registers its own client at
 *     the service (`clientRegistration`, RFC 7591; Miro's MCP server) and
 *     runs the flow against the service's endpoints;
 *   - `OAuth2BrokeredSpec` — the client is an OAuth broker's (`broker`): the
 *     broker the instance is enrolled with runs the flow with its own client;
 *     it keeps no token (Google Calendar).
 *
 * No administrator declares a client (ADR gmail-over-imap-with-an-app-password).
 * Either way the plugin receives an access token (`OAuth2Secret`) and never
 * sees a client secret, a refresh token of a broker or a broker key.
 */
export type OAuth2CredentialSpec = OAuth2RegisteredClientSpec | OAuth2BrokeredSpec;

/**
 * The OAuth client is an OAuth broker's (ADRs google-calendar-through-an-oauth-broker
 * D1, D2 and oauth-broker-stateless-in-an-attested-enclave D1): a program
 * outside the gateway that owns a client at the service and runs the
 * authorization-code flow for the instances enrolled with it. The host asks
 * the broker for the flow, redeems the one-time grant the browser brings
 * back, and keeps the service's refresh token sealed beside the access
 * token, host only; it refreshes and revokes through the broker, which adds
 * its client secret and keeps no token. The plugin receives the access token
 * alone. A plugin whose broker is not configured is listed as not configured.
 *
 * The service's endpoints, PKCE towards the service, the client
 * authentication and the revocation are the broker's: they are not declared.
 */
export interface OAuth2BrokeredSpec {
  readonly kind: 'oauth2';
  readonly broker: OAuth2Broker;
  /** Never set on this variant: one client source per spec. */
  readonly clientRegistration?: never;
  /** The scopes the broker asks the service for: exactly what the tools use. */
  readonly scopes: readonly string[];
  /** What each scope of `scopes` is for: the tools it serves, or the sign-in (`definePlugin`). */
  readonly scopeUses: readonly OAuth2ScopeUse[];
}

/**
 * Which OAuth provider a broker runs the flow at, in the broker's words (`google`,
 * `microsoft`). The field keeps the broker protocol's word (`provider` in `POST /flows`,
 * RFC 6749's sense): one broker provider can serve several services (Google serves
 * Google Calendar; Microsoft serves Outlook).
 */
export interface OAuth2Broker {
  /** A lowercase slug (`google`): what the gateway names as `provider` in `POST /flows`. */
  readonly provider: string;
}

/** Whether an `oauth2` spec takes its client from a broker. */
export function isBrokeredSpec(spec: OAuth2CredentialSpec): spec is OAuth2BrokeredSpec {
  return spec.broker !== undefined;
}

/** A broker provider name: a lowercase slug, at most 32 characters. */
export const BROKER_PROVIDER_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** The OAuth client is one the gateway registers itself at the service (Miro). */
export interface OAuth2RegisteredClientSpec {
  readonly kind: 'oauth2';
  readonly authorizationUrl: string;
  readonly tokenUrl: string;
  /**
   * The service lets a client register itself (RFC 7591 dynamic client
   * registration): the host registers this instance as a client the first
   * time someone connects, keeps the client (its secret sealed in the
   * instance settings), reuses it for every account of the instance, and
   * registers again when the service rejects it or the instance's callback
   * address changed. Nobody declares anything: no administrator step, no
   * secret to paste (ADRs oauth-client-registered-by-the-gateway,
   * gmail-over-imap-with-an-app-password).
   */
  readonly clientRegistration: OAuth2ClientRegistration;
  /** Never set on this variant: one client source per spec. */
  readonly broker?: never;
  /** The scopes asked: exactly what the tools use. */
  readonly scopes: readonly string[];
  /** What each scope of `scopes` is for: the tools it serves, or the sign-in (`definePlugin`). */
  readonly scopeUses: readonly OAuth2ScopeUse[];
  /** RFC 7636. Always true for a public client (`clientAuthMethod: 'none'`). */
  readonly pkce: boolean;
  /**
   * RFC 8707 resource indicator sent with the authorization request and with
   * every token request (code exchange and refresh), when the service
   * requires one.
   */
  readonly resourceIndicator?: string;
  readonly clientAuthMethod: OAuth2ClientAuthMethod;
  /**
   * Whether the token endpoint issues refresh tokens. The host performs the
   * standard `refresh_token` grant itself from `tokenUrl`, `clientAuthMethod`
   * and `resourceIndicator` ; `ServicePlugin.refresh` overrides it for a
   * non-standard flow only.
   */
  readonly refreshable: boolean;
  /** Extra static query parameters (`access_type=offline`, `prompt=consent`). */
  readonly extraAuthorizationParams?: Readonly<Record<string, string>>;
  /**
   * How the service withdraws the grant when an account is revoked (spec
   * vaubaan-gateway §2.3). Declarative : the host sends the request, because
   * it may carry the app's client secret, which a plugin never sees. Absent
   * when the service documents no such endpoint : the person removes the
   * grant by hand (`ServicePlugin.manualRevocation`).
   */
  readonly revocation?: OAuth2Revocation;
}

/**
 * How the host registers its own OAuth client at a service that accepts
 * dynamic client registration (RFC 7591). The registration asks for the
 * authorization-code and refresh-token grants, the spec's `scopes`, the
 * instance's callback as the only redirect URI, and `clientAuthMethod` as the
 * token endpoint authentication method.
 */
export interface OAuth2ClientRegistration {
  /** The registration endpoint (https), as the service's authorization server metadata names it. */
  readonly registrationUrl: string;
}

/**
 * The request that withdraws an OAuth grant at the service. Two shapes, each
 * the one a shipped service documents :
 *
 *   `token-form`               `POST url`, form-encoded `token=<the refresh
 *                              token, or the access token when no refresh
 *                              token is stored>`. No client authentication.
 *                              (Google : revoking either token revokes both.)
 *   `client-credentials-json`  `POST url`, JSON `{ client_id, client_secret,
 *                              refresh_token }`. Needs a stored refresh token.
 *                              (Supabase Management API.)
 *
 * Any 2xx answer means the service took the request ; anything else, and a
 * service that does not answer, means the grant may still stand.
 */
export interface OAuth2Revocation {
  /** The revocation endpoint (https). */
  readonly url: string;
  readonly format: OAuth2RevocationFormat;
}

export const OAUTH2_REVOCATION_FORMATS = ['token-form', 'client-credentials-json'] as const;
export type OAuth2RevocationFormat = (typeof OAUTH2_REVOCATION_FORMATS)[number];

/**
 * The instance generates a key pair ; the operator installs the public key
 * on the target host. The private key never leaves the instance.
 */
export interface SshKeyCredentialSpec {
  readonly kind: 'ssh-key';
  readonly algorithm: 'ed25519';
  /** Non-secret account parameters the user fills in (host, port, user). */
  readonly fields: readonly CredentialField[];
}

/**
 * An account the gateway itself holds, with no secret at all: nothing to
 * paste, nothing to verify, nothing to refresh or revoke at a service. The
 * connect page is one button; the account belongs to the person who pressed
 * it and is never shared. Only the host creates such an account, and a plugin
 * declaring this kind loads only when the host composes it (bundled, never
 * pinned): its `execute` is bound by the host to the host's own services
 * (ADR platform-management-is-a-plugin-on-the-execution-door).
 */
export interface HostCredentialSpec {
  readonly kind: 'host';
}

export type CredentialSpec =
  ApiKeyCredentialSpec | OAuth2CredentialSpec | SshKeyCredentialSpec | HostCredentialSpec;

// ─────────────────────────────────────────────────────────────────────────────
// CredentialSecret — the decrypted material (memory only)
// ─────────────────────────────────────────────────────────────────────────────

interface SecretBase {
  /** Non-secret facts persisted next to the ciphertext (`team_id`, account name). */
  readonly metadata: Readonly<Record<string, string>>;
}

export interface ApiKeySecret extends SecretBase {
  readonly kind: 'api-key';
  /** Values keyed by `CredentialField.name`. */
  readonly fields: Readonly<Record<string, string>>;
}

export interface OAuth2Secret extends SecretBase {
  readonly kind: 'oauth2';
  readonly accessToken: string;
  readonly refreshToken: string | null;
  /** ISO-8601 ; null when the service does not say. */
  readonly expiresAt: string | null;
  readonly scopes: readonly string[];
}

export interface SshKeySecret extends SecretBase {
  readonly kind: 'ssh-key';
  readonly privateKeyPem: string;
  readonly publicKey: string;
  /** Values keyed by `CredentialField.name` (host, port, user). */
  readonly fields: Readonly<Record<string, string>>;
}

/** The material of a `host` account: none. The kind alone says what the account is. */
export interface HostSecret extends SecretBase {
  readonly kind: 'host';
}

export type CredentialSecret = ApiKeySecret | OAuth2Secret | SshKeySecret | HostSecret;

/** Thrown when a plugin is handed a secret of another kind than its spec declares. */
export class CredentialKindMismatch extends Error {
  constructor(
    readonly pluginId: string,
    readonly expected: CredentialKind,
    readonly actual: CredentialKind,
  ) {
    super(`plugin '${pluginId}' expects a '${expected}' credential, got '${actual}'`);
    this.name = 'CredentialKindMismatch';
  }
}

/**
 * Narrow a secret to the kind a plugin declares. Plugins call this at the
 * top of `execute` / `discoverResources` instead of casting.
 */
export function expectCredentialKind<K extends CredentialKind>(
  pluginId: string,
  secret: CredentialSecret,
  kind: K,
): Extract<CredentialSecret, { kind: K }> {
  if (secret.kind !== kind) throw new CredentialKindMismatch(pluginId, kind, secret.kind);
  return secret as Extract<CredentialSecret, { kind: K }>;
}
