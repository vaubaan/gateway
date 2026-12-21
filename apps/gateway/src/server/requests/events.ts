/**
 * One line per mission log event, for a user's view of a request (spec §3.4, §3.6:
 * the request page shows the mission log history). Pure and total: an event kind this
 * module does not know (a later feature's) reads as its bare kind.
 *
 * Event details are written by the budget's `MissionLogService` (calls, request
 * drops), the `MissionService` (rotation, revocation) and the
 * `RequestService` (decisions, expiry); see the handbooks of each. They are
 * read through `parseEventDetails` (`@vaubaan/shared`) only: an event whose
 * stored details do not have the shape of its kind reads as a line without
 * detail, never as a throw.
 */
import {
  parseEventDetails,
  type ApprovalEventDetails,
  type CallAllowedEventDetails,
  type CallRefusedEventDetails,
  type ExtensionEventDetails,
  type Iso8601,
  type RequestEventDetails,
  type RevocationEventDetails,
  type RiskId,
  type RotationEventDetails,
} from '@vaubaan/shared';

import { describeMissionChange } from '../../lib/missions/change-words';

export interface MissionLogEventLike {
  readonly id: string;
  readonly ts: Iso8601;
  readonly kind: string;
  readonly riskId: RiskId | null;
  readonly actorUserId: string | null;
  readonly details: Readonly<Record<string, unknown>> | null;
}

export interface MissionLogEventLine {
  readonly id: string;
  readonly at: Iso8601;
  readonly kind: string;
  readonly risk_id: RiskId | null;
  readonly summary: string;
  /**
   * The stored details of the event, as its writer built them (`MissionLogEventDetails`):
   * what a page words the event from (`parseEventDetails`). Never arguments — an event
   * holds a tool name and a fingerprint.
   */
  readonly details: Readonly<Record<string, unknown>> | null;
}

const RESET_LINE =
  'A user of the account reset the period for the claimed risk: its counter is back to zero';
const ROTATION_LINE = 'A mission token was rotated';
const TOKEN_ISSUED_LINE = 'A mission token was issued';
const REVOCATION_LINE = 'The mission was revoked';
const TOKEN_REVOKED_LINE = 'One token of the mission was revoked';

/**
 * A `rotation` event is a token issued under a name: a rotation when it replaced the
 * previous token of that name, a new token otherwise. An event stored before tokens had a
 * holder (no `holder`) was always a rotation.
 */
function describeRotation(details: RotationEventDetails): string {
  const first = Boolean(details.holder) && !details.replaced_prefix;
  return first ? TOKEN_ISSUED_LINE : ROTATION_LINE;
}

/** One token revoked on its own names it; without a prefix the whole mission was revoked. */
function describeRevocation(details: RevocationEventDetails): string {
  return details.token_prefix ? TOKEN_REVOKED_LINE : REVOCATION_LINE;
}

function describeCall(
  verb: string,
  details: CallAllowedEventDetails | CallRefusedEventDetails,
): string {
  const tool = details.tool || 'a tool';
  const code = 'refusal_code' in details ? details.refusal_code : null;
  const label = details.agent_label;
  return [`${verb} ${tool}`, code ? `(${code})` : null, label ? `by “${label}”` : null]
    .filter((part) => part !== null)
    .join(' ');
}

/** `claim`, `approval request`: the sort as a sentence names it. */
const NAME_OF_SORT: Readonly<Record<RequestEventDetails['request_sort'], string>> = {
  'reach-resource': 'request to reach a resource',
  'sort-resource': 'request to sort a resource',
  'add-label': 'request for a label',
  'grant-action': 'request for an action',
  'reset-counter': 'claim',
  'approve-call': 'approval request',
};

