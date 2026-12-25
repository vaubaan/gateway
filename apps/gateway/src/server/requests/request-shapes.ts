/**
 * What the requests surface answers: the summaries, the views of each kind of request and
 * the results of a decision (`RequestService`, `RequestReads`), with the dependencies both
 * share. Values only.
 */
import type { ServicePage } from './service-pages';
import type { RequestAction } from './catalog-words';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import type { Gate, Iso8601, RequestSort, RequestStatus, RiskId } from '@vaubaan/shared';

import type { CurrentPeriod, MissionState, MissionLogService } from '../budget';
import type { AccountBells } from '../authority';
import type { CeilingCheck } from '../limits';
import type { Logger } from '../logging';
import type { SelfResource } from '../config';
import type { Store } from '../store';
import type { Clock } from '../store/clock';
import type { MissionRecord, RequestRecord } from '../store/types';
import type { ApprovalOption, ApprovalProblem } from './approval';
import type { ClaimOption, ClaimProblem } from './claim';
import type { MissionLogEventLine } from './events';
import type { NotificationEvents } from '../notifications/events';
import type { MissionService } from '../missions/mission-service';
import type { GrantFacts, SortFacts, SortingRequests } from '../accounts/sorting-requests';

export const LABEL_NOTE =
  'A yes adds this label to the mission, as its creator could by editing it: the agent then reaches every resource the label holds, with the rights the label carries. The mission’s history shows the change under your name.';

/** How many mission log events the creator's view shows, most recent first. */
export const MISSION_LOG_EVENTS_SHOWN = 20;

/** What the requests read of the users of an account, who answer its requests (spec §3.6). */
export type RequestAnswerers = Pick<AccountBells, 'isUser' | 'accountIdsOf' | 'accountsOf'>;

export interface RequestServiceDeps {
  readonly store: Pick<
    Store,
    | 'requests'
    | 'missions'
    | 'missionLogs'
    | 'approvals'
    | 'audit'
    | 'auditWriter'
    | 'users'
    | 'accounts'
    | 'accountSorting'
  >;
  /**
   * Judges a user's yes to a request for one more label as that user's own edit
   * (`MissionService.judgeLabelGrant`): the requests never judge a mission edit themselves.
   * Absent, a request to add a label is not answered here (`unsupported-sort`).
   */
  readonly labelGrants?: Pick<MissionService, 'judgeLabelGrant'>;
  /**
   * What a yes to "grant this action" or "sort this resource" writes, as the answering user's
   * own edit of the account's sorting, and what their pages read of it (`SortingRequests`).
   * Absent, those sorts are not answered here (`unsupported-sort`).
   */
  readonly sortingRequests?: Pick<
    SortingRequests,
    'grantFacts' | 'prepareGrant' | 'sortFacts' | 'prepareSort' | 'refusalOf' | 'findOnAccounts'
  >;
  /**
   * Who answers the requests of each account (spec §3.6): a request is read, answered and
   * listed by the users of the account it touches, and nobody else.
   */
  readonly bells: RequestAnswerers;
  /** `approvals.expiry` of the configuration: how long a granted approval stays usable. */
  readonly approvalValiditySeconds: number;
  /** Risk labels come from the plugins' catalogs, the single service list; a tool names its service. */
  readonly registry: Pick<PluginRegistry, 'get' | 'serviceForTool'>;
  /** The instance's own resources (`config.selfResources`): never an account's one resource. */
  readonly selfResources?: readonly SelfResource[];
  /** `InstanceConfig.publicUrl` — the origin of every request URL. */
  readonly publicUrl: URL;
  readonly clock: Clock;
  readonly logger: Logger;
  /**
   * The budget's "load counters, derive state" read (`MissionLogService.usageOf`).
   * Defaults to the same read over `store.missionLogs`, for a module wired before
   * the `MissionLogService` exists.
   */
  readonly budget?: Pick<MissionLogService, 'usageOf'>;
  /**
   * The `limits.active_missions` ceiling (spec §4.3 bis): a new end granted to an
   * ended mission adds an active one. Absent: no ceiling.
   */
  readonly ceilings?: CeilingCheck;
  /**
   * Told of each request a decision or the expiry took out of the inbox, after its write
   * (spec §4.2 bis "A request was answered"); default: nobody.
   */
  readonly notifications?: Pick<NotificationEvents, 'requestAnswered'>;
}

export interface OwnedRequest {
  readonly request: RequestRecord;
  readonly mission: MissionRecord;
}

