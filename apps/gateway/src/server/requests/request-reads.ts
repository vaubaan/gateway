/**
 * The read side of the requests (spec §4.2 "Request inbox"): the inbox, the waiting
 * list, the creator's view of one request, and the summary every answer carries. The
 * access rule of `RequestService` holds here: a request is read by the creator of its
 * mission only (`own`), and the sealed arguments of an approval request are opened in
 * `view()` alone, while it is open.
 */
import { shownArguments } from './masked-arguments';
import { servicePagesOf } from './service-pages';
import { serializeSlice, unqualifyRiskId } from '@vaubaan/policy-engine';
import {
  lineKeyOf,
  type MissionPolicyEntry,
  type PolicyLineKey,
  type RiskCatalog,
  type RiskId,
} from '@vaubaan/shared';

import {
  budgetMissionOf,
  deriveMissionState,
  missionUsageReader,
  type MissionLogService,
} from '../budget';
import type { Subject } from '../authority';
import { enumerateCatalog } from '../../lib/missions/catalog-view';
import { InvariantError } from '../store/errors';
import type { EventRecord, MissionRecord, RequestRecord } from '../store/types';
import { approvalOptions } from './approval';
import { claimOptions } from './claim';
import { toolTitleOf } from '../services/tool-titles';
import { askedBy, REFUSED_CALL_KIND } from './asker';
import { eventLineOf } from './events';
import { effectiveState } from './state';
import { requestUrl } from './url';
import {
  PERMISSION_NOTE,
  MISSION_LOG_EVENTS_SHOWN,
  type RequestServiceDeps,
  type OwnedRequest,
  type RequestSummary,
  type RiskBudgetLine,
  type RequestAsker,
  type WaitingItem,
  type TouchedRiskLine,
  type ApprovalGateLine,
  type ApprovalView,
  type ViewResult,
} from './request-shapes';
import {
  claimPeriodOf,
  closedAt,
  serviceOf,
  requestLines,
  entryOfLine,
  entriesOfRequest,
  claimLineOf,
  situationOf,
  approvalSituationOf,
} from './request-lines';

export class RequestReads {
  // single-process only by nature: a per-process memo of a pure function of one
  // catalog. Keyed by the catalog, never by service id: activating another version
  // swaps the registered plugin without a restart, and its labels must follow.
  private readonly labels = new WeakMap<RiskCatalog, ReadonlyMap<RiskId, string>>();

  private readonly budget: Pick<MissionLogService, 'usageOf'>;

  constructor(private readonly deps: RequestServiceDeps) {
    this.budget = deps.budget ?? missionUsageReader(deps.store.missionLogs);
  }

  /** Open requests awaiting this user as creator, oldest first (spec §4.2). */
  async inbox(user: Subject): Promise<RequestSummary[]> {
    const now = this.deps.clock.now();
    const open = await this.deps.store.requests.listOpenForCreator(user.id);
    const names = new Map<string, string>();
    const summaries: RequestSummary[] = [];
    for (const request of open) {
      if (effectiveState(request, now) !== 'open') continue;
      let name = names.get(request.missionId);
      if (name === undefined) {
        name = (await this.deps.store.missions.getById(request.missionId))?.name ?? '';
        names.set(request.missionId, name);
      }
      summaries.push(
        this.summaryOf(
          request,
          { id: request.missionId, name },
          now,
          await this.resourceOf(request),
        ),
      );
    }
    return summaries;
  }

  /** The badge of the "Requests" entry of the application bar. */
  async openCount(user: Subject): Promise<number> {
    const now = this.deps.clock.now();
    const open = await this.deps.store.requests.listOpenForCreator(user.id);
    return open.filter((request) => effectiveState(request, now) === 'open').length;
  }

