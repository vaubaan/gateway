/**
 * The read side of the requests (spec §4.2 "Request inbox"): the inbox, the waiting
 * list, the creator's view of one request, and the summary every answer carries. The
 * access rule of `RequestService` holds here: a request is read by the creator of its
 * mission only (`own`), and the sealed arguments of an approval request are opened in
 * `view()` alone, while it is open.
 */
import { shownArguments } from './masked-arguments';
import { servicePagesOf } from './service-pages';
import { serializeSlice } from '@vaubaan/policy-engine';
import type { CallAuditEntry } from '@vaubaan/gateway-core';
import {
  lineKeyOf,
  type MissionPolicyEntry,
  type PolicyLineKey,
  type RecordedRefusalCode,
  type RequestSort,
  type RiskId,
} from '@vaubaan/shared';

import {
  budgetMissionOf,
  deriveMissionState,
  missionUsageReader,
  type MissionLogService,
} from '../budget';
import type { Subject } from '../authority';
import { isSelfResource } from '../config';
import { InvariantError } from '../store/errors';
import { reaches } from '../store/reach';
import { toIso } from '../store/clock';
import type {
  AccountRecord,
  ApprovalRecord,
  EventRecord,
  MissionRecord,
  RequestRecord,
} from '../store/types';
import { answersRequest, serviceOfRequest } from './answerers';
import { findReach } from './reach-finding';
import { approvalOptions } from './approval';
import { claimOptions } from './claim';
import { toolTitleOf } from '../services/tool-titles';
import { askedBy, REFUSED_CALL_KIND } from './asker';
import { eventLineOf } from './events';
import { effectiveState } from './state';
import { requestUrl } from './url';
import { requestActionsOf, riskLabelOf } from './catalog-words';
import {
  LABEL_NOTE,
  MISSION_LOG_EVENTS_SHOWN,
  type GrantedApproval,
  type RequestServiceDeps,
  type OwnedRequest,
  type RequestSummary,
  type RiskBudgetLine,
  type RequestAsker,
  type WaitingItem,
  type TouchedRiskLine,
  type ApprovalGateLine,
  type ApprovalView,
  type LabelView,
  type GrantActionView,
  type SortResourceView,
  type RefusedCallView,
  type ReachFinding,
  type ReachFound,
  type ReachResourceView,
  type ViewResult,
  type CalledResource,
} from './request-shapes';
import {
  claimPeriodOf,
  closedAt,
  requestLines,
  entryOfLine,
  entriesOfRequest,
  claimLineOf,
  situationOf,
  approvalSituationOf,
} from './request-lines';

export class RequestReads {
  private readonly budget: Pick<MissionLogService, 'usageOf'>;

  constructor(private readonly deps: RequestServiceDeps) {
    this.budget = deps.budget ?? missionUsageReader(deps.store.missionLogs);
  }

  /**
   * Open requests touching an account this user answers for, oldest first (spec §3.6,
   * §4.2).
   */
  private async openFor(user: Subject): Promise<RequestRecord[]> {
    const accounts = await this.deps.bells.accountIdsOf(user);
    const own = await this.deps.store.requests.listOpenForAccounts(accounts);
    const reach = await this.answeredBy(user, await this.deps.store.requests.listOpenReach());
    return [...own, ...reach].sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  }

  /** The "reach this resource" requests among `requests` that `user` answers (spec §3.6). */
  private async answeredBy(user: Subject, requests: readonly RequestRecord[]) {
    const kept: RequestRecord[] = [];
    for (const request of requests) {
      const mission = await this.deps.store.missions.getById(request.missionId);
      if (mission && (await answersRequest(this.answerers(), user, request, mission))) {
        kept.push(request);
      }
    }
    return kept;
  }

  private answerers() {
    return {
      store: this.deps.store,
      registry: this.deps.registry,
      isUser: (user: Subject, account: AccountRecord) => this.deps.bells.isUser(user, account),
    };
  }