export interface RequestSummary {
  readonly id: string;
  readonly sort: RequestSort;
  /** As of now: an open request past its expiry reads `expired`. */
  readonly state: RequestStatus;
  /**
   * A reset's risk; for an approval, the first of `risks`. `null` for a sort about no action
   * ("add this label", "sort this resource").
   */
  readonly risk_id: RiskId | null;
  /** The label of `risk_id`; empty when it is `null`. */
  readonly risk_label: string;
  /**
   * Every risk the request is about: the one risk of a claim, every gated risk of the
   * call for an approval request (spec §3.5 "one request covers the call").
   */
  readonly risks: readonly { readonly risk_id: RiskId; readonly label: string }[];
  /** The macro-actions of `risks`, each once: what a permission request asks, in their words. */
  readonly actions: readonly RequestAction[];
  readonly created_at: Iso8601;
  readonly expires_at: Iso8601;
  readonly decided_at: Iso8601 | null;
  /** The creator's answer (`resolution`, amounts, dates); `null` while open. */
  readonly decision: Readonly<Record<string, unknown>> | null;
  /** `<public_url>/r/<id>` — the URL the refusal carried. */
  readonly url: string;
  readonly mission: { readonly id: string; readonly name: string };
  /** Approval requests: the tool of the call. Never its arguments. */
  readonly tool: string | null;
  /**
   * Approval requests: what the agent wants to do, as a page heads it — the
   * tool, its title when the plugin gives one, and the resource the call
   * resolved to. `null` for a claim. Never the arguments.
   */
  readonly call: RequestCall | null;
  /**
   * "Add this label": the label asked for; "grant this action": the label the action is asked
   * for; by name (`null` once deleted).
   */
  readonly label: { readonly id: string; readonly name: string | null } | null;
  /** "Sort this resource": the resource, by name (`null` once it left the account). */
  readonly resource: { readonly id: string; readonly name: string | null } | null;
  /** The agent's reason, its own text; `null` until it gives one. */
  readonly reason: string | null;
}

/** The call of an approval request, from what the gateway already knows of it. */
export interface RequestCall {
  readonly tool: string;
  /** `ServicePlugin.toolTitles`: "Merge a pull request"; `null` when the plugin gives none. */
  readonly title: string | null;
  /**
   * The ref of the resource the refused call resolved to, as the audit recorded it
   * (`resource_ref`: `acme-org/app`, Railway's `9d6150be-…:1dc0622b-…`); `null` when the
   * call names none, when the entry is gone, and on the reads that do not look it up (a list
   * of answered requests, the answer to a decision).
   */
  readonly resource: string | null;
  /**
   * Its name when the call was decided (`audit.resource_name`, migration 0084:
   * `api/production`); `null` when the account did not list it, or the entry predates it.
   * A page heads the call with it, the ref beside it in small type.
   */
  readonly resource_name: string | null;
}

/** One part of a call, as the request page reads it. */
export interface TouchedPart {
  readonly action: RiskId;
  /** The action's label in the plugin's catalog (`Redeploy a service`). */
  readonly action_label: string;
  readonly resource: string;
  /** The resource's name when the call was decided (`AuditPart.name`); `null`: none known. */
  readonly resource_name: string | null;
}

/** The resource a request's call resolved to: its ref and its name then (`null`: none known). */
export interface CalledResource {
  readonly ref: string;
  readonly name: string | null;
}

export interface RiskBudgetLine {
  readonly risk_id: RiskId;
  /** The holding of the line (risk model §4.7). */
  readonly holding_id: string;
  readonly label: string;
  readonly quota: number;
  readonly consumed: number;
  /** Clamped at zero. */
  readonly remaining: number;
}

/**
 * Who asked (spec §8): the holder of the token the refused call presented —
 * authenticated — and the label the agent gave itself — a claim. Read from the
 * mission log's `call-refused` events (`asker.ts`); the holder is named for a page.
 */
export interface RequestAsker {
  /**
   * The token's name, as stored (a member token's user id on a call recorded before
   * migration 0071); `null` when the event names no holder.
   */
  readonly holder: string | null;
  readonly agent_label: string | null;
  /** The tool of the refused call (a claim's row does not keep it). */
  readonly tool: string | null;
  /** Calls refused with this request in their refusal, the first one included. */
  readonly refused_calls: number;
}

/** The mission of a request, as its creator's view names it. */
export interface RequestMissionView {
  readonly id: string;
  readonly name: string;
  readonly state: MissionState['kind'];
  /** Length of a period of the mission's limits, in seconds; `null` for a one-off mission. */
  readonly period_seconds: number | null;
}

/**
 * One line of "Waiting for you" (the home and the inbox): the request, who asked,
 * and what is left of each permission it is about in the mission's current period.
 * Never the arguments of the call: those are read on the request's own page.
 */
export interface WaitingItem {
  readonly request: RequestSummary;
  /** `null` when no event of the mission log points to the request any more. */
  readonly asker: RequestAsker | null;
  /** One line per risk of the request still in the mission's policy, in the request's order. */
  readonly budget: readonly RiskBudgetLine[];
  readonly period: CurrentPeriod;
  /** `null` for a one-off mission: its limits do not reset. */
  readonly period_seconds: number | null;
}

