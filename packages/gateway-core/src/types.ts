/**
 * Domain vocabulary of the gateway core.
 *
 * Spec: docs/spec/vaubaan-gateway.md §0 (vocabulary), §2 (domain), §3
 * (authority, budget, mission log), §4.1 (refusal codes), §6 (three credentials).
 *
 * The domain types themselves live in `@vaubaan/shared` (ADR
 * plugin-contract-and-credential-spec D8): one source of truth for the
 * refusal codes, the account and mission states, the policy entries, the
 * budget shape, the period, the resources. This module re-exports what the
 * pipeline consumes, so `@vaubaan/gateway-core` stays a one-stop import for
 * the door, and adds only what is specific to the core: the two doors, the
 * three kinds of bearers, and the read-only *projections* of the shared
 * records the pipeline reads at call time (`MissionContext`).
 */

import type {
  Account,
  AccountResource,
  IdentifierLabel,
  Mission,
  MissionPolicy,
  MissionLog,
  TokenAttribution,
} from '@vaubaan/shared';
import type { Part } from '@vaubaan/plugin-sdk';

// ─────────────────────────────────────────────────────────────────────────────
// Re-exported shared vocabulary (one source of truth: `@vaubaan/shared`)
// ─────────────────────────────────────────────────────────────────────────────

export { REFUSAL_CODES, isRefusalCode, acceptedRisksOf, GATES } from '@vaubaan/shared';
export type {
  Budget,
  AccountResource,
  AccountStatus,
  Gate,
  MissionPolicy,
  MissionPolicyEntry,
  MissionStatus,
  Period,
  Principal,
  RateLimit,
  RefusalCode,
  TokenAttribution,
} from '@vaubaan/shared';

// ─────────────────────────────────────────────────────────────────────────────
// Doors and bearers (spec §4.1, §4.1 bis, §6)
// ─────────────────────────────────────────────────────────────────────────────

/** The MCP door of an instance (the git remote shares its admission). The
 *  human surface is not a door: it is authenticated by a session cookie and
 *  never receives a bearer. The management door was retired on 2026-11-14 (ADR
 *  platform-management-is-a-plugin-on-the-execution-door). */
export type Door = 'execution';

/**
 * The two kinds of bearers the instance recognizes (spec §6 "Separation
 * of the credentials"). Neither crosses over: a session presented at the
 * door is the `wrong-credential-kind` refusal.
 *
 * Not to be confused with `CredentialKind` in `@vaubaan/shared`, which is
 * how a *account* authenticates to its service (`api-key`, `oauth2`,
 * `ssh-key`) and belongs to the plugin contract.
 */
export type BearerKind = 'mission-token' | 'human-session';

// ─────────────────────────────────────────────────────────────────────────────
// Mission context — what the pipeline reads at call time
// ─────────────────────────────────────────────────────────────────────────────

/** The slice of an account a mission context carries. Credentials are
 *  never part of the context: the upstream stage decrypts them in memory
 *  for the duration of one call (spec §2.4). */
/** Why an account no longer serves a mission that keeps serving through its others
 *  (ADR a-lost-account-is-lost-for-its-part-of-a-mission): `account-revoked` — revoked by
 *  one of its users, for good. */
export const ACCOUNT_LOSSES = ['account-revoked'] as const;
export type AccountLoss = (typeof ACCOUNT_LOSSES)[number];

export type MissionAccount = Pick<Account, 'id' | 'service' | 'display_name' | 'status'> & {
  /** Its active users' emails, what a refusal shows an agent so a human can be contacted.
   *  Empty: no active user is left on it, the account is "without user" (spec §2.3) and every
   *  call through it is refused `account-unavailable`. */
  readonly users: readonly string[];
  /** Set when this account's part of the mission is lost: every call through it is
   *  refused `label-not-in-mission`, and its tools leave `tools/list`. Absent: it serves. */
  readonly lost?: AccountLoss;
  /** How the account was made, when its plugin connects in more than one
   *  way: a tool its way cannot run is refused before the budget and left out
   *  of `tools/list`. Absent or `null`: the plugin's primary way. */
  /** As stored by the account: a kind of the contract, or a word it no longer knows (refused by the host). */
  readonly credential_kind?: string | null;
  /** The account can reach a resource that hosts this gateway (`self_resources`):
   *  the plugin's `unboundTools` are unavailable on it. Absent: false. */
  readonly hosts_instance?: boolean;
  /** The non-secret fields of the account's form (a Fly organization
   *  slug), handed to the plugin's classifier so a slice can name what the
   *  account is bound to. Absent: none. */
  readonly public_fields?: Readonly<Record<string, string>>;
  /** The owner's settings of the account at this call (ADR
   *  account-settings-live-outside-the-key), handed to the plugin's classifier
   *  and executor. Never secret. Absent: none. */
  readonly settings?: Readonly<Record<string, string>>;
  /** The owner's labels of the account at the levels its plugin declares as qualifying
   *  permissions (Gmail's correspondents), read at this call: handed to the classifier
   *  and the executor, and their names resolve the label a slice names there. Absent: none. */
  readonly labels?: readonly IdentifierLabel[];
  /** The mission holds labels on the account, matched at each call: said in the
   *  `label-not-in-mission` hint. Absent: false. */
  readonly holds_labels?: boolean;
  /**
   * SDK 6: the label of the account the rules put a resource not listed yet in, read on its
   * type and the call's fields (a creating call's new name), by name; `null`: Unsorted;
   * `undefined`: undecidable, a rule reading a field the call does not give (risk model §6).
   * Absent: not said.
   */
  readonly place_part?: (part: Part) => string | null | undefined;
  /**
   * SDK 6: the account's rules as the mission's catalog shows them (spec §4.1 "Catalog", P893),
   * one entry per resource type a held label is of. Absent: not said.
   */
  readonly catalog_labels?: readonly CatalogLabelsOfType[];
  /** The account's resources are sorted into labels by its rules, and the mission's
   *  holdings are the labels it picks: a slice naming no resource goes to the label
   *  root alone, refused when the mission does not pick it. Absent: false. */
  readonly sorted_by_labels?: boolean;
};