  /**
   * "Waiting for you": the inbox, each request with who asked and what is left of
   * the permissions it is about (spec §4.2). Oldest first, like `inbox`. Read-only:
   * the same access rule — the creator's open requests and nothing else.
   */
  async waiting(user: Subject): Promise<WaitingItem[]> {
    const now = this.deps.clock.now();
    const open = await this.deps.store.requests.listOpenForCreator(user.id);
    const missions = new Map<string, MissionRecord | null>();
    const items: WaitingItem[] = [];
    for (const request of open) {
      if (effectiveState(request, now) !== 'open') continue;
      let mission = missions.get(request.missionId);
      if (mission === undefined) {
        mission = await this.deps.store.missions.getById(request.missionId);
        missions.set(request.missionId, mission);
      }
      if (!mission) continue;
      const budget = budgetMissionOf(mission);
      const { consumed } = await this.budget.usageOf(budget, now);
      items.push({
        request: this.summaryOf(request, mission, now, await this.resourceOf(request)),
        asker: await this.askerOf(request),
        budget: entriesOfRequest(budget, request).map((entry) => this.lineOf(entry, consumed)),
        // The period of the right the request is about: the mission's own never ends.
        period: claimPeriodOf(budget, request, now),
        period_seconds: null,
      });
    }
    return items;
  }

  /**
   * The requests of this creator's missions that are no longer open and were
   * answered — or expired — at or after `since`, most recent first. What "Answered
   * today" counts.
   */
  async answered(user: Subject, since: Date): Promise<RequestSummary[]> {
    const now = this.deps.clock.now();
    const from = since.getTime();
    const summaries: RequestSummary[] = [];
    for (const mission of await this.deps.store.missions.listForCreator(user.id)) {
      for (const request of await this.deps.store.requests.listForMission(mission.id)) {
        const summary = this.summaryOf(request, mission, now);
        if (summary.state === 'open') continue;
        if (Date.parse(closedAt(summary)) >= from) summaries.push(summary);
      }
    }
    return summaries.sort((a, b) => closedAt(b).localeCompare(closedAt(a)));
  }

  /** The creator's view of one request. */
  async view(user: Subject, requestId: string): Promise<ViewResult> {
    const owned = await this.own(user, requestId);
    if (!owned) return { outcome: 'forbidden' };
    const { request, mission } = owned;
    const now = this.deps.clock.now();
    const summary = this.summaryOf(request, mission, now, await this.resourceOf(request));
    if (request.kind === 'permission') {
      const details = await this.deps.store.requests.permissionDetails(request.id);
      const state = deriveMissionState(budgetMissionOf(mission), [], now);
      return {
        outcome: 'ok',
        view: {
          kind: 'permission',
          request: summary,
          mission: {
            id: mission.id,
            name: mission.name,
            state: state.kind,
            expires_at: mission.expiresAt,
            period_seconds: null,
          },
          asker: await this.askerOf(request),
          events: [],
          reason: details?.reason ?? '',
          note: PERMISSION_NOTE,
        },
      };
    }
    if (request.kind !== 'claim') {
      return { outcome: 'ok', view: await this.approvalView(request, mission, summary, now) };
    }

    const budget = budgetMissionOf(mission);
    const { mission_log_id, state, consumed } = await this.budget.usageOf(budget, now);
    const period = claimPeriodOf(budget, request, now);
    const lines = budget.policy.map((entry) => this.lineOf(entry, consumed));
    const claimed = claimLineOf(budget, request);
    const isClaimed = (line: RiskBudgetLine): boolean =>
      claimed !== null && line.risk_id === claimed.riskId && line.holding_id === claimed.holdingId;
    const risk = lines.find(isClaimed) ?? null;
    const events = await this.lastEvents(mission_log_id);

    return {
      outcome: 'ok',
      view: {
        kind: 'claim',
        request: summary,
        mission: {
          id: mission.id,
          name: mission.name,
          state: state.kind,
          expires_at: mission.expiresAt,
          period_seconds: null,
        },
        asker: await this.askerOf(request),
        period,
        risk,
        other_risks: lines.filter((line) => !isClaimed(line)),
        events: events.map(eventLineOf),
        options:
          summary.state === 'open'
            ? claimOptions(situationOf(budget, state.kind, period, request, consumed, now))
            : [],
      },
    };
  }

