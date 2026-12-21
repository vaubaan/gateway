/**
 * v5 domain types — the instance, its identities, accounts, missions.
 *
 * Spec : docs/spec/vaubaan-gateway.md §0 (vocabulary), §2 (domain), §3
 *        (authority, budget, mission log, requests, approvals).
 * ADR  : docs/decisions/pivot-v4-to-v5-on-prem-mission-tokens.md.
 *
 * These are domain values, not storage rows : the store maps them to
 * its tables behind repository interfaces. Timestamps are ISO-8601 strings.
 * Field names follow the spec's own notation (`accepted_risks`,
 * `expires_at`). The plugin-facing value object `Resource` follows the SDK's
 * camelCase convention, as the plan writes it.
 */

import type { RiskId } from './risk.ts';

export type Iso8601 = string;

// ─────────────────────────────────────────────────────────────────────────────
// Identities
// ─────────────────────────────────────────────────────────────────────────────

/** A human authenticated by the IdP. Stable id = the IdP subject. */
export interface User {
  readonly id: string;
  readonly idp_subject: string;
  readonly email: string;
  readonly display_name: string | null;
  readonly created_at: Iso8601;
  readonly last_login_at: Iso8601 | null;
}

/** Where a group's membership comes from. */
export type GroupSource = 'idp' | 'local';

export interface Group {
  readonly id: string;
  readonly name: string;
  readonly source: GroupSource;
  readonly created_at: Iso8601;
}

/** A user or a group, where a rule applies to both (owner, share target). */
export type Principal =
  { readonly kind: 'user'; readonly id: string } | { readonly kind: 'group'; readonly id: string };

// ─────────────────────────────────────────────────────────────────────────────
// Accounts, resources
// ─────────────────────────────────────────────────────────────────────────────

/** How an account authenticates to its service. Declared by the plugin.
 *  The constant is the source ; the type derives from it so a new kind cannot
 *  be added to one without the other. */
export const CREDENTIAL_KINDS = ['api-key', 'oauth2', 'ssh-key', 'host'] as const;
export type CredentialKind = (typeof CREDENTIAL_KINDS)[number];

export function isCredentialKind(raw: string): raw is CredentialKind {
  return (CREDENTIAL_KINDS as readonly string[]).includes(raw);
}

/**
 * An account's credential as the instance stores it : an opaque payload
 * encrypted at rest, plus what the gateway needs without decrypting.
 * The decrypted material only exists in memory, typed by the plugin SDK
 * (`CredentialSecret`).
 */
export interface Credential {
  readonly kind: CredentialKind;
  readonly ciphertext: Uint8Array;
  /** Which master-key version encrypted `ciphertext` (rotation). */
  readonly key_version: number;
  /** When the service will reject the credential ; `null` when it does not expire. */
  readonly expires_at: Iso8601 | null;
  /** Non-secret facts a plugin needs at call time (`team_id`, `installation_id`, account name). */
  readonly metadata: Readonly<Record<string, string>>;
}

/** Stored statuses. "Without user" is derived from the account's users, never stored (§2.3). */
export type AccountStatus = 'active' | 'expired' | 'revoked';

export interface Account {
  readonly id: string;
  readonly service: string;
  readonly display_name: string;
  readonly status: AccountStatus;
  readonly credential: Credential;
  readonly created_by: string | null;
  readonly created_at: Iso8601;
  readonly updated_at: Iso8601;
}

/**
 * One thing reachable through an account : a repository, a database
 * project, a hosting project. Discovered by the plugin when the account is connected,
 * labelled with an environment by the owner. Replaces the v4
 * `ServiceBinding`.
 */
