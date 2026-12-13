/**
 * The answer to a permission request (spec §3.3 bis, ADR permission-request-asked-by-the-agent,
 * amendment 2026-12-13): the agent asked for one call its mission does not accept. A yes is a
 * single-use approval bound to the mission, the tool and the arguments' fingerprint, covering
 * the missing risks of that call, valid as long as any approval of a call; the mission is never
 * changed. A no records the refusal. Until labels land, the mission's creator answers.
 *
 * Applied inside the store's decision transaction, like an approval request's answer
 * (`apply-approval.ts`); the service writes the audit after the commit.
 */
import type { AdminAct } from '@vaubaan/gateway-core';
import type { Iso8601 } from '@vaubaan/shared';

import type { Subject } from '../authority';
import { InvariantError } from '../store/errors';
import type {
  ApprovalDecisionContext,
  RequestDecisionOutcome,
} from '../store/repositories/requests';
import type { ApprovalProblem } from './approval';
import type { ClaimMissionState } from './claim';

export const PERMISSION_RESOLUTIONS = ['grant', 'refuse'] as const;
export type PermissionResolution = (typeof PERMISSION_RESOLUTIONS)[number];

export type ParsedPermissionDecision =
  | { readonly ok: true; readonly resolution: PermissionResolution }
  | { readonly ok: false; readonly problem: ApprovalProblem };

/** The answer from an untrusted body: `{ resolution: 'grant' | 'refuse' }`, nothing else. */
export function parsePermissionDecision(raw: unknown): ParsedPermissionDecision {
  const invalid = (message: string): ParsedPermissionDecision => ({
    ok: false,
    problem: { code: 'invalid-decision', message },
  });
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return invalid('The decision is an object with a "resolution".');
  }
  const input = raw as Record<string, unknown>;
  const { resolution } = input;
  if (!PERMISSION_RESOLUTIONS.includes(resolution as PermissionResolution)) {
    return invalid(`"resolution" is one of: ${PERMISSION_RESOLUTIONS.join(', ')}.`);
  }
  const extra = Object.keys(input).filter((key) => key !== 'resolution');
  if (extra.length > 0) return invalid(`Unexpected field(s): ${extra.join(', ')}.`);
  return { ok: true, resolution: resolution as PermissionResolution };
}

/** Thrown inside the transaction: nothing is written, the arguments stay sealed. */
export class PermissionProblemError extends Error {
  constructor(readonly problem: ApprovalProblem) {
    super(problem.message);
    this.name = 'PermissionProblemError';
  }
}

export interface AppliedPermission extends RequestDecisionOutcome {
  readonly act: AdminAct;
  readonly after: Record<string, unknown>;
}

/** Why a yes cannot be given: the mission no longer runs any call. */
function missionProblem(state: ClaimMissionState): ApprovalProblem | null {
  if (state === 'revoked' || state === 'orphaned') {
    return {
      code: 'mission-closed',
      message: `The mission is ${state}: every call is refused whatever you approve.`,
    };
  }
  if (state === 'expired') {
    return {
      code: 'mission-expired',
      message: 'The mission is expired: every call is refused until its expiry is extended.',
    };
  }
  return null;
}

/** Runs inside the store's transaction: check, effect, event. Synchronous. */
export function applyPermission(
  ctx: ApprovalDecisionContext,
  input: {
    readonly resolution: PermissionResolution;
    readonly user: Subject;
    /** When the approval of a grant stops being usable (`approvalValiditySeconds`). */
    readonly expiresAt: Iso8601;
    readonly missionState: ClaimMissionState;
  },
): AppliedPermission {
  const { request } = ctx;
  const { tool, fingerprint, riskId } = request;
  if (input.resolution === 'refuse') {
    ctx.recordEvent({
      kind: 'request',
      riskId,
      actorUserId: input.user.id,
      details: { request_id: request.id, request_kind: request.kind, state: 'refused' },
    });
    return {
      state: 'refused',
      decision: { resolution: 'refuse' },
      act: 'request-refused',
      after: { resolution: 'refuse' },
    };
  }
  const problem = missionProblem(input.missionState);
  if (problem) throw new PermissionProblemError(problem);
  if (!tool || !fingerprint) {
    throw new InvariantError(`permission request ${request.id} has no tool or fingerprint`);
  }
  // One approval for the call: it covers every missing risk the request lists.
  const approval = ctx.createApproval(input.expiresAt);
  const granted = {
    approval_id: approval.id,
    approval_expires_at: approval.expiresAt,
    risk_ids: approval.riskIds,
  };
  ctx.recordEvent({
    kind: 'approval',
    riskId,
    actorUserId: input.user.id,
    details: {
      request_id: request.id,
      approval_id: approval.id,
      tool,
      fingerprint,
      expires_at: approval.expiresAt,
      risk_ids: approval.riskIds,
    },
  });
  return {
    state: 'granted',
    decision: { resolution: 'grant', ...granted },
    act: 'approval-granted',
    after: { resolution: 'grant', ...granted },
  };
}
