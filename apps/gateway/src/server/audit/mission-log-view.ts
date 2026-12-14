/**
 * `MissionLogViewService` — what the Mission log page reads (spec §4.2
 * "Mission log — event timeline, counters per risk and per period, gate
 * per risk, open requests"; §3.3 the mission log and the remaining budget).
 *
 * Read-only. The mission's creator, and its members (spec §11.2 "What a member
 * sees": the whole mission log; arguments are never shown, and requests stay the
 * creator's): "does not exist" and "not yours" are the same answer, as on the
 * mission detail page. Open requests are listed by link to a validator's view
 * of the request (`/waiting/<id>`): their arguments stay there, and anyone who
 * is not a validator of the account a request touches is given no link
 * (`path: null`, spec §3.6). An event shows the fields named below and nothing
 * else of its details, read through `parseEventDetails` (`@vaubaan/shared`):
 * an event whose stored details do not have the shape of its kind is listed
 * with its kind, time, risk and actor, and no detail. What a page says of
 * each kind is the page's (`app/(app)/missions/[id]/activity/event-words.ts`).
 *
 * The gate of a risk is two facts: the mission's own `gate`, and
 * `gate_open_until` when the creator opened it "for the rest of the period"
 * (spec §3.5). Both are on the risk row: `approval` alone would be wrong while
 * calls pass.
 *
 * The counters are the store's, as they stand: a granted claim (period reset,
 * quota extension) lowers them, so "counted" can go down during a period. The
 * `reset` / `extension` events of the timeline say how much was given back.
 *
 * Agent labels (spec §7.9 "the mission log and the audit tell who did what"). A
 * label is what a caller declared about itself: attribution, never an
 * identity, with no effect on what is allowed or counted (spec §0). Two reads
 * are built on it, both informational:
 *
 *   - `label_activity`: the mission's calls per label since the earliest current period of its rights,
 *     allowed and refused, the unlabelled ones as `label: null`. Counts of
 *     audit entries — NOT a budget: the quota is per risk and shared by every
 *     agent, so these numbers neither add up to it (a call touching two risks
 *     is one call) nor bound anyone;
 *   - a filter of the Activity's Record (`agent`, `unlabelled`): the calls of
 *     one label, or the unlabelled ones, on the `audit.agent_label` column.
 *
 * Token holders (spec §8 "the token used and its holder"). Unlike a label, the
 * holder of a call is authenticated: it is the member, or the named token,
 * whose token the call presented. The same two reads exist per holder —
 * `holder_activity` (calls of the current period per holder, NOT a budget: all
 * the tokens of a mission draw from one) and a Record filter on the
 * `audit.token_kind` / `audit.token_holder` columns. A call
 * stored before tokens had a holder is listed as unattributed.
 *
 * The whole history, paged and filtered, is the Activity's Record; this view
 * keeps the latest events, which the mission page shows.
 */
import {
  isMissionTokenKind,
  lineKeyOf,
  parseEventDetails,
  policyLineKey,
  type Gate,
  type MissionPolicyEntry,
  type MissionTokenKind,
  type PolicyLineKey,
  type RequestClosedState,
  type RequestKind,
  type RiskId,
  type MissionLogEventDetails,
} from '@vaubaan/shared';

import type { AccountValidators, Subject } from '../authority';
import type { MissionState } from '../budget';
import type { MissionDetail, MissionRole, MissionService, Row } from '../missions';
import { missionChangeClauses } from '../../lib/missions/change-words';
import { isDecidable } from '../requests/state';
import { inboxRequestPath } from '../requests/url';
import type { AgentLabelActivity, AgentLabelSeen, Store, TokenHolderActivity } from '../store';
import type { Clock } from '../store/clock';
import type { EventRecord, RequestRecord, MissionLogCounterRecord } from '../store/types';

/**
 * How many of the latest events the view holds: the mission page shows a few of
 * them, and finds among them the call that opened each waiting request (who asked).
 */