  /** Open requests of the accounts this user uses, which they answer, oldest first (spec §4.2). */
  async inbox(user: Subject): Promise<RequestSummary[]> {
    const now = this.deps.clock.now();
    const open = await this.openFor(user);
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
          await this.resourceName(request),
        ),
      );
    }
    return summaries;
  }

  /** The badge of the "Requests" entry of the application bar. */
  async openCount(user: Subject): Promise<number> {
    const now = this.deps.clock.now();
    const open = await this.openFor(user);
    return open.filter((request) => effectiveState(request, now) === 'open').length;
  }

  /**
   * "Waiting for you": the inbox, each request with who asked and what is left of
   * the permissions it is about (spec §4.2). Oldest first, like `inbox`. Read-only:
   * the same access rule — the open requests of the accounts the user answers for.
   */
  async waiting(user: Subject): Promise<WaitingItem[]> {
    const now = this.deps.clock.now();
    const open = await this.openFor(user);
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
        request: this.summaryOf(
          request,
          mission,
          now,
          await this.resourceOf(request),
          await this.resourceName(request),
        ),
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
   * The requests of the accounts this user answers for that are no longer open and
   * were answered — or expired — at or after `since`, most recent first. What
   * "Answered today" counts.
   */
  async answered(user: Subject, since: Date): Promise<RequestSummary[]> {
    const now = this.deps.clock.now();
    const from = since.getTime();
    const accounts = await this.deps.bells.accountIdsOf(user);
    const closed = [
      ...(await this.deps.store.requests.listClosedForAccounts(accounts, toIso(since))),
      ...(await this.answeredBy(
        user,
        await this.deps.store.requests.listClosedReach(toIso(since)),
      )),
    ];
    const missions = new Map<string, MissionRecord | null>();
    const summaries: RequestSummary[] = [];
    for (const request of closed) {
      let mission = missions.get(request.missionId);
      if (mission === undefined) {
        mission = await this.deps.store.missions.getById(request.missionId);
        missions.set(request.missionId, mission);
      }
      if (!mission) continue;
      const summary = this.summaryOf(request, mission, now);
      if (summary.state === 'open') continue;
      if (Date.parse(closedAt(summary)) >= from) summaries.push(summary);
    }
    return summaries.sort((a, b) => closedAt(b).localeCompare(closedAt(a)));
  }

  /** The view of one request, for a user of the account it touches (spec §3.6). */
  async view(user: Subject, requestId: string): Promise<ViewResult> {
    const owned = await this.answerable(user, requestId);
    if (!owned) return { outcome: 'forbidden' };
    const { request, mission } = owned;
    const now = this.deps.clock.now();
    const summary = this.summaryOf(
      request,
      mission,
      now,
      await this.resourceOf(request),
      await this.resourceName(request),
    );
    if (request.sort === 'add-label') {
      return {
        outcome: 'ok',
        view: await this.labelView(user, request, mission, summary, now),
      };
    }
    if (request.sort === 'grant-action' || request.sort === 'sort-resource') {
      return { outcome: 'ok', view: await this.sortingView(request, mission, summary, now) };
    }
    if (request.sort === 'reach-resource') {
      return { outcome: 'ok', view: await this.reachView(user, request, mission, summary, now) };
    }
    if (request.sort === 'approve-call') {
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
        sort: 'reset-counter',
        request: summary,
        mission: {
          id: mission.id,
          name: mission.name,
          state: state.kind,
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
   * The view of "grant this action" (the label, the action, the label's other missions) or of
   * "sort this resource" (the resource, the labels of its type, where it is now), read off the
   * account now (`SortingRequests`).
   */
  private async sortingView(
    request: RequestRecord,
    mission: MissionRecord,
    summary: RequestSummary,
    now: Date,
  ): Promise<GrantActionView | SortResourceView> {
    const state = deriveMissionState(budgetMissionOf(mission), [], now);
    const account = request.accountId
      ? await this.deps.store.accounts.getById(request.accountId)
      : null;
    const common = {
      request: summary,
      mission: { id: mission.id, name: mission.name, state: state.kind, period_seconds: null },
      asker: await this.askerOf(request),
      reason: request.reason,
      account: { id: request.accountId ?? '', name: account?.displayName ?? '' },
    };
    const facts = this.deps.sortingRequests;
    if (request.sort === 'grant-action') {
      const { accountId } = request;
      const lines = await Promise.all(
        request.lines.map(async (line) => ({
          action: { risk_id: line.riskId, label: this.labelOf(line.riskId) },
          facts:
            facts && accountId
              ? await facts.grantFacts(accountId, line.holdingId, line.riskId, mission.id)
              : null,
        })),
      );
      return { sort: 'grant-action', ...common, lines };
    }
    const sorted =
      facts && request.accountId && request.resourceId
        ? await facts.sortFacts(request.accountId, request.resourceId)
        : null;
    const picked =
      sorted?.placed && request.accountId
        ? this.deps.store.accountSorting.pickedLabels(mission.id, request.accountId)
        : [];
    return {
      sort: 'sort-resource',
      ...common,
      facts: sorted,
      in_mission: sorted?.placed ? picked.includes(sorted.placed.id) : false,
    };
  }

  /**
   * Where the reader's own accounts of the tool's service hold the resource a "reach this
   * resource" cites (`ReachFinding`): never another person's account, so a resource the reader
   * does not see reads as one that does not exist. Read anew at each opening and each answer.
   * The account the agent named is the only one looked at; else the reader's accounts the
   * mission holds come first (reached on any of them wins), then the others, each offered.
   */
  async reachFindingOf(
    user: Subject,
    request: RequestRecord,
    mission: MissionRecord,
  ): Promise<{ finding: ReachFinding; accounts: AccountRecord[] }> {
    const service = serviceOfRequest(this.deps, request);
    const accounts = (await this.deps.bells.accountsOf(user)).filter(
      (a) => a.service === service && a.status !== 'revoked',
    );
    const ref = request.cited?.ref ?? '';
    if (service !== null && isSelfResource(this.deps.selfResources ?? [], service, ref)) {
      return { finding: { kind: 'instance' }, accounts };
    }
    const finding = this.deps.sortingRequests
      ? await findReach(this.deps.sortingRequests, accounts, request, mission, ref)
      : ({ kind: 'not-found' } as const);
    return { finding, accounts };
  }

  /** The view of "reach this resource": what the reader's own accounts hold of it (spec §3.4). */
  private async reachView(
    user: Subject,
    request: RequestRecord,
    mission: MissionRecord,
    summary: RequestSummary,
    now: Date,
  ): Promise<ReachResourceView> {
    const state = deriveMissionState(budgetMissionOf(mission), [], now);
    const { finding, accounts } = await this.reachFindingOf(user, request, mission);
    const canAddLabel = await this.reachesMission(user, mission);
    const grantable = (f: ReachFound) => f.kind !== 'label' || canAddLabel;
    const canGrant =
      finding.kind === 'choose'
        ? finding.candidates.some(grantable)
        : 'facts' in finding && grantable(finding);
    return {
      sort: 'reach-resource',
      request: summary,
      mission: { id: mission.id, name: mission.name, state: state.kind, period_seconds: null },
      asker: await this.askerOf(request),
      reason: request.reason,
      cited: request.cited ?? { type: 'resource', ref: '' },
      finding,
      accounts: accounts.map((a) => ({ id: a.id, name: a.displayName })),
      can_grant: canGrant && state.kind !== 'revoked',
      can_add_label: canAddLabel,
      call: await this.sealedCallOf(request, mission, now),
    };
  }

  /**
   * Whether `user` reaches `mission` now (`reaches`: active, a user of each of its accounts):
   * who may say yes to "add this label", which is an edit of the mission (spec §3.4).
   */
  async reachesMission(user: Subject, mission: MissionRecord): Promise<boolean> {
    const record = await this.deps.store.users.getById(user.id);
    return reaches(mission, record, new Set(await this.deps.bells.accountIdsOf(user)));
  }

  /**
   * The view of "add this label": the label, the reason the agent gave, the refused call in
   * clear while the request is open — its arguments sealed as an approval's are, opened only
   * here, for a user of the account.
   */
  private async labelView(
    user: Subject,
    request: RequestRecord,
    mission: MissionRecord,
    summary: RequestSummary,
    now: Date,
  ): Promise<LabelView> {
    const state = deriveMissionState(budgetMissionOf(mission), [], now);
    const account = request.accountId
      ? await this.deps.store.accounts.getById(request.accountId)
      : null;
    return {
      sort: 'add-label',
      request: summary,
      mission: { id: mission.id, name: mission.name, state: state.kind, period_seconds: null },
      asker: await this.askerOf(request),
      events: [],
      reason: request.reason,
      account: { id: request.accountId ?? '', name: account?.displayName ?? '' },
      account_joins: !mission.accounts.some((a) => a.accountId === request.accountId),
      can_grant: await this.reachesMission(user, mission),
      call: await this.sealedCallOf(request, mission, now),
      note: LABEL_NOTE,
    };
  }

  /** The refused call sealed on the request, in clear while it is open, for one who answers it. */
  private async sealedCallOf(
    request: RequestRecord,
    mission: MissionRecord,
    now: Date,
  ): Promise<RefusedCallView> {
    const open = effectiveState(request, now) === 'open';
    const openArguments = open
      ? await this.deps.store.requests.getArguments({
          missionId: mission.id,
          requestId: request.id,
        })
      : null;
    const tool = request.tool ?? '';
    return {
      tool,
      fingerprint: request.fingerprint ?? '',
      // Secrets shown as a fingerprint, a value too long to read cut; the replay is whole.
      arguments: shownArguments(this.deps.registry, tool, openArguments),
      arguments_erased: !open,
      service_pages: servicePagesOf(this.deps.registry, tool, openArguments),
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
      refusalCode: 'approval-required',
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
      sort: 'approve-call',
      request: summary,
      mission: {
        id: mission.id,
        name: mission.name,
        state: state.kind,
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
        touches: audited?.parts
          ? audited.parts.map((part) => ({
              action: part.action,
              action_label: this.labelOf(part.action),
              resource: part.resource,
              resource_name: part.name ?? null,
            }))
          : null,
        slices: audited ? touchedOf(audited) : null,
        risks,
        service_pages: servicePagesOf(this.deps.registry, tool, openArguments),
      },
      gate: { policy: firstGate.policy },
      gates,
      approval: approval ? grantedOf(approval, now) : null,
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
   * named by its token. Reads the refused calls recorded since the request was dropped
   * (a replay is refused again and points to the same request).
   */
  private async askerOf(request: RequestRecord): Promise<RequestAsker | null> {
    // A refusal outside the budget leaves no mission log event: its audit entry names the key.
    if (request.sort !== 'reset-counter' && request.sort !== 'approve-call') {
      const audited = await this.refusedCallOf(request);
      if (!audited) return null;
      return {
        holder: audited.token_holder,
        agent_label: audited.agent_label,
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
    return {
      holder: asked.holder,
      agent_label: asked.agent_label,
      tool: asked.tool,
      refused_calls: asked.refused_calls,
    };
  }

  /**
   * The request and its mission when `user` is a user of the account the request
   * touches (spec §3.6); otherwise `null`. A request of the old model touches no account:
   * nobody answers it.
   */
  async answerable(user: Subject, requestId: string): Promise<OwnedRequest | null> {
    const request = await this.answerableRequest(user, requestId);
    if (!request) return null;
    const mission = await this.deps.store.missions.getById(request.missionId);
    if (!mission) return null;
    return { request, mission };
  }

  /** The request when `user` answers it (spec §3.6): a user of the account it touches, or of the mission's for "reach this resource". */
  private async answerableRequest(user: Subject, requestId: string): Promise<RequestRecord | null> {
    const reach = await this.deps.store.requests.getById(requestId);
    if (reach?.sort === 'reach-resource') {
      return (await this.answeredBy(user, [reach])).length > 0 ? reach : null;
    }
    const found = await this.requestAndAccount(requestId);
    if (!found || !(await this.deps.bells.isUser(user, found.account))) return null;
    return found.request;
  }

  private async requestAndAccount(
    requestId: string,
  ): Promise<{ request: RequestRecord; account: AccountRecord } | null> {
    const request = await this.deps.store.requests.getById(requestId);
    if (!request?.accountId) return null;
    const account = await this.deps.store.accounts.getById(request.accountId);
    return account ? { request, account } : null;
  }

  /**
   * The resource the call of an approval request resolved to: the pipeline wrote
   * it on the audit entry of the refused call, keyed by the tool and the
   * fingerprint the request holds. `null` for a claim.
   */
  private async resourceOf(request: RequestRecord): Promise<CalledResource | null> {
    const call = await this.refusedCallOf(request);
    if (!call?.resource_ref) return null;
    return { ref: call.resource_ref, name: call.resource_name ?? null };
  }

  /**
   * The audit entry of the refused call a request was raised by: keyed by the tool and the
   * fingerprint the request holds and the refusal its sort answers. `null` for a reset, whose
   * row keeps no call.
   */
  private async refusedCallOf(request: RequestRecord) {
    const code = REFUSAL_OF_SORT[request.sort];
    if (code === null || !request.tool || !request.fingerprint) return null;
    return this.deps.store.audit.latestCall({
      missionId: request.missionId,
      tool: request.tool,
      argumentsHash: request.fingerprint,
      refusalCode: code,
    });
  }

  summaryOf(
    request: RequestRecord,
    mission: { readonly id: string; readonly name: string },
    now: Date,
    /** `resourceOf(request)`, on the reads that head a page with the call. */
    resource: CalledResource | null = null,
    /** "Sort this resource": the resource's name, on the reads that look it up. */
    resourceName: string | null = null,
  ): RequestSummary {
    return {
      id: request.id,
      sort: request.sort,
      state: effectiveState(request, now),
      risk_id: request.riskId,
      risk_label: request.riskId === null ? '' : this.labelOf(request.riskId),
      risks: request.riskIds.map((riskId) => ({ risk_id: riskId, label: this.labelOf(riskId) })),
      actions: requestActionsOf(this.deps.registry, request.riskIds),
      created_at: request.createdAt,
      expires_at: request.expiresAt,
      decided_at: request.decidedAt,
      decision: request.decision,
      url: requestUrl(this.deps.publicUrl, request.id),
      mission: { id: mission.id, name: mission.name },
      tool: request.tool,
      label:
        request.labelId === null ? null : { id: request.labelId, name: this.labelName(request) },
      resource:
        request.sort === 'sort-resource' && request.resourceId !== null
          ? { id: request.resourceId, name: resourceName }
          : null,
      reason: request.reason,
      call:
        request.sort !== 'reset-counter' && request.tool
          ? {
              tool: request.tool,
              title: toolTitleOf(this.deps.registry, request.tool),
              resource: resource?.ref ?? null,
              resource_name: resource?.name ?? null,
            }
          : null,
    };
  }

  /** The name of the label a request asks for, as the account calls it now (root: `root`). */
  private labelName(request: RequestRecord): string | null {
    if (request.labelId === null || request.accountId === null) return null;
    const label = this.deps.store.accountSorting
      .sortingOf(request.accountId)
      .labels.find((l) => l.id === request.labelId);
    if (!label) return null;
    return label.builtin === 'root' ? 'root' : label.name;
  }

  /** The name of the resource a "sort this resource" is about, as the account lists it now. */
  private async resourceName(request: RequestRecord): Promise<string | null> {
    if (request.sort !== 'sort-resource' || !request.resourceId || !request.accountId) return null;
    const listed = await this.deps.store.accounts.listResources(request.accountId);
    return listed.find((r) => r.id === request.resourceId)?.displayName ?? null;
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

  private labelOf(riskId: RiskId): string {
    return riskLabelOf(this.deps.registry, riskId);
  }
}

/**
 * The refusal a request of each sort answers, under which the audit keeps its refused call;
 * `null` for a reset, whose row keeps no call (its claim's tool is read off the mission log).
 */
const REFUSAL_OF_SORT: Readonly<Record<RequestSort, RecordedRefusalCode | null>> = {
  'reach-resource': 'label-not-in-mission',
  'sort-resource': 'resource-unsorted',
  'add-label': 'label-not-in-mission',
  'grant-action': 'action-not-granted',
  'reset-counter': null,
  'approve-call': 'approval-required',
};

/** A granted approval as a page shows it: usable, consumed or expired at `now`. */
function grantedOf(approval: ApprovalRecord, now: Date): GrantedApproval {
  return {
    id: approval.id,
    expires_at: approval.expiresAt,
    consumed_at: approval.consumedAt,
    state: approval.consumedAt
      ? 'consumed'
      : Date.parse(approval.expiresAt) <= now.getTime()
        ? 'expired'
        : 'usable',
  };
}

/** What an audited call touched, as the request view lists it: its parts, else its slices. */
function touchedOf(audited: Pick<CallAuditEntry, 'parts' | 'slices_executed'>): readonly string[] {
  return audited.parts
    ? audited.parts.map((part) => `${part.action} · ${part.resource}`)
    : audited.slices_executed.map(serializeSlice);
}