function describeRequest(details: RequestEventDetails): string {
  const kind = NAME_OF_SORT[details.request_sort];
  if ('state' in details) {
    if (details.state === 'expired') return `The ${kind} expired unanswered`;
    if (details.reason === 'moot') {
      return `The ${kind} was closed, no longer needed: the mission already holds the label`;
    }
    return details.reason === 'mission-changed'
      ? `The ${kind} was closed: the creator removed the permission it was about`
      : `A user of the account refused the ${kind}`;
  }
  if (details.request_sort === 'grant-action')
    return 'A refused call asked a user of the account for one more action';
  if (details.request_sort === 'add-label')
    return 'A refused call asked a user of the account for one more label';
  if (details.request_sort === 'sort-resource')
    return 'A refused call asked a user of the account to sort a resource';
  if (details.request_sort === 'reach-resource')
    return 'A refused call asked the users of the mission’s accounts to reach a resource';
  if (details.request_sort === 'reset-counter')
    return 'A claim was dropped in the account users’ inbox';
  const risks = details.risk_ids?.length ?? 1;
  return `An approval request for ${details.tool || 'a tool'} was dropped in the account users’ inbox${coveringRisks(risks)}`;
}

/** Said only when one request or approval covers several gated risks of the call. */
function coveringRisks(count: number): string {
  return count > 1 ? `, covering the ${count} gated risks of the call` : '';
}

function describeApproval(details: ApprovalEventDetails): string {
  const risks = details.risk_ids?.length ?? 1;
  return `A user of the account approved one ${details.tool || 'call'}${coveringRisks(risks)}, usable until ${details.expires_at}`;
}

function describeExtension(details: ExtensionEventDetails): string {
  if (details.dimension === 'expiry') {
    return `A user of the account extended the expiry to ${details.expires_at}`;
  }
  const { amount } = details;
  return `A user of the account gave back ${amount} ${amount === 1 ? 'action' : 'actions'} for the period`;
}

/** The line of an event whose stored details cannot be read: the kind, no detail. */
function describeWithoutDetails(kind: string): string {
  switch (kind) {
    case 'call-allowed':
      return 'Allowed a tool';
    case 'call-refused':
      return 'Refused a tool';
    case 'request':
      return 'A request changed state';
    case 'reset':
      return RESET_LINE;
    case 'extension':
      return 'A user of the account extended the mission';
    case 'approval':
      return 'A user of the account approved an action';
    case 'limits-changed':
      return 'The creator changed the limits of a risk';
    case 'resources-created':
      return 'Created a resource';
    case 'permission-added':
      return 'The creator added a risk to the mission';
    case 'permission-removed':
      return 'The creator removed a risk from the mission';
    case 'mission-changed':
      return 'The creator changed the mission';
    case 'rotation':
      return ROTATION_LINE;
    case 'revocation':
      return REVOCATION_LINE;
    default:
      return kind;
  }
}

export function describeEvent(event: MissionLogEventLike): string {
  const parsed = parseEventDetails(event.kind, event.details);
  if (!parsed) return describeWithoutDetails(event.kind);
  switch (parsed.kind) {
    case 'call-allowed':
      return describeCall('Allowed', parsed.details);
    case 'call-refused':
      return describeCall('Refused', parsed.details);
    case 'request':
      return describeRequest(parsed.details);
    case 'reset':
      return RESET_LINE;
    case 'extension':
      return describeExtension(parsed.details);
    case 'approval':
      return describeApproval(parsed.details);
    case 'limits-changed': {
      const d = parsed.details;
      return `The creator changed the limits: quota ${d.quota_before} → ${d.quota}, rate ${d.rate_limit_max_before} → ${d.rate_limit_max} per window`;
    }
    case 'resources-created':
      return `Reached what it created with ${parsed.details.tool}: ${parsed.details.refs.join(', ')}`;
    case 'permission-added': {
      const d = parsed.details;
      return `The creator added the risk: quota ${d.quota}, rate ${d.rate_limit_max} per ${d.rate_window_seconds} s, gate ${d.gate}`;
    }
    case 'permission-removed':
      return 'The creator removed the risk from the mission';
    case 'mission-changed':
      return describeMissionChange(parsed.details);
    case 'rotation':
      return describeRotation(parsed.details);
    case 'revocation':
      return describeRevocation(parsed.details);
  }
}

export function eventLineOf(event: MissionLogEventLike): MissionLogEventLine {
  return {
    id: event.id,
    at: event.ts,
    kind: event.kind,
    risk_id: event.riskId,
    summary: describeEvent(event),
    details: event.details,
  };
}
