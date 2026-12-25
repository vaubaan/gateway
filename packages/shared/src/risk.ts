/**
 * Risk-based authorization types.
 *
 * Spec : docs/spec/gateway-risk-model.md (slices, catalogs, 5-D vector,
 *        scope caps, §4.6 macro-actions) ; docs/spec/vaubaan-gateway.md §3.2 (budgets).
 * ADR  : docs/decisions/plugin-contract-and-credential-spec.md (SDK 5.x: removed with the
 *        5.x contract, lot 7, last step).
 *
 * A mission does not carry capabilities ; it carries a policy keyed by
 * *accepted risks* (`RiskId`), each with a budget and a gate. The plugin's
 * `classify(tool, args, resources)` returns the `Slice` values a call
 * touches ; the service's risk catalog (YAML, loaded at boot) maps slice
 * patterns to `RiskEntry` entries. The runtime intersects the executed
 * slices with the catalog, derives the touched `RiskId[]`, and authorizes
 * only if that set is a subset of the mission's accepted risks — the budget
 * and gate checks come after. There is no intermediate gate at this stage :
 * a risk is either accepted or not.
 *
 * This module is the **type-only** contract. Logic lives in
 * `@vaubaan/policy-engine` ; catalog loading in `@vaubaan/plugin-sdk`.
 */

import type { Budget } from './domain.ts';
import type { RefusalCode } from './refusal.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Slice — the path-based selector
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A slice = a path on the service's data-model + an action.
 *
 * Path segments can be :
 *   - `ident`  : an exact identifier (e.g. `main`, `feature/auth-bug`,
 *                `sbw-vaubaan/gateway`)
 *   - `list`   : a finite list of identifiers (e.g. `[main,develop]`)
 *   - `wild`   : `*` (one segment) or `**` (recursive zero-or-more)
 *
 * The first segment is always the service id (`github`, `vercel`, ...).
 *
 * Example serializations (wire form, used in catalog YAML and audit logs) :
 *   - `github.repo[sbw-vaubaan/gateway].branch[main].W`
 *   - `supabase.project[*].schema[public].table[*].row[*].R`
 *   - `vercel.project[gateway].env[prod].env-var[NEXT_PUBLIC_*].W`
 *
 * Grammar :
 *   slice    ::= service '.' segment ('.' segment)* '.' action
 *   service ::= ident
 *   segment  ::= ident | '[' inner ']'
 *   inner    ::= '*' | '**' | ident (',' ident)*
 *   ident    ::= [a-zA-Z0-9_./~-]+ (allows '/' for refs like 'owner/repo',
 *                                   '.' and '~' for file names and git refs)
 *   action   ::= 'R' | 'W'
 *
 * The asterisk in an `ident` segment (e.g. `[NEXT_PUBLIC_*]`) acts as a
 * glob over the same identifier characters. The bare `[*]` matches any single segment ;
 * `[**]` matches zero or more segments. No regex.
 */
export interface Slice {
  /** Service id (first path segment). Examples : 'github', 'vercel'. */
  readonly service: string;
  /** Path segments after the service. Each is a name, list, or wildcard.
   *  See {@link SliceSegment}. */
  readonly path: readonly SliceSegment[];
  /** Read or Write. Discriminates the action on the leaf of the path. */
  readonly action: SliceAction;
}

export type SliceAction = 'R' | 'W';

/** One segment of a slice path. */
export type SliceSegment =
  /** Exact entity name (e.g. `branch`, `file`) — appears unbracketed. */
  | { readonly kind: 'name'; readonly value: string }
  /** Bracketed identifier (e.g. `[main]`). Glob `*` accepted inside. */
  | { readonly kind: 'ident'; readonly value: string }
  /** Bracketed list of identifiers (e.g. `[main,develop]`). No globs in items. */
  | { readonly kind: 'list'; readonly values: readonly string[] }
  /** `[*]` — wildcard for a single segment. */
  | { readonly kind: 'wild-one' }
  /** `[**]` — recursive wildcard, zero or more segments. */
  | { readonly kind: 'wild-rec' };