export interface ClaimView {
  readonly sort: 'reset-counter';
  readonly request: RequestSummary;
  readonly mission: RequestMissionView;
  /** Who asked; `null` when the mission log holds no trace of the refused call. */
  readonly asker: RequestAsker | null;
  readonly period: CurrentPeriod;
  /** The claimed risk; `null` when it left the policy since. */
  readonly risk: RiskBudgetLine | null;
  readonly other_risks: readonly RiskBudgetLine[];
  /** Last events of the mission log, most recent first. */
  readonly events: readonly MissionLogEventLine[];
  /** The four actions with their consequence; empty once the request is not open. */
  readonly options: readonly ClaimOption[];
}

/** A risk the call of an approval request touches, with its budget and its gate now. */
export interface TouchedRiskLine extends RiskBudgetLine {
  /** `approval` when a call touching the risk asks the creator now; `auto` otherwise. */
  readonly gate: Gate;
}

/** The precise action an approval request asks about (spec §3.5). */
export interface ApprovalCall {
  readonly tool: string;
  /** Canonical fingerprint of the arguments: what the approval is bound to. */
  readonly fingerprint: string;
  /**
   * The arguments in clear, for the creator, while the request is open. `null` once
   * the request is decided or expired: the sealed copy is erased then and only the
   * fingerprint remains.
   */
  readonly arguments: unknown;
  readonly arguments_erased: boolean;
  /**
   * What the call touches, as a person reads it: each part's action by its label and its
   * resource by its name then; `null` for a 5.x entry (slices only) and when the audit holds
   * no entry.
   */
  readonly touches: readonly TouchedPart[] | null;
  /**
   * The same in its technical form, folded on the page: an SDK 6 call's parts
   * (`action · ref`), a 5.x call's slices in their wire form; `null` when the audit holds no
   * entry.
   */
  readonly slices: readonly string[] | null;
  /** Every risk the call counts against, the gated one included. */
  readonly risks: readonly TouchedRiskLine[];
  /** Pages of the service showing what the call would do (a push's comparison); empty once erased. */
  readonly service_pages: readonly ServicePage[];
}

/** The gate of one risk an approval request covers, as the mission holds it now. */
export interface ApprovalGateLine {
  readonly risk_id: RiskId;
  /** The holding of the line (risk model §4.7). */
  readonly holding_id: string;
  readonly label: string;
  readonly policy: Gate | null;
}

/** The approval a grant produced, as the creator follows it. */
export interface GrantedApproval {
  readonly id: string;
  readonly expires_at: Iso8601;
  readonly consumed_at: Iso8601 | null;
  readonly state: 'usable' | 'consumed' | 'expired';
}

export interface ApprovalView {
  readonly sort: 'approve-call';
  readonly request: RequestSummary;
  readonly mission: RequestMissionView;
  /** Who asked; `null` when the mission log holds no trace of the refused call. */
  readonly asker: RequestAsker | null;
  readonly period: CurrentPeriod;
  readonly call: ApprovalCall;
  /** The gate of the request's first risk now: its label's. */
  readonly gate: { readonly policy: Gate | null };
  /** The gate of every risk the request covers, in its order (`gate` is the first). */
  readonly gates: readonly ApprovalGateLine[];
  /** Set once the request was granted with an approval. */
  readonly approval: GrantedApproval | null;
  /** How long a yes stays usable (`approvals.expiry`), in seconds. */
  readonly approval_valid_seconds: number;
  /** Last events of the mission log, most recent first. */
  readonly events: readonly MissionLogEventLine[];
  /** The three actions with their consequence; empty once the request is not open. */
  readonly options: readonly ApprovalOption[];
}

/** The refused call of "add this label": its tool and its arguments in clear while open. */
export interface RefusedCallView {
  readonly tool: string;
  readonly fingerprint: string;
  readonly arguments: unknown;
  readonly arguments_erased: boolean;
  /** Links to the service's own pages for what the arguments name (`servicePagesOf`). */
  readonly service_pages: ApprovalCall['service_pages'];
}

/** A user's view of "add this label" (spec §3.3 bis, §3.4). */
export interface LabelView {
  readonly sort: 'add-label';
  readonly request: RequestSummary;
  readonly mission: RequestMissionView;
  readonly asker: RequestAsker | null;
  readonly events: readonly MissionLogEventLine[];
  /** The agent's reason, its own text; `null` until it gives one. */
  readonly reason: string | null;
  /** The account the label is of. */
  readonly account: { readonly id: string; readonly name: string };
  /** The label's account is not in the mission yet: a yes brings it, and who reaches changes. */
  readonly account_joins: boolean;
  /**
   * The reader may say yes: they reach the mission (a user of each of its accounts) besides
   * being a user of the label's account. Any user of that account reads the request and may
   * refuse it.
   */
  readonly can_grant: boolean;
  readonly call: RefusedCallView;
  /** What a yes does (spec §3.4). */
  readonly note: string;
}

