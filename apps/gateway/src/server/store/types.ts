/**
 * Store-level record types — the shapes the repositories read and write.
 *
 * Spec: docs/spec/vaubaan-gateway.md §2.1–2.3. These are persistence records (camelCase,
 * one per table), not the gateway's domain model: `@vaubaan/shared` owns the domain
 * vocabulary and every closed set below (statuses, gate, principal, request kind and
 * status, timestamps) is the shared type, re-exported under the store's names. The
 * records stay inside `server/**`: each service builds its own view from them, and only
 * missions and counters are translated to the shared snake_case shapes, in
 * `server/budget/mapping.ts`. The closed sets the store owns (statuses that exist only
 * here) are `as const` lists from which the union is derived, so the row mappers validate
 * against the list that defines the type; the lists of the shared unions are in
 * `repositories/enums.ts`.
 */

import type {
  AccountStatus,
  Gate,
  GroupSource,
  Iso8601,
  MissionChangedEventDetails,
  MissionStatus,
  MissionTokenKind,
  Principal,
  RequestKind,
  RequestStatus,
  RiskId,
  MissionLogEventDetails,
  ShareStatus,
} from '@vaubaan/shared';

import type { LabelDefinition, RuleDefinition } from '../../lib/labels/labels.ts';
import type { MissionVersionCause, MissionVersionConfig } from '../../lib/missions/versions.ts';

export type {
  AccountStatus,
  Gate,
  GroupSource,
  MissionStatus,
  Principal,
  RequestKind,
  RiskId,
  ShareStatus,
};

/** ISO-8601 UTC timestamp, e.g. `2026-10-13T09:00:00.000Z`. Lexicographically sortable. */
export type Iso = Iso8601;

export type PrincipalKind = Principal['kind'];

// --- identities ---------------------------------------------------------------------