  /**
   * The creator's view of an approval request: the tool, the arguments in clear
   * while the request is open, the slices and the risks the call touches with
   * what is left of each, the gate, and the three actions. Called after `own()`
   * only — this is the one place the sealed arguments are opened.
   */
  private async approvalView(
    request: RequestRecord,
    mission: MissionRecord,
    summary: RequestSummary,
    now: Date,
  ): Promise<ApprovalView> {
    const { store } = this.deps;
    const { tool, fingerprint } = request;
    if (!tool || !fingerprint) {
      throw new InvariantError(`approval request ${request.id} has no tool or fingerprint`);
    }
    const budget = budgetMissionOf(mission);
    const { mission_log_id, state, consumed } = await this.budget.usageOf(budget, now);
    // The period of the right the request is about: the mission's own never ends.
    const period = claimPeriodOf(budget, request, now);
    const open = summary.state === 'open';

    const gates: ApprovalGateLine[] = requestLines(budget, request).map((line) => ({
      risk_id: line.riskId,
      holding_id: line.holdingId,
      label: this.labelOf(line.riskId),
      policy: entryOfLine(budget, line)?.gate ?? null,
    }));
    const [firstGate] = gates;
    if (!firstGate) throw new InvariantError(`approval request ${request.id} names no risk`);

    // What the call touches is the audit's to say: the pipeline wrote the entry of
    // the refused call with its slices and risks, keyed by the same fingerprint.
    const audited = await store.audit.latestCall({
      missionId: mission.id,
      tool,
      argumentsHash: fingerprint,
      refusalCode: request.kind === 'permission' ? 'risk-not-accepted' : 'approval-required',
    });
    const touched = new Set<RiskId>([...(audited?.risks_touched ?? []), ...request.riskIds]);
    // The sets the call was judged against: the ones the audit entry names, else the
    // request's own.
    const sets = new Set(
      audited?.holding_ids && audited.holding_ids.length > 0
        ? audited.holding_ids
        : requestLines(budget, request).map((line) => line.holdingId),
    );
    const risks: TouchedRiskLine[] = budget.policy
      .filter((entry) => touched.has(entry.risk_id) && sets.has(entry.holding_id ?? ''))
      .map((entry) => ({
        ...this.lineOf(entry, consumed),
        gate: entry.gate,
      }));

    const approval =
      request.state === 'granted' ? await store.approvals.getByRequest(request.id) : null;
    const events = await this.lastEvents(mission_log_id);

    // An overdue request reads `expired` before the sweeper erases its blob:
    // nothing is opened for it either.
    const openArguments = open
      ? await store.requests.getArguments({ missionId: mission.id, requestId: request.id })
      : null;
    return {
      kind: 'approval',
      request: summary,
      mission: {
        id: mission.id,
        name: mission.name,
        state: state.kind,
        expires_at: mission.expiresAt,
        period_seconds: null,
      },
      asker: await this.askerOf(request),
      period,
      call: {
        tool,
        fingerprint,
        // Secrets shown as a fingerprint, a value too long to read cut; the replay is whole.
        arguments: shownArguments(this.deps.registry, tool, openArguments),
        arguments_erased: !open,
        slices: audited ? audited.slices_executed.map(serializeSlice) : null,
        risks,
        service_pages: servicePagesOf(this.deps.registry, tool, openArguments),
      },
      gate: { policy: firstGate.policy },
      gates,
      approval: approval
        ? {
            id: approval.id,
            expires_at: approval.expiresAt,
            consumed_at: approval.consumedAt,
            state: approval.consumedAt
              ? 'consumed'
              : Date.parse(approval.expiresAt) <= now.getTime()
                ? 'expired'
                : 'usable',
          }
        : null,
      approval_valid_seconds: this.deps.approvalValiditySeconds,
      events: events.map(eventLineOf),
      options: open
        ? approvalOptions(
            approvalSituationOf(
              budget,
              state.kind,
              { ...request, tool },
              this.deps.approvalValiditySeconds,
              requestLines(budget, request),
            ),
          )
        : [],
    };
  }

  private async lastEvents(missionLogId: string | null): Promise<EventRecord[]> {
    if (!missionLogId) return [];
    return this.deps.store.missionLogs.listEvents(missionLogId, {
      order: 'desc',
      limit: MISSION_LOG_EVENTS_SHOWN,
    });
  }