export const LATEST_EVENTS = 100;
/** How many past periods the counters table shows, newest first. */
export const PAST_PERIODS_SHOWN = 7;

/** A token holder as the store keeps it: the kind, and the user id or the token name. */
export interface MissionLogHolderRef {
  readonly kind: MissionTokenKind;
  readonly key: string;
}

/** A holder with what a page shows: the member's email, or the token's name. */
export interface MissionLogHolderView extends MissionLogHolderRef {
  readonly label: string;
}

const HOLDER_PARAM_SEPARATOR = ':';

/** `member:<user id>` / `named:<name>`: a holder in a query string. */
export function holderParam(holder: MissionLogHolderRef): string {
  return `${holder.kind}${HOLDER_PARAM_SEPARATOR}${holder.key}`;
}

/** The holder a query-string value names; `null` when it names none. */
export function parseHolderParam(value: string): MissionLogHolderRef | null {
  const at = value.indexOf(HOLDER_PARAM_SEPARATOR);
  if (at <= 0) return null;
  const kind = value.slice(0, at);
  const key = value.slice(at + 1);
  return isMissionTokenKind(kind) && key.length > 0 ? { kind, key } : null;
}

const MS_PER_SECOND = 1000;

export interface MissionLogRiskRow extends MissionPolicyEntry {
  readonly label: string;
  readonly row: Row | null;
  /** Actions counted this period, net of what granted claims gave back; `null`
   *  when the mission is not active. */
  readonly consumed: number | null;
  /** Actions left this period; `null` when the mission is not active. */
  readonly remaining: number | null;
  readonly exhausted: boolean;
  /**
   * End of the period the creator opened this risk's gate for: until then calls
   * pass without asking although `gate` reads `approval`. `null` otherwise.
   */
  readonly gate_open_until: string | null;
}

export interface MissionLogPeriodRow {
  readonly start: string;
  /** `null` for a one-off mission (its single period never ends). */
  readonly end: string | null;
  readonly current: boolean;
  /** Actions counted per line (`lineKeyOf`: a risk in a holding); a line with no row consumed nothing. */
  readonly consumed: Readonly<Record<PolicyLineKey, number>>;
}

export interface MissionLogEventView {
  readonly id: string;
  readonly ts: string;
  readonly kind: string;
  /** The risks the event concerns (touched, refused on, requested, extended…). */
  readonly risk_ids: readonly RiskId[];
  readonly actor_email: string | null;
  readonly tool: string | null;
  readonly refusal_code: string | null;
  readonly agent_label: string | null;
  /**
   * Whose token it was: the holder of the token a call presented, or of the
   * token a `rotation` / `revocation` is about. `null` for the other kinds, for
   * a mission-wide revocation, and for a call stored before tokens had a holder.
   */
  readonly holder: MissionLogHolderView | null;
  /** Remaining quota per touched risk after an allowed call. */
  readonly remaining: Readonly<Record<RiskId, number>> | null;
  readonly request_id: string | null;
  /**
   * The kind of the request `request_id` names. A refused call does not store
   * it: it follows from the refusal code (`requestKindOfRefusal`).
   */
  readonly request_kind: RequestKind | null;
  /** How a `request` event closed (refused, expired); `null` for the dropped one. */
  readonly request_state: RequestClosedState | null;
  /** How many approvals an allowed call consumed. */
  readonly approvals_consumed: number;
  /** The gate a `gate-changed` event set, and the one it replaced. */
  readonly gate: Gate | null;
  readonly gate_before: Gate | null;
  /** End of the period a `gate-opened` event opened the gate for. */
  readonly gate_open_until: string | null;
  /** The limits a `limits-changed` event set on its risk, and the ones it replaced. */
  readonly limits: {
    readonly quota: number;
    readonly quota_before: number;
    readonly rate_limit_max: number;
    readonly rate_limit_max_before: number;
    /** Present when the window moved too (an edit of the mission). */
    readonly rate_window_seconds?: number;
    readonly rate_window_seconds_before?: number;
  } | null;
  /**
   * The refs of the resources a `resources-created` event says the mission created and
   * reaches (ADR created-resources-join-the-mission); `tool` is the creating call.
   */
  readonly created_refs: readonly string[] | null;
  /** The limits and gate a `permission-added` event started with, or a `permission-removed` had. */
  readonly permission: {
    readonly quota: number;
    readonly rate_limit_max: number;
    readonly rate_window_seconds: number;
    readonly gate: Gate;
  } | null;
  /** The clauses of a `mission-changed` event: "2 resources added", "quota of x 2 → 5". */
  readonly mission_change: readonly string[] | null;
  /** Why a closed request closed when nobody answered it as such (`mission-changed`). */
  readonly request_reason: string | null;
  /** How many tokens a `revocation` retired. */
  readonly tokens_revoked: number | null;
  /** The token a `rotation` issued, or the one token a `revocation` retired. */
  readonly token_prefix: string | null;
  /** The token a `rotation` replaced; `null` for a holder's first token. */
  readonly replaced_prefix: string | null;
  /** Actions a granted claim gave back, per risk (`reset`, quota `extension`). */
  readonly credits: Readonly<Record<RiskId, number>> | null;
  /** What an `extension` extended: `quota` or `expiry`. */
  readonly dimension: string | null;
  /**
   * The mission's new expiry after an expiry `extension`; for an `approval`,
   * the instant before which the approved call must be replayed.
   */
  readonly expires_at: string | null;
}