export const USER_STATUSES = ['active', 'removed'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export interface UserRecord {
  readonly id: string;
  /**
   * The identity provider that vouches for the account: the `iss` of its sign-ins. A
   * user is `(issuer, subject)`. `null` only for an account created before migration
   * 0011 that no sign-in has bound yet; such an account matches no sign-in.
   */
  readonly issuer: string | null;
  /** The subject claim, unique within `issuer` only. */
  readonly subject: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly status: UserStatus;
  readonly createdAt: Iso;
  readonly lastLoginAt: Iso | null;
  readonly removedAt: Iso | null;
  /**
   * When the user was last deactivated; kept after a reactivation. A web session
   * created at or before it is refused (`Authenticator`).
   */
  readonly sessionsEndedAt: Iso | null;
}

export interface GroupRecord {
  readonly id: string;
  readonly name: string;
  readonly source: GroupSource;
  /**
   * The sign-in provider that claims an IdP-sourced group (its id); `null` for a local
   * group. A group of provider A never counts for a user of provider B (migration 0014).
   */
  readonly signInProvider: string | null;
  readonly createdAt: Iso;
  /**
   * The name the directory last gave (migration 0047): read from Microsoft Graph at a
   * member's sign-in through Entra ID, whose claim carries object ids. Absent: never read.
   */
  readonly displayName?: string;
  /** When Graph last answered for this group. */
  readonly nameReadAt?: Iso;
  /** `read`: a name came back; `not-readable`: Graph answered without one, or refused. */
  readonly nameState?: GroupNameState;
  /** The last sign-in at which a member carried the group in the claim. */
  readonly lastSeenAt?: Iso;
}

/** What the last read of a directory group's name gave (`groups.name_state`). */
export const GROUP_NAME_STATES = ['read', 'not-readable'] as const;
export type GroupNameState = (typeof GROUP_NAME_STATES)[number];

/**
 * What the directory said of the names of a member's groups at a sign-in
 * (`GroupsRepo.recordDirectoryNames`). `answered`: the name of each group it returned
 * (`null`: returned without a name). `refused`: it denied the read (401, 403). A read that
 * never got an answer is no `DirectoryNamesRead`: nothing is written.
 */
export type DirectoryNamesRead =
  | { readonly kind: 'answered'; readonly names: ReadonlyMap<string, string | null> }
  | { readonly kind: 'refused' };

// --- accounts, resources, shares -------------------------------------------------

/**
 * What became of the grant at the service when an account was revoked.
 * `revoked`: the service confirmed the withdrawal. `manual`: the gateway
 * cannot withdraw it for this service. `failed`: it asked and was refused or
 * not answered. In the last two cases the person removes the grant by hand.
 */
export const SERVICE_GRANT_OUTCOMES = ['revoked', 'manual', 'failed'] as const;
export type ServiceGrantOutcome = (typeof SERVICE_GRANT_OUTCOMES)[number];

export interface AccountRecord {
  readonly id: string;
  readonly service: string;
  readonly owner: Principal;
  readonly displayName: string;
  readonly status: AccountStatus;
  /** Master-key version the credential blob was sealed with; null when no credential. */
  readonly keyVersion: number | null;
  readonly credentialExpiresAt: Iso | null;
  readonly metadata: Record<string, unknown> | null;
  readonly createdAt: Iso;
  readonly updatedAt: Iso;
  readonly revokedAt: Iso | null;
  /**
   * Null for an account that is not revoked, and for one revoked before the
   * gateway asked services anything (nothing is known: remove it by hand).
   */
  readonly serviceGrant: ServiceGrantOutcome | null;
  /**
   * The owner's settings of the account (migration 0045, ADR
   * account-settings-live-outside-the-key): the values of the settings its
   * plugin declares, by name, in clear; a setting left empty is absent.
   */
  readonly settings: Readonly<Record<string, string>>;
}

export interface AccountResourceRecord {
  readonly id: string;
  readonly accountId: string;
  readonly ref: string;
  /**
   * The names of the labels it carries now (migration 0048, `labelsOfItem`): given by
   * hand, by the plugin's discovery, or by a user label's pattern. Empty: none.
   */
  readonly labels: readonly string[];
  /**
   * The service label the plugin's discovery gave it (`serviceLabelOfItem`): the one a
   * label-qualified risk reads (risk model §6 step 2); `null` for none.
   */
  readonly serviceLabel: string | null;
  readonly displayName: string;
  readonly discoveredAt: Iso;
  /** Effective metadata: the service facts of the last discovery overlaid by the owner's edits. */
  readonly metadata: Record<string, unknown> | null;
  /** The owner's edits alone (keys that override the discovered metadata). */
  readonly ownerMetadata: Record<string, unknown> | null;
  /** True once the owner renamed the resource; discovery then keeps `displayName`. */
  readonly displayNameEdited: boolean;
  /** Hidden from new missions: kept and selectable by ref, left out of default listings. */
  readonly hidden: boolean;
  /**
   * True once the owner hid or showed the resource; discovery then keeps `hidden`. While
   * false, `hidden` is the plugin's hint of the last discovery (`Resource.hiddenByDefault`).
   */
  readonly hiddenEdited: boolean;
  /** Set when the last discovery no longer returned the ref; `null` while it is reachable. */
  readonly staleSince: Iso | null;
}

/**
 * A label of an account (migration 0048, spec §0 Label): a service label, created from
 * its plugin's declaration, or a user label the owner wrote.
 */
export interface AccountLabelRecord extends LabelDefinition {
  readonly accountId: string;
  readonly createdAt: Iso;
}

/** A "Never in the same mission" rule of an account (migration 0048, spec §0 Rule). */
export interface AccountRuleRecord extends RuleDefinition {
  readonly accountId: string;
  /** The ids of its labels, in the order of `labels`. */
  readonly labelIds: readonly string[];
  readonly createdAt: Iso;
}

export interface DiscoveredResource {
  readonly ref: string;
  readonly displayName: string;
  /**
   * The service label the plugin's discovery gives it (`Resource.env`), when its plugin
   * declares that label as read at discovery; omitted by a creating call's answer keeps
   * the one it had, `null` from a discovery takes it away.
   */
  readonly serviceLabel?: string | null;
  /** Service-specific, non-secret facts (`Resource.metadata`); only `syncDiscoveredResources` stores them. */
  readonly metadata?: Readonly<Record<string, unknown>> | null;
  /** The plugin's hint (`Resource.hiddenByDefault`); applied only while the owner never chose. */
  readonly hidden?: boolean;
}

export interface ShareRecord {
  readonly id: string;
  readonly accountId: string;
  /** The beneficiary: they hold the whole account, for their missions, as its owner does. */
  readonly target: Principal;
  readonly status: ShareStatus;
  readonly createdByUserId: string;
  readonly createdAt: Iso;
  readonly revokedAt: Iso | null;
}

// --- missions -----------------------------------------------------------------------

/** `exhausted` is per risk and derived from counters; it is never a stored status. The
 *  status set and `Gate` are `@vaubaan/shared`'s. */
export interface MissionPolicyEntry {
  /** The holding of its account the line belongs to (risk model §4.7, migration 0029). */
  readonly holdingId: string;
  readonly riskId: RiskId;
  /** Actions per period. Always a number: no infinite budget (spec §3.2). */
  readonly quota: number;
  /** Actions per sliding window of `rateWindowSeconds`. */
  readonly rateLimit: number;
  readonly rateWindowSeconds: number;
  readonly gate: Gate;
}

/** A policy line as a writer gives it, inside the set it belongs to. */
export type MissionPolicyLineInput = Omit<MissionPolicyEntry, 'holdingId'>;

/**
 * Where a named item came from (`mission_resources.source`, migrations 0024 and 0048):
 * stored at issuance, created by the mission itself (ADR
 * created-resources-join-the-mission), or added by the creator after issuance ("Edit
 * mission"). Nothing joins a mission when an item appears or is relabelled: a held label
 * is matched at call time.
 */
export const MISSION_RESOURCE_SOURCES = ['issuance', 'created', 'edit'] as const;
export type MissionResourceSource = (typeof MISSION_RESOURCE_SOURCES)[number];

/**
 * Who wrote a version of a mission's configuration (migration 0039): a person; a
 * mission whose key made the change through the `vaubaan` plugin, for the person it
 * acts for; or the gateway itself (a resource the mission created, future resources).
 */
export type MissionVersionAuthor =
  | { readonly kind: 'person'; readonly userId: string }
  | { readonly kind: 'mission'; readonly missionId: string; readonly userId: string | null }
  | { readonly kind: 'gateway' };

/** What a writer says of the version its write leaves (`VersionPrimitives.recordSync`). */
export interface MissionVersionStamp {
  readonly cause: MissionVersionCause;
  readonly author: MissionVersionAuthor;
  /** A rollback's source version; given for a rollback only. */
  readonly restoredFrom?: number;
}

/** One version of a mission's configuration: immutable, kept as long as the mission. */
export interface MissionVersionRecord {
  readonly missionId: string;
  /** From 1, per mission; 1 is issuance (or the state at the upgrade, `before-versions`). */
  readonly number: number;
  readonly createdAt: Iso;
  readonly cause: MissionVersionCause;
  readonly author: MissionVersionAuthor;
  readonly restoredFrom: number | null;
  /** The whole configuration (snake_case JSON, like a mission log event's details). */
  readonly config: MissionVersionConfig;
  /** What moved from the previous version; `null` for version 1. */
  readonly changes: MissionChangedEventDetails | null;
}

/**
 * The marks of one macro-action of one holding that start the count of a
 * trust-raise proposal (risk model §4.7): when an edit last changed its trust level,
 * and when the creator last answered "Not now". `null`: never.
 */
export interface MissionTrustMarkRecord {
  readonly holdingId: string;
  readonly macroActionId: string;
  readonly levelChangedAt: Iso | null;
  readonly snoozedAt: Iso | null;
}

/**
 * What a mission holds on one of its accounts, one label or list at a time (risk model
 * §4.7, migration 0048): a label held now and later, the items it names one by one, and
 * the lines of the mission's policy that name it. What a mission reaches is resolved at
 * each call (`reachedResourcesByHolding`).
 */
export interface MissionHoldingRecord {
  readonly id: string;
  /** Its place among the holdings of the account, from 1. */
  readonly position: number;
  /**
   * The label it holds now and later, by name: an item that carries it when a call is
   * made is reached, a new one included. `null`: the named items only.
   */
  readonly label: string | null;
  /** The items it names one by one (with a label: the ones the mission created). */
  readonly resourceIds: readonly string[];
  /**
   * The source of each selected id that was not stored at issuance, keyed by resource id;
   * absent when every id was.
   */
  readonly resourceSources?: Readonly<Record<string, MissionResourceSource>>;
  /**
   * The trust level of each ticked macro-action, by macro-action id (`trust_levels_json`):
   * display only, it redraws the form; absent when none was recorded.
   */
  readonly trustLevels?: Readonly<Record<string, string>>;
}

export interface MissionAccountRecord {
  readonly accountId: string;
  /** The holdings of the account, by `position`; never empty. */
  readonly holdings: readonly MissionHoldingRecord[];
}

/**
 * One holding as a writer gives it: an `id` keeps a stored one (an edit), none makes a new
 * one. `label` names a label of the account, held now and later.
 */
export interface MissionHoldingInput {
  readonly id?: string;
  readonly resourceIds: readonly string[];
  readonly label?: string | null;
  readonly trustLevels?: Readonly<Record<string, string>>;
  /** Every line of the set. */
  readonly policy: readonly MissionPolicyLineInput[];
}

/**
 * One account as a writer gives it: its sets, each with its lines, or — the shape of
 * a mission with one set per account — the selection directly, the lines then given
 * once for the whole mission (`CreateMissionInput.policy`) and placed by service.
 */
export type MissionAccountInput =
  | { readonly accountId: string; readonly holdings: readonly MissionHoldingInput[] }
  | {
      readonly accountId: string;
      readonly resourceIds: readonly string[];
      readonly label?: string | null;
      readonly trustLevels?: Readonly<Record<string, string>>;
    };

export interface MissionRecord {
  readonly id: string;
  readonly name: string;
  readonly creatorUserId: string;
  readonly status: MissionStatus;
  readonly periodAnchor: Iso;
  /** Period length; null for a one-off mission with a single period. */
  readonly periodSeconds: number | null;
  readonly expiresAt: Iso | null;
  /** The mission whose agent issued this one through its `vaubaan` account; `null` otherwise. */
  readonly issuedByMissionId: string | null;
  /**
   * History: the app that issued it by delegation before the management door was
   * retired (migration 0035); `null` for every mission issued since.
   */
  readonly issuedViaClientName: string | null;
  readonly createdAt: Iso;
  readonly updatedAt: Iso;
  readonly closedAt: Iso | null;
  readonly accounts: readonly MissionAccountRecord[];
  readonly policy: readonly MissionPolicyEntry[];
  /**
   * TEMPORARY (batch 3 of the labels refactor, replaced in batch 4): the labels the mission
   * picks, each as a holding of its account, and their rights as lines (`holdingId` is the
   * label's id). What the engine and the budget read; `accounts` and `policy` are what the
   * mission screens still write.
   */
  readonly labelHoldings: readonly {
    readonly id: string;
    readonly accountId: string;
    readonly position: number;
  }[];
  readonly labelLines: readonly MissionPolicyEntry[];
}

/**
 * Who prepared a mission for its creator (spec §2.4 "every mission issued this
 * way is visible to the user and marked as prepared by an agent"): the mission
 * whose agent issued it through its `vaubaan` account, or — history — the app
 * that issued it by delegation before migration 0035.
 */
export interface MissionIssuerRecord {
  readonly missionId: string;
  /** The issuing mission; `null` for a mission an app issued by delegation. */
  readonly issuedByMissionId: string | null;
  /** Its name, read now; `null` with no issuing mission. */
  readonly issuedByMissionName: string | null;
  /** History: the name the app gave itself (a claim, never verified); `null` otherwise. */
  readonly clientName: string | null;
}

/** The store distinguishes a token retired by rotation from a revoked one; the shared
 *  domain (`MissionTokenStatus` there) only knows `active | revoked`. */
export const MISSION_TOKEN_STATUSES = ['active', 'rotated', 'revoked'] as const;
export type MissionTokenStatus = (typeof MISSION_TOKEN_STATUSES)[number];

/**
 * Who a token belongs to (spec §0 "Mission token"): the member who generated it, or
 * the name its creator gave it. The two columns of the row (`holder_user_id`, `name`)
 * as one value, so a holder is never half of each.
 */
export type TokenHolderRecord =
  | { readonly kind: 'member'; readonly userId: string }
  | { readonly kind: 'named'; readonly name: string };

export interface MissionTokenRecord {
  readonly id: string;
  readonly missionId: string;
  readonly prefix: string;
  /** Hash of the secret. The secret itself is stored nowhere. */
  readonly hash: string;
  readonly hashAlg: string;
  readonly status: MissionTokenStatus;
  readonly kind: MissionTokenKind;
  readonly holder: TokenHolderRecord;
  /** The user who generated (member token) or created (named token) it. */
  readonly createdBy: string;
  readonly createdAt: Iso;
  readonly retiredAt: Iso | null;
  /** The last call the door authenticated with it, to the minute; `null`: never used. */
  readonly lastUsedAt: Iso | null;
}

/**
 * A user the creator gave access to a mission (spec §0 "Mission member"). The creator
 * is a member by construction and has no row. One row per (mission, user): a removed
 * member keeps theirs with `removedAt` set, and adding them again clears it.
 */
export interface MissionMemberRecord {
  readonly missionId: string;
  readonly userId: string;
  readonly addedBy: string;
  readonly addedAt: Iso;
  readonly removedAt: Iso | null;
}

// --- mission logs -----------------------------------------------------------------------

export interface MissionLogRecord {
  readonly id: string;
  readonly missionId: string;
  readonly createdAt: Iso;
}

export interface MissionLogCounterRecord {
  readonly missionLogId: string;
  readonly holdingId: string;
  readonly riskId: RiskId;
  readonly periodStart: Iso;
  readonly consumed: number;
}

export interface EventRecord {
  readonly id: string;
  readonly missionLogId: string;
  readonly ts: Iso;
  readonly kind: string;
  readonly riskId: RiskId | null;
  /** The holding the event is about, beside its risk (migration 0029); `null` otherwise. */
  readonly holdingId: string | null;
  readonly actorUserId: string | null;
  readonly details: Record<string, unknown> | null;
}

/**
 * An event to write: a kind and the details of that kind (`MissionLogEventDetails`,
 * `@vaubaan/shared`), so a writer cannot rename a stored key. Every writer of the
 * gateway builds a `NewEvent`. `EventRecord` stays loose on purpose: a stored row is
 * read back through `parseEventDetails`.
 */
export type NewEvent = MissionLogEventDetails & {
  readonly riskId?: RiskId | null;
  /** The holding of `riskId`, for an event about one line of the policy. */
  readonly holdingId?: string | null;
  readonly actorUserId?: string | null;
};

/**
 * What the `events` table can hold, whatever the kind. Only the mission logs repository
 * accepts it, for its own tests that store free-form rows; a writer builds a `NewEvent`.
 */
export interface UntypedNewEvent {
  readonly kind: string;
  readonly riskId?: RiskId | null;
  readonly holdingId?: string | null;
  readonly actorUserId?: string | null;
  /** A JSON object, stored as text. */
  readonly details?: object | null;
}

// --- requests and approvals ---------------------------------------------------------

/** Column name `state`; the shared domain calls the same set `RequestStatus`. */
export type RequestState = RequestStatus;

export interface RequestRecord {
  readonly id: string;
  readonly missionId: string;
  readonly missionLogId: string | null;
  readonly kind: RequestKind;
  readonly state: RequestState;
  /** The claimed risk; for an approval request, the first of `riskIds`. */
  readonly riskId: RiskId;
  /**
   * Every risk the request is about. A claim: the one risk. An approval request: every
   * risk of the call that was gated `approval` when it was dropped (spec §3.5 "one
   * request covers the call"). Never empty; `riskId` is its first element.
   */
  readonly riskIds: readonly RiskId[];
  /**
   * Every (set, risk) line the request is about (migration 0029): a claim, its one line;
   * an approval request, the gated line of each set the call was judged against; a
   * permission request, the missing ones. A row older than 0029 reads its risks in the
   * set it was attributed to; one attributed to none reads none.
   */
  readonly lines: readonly RequestLine[];
  readonly tool: string | null;
  readonly fingerprint: string | null;
  /** True while the encrypted arguments are still held (open approval request). */
  readonly hasArguments: boolean;
  readonly createdAt: Iso;
  readonly expiresAt: Iso;
  readonly decidedAt: Iso | null;
  readonly decidedByUserId: string | null;
  readonly decision: Record<string, unknown> | null;
}

/** One line of the policy a request is about: a risk in one holding. */
export interface RequestLine {
  readonly holdingId: string;
  readonly riskId: RiskId;
}

export interface ApprovalRecord {
  readonly id: string;
  readonly missionId: string;
  readonly requestId: string;
  /** The first of `riskIds`. */
  readonly riskId: RiskId;
  /** Every gated risk of the call the approval covers. Never empty. */
  readonly riskIds: readonly RiskId[];
  /** The tool of the approved call; empty only on a row older than migration 0005. */
  readonly tool: string;
  readonly fingerprint: string;
  readonly createdAt: Iso;
  readonly expiresAt: Iso;
  readonly consumedAt: Iso | null;
}

/** ISO weekdays, Monday 1 to Sunday 7. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
/** A person's working hours: days, a span of minutes in the day, an IANA time zone. */
export interface WorkingHours {
  readonly days: readonly Weekday[];
  /** Minutes after midnight, `startMinute < endMinute <= 1440`. */
  readonly startMinute: number;
  readonly endMinute: number;
  readonly timeZone: string;
}

/** A request the creator granted or refused, opened and answered when. */
export interface AnsweredRequest {
  readonly createdAt: Iso;
  readonly decidedAt: Iso;
}
