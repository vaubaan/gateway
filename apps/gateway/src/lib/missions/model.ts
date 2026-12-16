/**
 * Vocabulary of mission issuance (ADR each-label-carries-its-rights-a-mission-picks-labels):
 * the draft a creator, or an agent through its `vaubaan` account, submits — a name, an
 * optional end, and the accounts with the labels picked on each —, the issuance context it is
 * checked against, and the preview that says what passes. A mission sets nothing about risk:
 * the rights, gates and quotas are the labels'.
 *
 * Wire shapes are snake_case like the shared domain, because the same draft and preview go
 * out as they are through the `vaubaan` plugin. Types only: safe to import from a client
 * component.
 */
import type { ServiceWord } from '@vaubaan/plugin-sdk';
import type { Reason, RiskKind, Row } from '@vaubaan/policy-engine';
import type { Gate, RiskId, RiskVector } from '@vaubaan/shared';

// ─────────────────────────────────────────────────────────────────────────────
// Draft
// ─────────────────────────────────────────────────────────────────────────────

/**
 * One account of a draft and the labels picked on it, by name (the built-in label root is
 * `*root`). The account is named by id, or by `service` when the creator holds exactly one usable
 * account of that service (an agent's proposal). No `labels`: every label of the account.
 */
export interface DraftAccount {
  readonly account_id?: string;
  readonly service?: string;
  readonly labels?: readonly string[];
}