// ─────────────────────────────────────────────────────────────────────────────
// Risk vector — five facts, attached to catalog entries (not to missions)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The five facts of a risk (spec gateway-risk-model §4.2), synthesized from
 * OWASP LLM06, NIST AI RMF Agentic Profile, MITRE ATLAS v5.1, Five Eyes
 * 2026-05, Anthropic RSP v3. The sixth axis, `persistence`, was retired on
 * 2026-11-13: it decided nothing.
 *
 * The vector is the catalog author's method for sorting a risk into a row
 * (`rowOf` in `@vaubaan/policy-engine`, a decision tree read in order);
 * the row pre-fills the gate a trust level writes. No sum, no score, and
 * no runtime decision is derived from it.
 */
/** Allowed values per axis — the one source for the type, YAML validation and UI pickers. */
export const RISK_VECTOR_AXES = {
  reversibility: ['reversible', 'costly', 'irreversible'],
  blast: ['single', 'env', 'account', 'bulk'],
  data: ['metadata', 'data', 'secret', 'pii'],
  cost: ['free', 'moderate', 'unbounded'],
  visibility: ['internal', 'team', 'public'],
} as const;

export type RiskVector = {
  readonly [K in keyof typeof RISK_VECTOR_AXES]: (typeof RISK_VECTOR_AXES)[K][number];
};

// ─────────────────────────────────────────────────────────────────────────────
// Risk identifier and catalog entry
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Stable, version-controlled identifier for a risk.
 *
 * Format (cf. ADR `pivot-to-risk-based-model` §D2, parser in `risk-id.ts`) :
 *   - Env-scoped     : `<service>[<env>].<name>`
 *     ex: `stripe[live].refund-create`, `vercel[prod].env-var-write`
 *   - Account-scoped : `<service>.<name>`
 *     ex: `github.mint-install-token`, `vercel.deploy`
 */
export type RiskId = string;

/**
 * One entry in a service's risk catalog (declared in
 * `plugins/<service>/src/risk-catalog.yaml`, loaded at boot).
 *
 * Each entry represents a named business intent ("write env vars on prod",
 * "merge to a protected branch", ...). The `matches` pattern is a slice
 * pattern (same grammar as Slice but allowed to contain `*`/`**` more
 * liberally). When a runtime slice is `intersect`-compatible with the
 * pattern, the entry is added to `risks_touched`.
 *
 * `acceptable_in_envs` (optional) is a *catalog-level* restriction : a risk
 * declared `acceptable_in_envs: ['staging']` cannot be accepted for a
 * resource labelled `prod`. It is the only structural guardrail — the
 * mission creator cannot override it at issuance.
 */
