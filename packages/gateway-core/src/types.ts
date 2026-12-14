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
  Principal,
  MissionLog,
  TokenAttribution,
} from '@vaubaan/shared';

// ─────────────────────────────────────────────────────────────────────────────
// Re-exported shared vocabulary (one source of truth: `@vaubaan/shared`)
// ─────────────────────────────────────────────────────────────────────────────

export {
  REFUSAL_CODES,
  isRefusalCode,
  acceptedRisksOf,
  GATES,
  MISSION_TOKEN_KINDS,
  isMissionTokenKind,
} from '@vaubaan/shared';
export type {
  Budget,
  AccountResource,
  AccountStatus,
  Gate,
  MissionPolicy,
  MissionPolicyEntry,
  MissionStatus,
  MissionTokenKind,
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

/** A principal with what a refusal shows an agent so a human can be
 *  contacted: the user's email or the group's name. */
export type AccountOwner = Principal & { readonly display: string };

/** The slice of an account a mission context carries. Credentials are
 *  never part of the context: the upstream stage decrypts them in memory
 *  for the duration of one call (spec §2.4). */
/** Why an account no longer serves a mission that keeps serving through its others
 *  (ADR orphaned-missions-and-ownerless-connections, amendment 2026-10-21):
 *  `account-revoked` — revoked by an owner, for good; `access-withdrawn` — the
 *  creator holds nothing on it any more, and it serves again if the access returns. */
export const ACCOUNT_LOSSES = ['account-revoked', 'access-withdrawn'] as const;
export type AccountLoss = (typeof ACCOUNT_LOSSES)[number];

export type MissionAccount = Pick<Account, 'id' | 'service' | 'display_name' | 'status'> & {
  readonly owner: AccountOwner;
  /** Set when this account's part of the mission is lost: every call through it is
   *  refused `account-revoked`, and its tools leave `tools/list`. Absent: it serves. */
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
   *  `resource-not-in-mission` hint. Absent: false. */
  readonly holds_labels?: boolean;
  /** The mission now holds on the account what a rule of the account keeps apart (an
   *  item relabelled since it was saved): every call on it is refused with this
   *  sentence (spec §3.1 "Labels and named items"). Absent: no rule broken. */
  readonly rule_broken?: string;
  /** The account's resources are sorted into labels by its rules, and the mission's
   *  holdings are the labels it picks: a slice naming no resource goes to the label
   *  "account" alone, refused when the mission does not pick it. Absent: false. */
  readonly sorted_by_labels?: boolean;
  /** The ref of the account's one resource when its plugin declares it single and it holds
   *  exactly one, not the instance's own (`paths.singleResource`): a slice naming no
   *  resource goes to that resource's labels, never to "account". Absent: the general rule. */
  readonly single_resource?: string;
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
   * Set when the holding is a label the mission picks (batch 3 of the labels refactor, ADR
   * each-label-carries-its-rights-a-mission-picks-labels): whether the account's rules put
   * an item it does not know yet (a branch made since the last discovery) in this label.
   */
  readonly places?: (item: { readonly ref: string; readonly ident: string }) => boolean;
  /**
   * The built-in label "account": it decides a call, or the part of one, that names no
   * resource (a creation, a list across labels, a repository-wide GitHub tool).
   */
  readonly account_wide?: boolean;
  /**
   * The built-in label "open": it decides a call of a tool its plugin marks as touching no
   * data of the account (`noAccountDataTools`), or the part of one, that names no resource.
   * A mission picks it like any label, ticked by default; it grants what its rights grant,
   * nothing until an owner opens it.
   */
  readonly open?: boolean;
}

/** What the pipeline needs of the mission row. `period` is the shared
 *  discriminated union: `{ kind: 'one-off' }` or a recurring period. */
export type MissionSummary = Pick<
  Mission,
  'id' | 'name' | 'status' | 'creator_id' | 'expires_at' | 'period'
>;

/** Handle on the mission log (spec §3.3). Created on the first call;
 *  a context loaded before that call carries `null`. */
export type MissionLogHandle = Pick<MissionLog, 'id' | 'started_at'>;

/**
 * Who a mission token belongs to (spec §0 "Mission token": each token
 * identifies one mission and one holder). A `member` token was generated by a
 * member of the mission for themselves; a `named` token was created by the
 * creator for something that has no account. `display` is what a human or an
 * agent is shown (the member's email); the audit keeps the id.
 */
export type TokenHolder =
  | { readonly kind: 'member'; readonly user_id: string; readonly display: string }
  | { readonly kind: 'named'; readonly name: string };

/** The token that authenticated a call: its row, its public prefix, its holder. */
export interface AuthenticatedToken {
  readonly id: string;
  readonly prefix: string;
  readonly holder: TokenHolder;
}

/** What the audit entry and the mission log event of a call keep of its token. */
export function tokenAttributionOf(token: AuthenticatedToken): TokenAttribution {
  return {
    token_id: token.id,
    token_kind: token.holder.kind,
    holder: token.holder.kind === 'member' ? token.holder.user_id : token.holder.name,
  };
}

/** How a holder is named to a reader: the member's email, or the token's name. */
export function tokenHolderLabel(holder: TokenHolder): string {
  return holder.kind === 'member' ? holder.display : holder.name;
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
