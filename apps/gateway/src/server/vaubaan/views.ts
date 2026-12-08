/**
 * What the `vaubaan` plugin's tools answer: snake_case projections of the
 * mission service's answers, written for an agent that composes a policy from
 * them (spec §4.1 bis "Read"). Pure: values in, values out. The shapes are the
 * ones the retired management door published, but for `issued_via`, which now
 * names the issuing mission.
 *
 * **The authority** on an account is the `authority` list of its issuance
 * context — the full catalog, for an owner as for someone it is shared with
 * (ADR a-share-gives-the-whole-connection) — together with whether its
 * label-qualified ids can be touched at all with the items the account has.
 *
 * A mission's state is the mission service's: `orphaned` is derived there
 * from the creator's current authority at every read (spec §2.3), with the
 * reason in `MissionOverview.orphan`. Nothing here reads a stored status.
 *
 * **No mission rule is restated here.** What a macro-action yields at a trust level
 * on an account is `expandMacroAction`, what the built-in `everything-i-hold`
 * writes out is `everythingIHold`, whether a label-qualified id can be reached is
 * `isResolvable`, whether an orphaned mission can serve again is
 * `explainOrphan` — the functions the interface and the preview use, so the
 * agent's tools and the web pages cannot answer differently.
 */
import {
  policyLineKey,
  type Budget,
  type Gate,
  type MissionPolicyEntry,
  type RiskId,
} from '@vaubaan/shared';

import {
  TRUST_LEVEL_BUDGET_FACTOR,
  TRUST_LEVEL_GATES,
  defaultResources,
  everythingIHold,
  expandMacroAction,
  explainOrphan,
  isResolvable,
  macroActionOfRisk,
  TRUST_LEVELS,
  type DraftPeriod,
  type IssuanceAccount,
  type MissionDetail,
  type MissionIssuer,
  type MissionOverview,
  type MissionPreview,
  type Reason,
  type Row,
  ruleSentence,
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
  /** Every label it carries now, by name: what a mission holding one of them reaches. */
  readonly labels: readonly string[];
  /** Hidden by the owner: left out of `{ scope: 'all' }`, still selectable by ref. */
  readonly hidden: boolean;
}

export interface QualifiedRisksView {
  /** The service label is read on each call (Vercel's environments): no item needs to carry it. */
  readonly read_on_call: boolean;
  /** Service labels at least one item of the account carries. */
  readonly service_labels: readonly string[];
  /** Items with no service label: a label-qualified risk is refused on them at call time. */
  readonly without_service_label: readonly string[];
  /** Label-qualified ids of the authority a mission can actually reach here. */
  readonly usable_risk_ids: readonly RiskId[];
  /** Label-qualified ids of the authority whose label no item carries: a draft naming one is refused. */
  readonly unusable_risk_ids: readonly RiskId[];
}

/** What one macro-action at one trust level writes on this account, with the resources known now. */
export interface TrustLevelYieldView {
  /** Lines that run freely. */
  readonly auto: number;
  /** Lines that ask the creator first. */
  readonly approval: number;
  /** Risks the trust level does not accept (row 4 at Careful). */
  readonly left_out: number;
}

export interface MacroActionSummaryView {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /**
   * What `trust levels: { [id]: trust level }` writes here at each trust level, over the resources
   * known now (the draft's default `all`). A narrower selection yields fewer
   * lines; `preview_policy` says which.
   */
  readonly at_trust_level: Readonly<Record<TrustLevel, TrustLevelYieldView>>;
  /** Risks of the macro-action outside the user's authority here, or that no resource can reach. */
  readonly unavailable: readonly RiskId[];
}

/** The gateway's own `everything-i-hold` on this account, over the resources known now. */
export interface EverythingSummaryView {
  readonly label: string;
  readonly description: string;
  /** How many explicit lines it writes. */
  readonly risks: number;
}