export interface Resource {
  readonly service: string;
  /** The identifier the agent cites in its arguments and the gateway checks (`owner/repo`, `prj_xxx`). */
  readonly ref: string;
  /**
   * The service label the plugin's discovery gives the resource (a word of the service
   * its `paths` declare as read at discovery: a Supabase preview branch's `preview`); the
   * host hands back the one it stored. Never a user label. Absent or null: none.
   */
  readonly env?: string | null;
  /**
   * The level the resource was listed at: an entity of the plugin's `paths.levels`
   * (Brevo's `domain` or `list`). Required where the plugin's grant holds two levels; the
   * built-in rule field `level` reads it (SDK 4.0). Absent: the grant's one level.
   */
  readonly level?: string;
  /**
   * The resource type of the resource, one of the plugin's `resourceTypes` (SDK 6). Absent:
   * a resource of an SDK 5 plugin, placed by `level`.
   */
  readonly type?: string;
  /** The parent resource's ref; absent on the root and under an SDK 5 plugin. */
  readonly parent?: string;
  /**
   * The values discovery read for the type's rule fields (`protection: protected`); a field
   * absent here matches no condition (risk model §6).
   */
  readonly fields?: Readonly<Record<string, string>>;
  readonly displayName: string;
  /** Service-specific, non-secret facts the classifier may need (Gmail allowlists, etc.). */
  readonly metadata?: Readonly<Record<string, unknown>>;
  /**
   * A discovery's hint: the credential reaches the resource but most likely cannot act on
   * it (a public GitHub repository outside a token's grant), so it is listed hidden from
   * new missions. Followed only while the account's owner never showed or hid the
   * resource themselves (ADR connect-driver-and-resource-curation, amendment 2026-11-14);
   * the owner's choice always wins. Absent or false: listed as usual.
   */
  readonly hiddenByDefault?: boolean;
}

