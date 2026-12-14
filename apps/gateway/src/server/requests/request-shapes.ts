/**
 * What the requests surface answers: the summaries, the views of each kind of request and
 * the results of a decision (`RequestService`, `RequestReads`), with the dependencies both
 * share. Values only.
 */
import type { ServicePage } from './service-pages';
import type { RequestAction } from './catalog-words';
import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import type {
  Gate,
  Iso8601,
  MissionTokenKind,
  RequestKind,
  RequestStatus,
  RiskId,
} from '@vaubaan/shared';

import type { CurrentPeriod, MissionState, MissionLogService } from '../budget';
import type { AccountValidators, MissionGrounds } from '../authority';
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

/** What a validator's yes to a permission request does, and what it leaves alone (spec §3.3 bis). */
export const PERMISSION_NOTE =
  'A yes lets this one call run once, exactly as sent, for the agent that asked. The label is unchanged: to allow this action for good, an owner edits the label.';

export const LABEL_NOTE =
  'A yes adds this label to the mission, as its creator could by editing it: the agent then reaches every resource the label holds, with the rights the label carries. The mission’s history shows the change under your name.';

export const ACCOUNT_NOTE =
  'A yes adds this account to the mission with the label you pick, as its creator could by editing it: the agent then reaches every resource the label holds, with the rights the label carries. The mission’s history shows the change under your name.';

/** How many mission log events the creator's view shows, most recent first. */
export const MISSION_LOG_EVENTS_SHOWN = 20;

/** What the requests read of the validators of an account (spec §3.6). */
export type RequestValidators = Pick<
  AccountValidators,
  'isValidator' | 'accountsAnsweredBy' | 'ownersOf' | 'accountsUsableBy'
>;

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
   * Judges a validator's yes to a request for one more label as the creator's own edit
   * (`MissionService.judgeLabelGrant`): the requests never judge a mission edit themselves.
   * Absent, a request for a label is not answered here (`unsupported-kind`).
   */
  readonly labelGrants?: Pick<MissionService, 'judgeLabelGrant'>;
  /** Derives `orphaned` on every mission read (handbook authority). */
  readonly grounds: Pick<MissionGrounds, 'derive'>;
  /**
   * Who answers the requests of each account (spec §3.6): a request is read, answered and
   * listed by the validators of the account it touches, and nobody else.
   */
  readonly validators: RequestValidators;
  /** `approvals.expiry` of the configuration: how long a granted approval stays usable. */
  readonly approvalValiditySeconds: number;
  /** Risk labels come from the plugins' catalogs, the single service list. */
  readonly registry: Pick<PluginRegistry, 'get'>;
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
  readonly kind: RequestKind;
  /** As of now: an open request past its expiry reads `expired`. */
  readonly state: RequestStatus;
  /** The claimed risk; for an approval request, the first of `risks`. */
  readonly risk_id: RiskId;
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
  /** A request for one more label: the label asked for, by name (`null` once deleted). */
  readonly label: { readonly id: string; readonly name: string | null } | null;
  /** A request for one more account: the service asked one more account of. */
  readonly service: { readonly id: string; readonly name: string } | null;
}

/** The call of an approval request, from what the gateway already knows of it. */
export interface RequestCall {
  readonly tool: string;
  /** `ServicePlugin.toolTitles`: "Merge a pull request"; `null` when the plugin gives none. */
  readonly title: string | null;
  /**
   * The resource the refused call resolved to, as the audit recorded it
   * (`resource_ref`: `acme-org/app`); `null` when the call names none, when the
   * entry is gone, and on the reads that do not look it up (a list of answered
   * requests, the answer to a decision).
   */
  readonly resource: string | null;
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
  /** `null` on a call recorded before tokens had a holder. */
  readonly token_kind: MissionTokenKind | null;
  /** The member's user id; `null` for a named token, and when the holder is unknown. */
  readonly user_id: string | null;
  /**
   * A member's display name, else their email, else their id; a named token's
   * name; `null` when the event names no holder.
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
  readonly expires_at: Iso8601 | null;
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
  readonly kind: 'claim';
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
  /** The slices the call touches, in their wire form; `null` when the audit holds no entry. */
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
  readonly kind: 'approval';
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

export interface PermissionView {
  readonly kind: 'permission';
  readonly request: RequestSummary;
  readonly mission: RequestMissionView;
  readonly asker: RequestAsker | null;
  readonly events: readonly MissionLogEventLine[];
  readonly reason: string;
  /** The refused call: its tool and its arguments in clear while the request is open. */
  readonly call: {
    readonly tool: string;
    readonly fingerprint: string;
    readonly arguments: unknown;
    readonly arguments_erased: boolean;
    /** Links to the service's own pages for what the arguments name (`servicePagesOf`). */
    readonly service_pages: ApprovalCall['service_pages'];
  };
  /** Set once a validator said yes: the single-use approval of this one call. */
  readonly approval: GrantedApproval | null;
  /** How long a yes stays usable (`approvals.expiry`), in seconds. */
  readonly approval_valid_seconds: number;
  /** What a yes does, and what it leaves alone (spec §3.3 bis). */
  readonly note: string;
}
/** A validator's view of a request for one more label (spec §3.3 bis). */
export interface LabelView {
  readonly kind: 'label';
  readonly request: RequestSummary;
  readonly mission: RequestMissionView;
  readonly asker: RequestAsker | null;
  readonly events: readonly MissionLogEventLine[];
  readonly reason: string;
  /** The account the label is of. */
  readonly account: { readonly id: string; readonly name: string };
  /** The refused call: its tool and its arguments in clear while the request is open. */
  readonly call: PermissionView['call'];
  /** What a yes does (spec §3.3 bis). */
  readonly note: string;
}
/** A validator's view of a request for one more account of a service (spec §3.3 bis). */
export interface AccountView {
  readonly kind: 'account';
  readonly request: RequestSummary;
  readonly mission: RequestMissionView;
  readonly asker: RequestAsker | null;
  readonly events: readonly MissionLogEventLine[];
  readonly reason: string;
  /** The service the agent asked one more account of. */
  readonly service: { readonly id: string; readonly name: string };
  /**
   * The accounts the request reaches that this validator answers for, each with the labels a
   * yes may give; once granted, the account it added.
   */
  readonly accounts: readonly {
    readonly id: string;
    readonly name: string;
    readonly labels: readonly { readonly id: string; readonly name: string }[];
  }[];
  /** What a yes does (spec §3.3 bis). */
  readonly note: string;
}
export type RequestView = ClaimView | ApprovalView | PermissionView | LabelView | AccountView;

export type ViewResult =
  | { readonly outcome: 'ok'; readonly view: RequestView }
  /**
   * Not a validator of the request's account, or no such request: one answer. An owner
   * of the account also reads who answered it, once someone did; anyone else, `null`.
   */
  | { readonly outcome: 'forbidden'; readonly answered_by: string | null };

export type DecideResult =
  | { readonly ok: true; readonly request: RequestSummary }
  | { readonly ok: false; readonly reason: 'forbidden' }
  | { readonly ok: false; readonly reason: 'not-open'; readonly state: RequestStatus }
  | { readonly ok: false; readonly reason: 'unsupported-kind'; readonly kind: RequestKind }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly problem: ClaimProblem | ApprovalProblem;
    };
