/**
 * One line per mission log event, for a validator's view of a request (spec §3.4, §3.6:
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
  type GateChangedEventDetails,
  type GateOpenedEventDetails,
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

const RESET_LINE = 'A validator reset the period for the claimed risk: its counter is back to zero';
const ROTATION_LINE = 'A mission token was rotated';
const TOKEN_ISSUED_LINE = 'A mission token was issued';
const REVOCATION_LINE = 'The mission was revoked';
const TOKEN_REVOKED_LINE = 'One token of the mission was revoked';

/**
 * A `rotation` event is a token issued to one holder: a rotation when it replaced
 * their previous one, a first token otherwise. An event stored before tokens had a
 * holder (no `token_kind`) was always a rotation.
 */
function describeRotation(details: RotationEventDetails): string {
  const first = details.token_kind && !details.replaced_prefix;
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

/** `claim`, `approval request`: the kind as a sentence names it. */
function nameOf(kind: RequestEventDetails['request_kind']): string {
  if (kind === 'approval') return 'approval request';
  if (kind === 'permission') return 'request for one call';
  if (kind === 'label') return 'request for a label';
  if (kind === 'account') return 'request for an account';
  return kind;
}

function describeRequest(details: RequestEventDetails): string {
  const kind = nameOf(details.request_kind);
  if ('state' in details) {
    if (details.state === 'expired') return `The ${kind} expired unanswered`;
    return details.reason === 'mission-changed'
      ? `The ${kind} was closed: the creator removed the permission it was about`
      : `A validator refused the ${kind}`;
  }
  if (details.request_kind === 'permission')
    return 'The agent asked a validator to let one refused call run once';
  if (details.request_kind === 'label') return 'The agent asked a validator for one more label';
  if (details.request_kind === 'account')
    return 'The agent asked the validators of a service for one more account';
  if (details.request_kind !== 'approval') return 'A claim was dropped in the validators’ inbox';
  const risks = details.risk_ids?.length ?? 1;
  return `An approval request for ${details.tool || 'a tool'} was dropped in the validators’ inbox${coveringRisks(risks)}`;
}

/** Said only when one request or approval covers several gated risks of the call. */
function coveringRisks(count: number): string {
  return count > 1 ? `, covering the ${count} gated risks of the call` : '';
}

function describeApproval(details: ApprovalEventDetails): string {
  const risks = details.risk_ids?.length ?? 1;
  return `A validator approved one ${details.tool || 'call'}${coveringRisks(risks)}, usable until ${details.expires_at}`;
}

function describeGateOpened(details: GateOpenedEventDetails): string {
  return `A validator opened the gate until the period ends (${details.period_end})`;
}

function describeGateChanged(details: GateChangedEventDetails): string {
  return `A validator set the gate to ${details.gate} (was ${details.gate_before})`;
}

function describeExtension(details: ExtensionEventDetails): string {
  if (details.dimension === 'expiry') {
    return `A validator extended the expiry to ${details.expires_at}`;
  }
  const { amount } = details;
  return `A validator gave back ${amount} ${amount === 1 ? 'action' : 'actions'} for the period`;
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
      return 'A validator extended the mission';
    case 'approval':
      return 'A validator approved an action';
    case 'gate-opened':
      return 'A validator opened a gate for the period';
    case 'gate-changed':
      return 'A validator edited a gate';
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
    case 'gate-opened':
      return describeGateOpened(parsed.details);
    case 'gate-changed':
      return describeGateChanged(parsed.details);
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