  /**
   * Who asked: the first refused call of the mission log that pointed to this request,
   * its holder named. Reads the refused calls recorded since the request was dropped
   * (a replay is refused again and points to the same request).
   */
  private async askerOf(request: RequestRecord): Promise<RequestAsker | null> {
    if (request.kind === 'permission') {
      const details = await this.deps.store.requests.permissionDetails(request.id);
      if (!details) return null;
      const member = details.holder.startsWith('member:');
      const id = details.holder.slice(member ? 7 : 6);
      const user = member ? await this.deps.store.users.getById(id) : null;
      return {
        token_kind: member ? 'member' : 'named',
        user_id: member ? id : null,
        holder: user?.email ?? id,
        agent_label: null,
        tool: request.tool,
        refused_calls: 1,
      };
    }
    if (!request.missionLogId) return null;
    const events = await this.deps.store.missionLogs.listEvents(request.missionLogId, {
      kinds: [REFUSED_CALL_KIND],
      since: request.createdAt,
    });
    const asked = askedBy(events, request.id);
    if (!asked) return null;
    const member = asked.token_kind === 'member' && asked.holder !== null;
    const user = member && asked.holder ? await this.deps.store.users.getById(asked.holder) : null;
    return {
      token_kind: asked.token_kind,
      user_id: member ? asked.holder : null,
      holder: user ? (user.displayName ?? user.email) : asked.holder,
      agent_label: asked.agent_label,
      tool: asked.tool,
      refused_calls: asked.refused_calls,
    };
  }

  /** The request and its mission when `user` is the mission's creator; otherwise `null`. */
  async own(user: Subject, requestId: string): Promise<OwnedRequest | null> {
    const request = await this.deps.store.requests.getById(requestId);
    if (!request) return null;
    const stored = await this.deps.store.missions.getById(request.missionId);
    if (!stored || stored.creatorUserId !== user.id) return null;
    // `orphaned` is derived, never stored: the view and every decision read the
    // mission as the creator's authority makes it at this instant.
    return { request, mission: await this.deps.grounds.derive(stored) };
  }

  /**
   * The resource the call of an approval request resolved to: the pipeline wrote
   * it on the audit entry of the refused call, keyed by the tool and the
   * fingerprint the request holds. `null` for a claim.
   */
  private async resourceOf(request: RequestRecord): Promise<string | null> {
    if (request.kind === 'claim' || !request.tool || !request.fingerprint) return null;
    const audited = await this.deps.store.audit.latestCall({
      missionId: request.missionId,
      tool: request.tool,
      argumentsHash: request.fingerprint,
      refusalCode: request.kind === 'permission' ? 'risk-not-accepted' : 'approval-required',
    });
    return audited?.resource_ref ?? null;
  }

  summaryOf(
    request: RequestRecord,
    mission: { readonly id: string; readonly name: string },
    now: Date,
    /** `resourceOf(request)`, on the reads that head a page with the call. */
    resource: string | null = null,
  ): RequestSummary {
    return {
      id: request.id,
      kind: request.kind,
      state: effectiveState(request, now),
      risk_id: request.riskId,
      risk_label: this.labelOf(request.riskId),
      risks: request.riskIds.map((riskId) => ({ risk_id: riskId, label: this.labelOf(riskId) })),
      created_at: request.createdAt,
      expires_at: request.expiresAt,
      decided_at: request.decidedAt,
      decision: request.decision,
      url: requestUrl(this.deps.publicUrl, request.id),
      mission: { id: mission.id, name: mission.name },
      tool: request.tool,
      call:
        request.kind !== 'claim' && request.tool
          ? {
              tool: request.tool,
              title: toolTitleOf(this.deps.registry, request.tool),
              resource,
            }
          : null,
    };
  }

  private lineOf(
    entry: MissionPolicyEntry,
    consumed: ReadonlyMap<PolicyLineKey, number>,
  ): RiskBudgetLine {
    const used = consumed.get(lineKeyOf(entry)) ?? 0;
    return {
      risk_id: entry.risk_id,
      holding_id: entry.holding_id ?? '',
      label: this.labelOf(entry.risk_id),
      quota: entry.quota,
      consumed: used,
      remaining: Math.max(0, entry.quota - used),
    };
  }

  /** The catalog label of a risk (of its base for `gmail[partners].send-to`); its id when gone. */
  private labelOf(riskId: RiskId): string {
    const service = serviceOf(riskId);
    if (!service) return riskId;
    const catalog = this.deps.registry.get(service)?.plugin.catalog;
    if (!catalog) return riskId;
    let labels = this.labels.get(catalog);
    if (!labels) {
      labels = new Map(enumerateCatalog(catalog).map((risk) => [risk.risk_id, risk.label]));
      this.labels.set(catalog, labels);
    }
    return labels.get(riskId) ?? labels.get(unqualifyRiskId(riskId)) ?? riskId;
  }
}
