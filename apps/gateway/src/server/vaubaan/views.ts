/**
 * What the `vaubaan` plugin's tools answer: snake_case projections of the mission service's
 * answers, written for an agent that composes a mission from them (spec §4.1 bis "Read",
 * "Preview"). Pure: values in, values out.
 *
 * A mission picks accounts and labels (ADR each-label-carries-its-rights-a-mission-picks-labels):
 * an account is shown with its labels, what the rules put in each and each label's rights,
 * which its owners set; the catalog says what each right means. Nothing here is a right an
 * agent may write.
 *
 * A mission's state is the mission service's: `orphaned` is derived there from the creator's
 * current authority at every read (spec §2.3), with the reason in `MissionOverview.orphan`.
 * Nothing here reads a stored status, and no mission rule is restated: whether an orphaned
 * mission can serve again is `explainOrphan`, the function the interface uses.
 */
import { policyLineKey, type Budget, type Gate, type RiskId } from '@vaubaan/shared';

import {
  TRUST_LEVEL_BUDGET_FACTOR,
  TRUST_LEVEL_GATES,
  explainOrphan,
  macroActionOfRisk,
  TRUST_LEVELS,
  type IssuanceAccount,
  type IssuanceLabel,
  type LabelActionLine,
  type IssuanceResource,
  type MissionDetail,
  type MissionIssuer,
  type MissionOverview,
  type MissionPreview,
  type Reason,
  type Row,
  type TrustLevel,
} from '../missions';
import type { ServiceCatalog } from './ports';

// ─────────────────────────────────────────────────────────────────────────────
// Accounts
// ─────────────────────────────────────────────────────────────────────────────

export interface ResourceView {
  readonly ref: string;
  readonly display_name: string;
  /** The service label the discovery gave it (Stripe `live`, Supabase `preview`); `null` when none. */
  readonly service_label: string | null;
}

/** One right of a label, as its owners set it. */
export interface LabelRightView {
  readonly risk_id: RiskId;
  /** `auto` runs freely; `approval` asks a validator before each call. */
  readonly gate: Gate;
  /** Actions per period. */
  readonly quota: number;
  /** Length of the period the quota restarts after, counted from the mission's start. */
  readonly period_seconds: number;
  readonly rate_limit: { readonly max: number; readonly window_seconds: number };
}

/** One label of an account: what a mission picking it reaches, and may do there. */
export interface LabelView {
  /** The name a draft picks it by; `*account` for the built-in label of the account as a whole. */
  readonly name: string;
  /** How a person reads it ("account" for the built-in one). */
  readonly word: string;
  readonly builtin: boolean;
  /** What the account's rules put in it now. */
  readonly resources: readonly ResourceView[];
  /** Empty: the label grants nothing yet, whatever a mission picks. */
  readonly rights: readonly LabelRightView[];
  /**
   * The same rights per macro-action, as the mission form reads them: the trust level its
   * owners gave each (`careful`, `trusting`, `autonomous`), or `null` when set by hand, and
   * the permissions that ask first.
   */
  readonly actions: readonly LabelActionView[];
}

export interface LabelActionView {
  readonly id: string;
  readonly label: string;
  readonly trust_level: 'careful' | 'trusting' | 'autonomous' | null;
  readonly asks_first: readonly string[];
}

export interface AccountView {
  readonly account_id: string;
  readonly service: string;
  readonly service_label: string;
  readonly display_name: string;
  /** `active`, or `expired`: missions on it fail until an owner reconnects it. */
  readonly status: string;
  /** `owner`: the user's own account or their group's. `share`: an account shared with them. */
  readonly basis: 'owner' | 'share';
  /** The service label is read on each call (Vercel's environments), not off the resources. */
  readonly label_read_on_call: boolean;
  /** The labels a mission may pick, in the account's order. */
  readonly labels: readonly LabelView[];
  /** Resources no rule places: no mission reaches them until an owner adds a rule. */
  readonly in_no_label: readonly ResourceView[];
}

function resourceView(r: IssuanceResource): ResourceView {
  return { ref: r.ref, display_name: r.display_name, service_label: r.env };
}

function actionView(action: LabelActionLine): LabelActionView {
  return {
    id: action.id,
    label: action.label,
    trust_level: action.trust_level,
    asks_first: [...action.asks_first],
  };
}

function labelView(label: IssuanceLabel): LabelView {
  return {
    name: label.name,
    word: label.word,
    builtin: label.builtin !== null,
    resources: label.resources.map(resourceView),
    rights: label.rights.map((right) => ({
      risk_id: right.risk_id,
      gate: right.gate,
      quota: right.quota,
      period_seconds: right.period_seconds,
      rate_limit: right.rate_limit,
    })),
    actions: label.actions.map(actionView),
  };
}