export interface MissionDraft {
  readonly name: string;
  readonly accounts: readonly DraftAccount[];
  /** ISO-8601 instant, or `null` for a mission that never expires. */
  readonly expires_at: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Issuance context — what the creator may build a mission from
// ─────────────────────────────────────────────────────────────────────────────

// The four rows and the reasons are the policy engine's (one tree for the gateway and the site).
export type { Reason, Row } from '@vaubaan/policy-engine';

/** One explicit `RiskId` of a service's catalog, with what the interface shows. */
export interface CatalogRisk {
  readonly risk_id: RiskId;
  /** The catalog entry's id (`vercel.deploy` for `vercel[preview].deploy`). */
  readonly base_id: RiskId;
  readonly env: string | null;
  readonly label: string;
  readonly reason: string;
  /** The five facts, resolved for `env` (risk model §4.2): what the row is read from. */
  readonly vector: RiskVector;
  readonly kind: RiskKind;
  /** The row of the decision tree (risk model §4.6): orders, and pre-fills a trust level's gate. */
  readonly row: Row;
  /** The branch of the tree that decided the row; `null` in row 1. */
  readonly row_reason: Reason | null;
  /** The catalog's catch-all (`<service>.uncategorized-write`); only in "Anything else". */
  readonly fallback: boolean;
  readonly deprecated: boolean;
  /** Hard ceiling from the catalog's `infra_limits.calls_per_minute_max`, if any. */
  readonly rate_ceiling_per_minute: number | null;
  /**
   * The level whose owner's label `env` is (Gmail's `correspondent`): the call names it,
   * and any resource reaches it. Absent: `env` is a service label, or none.
   */
  readonly qualified_by?: string;
}

export interface IssuanceResource {
  readonly id: string;
  readonly ref: string;
  readonly display_name: string;
  /** The service label the discovery gave it (Supabase `preview`, Stripe `test`), or `null`. */
  readonly env: string | null;
  /** Every label it carries now, by name. */
  readonly labels: readonly string[];
  /** Hidden by the account's owner: a listing preference, still reached. */
  readonly hidden: boolean;
  /** No longer returned by discovery: never reached. */
  readonly stale: boolean;
  /** One of this instance's own resources (`InstanceConfig.selfResources`): never reached. */
  readonly self: boolean;
}

/** One right of a label: what a mission holding it may do with one risk. */
export interface LabelRight {
  readonly risk_id: RiskId;
  readonly gate: Gate;
  readonly quota: number;
  readonly period_seconds: number;
  readonly rate_limit: { readonly max: number; readonly window_seconds: number };
}

/**
 * One macro-action of a label's rights, as issuance reads it (spec §4.2: "its rights in one
 * line per macro-action, the trust level the owners gave it, the actions that ask first").
 */
export interface LabelActionLine {
  readonly id: string;
  readonly label: string;
  /** The macro-action's one line, shown under its name. */
  readonly description: string;
  /**
   * The trust level whose lines the label's lines of this action are, exactly (risk, gate,
   * quota, period, rate); `null` when an owner changed them by hand and they match none.
   */
  readonly trust_level: 'careful' | 'trusting' | 'autonomous' | null;
  /** The action's permissions that ask first, catalog order. */
  readonly asks_first: readonly RiskId[];
  /** Every permission the label grants in this action, catalog order. */
  readonly risk_ids: readonly RiskId[];
}

/** A label of an account, as a mission picks it. */
export interface IssuanceLabel {
  readonly id: string;
  /** Its stored name (`*root` for the built-in one). */
  readonly name: string;
  /** How a person reads it (the plugin's root word for `*root`: "account", "team"). */
  readonly word: string;
  readonly builtin: 'root' | null;
  /** Its level decides no permission of the plugin (Stripe's root): there is nothing to allow. Absent: false. */
  readonly offers_nothing?: boolean;
  /** The account's resources the rules put in it now. */
  readonly resources: readonly IssuanceResource[];
  readonly rights: readonly LabelRight[];
  /** Its rights per macro-action, catalog order; empty when it grants nothing. */
  readonly actions: readonly LabelActionLine[];
}

/** An account the creator holds authority on, with everything issuance needs. */
export interface IssuanceAccount {
  readonly id: string;
  readonly service: string;
  readonly service_label: string;
  /** What one resource of this service is called (`resourceNounOf`): "board" / "boards". */
  readonly resource_noun: ServiceWord;
  readonly display_name: string;
  readonly status: string;
  /** True when the plugin reads a service label on the call's path (Vercel's `env[prod]`). */
  readonly label_on_call: boolean;
  /** Why the creator may issue on it: `owner` (theirs, or their group's) or `share`. */
  readonly basis: 'owner' | 'share';
  /** The labels of the account a mission may pick, in the account's order, root included. */
  readonly labels: readonly IssuanceLabel[];
  /** The resources of the account, whatever their label. */
  readonly resources: readonly IssuanceResource[];
  /** The whole catalog as explicit ids, catalog order: what words the labels' rights. */
  readonly risks: readonly CatalogRisk[];
}

/**
 * Who prepared a mission for its creator (spec §2.4, §7.10 "marked as prepared by an
 * agent"): the mission whose agent issued it through its Vaubaan account, or — history — the
 * app that issued it by delegation before the management door was retired. `null`
 * everywhere a person issued the mission in the interface.
 */
export interface MissionIssuer {
  /** The issuing mission; `null` for a mission an app issued by delegation. */
  readonly mission_id: string | null;
  /** Its name as it reads now; `null` with no issuing mission. */
  readonly mission_name: string | null;
  /** History: the name the app gave itself (a claim, not verified); `null` otherwise. */
  readonly client_name: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Preview
// ─────────────────────────────────────────────────────────────────────────────

export const PREVIEW_ISSUE_CODES = [
  'name-missing',
  'no-account',
  'account-unknown',
  'account-ambiguous',
  'account-unavailable',
  'duplicate-account',
  /** A label the account does not have. */
  'unknown-label',
  /** An account with no label picked: the mission could do nothing there. */
  'no-label-picked',
  /** Every account of the mission reaches nothing (their labels all have nothing to allow). */
  'reaches-nothing',
  'invalid-expiry',
  /** The store refused what the judgement passed, in its own words (`store-refusals.ts`). */
  'store-refused',
] as const;
export type PreviewIssueCode = (typeof PREVIEW_ISSUE_CODES)[number];

/** One reason the draft cannot be issued as written. */
export interface PreviewIssue {
  readonly code: PreviewIssueCode;
  readonly message: string;
  /** Index of the draft account the issue is about, when it is about one. */
  readonly account_index?: number;
  readonly account_id?: string;
  /** The label names the issue is about. */
  readonly labels?: readonly string[];
}

export const PREVIEW_NOTICE_CODES = [
  /** A picked label grants nothing yet: its owners have opened no right on it. */
  'label-grants-nothing',
  /** A picked label holds no resource now (the built-in "account" aside). */
  'label-holds-nothing',
  /** Every label of an account has nothing to allow (Stripe's root alone): it reaches nothing. */
  'account-allows-nothing',
] as const;
export type PreviewNoticeCode = (typeof PREVIEW_NOTICE_CODES)[number];

/** Something the creator should know about a draft that passes. A notice never blocks. */
export interface PreviewNotice {
  readonly code: PreviewNoticeCode;
  readonly message: string;
  readonly account_index?: number;
  readonly account_id?: string;
  readonly labels: readonly string[];
}

/** What the draft yields on one account. */
export interface AccountPreview {
  readonly account_id: string;
  readonly service: string;
  readonly display_name: string;
  /** The labels picked, in the account's order, with their resources and rights now. */
  readonly labels: readonly IssuanceLabel[];
  /** What the mission reaches now on the account: the resources of its labels. */
  readonly reached: readonly IssuanceResource[];
}

/** The three lines of spec §4.2: what the mission can do, cannot do, in what quantity. */
export interface MissionSummaryLines {
  readonly can: string;
  readonly cannot: string;
  readonly quantities: string;
}

/** The draft with every alias resolved: the store's input. */
export interface ResolvedDraftAccount {
  readonly account_id: string;
  readonly label_ids: readonly string[];
}

export interface MissionPreview {
  /** True when issuing would accept this draft unchanged. */
  readonly ok: boolean;
  readonly issues: readonly PreviewIssue[];
  /** What the creator should know although the draft passes; never blocks. */
  readonly notices: readonly PreviewNotice[];
  readonly name: string;
  readonly accounts: readonly AccountPreview[];
  readonly expires_at: string | null;
  readonly summary: MissionSummaryLines;
  /** The passing part of the draft, aliases resolved. */
  readonly resolved: readonly ResolvedDraftAccount[];
}