export interface AccountView {
  readonly account_id: string;
  readonly service: string;
  readonly service_label: string;
  readonly display_name: string;
  /** `active`, or `expired`: missions on it fail until an owner reconnects it. */
  readonly status: string;
  readonly authority: {
    /** `owner`: the user's own account or their group's. `share`: an account shared with them. */
    readonly basis: 'owner' | 'share';
    /** Every RiskId a mission of this user may accept here: the whole catalog. Nothing else passes. */
    readonly risk_ids: readonly RiskId[];
  };
  readonly resources: readonly ResourceView[];
  /** The labels of the account a mission may hold (`label`), service's then the owner's. */
  readonly labels: IssuanceAccount['labels'];
  /** Its "Never in the same mission" rules: a draft holding two of their labels is refused. */
  readonly rules: readonly { readonly labels: readonly string[]; readonly sentence: string }[];
  readonly qualified_risks: QualifiedRisksView;
  /** What the user may tick here, catalog order, "Anything else" last. */
  readonly macro_actions: readonly MacroActionSummaryView[];
  readonly everything_i_hold: EverythingSummaryView;
}

/** The resources a new mission can select: the ones discovery still returns. */
/** What a mission may select: still returned by discovery, and not one of the instance's own. */
function selectable(account: IssuanceAccount): IssuanceAccount['resources'] {
  return account.resources.filter((r) => !r.stale && !r.self);
}

function macroActionSummary(
  account: IssuanceAccount,
  action: IssuanceAccount['macro_actions'][number],
): MacroActionSummaryView {
  const resources = defaultResources(account);
  const at = (trustLevel: TrustLevel): TrustLevelYieldView => {
    const { lines, left_out } = expandMacroAction(account, action, trustLevel, resources);
    const approval = lines.filter((line) => line.gate === 'approval').length;
    return { auto: lines.length - approval, approval, left_out: left_out.length };
  };
  const { unavailable } = expandMacroAction(account, action, 'careful', resources);
  return {
    id: action.id,
    label: action.label,
    description: action.description,
    at_trust_level: {
      careful: at('careful'),
      trusting: at('trusting'),
      autonomous: at('autonomous'),
    },
    unavailable: unavailable.map((risk) => risk.risk_id),
  };
}

/**
 * The built-in `everything-i-hold` on this account, written out over every
 * resource known now (`defaultResources`, the draft's default `all`): inside
 * the authority by construction.
 */
function everythingOf(account: IssuanceAccount) {
  return everythingIHold(account, defaultResources(account));
}

function qualifiedRisks(account: IssuanceAccount): QualifiedRisksView {
  const resources = selectable(account);
  const labelled = [...new Set(resources.flatMap((r) => (r.env === null ? [] : [r.env])))];
  const held = new Set(account.authority);
  const qualified = account.risks.filter((r) => r.env !== null && held.has(r.risk_id));
  const reachable = (risk: (typeof qualified)[number]): boolean =>
    isResolvable(risk, account, resources);
  return {
    read_on_call: account.label_on_call,
    service_labels: labelled,
    without_service_label: resources.filter((r) => r.env === null).map((r) => r.ref),
    usable_risk_ids: qualified.filter(reachable).map((r) => r.risk_id),
    unusable_risk_ids: qualified.filter((r) => !reachable(r)).map((r) => r.risk_id),
  };
}