export interface MissionLogOpenRequest {
  readonly id: string;
  readonly kind: RequestRecord['kind'];
  readonly risk_id: RiskId;
  readonly created_at: string;
  readonly expires_at: string;
  /**
   * Where the creator reads and answers it (`/waiting/<id>`); `null` for a
   * member, who sees that a request is waiting and cannot answer it.
   */
  readonly path: string | null;
  /** An approval request: the tool of the call, as the activity already shows it. `null` for a claim. */
  readonly tool: string | null;
  /**
   * An approval request: the resource the refused call resolved to, as its
   * audit entry holds it (`acme-org/app`). The same fact a reader of this view
   * finds on the entry in the activity; never the arguments or their fingerprint.
   */
  readonly resource_ref: string | null;
}

/** The calls of the current period under one label (`null`: no label). Not a budget. */
export interface MissionLogLabelActivity {
  readonly label: string | null;
  readonly allowed: number;
  readonly refused: number;
  readonly last_seen_at: string;
}

/**
 * The calls of the current period made with the tokens of one holder; `holder:
 * null` gathers the calls stored before tokens had a holder. Not a budget.
 */
export interface MissionLogHolderActivity {
  readonly holder: MissionLogHolderView | null;
  readonly allowed: number;
  readonly refused: number;
  readonly last_seen_at: string;
}

export interface MissionLogView {
  readonly mission: { readonly id: string; readonly name: string };
  /** What the reader is to the mission; a member answers no request. */
  readonly viewer_role: MissionRole;
  readonly state: MissionState;
  /** `null` until the first call: the mission log is born with it (spec §3.3). */
  readonly missionLog: { readonly id: string; readonly created_at: string } | null;
  readonly risks: readonly MissionLogRiskRow[];
  /** The current period first (when the mission is active), then the past ones. */
  readonly periods: readonly MissionLogPeriodRow[];
  /** The latest `LATEST_EVENTS` events, newest first; the whole history is the Activity's Record. */
  readonly events: readonly MissionLogEventView[];
  readonly open_requests: readonly MissionLogOpenRequest[];
  /** Every label seen on the mission's calls still in the audit, most recent first. */
  readonly agent_labels: readonly AgentLabelSeen[];
  /**
   * Calls of the current period per label, busiest first; empty when the
   * mission is not active (it has no current period). Informational.
   */
  readonly label_activity: readonly MissionLogLabelActivity[];
  /**
   * Calls of the current period per token holder, busiest first; empty when the
   * mission is not active. Informational: one budget per mission, however many
   * tokens (spec §3.2).
   */
  readonly holder_activity: readonly MissionLogHolderActivity[];
}