/** A user's view of "grant this action" (spec §3.4). */
export interface GrantActionView {
  readonly sort: 'grant-action';
  readonly request: RequestSummary;
  readonly mission: RequestMissionView;
  readonly asker: RequestAsker | null;
  readonly reason: string | null;
  readonly account: { readonly id: string; readonly name: string };
  /**
   * Each action asked for in the label its part landed in, in the request's order: one line
   * for a call refused in one label on one action, several for a call reaching several labels
   * (spec §3.3 bis). A yes grants them all.
   */
  readonly lines: readonly GrantLineView[];
}

/** One line of a "grant this action": the action and the label it is asked for. */
export interface GrantLineView {
  /** The action asked for, in the catalog's words. */
  readonly action: { readonly risk_id: RiskId; readonly label: string };
  /** The label, its other missions and the right's starting values; `null`: the label is gone. */
  readonly facts: GrantFacts | null;
}

/** A user's view of "sort this resource" (spec §3.4). */
export interface SortResourceView {
  readonly sort: 'sort-resource';
  readonly request: RequestSummary;
  readonly mission: RequestMissionView;
  readonly asker: RequestAsker | null;
  readonly reason: string | null;
  readonly account: { readonly id: string; readonly name: string };
  /** The resource, the labels it may go to, where it is now; `null`: it left the account. */
  readonly facts: SortFacts | null;
  /** Whether the label the resource is in now is one this mission holds. */
  readonly in_mission: boolean;
}
/** One of the reader's accounts that lists the resource a "reach this resource" cites. */
export interface ReachFound {
  readonly kind: 'label' | 'unsorted' | 'reached';
  readonly account: { readonly id: string; readonly name: string };
  readonly facts: SortFacts;
}
/**
 * What the reader's own accounts of the service hold of a "reach this resource" (ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it), read when they open it,
 * on the account the agent named alone if it named one, else on the reader's accounts the
 * mission holds first:
 * - `label`: in a label the mission does not hold; a yes adds that label;
 * - `unsorted`: in Unsorted; a yes sorts it into one of the account's labels;
 * - `reached`: the mission reaches it already (created since, or never listed when refused); a
 *   rediscovery of the reader's accounts first, then a yes that writes nothing;
 * - `choose`: on none the mission holds, but on several of the reader's other accounts, each
 *   `label` or `unsorted`: the reader picks one, none is picked for them, and a yes touches it
 *   alone;
 * - `not-found`: none of the reader's accounts lists it, whether it exists elsewhere or not;
 * - `instance`: a resource of this instance; it cannot be granted.
 * Only a refusal answers the last two.
 */
export type ReachFinding =
  | ReachFound
  | { readonly kind: 'choose'; readonly candidates: readonly ReachFound[] }
  | { readonly kind: 'not-found' | 'instance' };

/** A user's view of "reach this resource" (spec §3.4). */
export interface ReachResourceView {
  readonly sort: 'reach-resource';
  readonly request: RequestSummary;
  readonly mission: RequestMissionView;
  readonly asker: RequestAsker | null;
  readonly reason: string | null;
  /** The type and the ref the agent's call gave, as it gave them. */
  readonly cited: { readonly type: string; readonly ref: string };
  readonly finding: ReachFinding;
  /** The reader's accounts of the service, each one they may rediscover. */
  readonly accounts: readonly { readonly id: string; readonly name: string }[];
  /** The reader may say yes to what `finding` offers (a label is added only by one who reaches the mission). */
  readonly can_grant: boolean;
  /** The reader reaches the mission, so may add a label to it: which `choose` candidates they may pick. */
  readonly can_add_label: boolean;
  readonly call: RefusedCallView;
}

export type RequestView =
  ClaimView | ApprovalView | LabelView | GrantActionView | SortResourceView | ReachResourceView;

export type ViewResult =
  | { readonly outcome: 'ok'; readonly view: RequestView }
  /** Not a user of the request's account, or no such request: one answer. */
  | { readonly outcome: 'forbidden' };

export type DecideResult =
  | { readonly ok: true; readonly request: RequestSummary }
  | { readonly ok: false; readonly reason: 'forbidden' }
  | { readonly ok: false; readonly reason: 'not-open'; readonly state: RequestStatus }
  | { readonly ok: false; readonly reason: 'unsupported-sort'; readonly sort: RequestSort }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly problem: ClaimProblem | ApprovalProblem;
    };