export function accountView(account: IssuanceAccount): AccountView {
  return {
    account_id: account.id,
    service: account.service,
    service_label: account.service_label,
    display_name: account.display_name,
    status: account.status,
    authority: {
      basis: account.basis,
      risk_ids: account.authority,
    },
    resources: selectable(account).map((r) => ({
      ref: r.ref,
      display_name: r.display_name,
      service_label: r.env,
      labels: r.labels,
      hidden: r.hidden,
    })),
    labels: account.labels,
    rules: account.rules.map((rule) => ({
      labels: rule.labels,
      sentence: ruleSentence(rule.labels, account.labels),
    })),
    qualified_risks: qualifiedRisks(account),
    macro_actions: account.macro_actions.map((action) => macroActionSummary(account, action)),
    everything_i_hold: (() => {
      const everything = everythingOf(account);
      return {
        label: everything.label,
        description: everything.description,
        risks: everything.entries.length,
      };
    })(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Catalog
// ─────────────────────────────────────────────────────────────────────────────

export interface CatalogRiskView {
  readonly risk_id: RiskId;
  /** The label the id is qualified with (`prod`, `partners`, `unlabelled`); `null` for an account-scoped risk. */
  readonly qualifier: string | null;
  readonly label: string;
  readonly reason: string;
  /**
   * 1 harmless to 4 cannot be repaired, read from the vector by the decision
   * tree (risk model §4.6): what a trust level maps to a gate.
   */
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
  /** Present when an account was named: is this id inside the user's authority on it? */
  readonly in_my_authority?: boolean;
}

export interface CatalogView {
  readonly service: string;
  readonly service_label: string;
  /** The service label is read on each call (Vercel's environments), not off the items. */
  readonly label_read_on_call: boolean;
  /** The account the `in_my_authority` flags are about; `null` when none was named. */
  readonly account_id: string | null;
  readonly risks: readonly CatalogRiskView[];
  /** The macro-actions, each risk with its base budget (unqualified ids: one line per label reached). */
  readonly macro_actions: readonly CatalogMacroActionView[];
  /** Per trust level: the gate of each row (`null`: not accepted) and the factor on the base budget. */
  readonly trust_levels: Readonly<Record<TrustLevel, TrustLevelRuleView>>;
  /** With an account: the built-in `everything-i-hold` written out for it, entry by entry. */
  readonly everything_i_hold?: {
    readonly label: string;
    readonly description: string;
    readonly entries: readonly MissionPolicyEntry[];
  };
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
  const held = account ? new Set(account.authority) : null;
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
      ...(held ? { in_my_authority: held.has(risk.risk_id) } : {}),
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
    ...(account
      ? (() => {
          const everything = everythingOf(account);
          return {
            everything_i_hold: {
              label: everything.label,
              description: everything.description,
              entries: everything.entries,
            },
          };
        })()
      : {}),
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

export interface MissionPolicyView {
  readonly risk_id: RiskId;
  /** The holding of its account the line belongs to (risk model §4.7). */
  readonly holding_id: string;
  readonly quota: number;
  readonly rate_limit: { readonly max: number; readonly window_seconds: number };
  readonly gate: Gate;
  /** Actions left this period; `null` when the mission serves no call. */
  readonly remaining: number | null;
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
   * What the user is to this mission: `creator` — they issued it, they alone
   * change it and answer its requests — or `member` — its creator shared it
   * with them: they read it and use it as it is, with their own token.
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
   * `account-revoked`. Nothing is added in their place: to reach the account that
   * replaced one, issue a new mission. Empty when every account serves.
   */
  readonly lost_accounts: readonly LostAccountView[];
  readonly created_at: string;
  readonly expires_at: string | null;
  readonly period: DraftPeriod;
  /** The current period of the mission log; `end` is `null` for a one-off mission. */
  readonly mission_log: {
    readonly period_start: string;
    readonly period_end: string | null;
  } | null;
  /** `null` when the user issued it themselves in the interface. */
  readonly issued_via: IssuedViaView | null;
  /**
   * Masked prefix of the user's own active token of this mission; `null` when
   * they have none (a member who has not generated theirs). The secret is
   * never shown again.
   */
  readonly token_prefix: string | null;
  readonly account_ids: readonly string[];
  /**
   * Per account, its holdings: each a label held now and later and/or items named one
   * by one.
   */
  readonly resource_selections: readonly ResourceSelectionView[];
  readonly policy: readonly MissionPolicyView[];
  /** Accepted risks whose quota is spent for the period: calls on them are refused with a claim URL. */
  readonly exhausted: readonly RiskId[];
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

export interface ResourceSelectionView {
  readonly account_id: string;
  /** The labels its holdings hold now and later, by name. */
  readonly labels: readonly string[];
  /**
   * The holdings of the account, in order (risk model §4.7): each with the label it
   * holds; a policy line names its holding by `holding_id`.
   */
  readonly holdings: readonly {
    readonly holding_id: string;
    readonly position: number;
    readonly label: string | null;
  }[];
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
    period:
      mission.periodSeconds === null
        ? { kind: 'one-off' }
        : { kind: 'recurring', length_seconds: mission.periodSeconds },
    mission_log: serving
      ? { period_start: serving.period.start, period_end: serving.period.end }
      : null,
    issued_via: issuedViaView(overview.issued_via, viewer),
    token_prefix: overview.token ? maskToken(overview.token.prefix) : null,
    account_ids: mission.accounts.map((c) => c.accountId),
    resource_selections: mission.accounts.map((c) => ({
      account_id: c.accountId,
      labels: c.holdings.flatMap((set) => (set.label === null ? [] : [set.label])),
      holdings: c.holdings.map((set) => ({
        holding_id: set.id,
        position: set.position,
        label: set.label,
      })),
    })),
    policy: mission.policy.map((entry) => ({
      risk_id: entry.riskId,
      holding_id: entry.holdingId,
      quota: entry.quota,
      rate_limit: { max: entry.rateLimit, window_seconds: entry.rateWindowSeconds },
      gate: entry.gate,
      remaining: serving
        ? (serving.remaining[policyLineKey(entry.holdingId, entry.riskId)] ?? null)
        : null,
    })),
    // A risk spent in one of its sets is listed once.
    exhausted: serving
      ? [
          ...new Set(
            mission.policy
              .filter((e) => serving.exhausted.includes(policyLineKey(e.holdingId, e.riskId)))
              .map((e) => e.riskId),
          ),
        ]
      : [],
  };
}

export interface MissionDetailView extends MissionView {
  readonly accounts: readonly {
    readonly account_id: string;
    readonly service: string;
    readonly display_name: string;
    readonly status: string;
    /** The labels its holdings hold now and later, by name. */
    readonly labels: readonly string[];
    /** When discovery last ran on the account; `null` when never. */
    readonly last_checked_at: string | null;
    /** The resources the mission reaches now: its lists, less what discovery no longer finds. */
    readonly resources: readonly { readonly ref: string; readonly service_label: string | null }[];
    /** Present when the account has several holdings (risk model §4.7). */
    readonly holdings?: readonly {
      readonly holding_id: string;
      readonly position: number;
      readonly label: string | null;
      readonly resources: readonly {
        readonly ref: string;
        readonly service_label: string | null;
      }[];
    }[];
  }[];
  /** Risk labels, and until when a gated risk was opened by the creator for the period. */
  readonly policy_details: readonly {
    readonly risk_id: RiskId;
    readonly holding_id: string;
    readonly label: string;
    readonly gate_open_until: string | null;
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
      labels: c.labels,
      last_checked_at: c.last_checked_at,
      resources: c.resources.map((r) => ({ ref: r.ref, service_label: r.env })),
      ...(c.holdings.length > 1
        ? {
            holdings: c.holdings.map((set) => ({
              holding_id: set.id,
              position: set.position,
              label: set.label,
              resources: set.resources.map((r) => ({ ref: r.ref, service_label: r.env })),
            })),
          }
        : {}),
    })),
    policy_details: detail.policy.map((entry) => ({
      risk_id: entry.risk_id,
      holding_id: entry.holding_id ?? '',
      label: entry.label,
      gate_open_until: entry.gate_open_until,
    })),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Preview
// ─────────────────────────────────────────────────────────────────────────────

/** The uncovered list of spec §3.1: accepted risks outside the user's authority, per account. */
export interface UncoveredView {
  readonly account_id: string;
  readonly service: string;
  readonly risk_ids: readonly RiskId[];
}

export function uncoveredOfPreview(preview: MissionPreview): UncoveredView[] {
  return preview.accounts
    .filter((c) => c.exceeds.length > 0)
    .map((c) => ({ account_id: c.account_id, service: c.service, risk_ids: c.exceeds }));
}

export interface PreviewView {
  /** True when `issue_mission` would accept this draft unchanged. */
  readonly ok: boolean;
  /** Why the draft cannot be issued as written; empty when `ok`. */
  readonly issues: MissionPreview['issues'];
  /** What to know about a draft that passes; never blocks. */
  readonly notices: MissionPreview['notices'];
  /** Accepted risks outside the user's authority. Remove them: the agent cannot obtain them. */
  readonly uncovered: readonly UncoveredView[];
  readonly name: string;
  /** What the mission could call, exactly as it would be persisted. */
  readonly policy: MissionPreview['policy'];
  readonly accounts: readonly {
    readonly account_id: string;
    readonly service: string;
    readonly display_name: string;
    /** The labels its holdings would hold now and later, by name. */
    readonly labels: readonly string[];
    readonly resources: readonly { readonly ref: string; readonly service_label: string | null }[];
    /** The built-in everything-i-hold wrote this account's lines. */
    readonly everything_i_hold: boolean;
    readonly passes: MissionPreview['policy'];
    readonly exceeds: readonly RiskId[];
    readonly unknown: readonly RiskId[];
    readonly unresolvable: MissionPreview['accounts'][number]['unresolvable'];
    readonly missing_budget: readonly RiskId[];
    readonly left_out: MissionPreview['accounts'][number]['left_out'];
    /** The trust levels kept with the mission: the ones naming a macro-action of the account. */
    readonly trust_levels: MissionPreview['accounts'][number]['trust_levels'];
    /**
     * Present when the draft gives the account several holdings (risk model
     * §4.7): what each yields, in order. The account's own fields are then the
     * holdings' together.
     */
    readonly holdings?: readonly PreviewSetView[];
  }[];
  readonly period: DraftPeriod;
  readonly expires_at: string | null;
  /** Three lines: what the mission can do, cannot do, in what quantity. */
  readonly summary: MissionPreview['summary'];
}

/** What one holding of a draft account yields, as the door answers it. */
export interface PreviewSetView {
  readonly index: number;
  /** The label it would hold now and later; `null` for none. */
  readonly label: string | null;
  readonly resources: readonly { readonly ref: string; readonly service_label: string | null }[];
  readonly everything_i_hold: boolean;
  readonly passes: MissionPreview['policy'];
  readonly exceeds: readonly RiskId[];
  readonly left_out: MissionPreview['accounts'][number]['left_out'];
  readonly trust_levels: MissionPreview['accounts'][number]['trust_levels'];
}

export function previewView(preview: MissionPreview): PreviewView {
  return {
    ok: preview.ok,
    issues: preview.issues,
    notices: preview.notices,
    uncovered: uncoveredOfPreview(preview),
    name: preview.name,
    policy: preview.policy,
    accounts: preview.accounts.map((c) => ({
      account_id: c.account_id,
      service: c.service,
      display_name: c.display_name,
      labels: c.labels,
      resources: c.resources.map((r) => ({ ref: r.ref, service_label: r.env })),
      everything_i_hold: c.everything_i_hold,
      passes: c.passes,
      exceeds: c.exceeds,
      unknown: c.unknown,
      unresolvable: c.unresolvable,
      missing_budget: c.missing_budget,
      left_out: c.left_out,
      trust_levels: c.trust_levels,
      ...(c.holdings.length > 1
        ? {
            holdings: c.holdings.map((set) => ({
              index: set.index,
              label: set.label,
              resources: set.resources.map((r) => ({ ref: r.ref, service_label: r.env })),
              everything_i_hold: set.everything_i_hold,
              passes: set.passes,
              exceeds: set.exceeds,
              left_out: set.left_out,
              trust_levels: set.trust_levels,
            })),
          }
        : {}),
    })),
    period: preview.period,
    expires_at: preview.expires_at,
    summary: preview.summary,
  };
}