export interface MissionLogViewDeps {
  readonly store: Pick<Store, 'missionLogs' | 'requests' | 'audit' | 'users'>;
  readonly missions: Pick<MissionService, 'get'>;
  /** Who answers each account's requests (spec §3.6). */
  readonly validators: Pick<AccountValidators, 'accountsAnsweredBy'>;
  readonly clock: Clock;
}

export class MissionLogViewService {
  constructor(private readonly deps: MissionLogViewDeps) {}

  async get(user: Subject, missionId: string): Promise<MissionLogView | null> {
    const detail = await this.deps.missions.get(user, missionId);
    if (!detail) return null;
    const { store } = this.deps;
    const missionLog = await store.missionLogs.getByMission(missionId);
    const counters = missionLog ? await store.missionLogs.counters(missionLog.id) : [];
    const latest = missionLog
      ? await store.missionLogs.listRecentEvents(missionLog.id, { limit: LATEST_EVENTS })
      : [];
    const now = this.deps.clock.now();
    const requests = await store.requests.listForMission(missionId);
    const period = detail.state.kind === 'active' ? countedWindow(detail.state) : null;
    const activity = period
      ? await store.audit.agentLabelActivity(missionId, { since: period.start, until: period.end })
      : [];
    const byHolder = period
      ? await store.audit.tokenHolderActivity(missionId, { since: period.start, until: period.end })
      : [];
    const names = new HolderNames(store.users);
    const holderActivity: MissionLogHolderActivity[] = [];
    for (const row of byHolder) holderActivity.push(await holderActivityView(row, names));
    holderActivity.sort(byActivityThenLabel);
    // A request is linked for a validator of the account it touches, creator or not.
    const answered = new Set(await this.deps.validators.accountsAnsweredBy(user));
    const answers = (r: RequestRecord) => r.accountId !== null && answered.has(r.accountId);

    return {
      mission: { id: detail.mission.id, name: detail.mission.name },
      viewer_role: detail.role,
      state: detail.state,
      missionLog: missionLog ? { id: missionLog.id, created_at: missionLog.createdAt } : null,
      risks: riskRows(detail, counters),
      periods: periodRows(detail, counters),
      events: await this.eventViews(latest, names),
      open_requests: await Promise.all(
        requests
          .filter((r) => isDecidable(r, now))
          .map(async (r) => ({
            id: r.id,
            kind: r.kind,
            risk_id: r.riskId,
            created_at: r.createdAt,
            expires_at: r.expiresAt,
            path: answers(r) ? inboxRequestPath(r.id) : null,
            tool: r.kind === 'claim' ? null : r.tool,
            resource_ref:
              r.kind !== 'claim' && r.tool && r.fingerprint
                ? ((
                    await store.audit.latestCall({
                      missionId,
                      tool: r.tool,
                      argumentsHash: r.fingerprint,
                      refusalCode: 'approval-required',
                    })
                  )?.resource_ref ?? null)
                : null,
          })),
      ),
      agent_labels: await store.audit.agentLabels(missionId),
      label_activity: activity.map(labelActivityView),
      holder_activity: holderActivity,
    };
  }

  private async eventViews(
    events: readonly EventRecord[],
    names: HolderNames,
  ): Promise<MissionLogEventView[]> {
    const views: MissionLogEventView[] = [];
    for (const event of events) {
      const actorEmail = event.actorUserId ? await names.email(event.actorUserId) : null;
      const ref = holderRefOfEvent(event);
      views.push(eventView(event, actorEmail, ref && (await names.view(ref))));
    }
    return views;
  }
}