export interface RiskEntry {
  /** Stable, version-controlled identifier. See {@link RiskId}. */
  readonly id: RiskId;
  /** Short human-readable label (UI). */
  readonly label: string;
  /** ≤ 2 sentences explaining why this is a risk. Goes in tooltips and
   *  audit displays. */
  readonly reason: string;
  /** Slice pattern(s) — single string or array of disjoint patterns
   *  (a risk can have multiple patterns when no single pattern can
   *  capture its surface). All patterns are parsed at catalog load. */
  readonly matches: string | readonly string[];
  /** The five facts of the risk. They give it its row — what the interface
   *  orders by and the gate a trust level pre-fills — and its reason
   *  (ADR macro-actions-and-trust-levels-prefill-the-policy) ; the runtime
   *  derives no decision from it.
   *  When `vector_overrides` is present this is the default (non-prod)
   *  profile ; per-env overrides replace individual axes. */
  readonly vector: RiskVector;
  /** Per-env vector overrides. Keys are env labels (e.g. `'prod'`),
   *  values contain only the axes that differ from `vector`. Resolved
   *  via `resolveVector(entry, env)` in `@vaubaan/policy-engine`. */
  readonly vector_overrides?: Readonly<Record<string, Partial<RiskVector>>>;
  /** When present, restricts which environment labels can ever accept
   *  this risk. E.g. ['preview', 'staging'] = never acceptable on a
   *  resource labelled 'prod'. Enforced at issuance. */
  readonly acceptable_in_envs?: readonly string[];
  /**
   * The level of the plugin's `paths` whose labels qualify this risk, read on the call's
   * path (`gmail.mailbox.correspondent[partners]…`): a level the plugin declares
   * `qualifies` (Gmail's correspondents, risk model §4.4). The risk is accepted per label
   * of that level of the account, and for what no label is given to (`NOT_LABELLED`):
   * `gmail[partners].send-to`, `gmail[unlabelled].send-to`. Never with
   * `acceptable_in_envs`. Since SDK 3.3.0.
   */
  readonly qualified_by?: string;
  /** Soft default caps (ScopeCaps) the catalog suggests ; a mission may
   *  only tighten them. Optional — absent ≡ no cap suggested.
   *  Cf. ADR scope-caps-amplification-axis §D1. */
  readonly caps?: ScopeCaps;
  /** Hard infra ceilings — never overrideable by a share or a mission.
   *  Optional — absent ≡ no hard ceiling. Cf. ADR scope-caps §D2. */
  readonly infra_limits?: InfraLimits;
  /** Marks the catalog's catch-all entry (`<service>.uncategorized-write`).
   *  The fallback is touched only when no other entry of the catalog matches
   *  the slice (ADR fallback-risk-only-when-uncategorized). Exactly one per
   *  catalog ; when the flag is absent the engine detects the fallback by
   *  its catch-all pattern (`<service>.**.W`) or its `uncategorized-` id. */
  readonly fallback?: boolean;
  /**
   * On the fallback only, required there: the levels of the plugin's tree whose labels offer
   * it as "Anything else" — `root` (`ROOT_LEVEL`) and/or grant levels. Since SDK 5.0.0 (ADR
   * a-plugin-declares-its-resource-tree-from-root).
   */
  readonly levels?: readonly string[];
  /**
   * The risk this one was split from: at start, every label at this risk's level holding a
   * right on that risk and none on this one gets the same right here, so a split never
   * narrows a live store. A risk of the same catalog at another level. Since SDK 5.0.0.
   */
  readonly carries_rights_of?: RiskId;
  /** When true, the entry is kept for backward compatibility but should not
   *  be offered in new missions. UI displays a "deprecated" badge. */
  readonly deprecated?: boolean;
  /** When `deprecated`, the replacement risk id (informational). */
  readonly replaced_by?: RiskId;
  /** Every trust level writes it asked, at the Careful budget (an SDK 6 action's `alwaysAsks`). */
  readonly always_asks?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// Scope caps — ADR scope-caps-amplification-axis (accepted 2026-06-17)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Soft scope caps — defaults the catalog suggests, which a share or a
 * mission may only tighten. They express a posture ; they are NOT physical
 * limits (`InfraLimits` are). All fields optional ; absent ≡ no cap on that
 * axis at the level carrying the value.
 */
export interface ScopeCaps {
  /** Temporal window in days : the agent can only reach items created /
   *  modified within the last N days. The plugin injects the constraint
   *  upstream when the service supports it (`q: newer_than:Nd`,
   *  `?since=...`), otherwise the call is refused. */
  readonly temporal_window_days?: number;
  /** Items per call ceiling — the agent cannot demand / touch more than N
   *  items in a single tool call. The plugin caps the relevant upstream
   *  arg (`pageSize`, `?per_page=`, `LIMIT N`). */
  readonly items_per_call_max?: number;
  /** Bytes per call ceiling — for payload-variable tools (attachments,
   *  runtime logs, storage objects). Optional — not all tools carry a
   *  meaningful byte size. */
  readonly bytes_per_call_max?: number;
  /** Stateful : calls per rolling minute on the scope holding the cap.
   *  Counted by the gateway behind a rate-limit interface. */
  readonly calls_per_minute_max?: number;
}

/**
 * Hard infra ceilings — imposed by the plugin maintainer for technical or
 * operational reasons (memory budget, upstream service hard caps).
 * **Never overrideable** at any level (share, mission). Same shape as
 * `ScopeCaps` ; the distinction is in *who can modify* them.
 *
 * `calls_per_minute_max` is the plugin's rate ceiling (risk model §4bis): the gateway
 * applies it to every call of the action on an account, whatever the mission, before
 * the five refusals; a call over it is `rate-limited` and counts nothing.
 */
export interface InfraLimits {
  readonly temporal_window_days?: number;
  readonly items_per_call_max?: number;
  readonly bytes_per_call_max?: number;
  readonly calls_per_minute_max?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Macro-actions — how a catalog groups its risks for the creator (spec risk model §4.6)
// ─────────────────────────────────────────────────────────────────────────────

/** One entry of a macro-action : a catalog risk with its base budget, never a gate. */
export interface MacroActionEntry extends Budget {
  /** Unqualified id of a non-fallback entry of the same catalog. */
  readonly risk_id: RiskId;
}

/**
 * What a mission creator ticks on an account, in the connector's own words
 * (ADR macro-actions-and-trust-levels-prefill-the-policy). Every entry but the
 * fallback belongs to exactly one macro-action ; a trust level turns its
 * entries into explicit policy lines. Never a grant by itself.
 */
export interface MacroAction {
  /** Slug, unique within the catalog (`search`, `ship`). */
  readonly id: string;
  readonly label: string;
  /** One line shown under the label. */
  readonly description: string;
  /**
   * Two to four sentences in the connector's words, at most 600 characters:
   * what an agent does under this verb and why its permissions are cut the
   * way they are (spec gateway-risk-model §4.6). Shown on the plugin's public
   * page, never read by the runtime.
   */
  readonly narrative?: string;
  /**
   * What the macro-action is called for one label of the level its `qualified_by`
   * entries are qualified by, `{label}` standing for the label (`Draft to {label}`):
   * required when it holds such an entry. The gateway offers it once per label of the
   * account and once for what no label is given to. Since SDK 3.3.0.
   */
  readonly per_label?: string;
  /**
   * Set by the gateway on the macro-action it offers for one label (`withQualifierLabels`
   * of the policy engine), never by a catalog: its qualified entries stand for that label
   * only.
   */
  readonly qualifier?: string;
  /**
   * The level of the plugin's resource tree this group acts at: `root` (`ROOT_LEVEL`, the
   * account itself) or one of the plugin's grant levels. A label's card offers the groups of
   * its level only. Since SDK 5.0.0 (ADR a-plugin-declares-its-resource-tree-from-root).
   */
  readonly level: string;
  /**
   * Set by the gateway on "Anything else" only, never by a catalog: every level its fallback
   * declares (`RiskEntry.levels`), `level` being the first.
   */
  readonly levels?: readonly string[];
  readonly entries: readonly MacroActionEntry[];
}

/** The top of every plugin's resource tree: the account itself, the built-in label. */
export const ROOT_LEVEL = 'root';

// ─────────────────────────────────────────────────────────────────────────────
// Catalog
// ─────────────────────────────────────────────────────────────────────────────

/** A service's full risk catalog. */
export interface RiskCatalog {
  readonly service: string;
  readonly risks: readonly RiskEntry[];
  /** Required by the SDK loader and `definePlugin` (ADR macro-actions-and-trust-levels-prefill-the-policy). */
  readonly macro_actions?: readonly MacroAction[];
  /** Monotonic integer bumped on every reviewed change of the YAML. */
  readonly catalog_version?: number;
  /** ISO date of the last reviewed change. */
  readonly catalog_date?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Per-call evaluation result
// ─────────────────────────────────────────────────────────────────────────────

/** Output of the risk step of the runtime decision at `tools/call`. */
export type RiskDecision =
  | { readonly outcome: 'allowed'; readonly risks_touched: readonly RiskId[] }
  | {
      readonly outcome: 'denied';
      /** The structured refusal code the gateway returns for this denial.
       *  The risk step only ever emits `action-not-granted` ; the field
       *  exists so the audit entry and the refusal body never guess. */
      readonly code: Extract<RefusalCode, 'action-not-granted'>;
      /** Risks the call touched but the mission did not accept. */
      readonly missing_risks: readonly RiskId[];
      /** Risks the call touched and the mission *did* accept (informational). */
      readonly covered_risks: readonly RiskId[];
      /** The exact slice(s) the plugin emitted for this call. */
      readonly executed_slices: readonly Slice[];
      /** Actionable hint for the caller (ask the creator to re-issue, restrict the operation). */
      readonly hint: string;
    };
