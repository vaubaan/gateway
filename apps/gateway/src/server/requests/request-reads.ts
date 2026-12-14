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
import {
  lineKeyOf,
  type MissionPolicyEntry,
  type PolicyLineKey,
  type RiskId,
} from '@vaubaan/shared';

import {
  budgetMissionOf,
  deriveMissionState,
  missionUsageReader,
  type MissionLogService,
} from '../budget';
import type { Subject } from '../authority';
import { InvariantError } from '../store/errors';
import { toIso } from '../store/clock';
import type {
  AccountRecord,
  ApprovalRecord,
  EventRecord,
  MissionRecord,
  RequestRecord,
} from '../store/types';
import { approvalOptions } from './approval';
import { claimOptions } from './claim';
import { toolTitleOf } from '../services/tool-titles';
import { askedBy, REFUSED_CALL_KIND } from './asker';
import { eventLineOf } from './events';
import { effectiveState } from './state';
import { requestUrl } from './url';
import { requestActionsOf, riskLabelOf } from './catalog-words';
import { accountsAskedOf } from './account-asks';
import { singleResourceOf } from '../accounts/label-placement';
import { isSelfResource } from '../config';
import {
  ACCOUNT_NOTE,
  LABEL_NOTE,
  PERMISSION_NOTE,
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
  type ViewResult,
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
    const accounts = await this.deps.validators.accountsAnsweredBy(user);
    const touching = await this.deps.store.requests.listOpenForAccounts(accounts);
    const asks = await this.asksFor(user, await this.deps.store.requests.listOpenAccountAsks());
    return [...touching, ...asks].sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  }

  /**
   * Of the requests for one more account, those reaching an account `user` answers for
   * (spec §3.6): a request reaching no account, or only accounts of other validators, is
   * nobody's here.
   */
  private async asksFor(user: Subject, asks: readonly RequestRecord[]): Promise<RequestRecord[]> {
    const mine: RequestRecord[] = [];
    for (const ask of asks) {
      if ((await accountsAskedOf(this.deps, user, ask)).length > 0) mine.push(ask);
    }
    return mine;
  }

  /** Open requests awaiting this user as a validator, oldest first (spec §4.2). */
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
   * The requests of the accounts this user answers for that are no longer open and
   * were answered — or expired — at or after `since`, most recent first. What
   * "Answered today" counts.
   */
  async answered(user: Subject, since: Date): Promise<RequestSummary[]> {
    const now = this.deps.clock.now();
    const from = since.getTime();
    const accounts = await this.deps.validators.accountsAnsweredBy(user);
    const closed = [
      ...(await this.deps.store.requests.listClosedForAccounts(accounts, toIso(since))),
      ...(await this.asksFor(
        user,
        await this.deps.store.requests.listClosedAccountAsks(toIso(since)),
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

  /** A validator's view of one request (spec §3.6). */
  async view(user: Subject, requestId: string): Promise<ViewResult> {
    const owned = await this.answerable(user, requestId);
    if (!owned)
      return { outcome: 'forbidden', answered_by: await this.answererFor(user, requestId) };
    const { request, mission } = owned;
    const now = this.deps.clock.now();
    const summary = this.summaryOf(request, mission, now, await this.resourceOf(request));
    if (request.kind === 'account') {
      const details = await this.deps.store.requests.permissionDetails(request.id);
      const state = deriveMissionState(budgetMissionOf(mission), [], now);
      const accounts = await accountsAskedOf(this.deps, user, request);
      const decided =
        request.decision?.resolution === 'grant' ? String(request.decision.account_id) : null;
      return {
        outcome: 'ok',
        view: {
          kind: 'account',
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
          service: summary.service ?? { id: '', name: '' },
          // What a validator picks from: the user's labels and "account", never "open"; "no
          // label" is not a label, and the instance's own resources are in none. On an account
          // of one resource, "account" is not offered either.
          accounts: await Promise.all(
            accounts
              .filter((a) => decided === null || a.id === decided)
              .map(async (a) => {
                const single = singleResourceOf(
                  this.deps.registry.get(a.service)?.plugin.paths,
                  await this.deps.store.accounts.listResources(a.id),
                  (r) => isSelfResource(this.deps.selfResources ?? [], a.service, r.ref),
                );
                return {
                  id: a.id,
                  name: a.displayName,
                  labels: this.deps.store.accountSorting
                    .sortingOf(a.id)
                    .labels.filter(
                      (l) => l.builtin !== 'open' && !(single !== null && l.builtin === 'account'),
                    )
                    .map((l) => ({ id: l.id, name: l.name })),
                };
              }),
          ),
          note: ACCOUNT_NOTE,
        },
      };
    }
    if (request.kind === 'permission' || request.kind === 'label') {
      const details = await this.deps.store.requests.permissionDetails(request.id);
      const state = deriveMissionState(budgetMissionOf(mission), [], now);
      const open = effectiveState(request, now) === 'open';
      // Sealed as an approval request's are, opened only here: for a validator, while open.
      const openArguments = open
        ? await this.deps.store.requests.getArguments({
            missionId: mission.id,
            requestId: request.id,
          })
        : null;
      const tool = request.tool ?? '';
      const missionView = {
        id: mission.id,
        name: mission.name,
        state: state.kind,
        expires_at: mission.expiresAt,
        period_seconds: null,
      };
      const call = {
        tool,
        fingerprint: request.fingerprint ?? '',
        // Secrets shown as a fingerprint, a value too long to read cut; the replay is whole.
        arguments: shownArguments(this.deps.registry, tool, openArguments),
        arguments_erased: !open,
        service_pages: servicePagesOf(this.deps.registry, tool, openArguments),
      };
      if (request.kind === 'label') {
        const account = request.accountId
          ? await this.deps.store.accounts.getById(request.accountId)
          : null;
        return {
          outcome: 'ok',
          view: {
            kind: 'label',
            request: summary,
            mission: missionView,
            asker: await this.askerOf(request),
            events: [],
            reason: details?.reason ?? '',
            account: { id: request.accountId ?? '', name: account?.displayName ?? '' },
            call,
            note: LABEL_NOTE,
          },
        };
      }
      const approval =
        request.state === 'granted'
          ? await this.deps.store.approvals.getByRequest(request.id)
          : null;
      return {
        outcome: 'ok',
        view: {
          kind: 'permission',
          request: summary,
          mission: missionView,
          asker: await this.askerOf(request),
          events: [],
          reason: details?.reason ?? '',
          call,
          approval: approval ? grantedOf(approval, now) : null,
          approval_valid_seconds: this.deps.approvalValiditySeconds,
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
   * its holder named. Reads the refused calls recorded since the request was dropped
   * (a replay is refused again and points to the same request).
   */
  private async askerOf(request: RequestRecord): Promise<RequestAsker | null> {
    if (request.kind === 'permission' || request.kind === 'label') {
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

  /**
   * The request and its mission when `user` is a validator of the account the request
   * touches (spec §3.6); otherwise `null`. A request of the old model touches no account:
   * nobody answers it.
   */
  async answerable(user: Subject, requestId: string): Promise<OwnedRequest | null> {
    const request = await this.answerableRequest(user, requestId);
    if (!request) return null;
    const stored = await this.deps.store.missions.getById(request.missionId);
    if (!stored) return null;
    // `orphaned` is derived, never stored: the view and every decision read the
    // mission as the creator's authority makes it at this instant.
    return { request, mission: await this.deps.grounds.derive(stored) };
  }

  /** The request when `user` answers it: for one more account, one of the accounts it reaches. */
  private async answerableRequest(user: Subject, requestId: string): Promise<RequestRecord | null> {
    const request = await this.deps.store.requests.getById(requestId);
    if (request?.kind === 'account') {
      return (await accountsAskedOf(this.deps, user, request)).length > 0 ? request : null;
    }
    const found = await this.requestAndAccount(requestId);
    if (!found || !(await this.deps.validators.isValidator(user, found.account))) return null;
    return found.request;
  }

  /**
   * Who answered a request, for an owner of its account who is not one of its validators:
   * the one thing the page tells them beyond its sentence. `null` for anyone else, and
   * while the request waits.
   */
  private async answererFor(user: Subject, requestId: string): Promise<string | null> {
    // A request for one more account names no account: who answered is told to its validators only.
    const found = await this.requestAndAccount(requestId);
    const answerer = found?.request.decidedByUserId;
    if (!found || !answerer) return null;
    if (!(await this.deps.validators.ownersOf(found.account)).includes(user.id)) return null;
    const person = await this.deps.store.users.getById(answerer);
    return person ? (person.displayName ?? person.email) : null;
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
  private async resourceOf(request: RequestRecord): Promise<string | null> {
    if (request.kind === 'claim' || request.kind === 'account') return null;
    if (!request.tool || !request.fingerprint) return null;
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
      service:
        request.service === null
          ? null
          : {
              id: request.service,
              name: this.deps.registry.get(request.service)?.plugin.displayName ?? request.service,
            },
      call:
        request.kind !== 'claim' && request.kind !== 'account' && request.tool
          ? {
              tool: request.tool,
              title: toolTitleOf(this.deps.registry, request.tool),
              resource,
            }
          : null,
    };
  }

  /** The name of the label a request asks for, as the account calls it now. */
  private labelName(request: RequestRecord): string | null {
    if (request.labelId === null || request.accountId === null) return null;
    const label = this.deps.store.accountSorting
      .sortingOf(request.accountId)
      .labels.find((l) => l.id === request.labelId);
    return label?.name ?? null;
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