/** Emails behind the user ids of one view, read once each. */
export class HolderNames {
  private readonly emails = new Map<string, string | null>();

  constructor(private readonly users: Pick<Store['users'], 'getById'>) {}

  async email(userId: string): Promise<string | null> {
    if (!this.emails.has(userId)) {
      this.emails.set(userId, (await this.users.getById(userId))?.email ?? null);
    }
    return this.emails.get(userId) ?? null;
  }

  /** A member is shown by their email (their id when the user row is gone); a named token by its name. */
  async view(ref: MissionLogHolderRef): Promise<MissionLogHolderView> {
    if (ref.kind === 'named') return { ...ref, label: ref.key };
    return { ...ref, label: (await this.email(ref.key)) ?? ref.key };
  }
}

/** The holder an event names, from its stored details. */
export function holderRefOfEvent(event: EventRecord): MissionLogHolderRef | null {
  return holderRefOf(parseEventDetails(event.kind, event.details));
}

function holderRefOf(parsed: MissionLogEventDetails | null): MissionLogHolderRef | null {
  if (!parsed) return null;
  switch (parsed.kind) {
    case 'call-allowed':
    case 'call-refused':
    case 'rotation':
    case 'revocation': {
      const { token_kind: kind, holder } = parsed.details;
      return kind && holder ? { kind, key: holder } : null;
    }
    default:
      return null;
  }
}

/** Busiest first; then by the name a reader sees, the unattributed calls last. */
function byActivityThenLabel(a: MissionLogHolderActivity, b: MissionLogHolderActivity): number {
  const busier = b.allowed + b.refused - (a.allowed + a.refused);
  if (busier !== 0) return busier;
  if (a.holder === null || b.holder === null) return a.holder === null ? 1 : -1;
  return a.holder.label.localeCompare(b.holder.label);
}

async function holderActivityView(
  activity: TokenHolderActivity,
  names: HolderNames,
): Promise<MissionLogHolderActivity> {
  return {
    holder:
      activity.kind !== null && activity.holder !== null
        ? await names.view({ kind: activity.kind, key: activity.holder })
        : null,
    allowed: activity.allowed,
    refused: activity.refused,
    last_seen_at: activity.lastSeenAt,
  };
}

function labelActivityView(activity: AgentLabelActivity): MissionLogLabelActivity {
  return {
    label: activity.label,
    allowed: activity.allowed,
    refused: activity.refused,
    last_seen_at: activity.lastSeenAt,
  };
}

function riskRows(
  detail: MissionDetail,
  counters: readonly MissionLogCounterRecord[],
): MissionLogRiskRow[] {
  const { state } = detail;
  const active = state.kind === 'active' ? state : null;
  // Each right counts in its own current period.
  const consumed = new Map(
    counters
      .filter((c) => {
        const key = policyLineKey(c.holdingId, c.riskId);
        return (
          active !== null &&
          c.periodStart === (active.periods.get(key)?.start ?? active.period.start)
        );
      })
      .map((c) => [policyLineKey(c.holdingId, c.riskId), c.consumed] as const),
  );
  return detail.policy.map((entry) => ({
    risk_id: entry.risk_id,
    holding_id: entry.holding_id ?? '',
    quota: entry.quota,
    rate_limit: entry.rate_limit,
    gate: entry.gate,
    label: entry.label,
    row: entry.row,
    consumed: active ? (consumed.get(lineKeyOf(entry)) ?? 0) : null,
    remaining: active ? (active.remaining[lineKeyOf(entry)] ?? null) : null,
    exhausted: active ? active.exhausted.includes(lineKeyOf(entry)) : false,
    gate_open_until: null,
  }));
}

