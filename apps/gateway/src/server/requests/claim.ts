/**
 * What the creator may do with a claim — pure (spec §3.4).
 *
 * Two resolutions (`ClaimResolution` of `@vaubaan/shared`):
 *
 *   reset-period    the counter of the claimed risk goes back to zero for the
 *                   mission's current period; the other risks keep what they consumed
 *   refuse          nothing changes; the risk stays exhausted until the next period
 *
 * A claim is about one risk and so is its answer (spec §3.4; ADR
 * atomic-budget-accounting): nothing a creator grants on a claim
 * reopens another risk. A claim never edits the policy either: the quota of
 * the next period is the mission's, and a permanent change goes through the
 * mission itself. The reset gives back every action consumed on the claimed risk
 * in the period; nothing gives back a chosen number of them (intent
 * decide-once-what-an-agent-may-risk-on-my-account, "Keep my mission's count").
 *
 * Browser-safe: values only, no store, no `node:` import.
 */
import type { ClaimResolution, Iso8601, RiskId } from '@vaubaan/shared';

export const CLAIM_RESOLUTIONS = [
  'reset-period',
  'refuse',
] as const satisfies readonly ClaimResolution[];

export type ClaimDecision =
  { readonly resolution: 'reset-period' } | { readonly resolution: 'refuse' };

/** Mission state as a claim sees it (`MissionState['kind']` of the budget). */
export type ClaimMissionState = 'active' | 'revoked';

/** Everything the choice depends on, read at decision time. */
export interface ClaimSituation {
  readonly now: Date;
  readonly mission_state: ClaimMissionState;
  /** End of the current period; `null` for a one-off mission. */
  readonly period_end: Iso8601 | null;
  readonly risk_id: RiskId;
  /** `null` when the risk left the mission's policy since the claim was dropped. */
  readonly quota: number | null;
  /** Actions consumed on the claimed risk in the current period. */
  readonly consumed: number;
  /** When the request itself expires (`requests.expiry` after it was dropped). */
  readonly request_expires_at: Iso8601;
}

export const CLAIM_PROBLEM_CODES = [
  'invalid-decision',
  'mission-closed',
  'risk-not-in-policy',
] as const;
export type ClaimProblemCode = (typeof CLAIM_PROBLEM_CODES)[number];

export interface ClaimProblem {
  readonly code: ClaimProblemCode;
  readonly message: string;
}

export interface ClaimOption {
  readonly resolution: ClaimResolution;
  readonly label: string;
  /** One line: what choosing it does. */
  readonly consequence: string;
  /** Why it cannot be chosen now; `null` when it can. */
  readonly unavailable: ClaimProblem | null;
}

const LABELS: Readonly<Record<ClaimResolution, string>> = {
  'reset-period': 'Reset the counter',
  refuse: 'Refuse',
};

/** `2026-10-14 09:00 UTC` — deterministic, the same on the server and in a test. */
export function formatUtc(iso: Iso8601): string {
  return `${new Date(iso).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function untilPeriodEnd(periodEnd: Iso8601 | null): string {
  return periodEnd
    ? `until the period ends (${formatUtc(periodEnd)})`
    : 'for the rest of this one-off mission';
}

function closedProblem(situation: ClaimSituation): ClaimProblem | null {
  const state = situation.mission_state;
  if (state === 'revoked') {
    return {
      code: 'mission-closed',
      message: `The mission is ${state}: every call is refused whatever its budget.`,
    };
  }
  return null;
}

/** Why the reset cannot apply at all; `null` when it can. */
function budgetProblem(situation: ClaimSituation): ClaimProblem | null {
  const closed = closedProblem(situation);
  if (closed) return closed;
  if (situation.quota === null) {
    return {
      code: 'risk-not-in-policy',
      message: `'${situation.risk_id}' is no longer accepted by the mission.`,
    };
  }
  return null;
}

/** What a reset gives back on the claimed risk, in words. */
function givenBack(consumed: number): string {
  if (consumed < 1) return 'nothing was consumed on it in this period, so nothing changes';
  return consumed === 1
    ? 'the 1 action consumed on it is given back'
    : `the ${consumed} actions consumed on it are given back`;
}

/** The two actions, always in the same order, each with its one-line consequence. */
export function claimOptions(situation: ClaimSituation): ClaimOption[] {
  const { risk_id: risk, period_end: periodEnd, consumed } = situation;
  const exhaustedUntil = untilPeriodEnd(periodEnd);
  return [
    {
      resolution: 'reset-period',
      label: LABELS['reset-period'],
      consequence: `The counter of '${risk}' goes back to zero ${exhaustedUntil}: ${givenBack(consumed)}. The other risks of the mission keep what they consumed; the policy does not change.`,
      unavailable: budgetProblem(situation),
    },
    {
      resolution: 'refuse',
      label: LABELS.refuse,
      consequence: `Nothing changes: '${risk}' stays exhausted ${exhaustedUntil}, the mission stays usable for its other risks.`,
      unavailable: null,
    },
  ];
}

/** Checks a decision against the situation; `null` when it may be applied. */
export function checkClaimDecision(
  situation: ClaimSituation,
  decision: ClaimDecision,
): ClaimProblem | null {
  switch (decision.resolution) {
    case 'refuse':
      return null;
    case 'reset-period':
      return budgetProblem(situation);
  }
}

export type ParsedClaimDecision =
  | { readonly ok: true; readonly decision: ClaimDecision }
  | { readonly ok: false; readonly problem: ClaimProblem };

function invalid(code: ClaimProblemCode, message: string): ParsedClaimDecision {
  return { ok: false, problem: { code, message } };
}

const FIELDS: Readonly<Record<ClaimResolution, readonly string[]>> = {
  'reset-period': [],
  refuse: [],
};

function isResolution(value: unknown): value is ClaimResolution {
  return typeof value === 'string' && (CLAIM_RESOLUTIONS as readonly string[]).includes(value);
}

/**
 * A decision as it arrives over HTTP: a JSON body, or the fields of the
 * page's forms (where every value is a string). Unknown keys are refused.
 */
export function parseClaimDecision(raw: unknown): ParsedClaimDecision {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return invalid('invalid-decision', 'The decision is an object with a "resolution".');
  }
  const input = raw as Record<string, unknown>;
  const resolution = input.resolution;
  if (!isResolution(resolution)) {
    return invalid('invalid-decision', `"resolution" is one of: ${CLAIM_RESOLUTIONS.join(', ')}.`);
  }
  const extra = Object.keys(input).filter(
    (key) => key !== 'resolution' && !FIELDS[resolution].includes(key),
  );
  if (extra.length > 0) {
    return invalid(
      'invalid-decision',
      `Unexpected field(s) for ${resolution}: ${extra.join(', ')}.`,
    );
  }

  switch (resolution) {
    case 'reset-period':
      return { ok: true, decision: { resolution } };
    case 'refuse':
      return { ok: true, decision: { resolution } };
  }
}