/** A resource as kept on an account (discovered, then edited by the owner). */
export interface AccountResource extends Resource {
  readonly id: string;
  readonly account_id: string;
  readonly discovered_at: Iso8601;
  /** Every label it carries now, service's and owner's, by name. Absent: none. */
  readonly labels?: readonly string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Missions
// ─────────────────────────────────────────────────────────────────────────────

/** `auto` : passes within the budget ; `approval` : each action needs the creator's grant. */
export const GATES = ['auto', 'approval'] as const;
export type Gate = (typeof GATES)[number];

export function isGate(raw: string): raw is Gate {
  return (GATES as readonly string[]).includes(raw);
}

/** Actions allowed per short sliding window. */
export interface RateLimit {
  readonly max: number;
  readonly window_seconds: number;
}

/**
 * The default limits a plugin's catalog declares for an action (SDK 5.x: its macro-action
 * entries). The gateway reads `quota` only: `rate_limit` is no limit of a label's rights any
 * more; the plugin's ceiling is `infra_limits.calls_per_minute_max` (risk model §4bis).
 */
export interface Budget {
  /** Actions allowed per period. */
  readonly quota: number;
  readonly rate_limit: RateLimit;
}

/**
 * One line of the mission policy: a right of a label the mission holds, `RiskId → (limit,
 * period, gate)`. No speed: the plugin's rate ceiling is outside the rights (risk model §4bis).
 */
export interface MissionPolicyEntry {
  readonly risk_id: RiskId;
  /** Actions allowed per period. */
  readonly quota: number;
  readonly gate: Gate;
  /**
   * The holding of its account the line belongs to (risk model §4.7): every
   * line of a stored mission names one. Absent on a draft's line, whose set is the one
   * it is written in.
   */
  readonly holding_id?: string;
  /**
   * How long its quota lasts before it restarts, counted from the mission's anchor: the
   * label right's period (ADR each-label-carries-its-rights-a-mission-picks-labels). Absent:
   * the mission's own period.
   */
  readonly period_seconds?: number;
}

/**
 * The key of one line of a mission's policy in a map: its holding and its risk. A
 * plain `RiskId` is not one, so a map of lines cannot be read by risk alone by mistake.
 */
export type PolicyLineKey = `${string}::${string}`;

export function policyLineKey(holdingId: string, riskId: RiskId): PolicyLineKey {
  return `${holdingId}::${riskId}`;
}

/** The key of a line that names its set; a line without one keys under the empty set. */
export function lineKeyOf(line: {
  readonly holding_id?: string;
  readonly risk_id: RiskId;
}): PolicyLineKey {
  return policyLineKey(line.holding_id ?? '', line.risk_id);
}

/**
 * The mission policy : an explicit enumeration of entries, one per accepted
 * risk, `risk_id` unique within the list (the store enforces it at write
 * time). The accepted risks are its `risk_id`s — see `acceptedRisksOf`. No
 * wildcard, no sentinel, no reference to a macro-action is ever an entry.
 */
export type MissionPolicy = readonly MissionPolicyEntry[];

/** A one-off mission has a single period ; a recurring one reloads its quotas. */
export type Period =
  | { readonly kind: 'one-off' }
  | {
      readonly kind: 'recurring';
      readonly length_seconds: number;
      /** Start of the first period ; later periods are derived on read. */
      readonly anchor_at: Iso8601;
    };

/** `exhausted` is per risk, not a mission state (spec §2.3). A mission has no end: it is
 *  active until revoked (D3). */
export type MissionStatus = 'active' | 'revoked';

/** The resources a mission may touch on one account. */
export interface MissionResourceSelection {
  readonly account_id: string;
  /** Explicit refs ; the UI's "all resources" resolves to the list known at issuance. */
  readonly resource_refs: readonly string[];
}

export interface Mission {
  readonly id: string;
  readonly name: string;
  readonly creator_id: string;
  readonly status: MissionStatus;
  readonly resources: readonly MissionResourceSelection[];
  /** Explicit enumeration ; never a reference to a macro-action. */
  readonly policy: MissionPolicy;
  readonly period: Period;
  /** Set when an agent issued the mission through another mission's `vaubaan` account. */
  readonly issued_by_mission_id: string | null;
  readonly created_at: Iso8601;
  readonly updated_at: Iso8601;
}

/** The accepted risks of a mission are the keys of its policy. */
export function acceptedRisksOf(mission: Pick<Mission, 'policy'>): readonly RiskId[] {
  return mission.policy.map((entry) => entry.risk_id);
}

/**
 * The token a call presented, as the audit and the mission log keep it: its row and its name
 * (spec §0 "Mission token": a token is a name, a mission and an optional expiry; ADR
 * a-mission-is-reached-through-its-accounts-and-a-token-is-a-name). Authenticated: it comes
 * from the token the call presented, never from what the caller declares.
 */
export interface TokenAttribution {
  readonly token_id: string;
  /** The token's name. */
  readonly holder: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Mission log, events, requests, approvals
// ─────────────────────────────────────────────────────────────────────────────

export interface MissionLog {
  readonly id: string;
  readonly mission_id: string;
  /** First call received with the mission's token. */
  readonly started_at: Iso8601;
}

export type MissionLogEventKind =
  | 'call-allowed'
  | 'call-refused'
  | 'request'
  | 'extension'
  | 'reset'
  | 'approval'
  | 'permissions-changed'
  | 'limits-changed'
  /** The mission created resources through a creating call and reaches them (ADR
   *  created-resources-join-the-mission). */
  | 'resources-created'
  | 'permission-added'
  | 'permission-removed'
  | 'mission-changed'
  | 'rotation'
  | 'revocation';

/** Consumed actions for one risk of one holding in one period. */
export interface MissionLogCounter {
  readonly mission_log_id: string;
  readonly holding_id: string;
  readonly risk_id: RiskId;
  readonly period_start: Iso8601;
  readonly consumed: number;
}

/**
 * What a request asks, read off the condition a refused call failed (spec §3.4; ADR
 * a-refused-call-raises-one-request-of-five-sorts): the agent never chooses it. A resource
 * the mission does not reach raises `reach-resource` (ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it); `sort-resource` and
 * `add-label` for a resource are rows raised before it, kept until the release's one
 * migration, and `add-label` still asks for an account's root.
 */
export type RequestSort =
  | 'reach-resource'
  | 'sort-resource'
  | 'add-label'
  | 'grant-action'
  | 'reset-counter'
  | 'approve-call';
export type RequestStatus = 'open' | 'granted' | 'refused' | 'expired';

/** A message from the executor to the creator, dropped by the gateway. */
export interface Request {
  readonly id: string;
  readonly mission_id: string;
  readonly sort: RequestSort;
  readonly status: RequestStatus;
  readonly risk_id: RiskId;
  /** Tool and argument fingerprint, for approval requests. */
  readonly tool: string | null;
  readonly argument_fingerprint: string | null;
  readonly created_at: Iso8601;
  readonly expires_at: Iso8601;
  readonly decided_at: Iso8601 | null;
}

/** What the creator may do with a claim. */
export type ClaimResolution = 'reset-period' | 'refuse';

/** The creator's grant for one exact action. Single-use, short-lived. */
export interface Approval {
  readonly id: string;
  readonly request_id: string;
  readonly mission_id: string;
  readonly risk_id: RiskId;
  readonly argument_fingerprint: string;
  readonly granted_at: Iso8601;
  readonly expires_at: Iso8601;
  readonly consumed_at: Iso8601 | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Audit
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What the gateway decided for a call (spec §8 : "one entry per call,
 * allowed or refused"). An allowed call whose service then failed stays
 * `allowed` with `upstream_error` set ; a structural rejection without a
 * code is `refused` with a null `refusal_code`.
 */
export type AuditDecision = 'allowed' | 'refused';