function periodRows(
  detail: MissionDetail,
  counters: readonly MissionLogCounterRecord[],
): MissionLogPeriodRow[] {
  // Each right has its own period, counted from the mission's anchor: a row is one start,
  // its end the longest period of the rights counted in it.
  const lengths = new Map(
    detail.mission.lines.map((line) => [
      policyLineKey(line.holdingId, line.riskId),
      line.periodSeconds,
    ]),
  );
  const current =
    detail.state.kind === 'active'
      ? new Set([...detail.state.periods.values()].map((p) => p.start))
      : new Set<string>();
  const byStart = new Map<string, Record<PolicyLineKey, number>>();
  // The current periods are listed even before their first action.
  for (const start of current) byStart.set(start, {});
  for (const counter of counters) {
    const row = byStart.get(counter.periodStart) ?? {};
    row[policyLineKey(counter.holdingId, counter.riskId)] = counter.consumed;
    byStart.set(counter.periodStart, row);
  }
  return [...byStart.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .slice(0, PAST_PERIODS_SHOWN + 1)
    .map(([start, consumed]) => {
      const counted = Object.keys(consumed).map((key) => lengths.get(key as PolicyLineKey) ?? 0);
      const longest = counted.length > 0 ? Math.max(...counted) : 0;
      return {
        start,
        end:
          longest === 0
            ? null
            : new Date(Date.parse(start) + longest * MS_PER_SECOND).toISOString(),
        current: current.has(start),
        consumed,
      };
    });
}

/** The detail fields of an event view, all absent. */
const NO_DETAIL = {
  tool: null,
  refusal_code: null,
  agent_label: null,
  remaining: null,
  request_id: null,
  request_kind: null,
  request_state: null,
  approvals_consumed: 0,
  gate: null,
  gate_before: null,
  gate_open_until: null,
  limits: null,
  created_refs: null,
  permission: null,
  mission_change: null,
  request_reason: null,
  tokens_revoked: null,
  token_prefix: null,
  replaced_prefix: null,
  credits: null,
  dimension: null,
  expires_at: null,
} satisfies Partial<MissionLogEventView>;

type EventDetailFields = Pick<MissionLogEventView, keyof typeof NO_DETAIL>;

/** `null` for a table with no entry: the page shows nothing rather than an empty list. */
function countsOrNull(counts: Readonly<Record<RiskId, number>>): Record<RiskId, number> | null {
  return Object.keys(counts).length > 0 ? { ...counts } : null;
}

function detailFields(parsed: MissionLogEventDetails | null): EventDetailFields {
  if (!parsed) return NO_DETAIL;
  switch (parsed.kind) {
    case 'call-allowed':
      return {
        ...NO_DETAIL,
        tool: parsed.details.tool || null,
        agent_label: parsed.details.agent_label || null,
        remaining: countsOrNull(parsed.details.remaining),
        approvals_consumed: parsed.details.approval_ids.length,
      };
    case 'call-refused':
      return {
        ...NO_DETAIL,
        tool: parsed.details.tool || null,
        agent_label: parsed.details.agent_label || null,
        refusal_code: parsed.details.refusal_code,
        request_id: parsed.details.request_id,
        request_kind: parsed.details.request_id
          ? requestKindOfRefusal(parsed.details.refusal_code)
          : null,
      };
    case 'request':
      return {
        ...NO_DETAIL,
        request_id: parsed.details.request_id,
        request_kind: parsed.details.request_kind,
        request_state: 'state' in parsed.details ? parsed.details.state : null,
        request_reason: 'state' in parsed.details ? (parsed.details.reason ?? null) : null,
        tool: 'tool' in parsed.details ? parsed.details.tool || null : null,
      };
    case 'reset':
      return {
        ...NO_DETAIL,
        request_id: parsed.details.request_id,
        credits: countsOrNull(parsed.details.credits),
      };
    case 'extension':
      return parsed.details.dimension === 'quota'
        ? {
            ...NO_DETAIL,
            request_id: parsed.details.request_id,
            dimension: parsed.details.dimension,
            credits: countsOrNull(parsed.details.credits),
          }
        : {
            ...NO_DETAIL,
            request_id: parsed.details.request_id,
            dimension: parsed.details.dimension,
            expires_at: parsed.details.expires_at,
          };
    case 'approval':
      return {
        ...NO_DETAIL,
        request_id: parsed.details.request_id,
        request_kind: 'approval',
        tool: parsed.details.tool || null,
        expires_at: parsed.details.expires_at,
      };
    case 'gate-opened':
      return {
        ...NO_DETAIL,
        request_id: parsed.details.request_id,
        request_kind: 'approval',
        gate_open_until: parsed.details.period_end,
      };
    case 'gate-changed':
      return {
        ...NO_DETAIL,
        gate: parsed.details.gate,
        gate_before: parsed.details.gate_before,
      };
    case 'limits-changed':
      return { ...NO_DETAIL, limits: { ...parsed.details } };
    case 'resources-created':
      return {
        ...NO_DETAIL,
        tool: parsed.details.tool || null,
        created_refs: [...parsed.details.refs],
      };
    case 'permission-added':
    case 'permission-removed':
      return { ...NO_DETAIL, permission: { ...parsed.details } };
    case 'mission-changed':
      return { ...NO_DETAIL, mission_change: missionChangeClauses(parsed.details) };
    case 'rotation':
      return {
        ...NO_DETAIL,
        token_prefix: parsed.details.token_prefix,
        replaced_prefix: parsed.details.replaced_prefix ?? null,
      };
    case 'revocation':
      return {
        ...NO_DETAIL,
        tokens_revoked: parsed.details.tokens_revoked,
        token_prefix: parsed.details.token_prefix ?? null,
      };
  }
}

/**
 * The kind of request a refused call points to. The budget drops a claim on
 * `budget-exhausted` and an approval request on `approval-required`
 * (`MissionLogService.requestFor`, `server/budget`); no other refusal carries a request.
 */
function requestKindOfRefusal(code: string): RequestKind | null {
  if (code === 'budget-exhausted') return 'claim';
  if (code === 'approval-required') return 'approval';
  return null;
}

/** The risk of the event's own column, then those a call event lists. */
function riskIdsOf(event: EventRecord, parsed: MissionLogEventDetails | null): RiskId[] {
  const ids =
    parsed && (parsed.kind === 'call-allowed' || parsed.kind === 'call-refused')
      ? [...parsed.details.risk_ids]
      : [];
  if (event.riskId && !ids.includes(event.riskId)) ids.unshift(event.riskId);
  return ids;
}

/**
 * The fields of an event the page shows; the rest of `details` is not surfaced.
 * `holder` is the event's token holder with its label resolved by the caller
 * (`null`: the event names none).
 */
export function eventView(
  event: EventRecord,
  actorEmail: string | null,
  holder: MissionLogHolderView | null = null,
): MissionLogEventView {
  const parsed = parseEventDetails(event.kind, event.details);
  return {
    id: event.id,
    ts: event.ts,
    kind: event.kind,
    risk_ids: riskIdsOf(event, parsed),
    actor_email: actorEmail,
    holder,
    ...detailFields(parsed),
  };
}

/**
 * What the budget still counts: from the earliest start of the rights' current periods to
 * the latest end. The mission's own period is its anchor and never ends, so it bounds nothing.
 */
function countedWindow(state: {
  readonly period: { readonly start: string; readonly end: string | null };
  readonly periods: ReadonlyMap<string, { readonly start: string; readonly end: string | null }>;
}): { start: string; end: string | null } {
  const periods = [...state.periods.values()];
  if (periods.length === 0) return { start: state.period.start, end: state.period.end };
  const start = periods.reduce((min, p) => (p.start < min ? p.start : min), periods[0]!.start);
  const end = periods.some((p) => p.end === null)
    ? null
    : periods.reduce((max, p) => (p.end! > max ? p.end! : max), periods[0]!.end!);
  return { start, end };
}