export function accountView(account: IssuanceAccount): AccountView {
  const placed = new Set(account.labels.flatMap((l) => l.resources.map((r) => r.id)));
  return {
    account_id: account.id,
    service: account.service,
    service_label: account.service_label,
    display_name: account.display_name,
    status: account.status,
    basis: account.basis,
    label_read_on_call: account.label_on_call,
    labels: account.labels.map(labelView),
    in_no_label: account.resources
      .filter((r) => !r.stale && !r.self && !placed.has(r.id))
      .map(resourceView),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Catalog
// ─────────────────────────────────────────────────────────────────────────────

export interface CatalogRiskView {
  readonly risk_id: RiskId;
  /** The label the id is qualified with (`prod`, `partners`); `null` for an unqualified risk. */
  readonly qualifier: string | null;
  readonly label: string;
  readonly reason: string;
  /** 1 harmless to 4 cannot be repaired, read from the vector by the decision tree (risk model §4.6). */
  readonly row: Row;
  /** The branch of the tree that put the risk in its row (`irreversible`, `secret-data`…); `null` in row 1. */
  readonly row_reason: Reason | null;
  /** The macro-action the risk belongs to; `anything-else` for the fallback, `null` when deprecated. */
  readonly macro_action: string | null;
  /** The catalog's catch-all for writes it does not name; only in "Anything else". */
  readonly fallback: boolean;
  readonly deprecated: boolean;
  /** Hard ceiling of the rate limit, per minute, when the catalog sets one. */
  readonly rate_ceiling_per_minute: number | null;
  /** Present when an account was named: the labels of that account whose rights grant it. */
  readonly granted_on?: readonly string[];
}

export interface CatalogView {
  readonly service: string;
  readonly service_label: string;
  /** The service label is read on each call (Vercel's environments), not off the resources. */
  readonly label_read_on_call: boolean;
  /** The account the `granted_on` lists are about; `null` when none was named. */
  readonly account_id: string | null;
  readonly risks: readonly CatalogRiskView[];
  /** The macro-actions, each risk with its base budget: how the owners' presets group the risks. */
  readonly macro_actions: readonly CatalogMacroActionView[];
  /** Per trust level: the gate of each row (`null`: left out) and the factor on the base budget. */
  readonly trust_levels: Readonly<Record<TrustLevel, TrustLevelRuleView>>;
}

export interface CatalogMacroActionView {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly entries: readonly ({ readonly risk_id: RiskId } & Budget)[];
}

export interface TrustLevelRuleView {
  readonly gates: Readonly<Record<`${Row}`, Gate | null>>;
  readonly budget_factor: number;
}

function trustLevelRules(): Record<TrustLevel, TrustLevelRuleView> {
  const rule = (trustLevel: TrustLevel): TrustLevelRuleView => ({
    gates: {
      '1': TRUST_LEVEL_GATES[trustLevel][1],
      '2': TRUST_LEVEL_GATES[trustLevel][2],
      '3': TRUST_LEVEL_GATES[trustLevel][3],
      '4': TRUST_LEVEL_GATES[trustLevel][4],
    },
    budget_factor: TRUST_LEVEL_BUDGET_FACTOR[trustLevel],
  });
  return Object.fromEntries(
    TRUST_LEVELS.map((trustLevel) => [trustLevel, rule(trustLevel)]),
  ) as Record<TrustLevel, TrustLevelRuleView>;
}

export function catalogView(catalog: ServiceCatalog, account: IssuanceAccount | null): CatalogView {
  const grantedOn = (riskId: RiskId): string[] =>
    (account?.labels ?? [])
      .filter((l) => l.rights.some((right) => right.risk_id === riskId))
      .map((l) => l.name);
  return {
    service: catalog.service,
    service_label: catalog.service_label,
    label_read_on_call: catalog.label_on_call,
    account_id: account?.id ?? null,
    risks: catalog.risks.map((risk) => ({
      risk_id: risk.risk_id,
      qualifier: risk.env,
      label: risk.label,
      reason: risk.reason,
      row: risk.row,
      row_reason: risk.row_reason,
      macro_action: macroActionOfRisk(catalog, risk)?.id ?? null,
      fallback: risk.fallback,
      deprecated: risk.deprecated,
      rate_ceiling_per_minute: risk.rate_ceiling_per_minute,
      ...(account ? { granted_on: grantedOn(risk.risk_id) } : {}),
    })),
    macro_actions: catalog.macro_actions.map((action) => ({
      id: action.id,
      label: action.label,
      description: action.description,
      entries: action.entries.map((entry) => ({
        risk_id: entry.risk_id,
        quota: entry.quota,
        rate_limit: entry.rate_limit,
      })),
    })),
    trust_levels: trustLevelRules(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Missions
// ─────────────────────────────────────────────────────────────────────────────

export type MissionStateName = MissionOverview['state']['kind'];

/** Why a mission is orphaned right now, and whether the authority can come back. */
export interface OrphanView {
  /** `creator-removed`, `account-missing`, `account-revoked` or `authority-lost`. */
  readonly cause: NonNullable<MissionOverview['orphan']>['cause'];
  /** The account the cause was met on; `null` when the user themselves is gone. */
  readonly account_id: string | null;
  /** The accepted risks the user's current authority no longer covers. */
  readonly uncovered: readonly RiskId[];
  /**
   * True when the mission serves calls again as soon as the authority returns
   * (the share is made again, the user is back in the owner group), with its
   * mission log and counters intact. A revoked or deleted account never comes back.
   */
  readonly can_come_back: boolean;
}

function orphanView(orphan: NonNullable<MissionOverview['orphan']>): OrphanView {
  return {
    cause: orphan.cause,
    account_id: orphan.account_id,
    uncovered: orphan.uncovered,
    // The mission module's answer (`explainOrphan`), not a second list of causes.
    can_come_back: explainOrphan(orphan, []).reversible,
  };
}

export interface LostAccountView {
  readonly account_id: string;
  readonly cause: MissionOverview['lost'][number]['cause'];
  readonly final: boolean;
}

/** One right of a label the mission picks, with what is left of it. */
export interface MissionPolicyView extends LabelRightView {
  /** The label it belongs to, by id (`accounts[].label_ids`). */
  readonly label_id: string;
  /** Actions left this period; `null` when the mission serves no call. */
  readonly remaining: number | null;
  /** When its quota restarts; `null` when the mission serves no call. */
  readonly resets_at: string | null;
}

export interface IssuedViaView {
  /** The mission whose agent issued it through its Vaubaan account; `null` for an app's. */
  readonly mission_id: string | null;
  /** That mission's name, as it reads now; `null` with no issuing mission. */
  readonly mission_name: string | null;
  /**
   * History: the app that issued it by delegation before the management door was
   * retired, by the name it gave itself; `null` otherwise.
   */
  readonly client_name: string | null;
  /** True when the mission making this very call issued it: the only missions `rotate_mission_token` accepts. */
  readonly this_mission: boolean;
}

/** Who is reading: the mission whose key made the call. */
export interface MissionViewer {
  readonly missionId: string;
}

export interface MissionView {
  readonly mission_id: string;
  readonly name: string;
  /**
   * What the user is to this mission: `creator` — they issued it, they alone change it —
   * or `member` — its creator shared it with them: they read it and use it as it is, with
   * their own token.
   */
  readonly role: 'creator' | 'member';
  /** Email of the mission's creator; `null` when unknown. The user's own for `creator`. */
  readonly creator_email: string | null;
  readonly state: MissionStateName;
  /** Set while the mission is orphaned: every call is refused until the authority returns. */
  readonly orphan: OrphanView | null;
  /**
   * The accounts that no longer serve this mission, while it may serve through its
   * others: `cause` `account-revoked` (removed by its owner) or `account-missing`
   * never come back (`final: true`); `access-withdrawn` (the user's access to it was
   * withdrawn) serves again if the access returns. Calls through them are refused
   * `account-revoked`. Empty when every account serves.
   */
  readonly lost_accounts: readonly LostAccountView[];
  readonly created_at: string;
  readonly expires_at: string | null;
  /** `null` when the user issued it themselves in the interface. */
  readonly issued_via: IssuedViaView | null;
  /**
   * Masked prefix of the user's own active token of this mission; `null` when they have
   * none (a member who has not generated theirs). The secret is never shown again.
   */
  readonly token_prefix: string | null;
  /** Each account with the labels the mission picks there, by id. */
  readonly accounts: readonly {
    readonly account_id: string;
    readonly label_ids: readonly string[];
  }[];
  /** Every right of every label picked: what the mission may do, and how much is left. */
  readonly policy: readonly MissionPolicyView[];
  /** Risks whose quota is spent on a label: calls on them there are refused with a claim URL. */
  readonly exhausted: readonly RiskId[];
}

export function missionView(
  overview: MissionOverview,
  viewer: MissionViewer,
  maskToken: (prefix: string) => string,
): MissionView {
  const { mission, state } = overview;
  const serving = state.kind === 'active' ? state : null;
  return {
    mission_id: mission.id,
    name: mission.name,
    role: overview.role,
    creator_email: overview.creator.email,
    state: state.kind,
    orphan: overview.orphan ? orphanView(overview.orphan) : null,
    lost_accounts: overview.lost.map((part) => ({
      account_id: part.account_id,
      cause: part.cause,
      final: part.final,
    })),
    created_at: mission.createdAt,
    expires_at: mission.expiresAt,
    issued_via: issuedViaView(overview.issued_via, viewer),
    token_prefix: overview.token ? maskToken(overview.token.prefix) : null,
    accounts: mission.accounts.map((c) => ({ account_id: c.accountId, label_ids: c.labelIds })),
    policy: mission.lines.map((line) => {
      const key = policyLineKey(line.holdingId, line.riskId);
      return {
        risk_id: line.riskId,
        label_id: line.holdingId,
        gate: line.gate,
        quota: line.quota,
        period_seconds: line.periodSeconds,
        rate_limit: { max: line.rateLimit, window_seconds: line.rateWindowSeconds },
        remaining: serving ? (serving.remaining[key] ?? null) : null,
        resets_at: serving ? (serving.periods.get(key)?.end ?? null) : null,
      };
    }),
    // A risk spent on two labels is listed once.
    exhausted: serving
      ? [
          ...new Set(
            mission.lines
              .filter((l) => serving.exhausted.includes(policyLineKey(l.holdingId, l.riskId)))
              .map((l) => l.riskId),
          ),
        ]
      : [],
  };
}

function issuedViaView(issuer: MissionIssuer | null, viewer: MissionViewer): IssuedViaView | null {
  if (!issuer) return null;
  return {
    mission_id: issuer.mission_id,
    mission_name: issuer.mission_name,
    client_name: issuer.client_name,
    this_mission: issuer.mission_id !== null && issuer.mission_id === viewer.missionId,
  };
}

/** One label a mission picks, with what it reaches and its rights now. */
export interface MissionLabelView extends LabelView {
  readonly label_id: string;
}

export interface MissionDetailView extends Omit<MissionView, 'accounts'> {
  readonly accounts: readonly {
    readonly account_id: string;
    readonly service: string;
    readonly display_name: string;
    readonly status: string;
    /** When discovery last ran on the account; `null` when never. */
    readonly last_checked_at: string | null;
    /** The labels the mission picks there, with what each reaches and grants now. */
    readonly labels: readonly MissionLabelView[];
  }[];
}

export function missionDetailView(
  detail: MissionDetail,
  viewer: MissionViewer,
  maskToken: (prefix: string) => string,
): MissionDetailView {
  return {
    ...missionView(detail, viewer, maskToken),
    accounts: detail.accounts.map((c) => ({
      account_id: c.id,
      service: c.service,
      display_name: c.display_name,
      status: c.status,
      last_checked_at: c.last_checked_at,
      labels: c.labels.map((l) => ({
        label_id: l.id,
        name: l.name,
        word: l.word,
        builtin: l.builtin !== null,
        resources: l.resources.map(resourceView),
        rights: l.rights.map((right) => ({
          risk_id: right.risk_id,
          gate: right.gate,
          quota: right.quota,
          period_seconds: right.period_seconds ?? 0,
          rate_limit: right.rate_limit,
        })),
        actions: l.actions.map(actionView),
      })),
    })),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Preview
// ─────────────────────────────────────────────────────────────────────────────

export interface PreviewView {
  /** True when `issue_mission` would accept this draft unchanged. */
  readonly ok: boolean;
  /** Why the draft cannot be issued as written; empty when `ok`. */
  readonly issues: MissionPreview['issues'];
  /** What to know about a draft that passes (a label that grants nothing yet); never blocks. */
  readonly notices: MissionPreview['notices'];
  readonly name: string;
  readonly accounts: readonly {
    readonly account_id: string;
    readonly service: string;
    readonly display_name: string;
    /** The labels picked, with what each reaches and grants now. */
    readonly labels: readonly LabelView[];
    /** What the mission would reach on the account: the resources of those labels. */
    readonly reached: readonly ResourceView[];
  }[];
  readonly expires_at: string | null;
  /** Three lines: what the mission can do, cannot do, in what quantity. */
  readonly summary: MissionPreview['summary'];
}

export function previewView(preview: MissionPreview): PreviewView {
  return {
    ok: preview.ok,
    issues: preview.issues,
    notices: preview.notices,
    name: preview.name,
    accounts: preview.accounts.map((c) => ({
      account_id: c.account_id,
      service: c.service,
      display_name: c.display_name,
      labels: c.labels.map(labelView),
      reached: c.reached.map(resourceView),
    })),
    expires_at: preview.expires_at,
    summary: preview.summary,
  };
}