/** One resource a mission may touch, hydrated from its selection (spec §0
 *  "Resource", §3.1 "Resource selection"). The shared `AccountResource`
 *  as-is, so `ctx.resources` feeds `resourceEnvResolver` and the plugin's
 *  `classify` without an adapter. */
export type MissionResource = AccountResource;

/**
 * What a mission holds on one of its accounts, one label or list at a time (risk model
 * §4.7): the resources it reaches now and, through the lines of `MissionContext.policy`
 * that name it, its policy. A resource may be reached by several holdings (named in one,
 * carrying the label of another): a call reaching it is judged against each.
 */
/**
 * The labels a mission holds of one resource type of an account, and the rules of that type in the
 * account's order as far as the last rule into one of them: a rule into another label or into
 * Unsorted shows only its rank. Nothing else of a label the mission does not hold is ever said.
 */
export interface CatalogLabelsOfType {
  readonly type: string;
  /** The held labels of the type, by name, in the account's order of its labels. */
  readonly labels: readonly string[];
  readonly rules: readonly CatalogRule[];
}

/** A rule of the type at its rank (from 1): held, with its label and conditions, or a marker. */
export type CatalogRule =
  | {
      readonly rank: number;
      readonly label: string;
      readonly operator: 'and' | 'or';
      readonly when: readonly {
        readonly field: string;
        readonly glob: string;
        readonly negated: boolean;
      }[];
    }
  | { readonly rank: number; readonly outside_mission: true };

export interface MissionHolding {
  readonly id: string;
  readonly account_id: string;
  /** Its place among the holdings of its account, from 1. */
  readonly position: number;
  /** The ids of the mission resources (`MissionContext.resources`) it reaches now. */
  readonly resource_ids: readonly string[];
  /** The label it holds now and later; `null`: named items only. */
  readonly label: {
    readonly name: string;
    /** Read on the call's path (`env[prod]`), not on the items. */
    readonly on_path: boolean;
    /**
     * A user label given by pattern: an item the account does not know yet (a branch made
     * since the last discovery) named on a call's path is reached when it matches.
     * Absent: none.
     */
    readonly pattern?: { readonly glob: string; readonly on: 'identifier' | 'name' };
    /**
     * Present when the holding holds the account's unlabelled items, now and later (risk
     * model §4.7): the patterns of the owner's user labels. An item not known yet is
     * reached when it matches none of them.
     */
    readonly unlabelled_except?: readonly {
      readonly glob: string;
      readonly on: 'identifier' | 'name';
    }[];
  } | null;
  /**
   * The built-in label root, the account itself: it decides a call, or the part of one, that
   * names no resource (a creation, a list across resources, a repository-wide GitHub tool).
   */
  readonly root?: boolean;
  /** The name of the label it holds, for the hints of the decision on parts. Absent: none. */
  readonly name?: string;
  /**
   * SDK 6: whether the account's rules put in this label a part's resource the account does
   * not list yet, read on its type and the fields the call gives (risk model §3.1, §6).
   */
  readonly places_part?: (part: Part) => boolean;
}

/** What the pipeline needs of the mission row. `period` is the shared
 *  discriminated union: `{ kind: 'one-off' }` or a recurring period. */
export type MissionSummary = Pick<Mission, 'id' | 'name' | 'status' | 'creator_id' | 'period'>;

/** Handle on the mission log (spec §3.3). Created on the first call;
 *  a context loaded before that call carries `null`. */
export type MissionLogHandle = Pick<MissionLog, 'id' | 'started_at'>;

/**
 * The token that authenticated a call: its row, its public prefix, its name (spec §0 "Mission
 * token": a token is a name, a mission and an optional expiry; the name is unique among the
 * mission's working tokens and is what the audit, a human and an agent are shown).
 */
export interface AuthenticatedToken {
  readonly id: string;
  readonly prefix: string;
  readonly name: string;
}

/** What the audit entry and the mission log event of a call keep of its token. */
export function tokenAttributionOf(token: AuthenticatedToken): TokenAttribution {
  return { token_id: token.id, holder: token.name };
}

/**
 * Everything the pipeline knows about an authenticated mission token.
 * Loaded once per call (cached by the door), read-only afterwards.
 */
export interface MissionContext {
  readonly mission: MissionSummary;
  /** The token that authenticated the call, and its holder. Only the prefix
   *  is ever logged. */
  readonly token: AuthenticatedToken;
  readonly accounts: readonly MissionAccount[];
  /** Resource selection, all accounts together. Empty for an account
   *  means the mission may touch nothing on it. */
  readonly resources: readonly MissionResource[];
  /** The holdings of every account, by account then position. */
  readonly holdings: readonly MissionHolding[];
  /** The explicit policy, every line naming its holding (`holding_id`); the
   *  accepted risks of a set are the `risk_id`s of its lines. Nothing stores
   *  `accepted_risks` beside it. */
  readonly policy: MissionPolicy;
  readonly missionLog: MissionLogHandle | null;
}
