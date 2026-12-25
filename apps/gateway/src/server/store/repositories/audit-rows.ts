/**
 * The rows of the audit tables, as written and read: the one ordered column list of `audit`
 * and the parameters of each entry kind, the risk rows and the holding risk rows of a call.
 * Pure; `audit.ts` runs the statements.
 */
import type { AdminAuditEntry, CallAuditEntry } from '@vaubaan/gateway-core';

import type { RiskId } from '../types.ts';
import type { AuditRiskRow } from './audit.ts';
import { toJson } from './context.ts';

export interface AuditRow {
  id: string;
  ts: string;
  kind: string;
  mission_id: string | null;
  token_id: string | null;
  token_kind: string | null;
  token_holder: string | null;
  mission_log_id: string | null;
  account_id: string | null;
  resource_ref: string | null;
  resource_name: string | null;
  where_json: string | null;
  tool: string | null;
  arguments_hash: string | null;
  slices_json: string | null;
  parts_json: string | null;
  decision: string | null;
  refusal_code: string | null;
  refusal_reason: string | null;
  approval_id: string | null;
  agent_label: string | null;
  upstream_latency_ms: number | null;
  upstream_error: string | null;
  request_bytes: number | null;
  response_bytes: number | null;
  client_ip: string | null;
  client_user_agent: string | null;
  user_id: string | null;
  act: string | null;
  object_type: string | null;
  object_id: string | null;
  before_json: string | null;
  after_json: string | null;
  delegated_client_id: string | null;
  accepted_set_id: string | null;
}

export interface RiskRow {
  risk_id: string;
  accepted: number;
  touched: number;
  remaining: number | null;
}

/** The one ordered column list: SELECTs, the INSERT and its parameters derive from it. */
export const AUDIT_COLUMNS = [
  'id',
  'ts',
  'kind',
  'mission_id',
  'token_id',
  'token_kind',
  'token_holder',
  'mission_log_id',
  'account_id',
  'resource_ref',
  'where_json',
  'tool',
  'arguments_hash',
  'slices_json',
  'decision',
  'refusal_code',
  'refusal_reason',
  'approval_id',
  'agent_label',
  'upstream_latency_ms',
  'upstream_error',
  'request_bytes',
  'response_bytes',
  'client_ip',
  'client_user_agent',
  'user_id',
  'act',
  'object_type',
  'object_id',
  'before_json',
  'after_json',
  'delegated_client_id',
  'accepted_set_id',
  'parts_json',
  'resource_name',
] as const satisfies readonly (keyof AuditRow)[];
type AuditColumn = (typeof AUDIT_COLUMNS)[number];
export const COLUMNS = AUDIT_COLUMNS.join(', ');

export type SqlParams = (string | number | null)[];

/** Positional parameters in `AUDIT_COLUMNS` order; columns the entry kind does not set are null. */
function toParams(values: Partial<Record<AuditColumn, string | number | null>>): SqlParams {
  return AUDIT_COLUMNS.map((column) => values[column] ?? null);
}

export function callParams(id: string, e: CallAuditEntry, acceptedSetId: string): SqlParams {
  return toParams({
    id,
    ts: e.ts,
    kind: 'call',
    mission_id: e.mission_id,
    token_id: e.token_id,
    // History column: entries written since migration 0071 keep the token's name only.
    token_kind: null,
    token_holder: e.token_holder,
    mission_log_id: e.mission_log_id,
    account_id: e.account_id,
    resource_ref: e.resource_ref,
    resource_name: e.resource_name ?? null,
    where_json: e.where ? toJson(e.where) : null,
    tool: e.tool,
    arguments_hash: e.arguments_hash,
    slices_json: toJson(e.slices_executed),
    parts_json: e.parts ? toJson(e.parts) : null,
    decision: e.decision,
    refusal_code: e.refusal_code,
    refusal_reason: e.refusal_reason,
    approval_id: e.approval_id,
    agent_label: e.agent_label,
    upstream_latency_ms: e.upstream_latency_ms,
    upstream_error: e.upstream_error,
    request_bytes: e.request_bytes ?? null,
    response_bytes: e.response_bytes ?? null,
    client_ip: e.client_ip,
    client_user_agent: e.client_user_agent,
    accepted_set_id: acceptedSetId,
  });
}

export function adminParams(id: string, e: AdminAuditEntry): SqlParams {
  return toParams({
    id,
    ts: e.ts,
    kind: 'admin',
    user_id: e.user_id,
    act: e.act,
    object_type: e.object.type,
    object_id: e.object.id,
    before_json: toJson(e.before ?? null),
    after_json: toJson(e.after ?? null),
    // An act through the `vaubaan` plugin: the mission whose key made the call.
    mission_id: e.via_mission_id ?? null,
    delegated_client_id: e.delegated_client_id ?? null,
  });
}

export function riskToRecord(row: RiskRow): AuditRiskRow {
  return {
    riskId: row.risk_id,
    accepted: row.accepted === 1,
    touched: row.touched === 1,
    remaining: row.remaining,
  };
}

/**
 * One row per risk the call touched (a refused call's refused risk is one of them),
 * with its place in the snapshot and its remaining budget. An untouched risk has no
 * row: its remaining budget did not change, and its acceptance is in the set.
 */
export function riskRows(e: CallAuditEntry): AuditRiskRow[] {
  const accepted = new Set(e.accepted_risks_snapshot);
  return [...new Set(e.risks_touched)].sort().map((riskId) => ({
    riskId,
    accepted: accepted.has(riskId),
    touched: true,
    remaining: e.remaining_budget?.[riskId] ?? null,
  }));
}

/**
 * The rows of `audit_holding_risks` for an allowed call whose holdings were judged on
 * different risks (risk model §4.7): each holding's touched risks. None when every holding
 * was judged on every touched risk, which no row says just as well.
 */
export function holdingRiskRows(e: CallAuditEntry): { holdingId: string; riskId: RiskId }[] {
  const byHolding = e.holding_risks;
  const holdings = [...new Set(e.holding_ids ?? [])];
  const touched = new Set(e.risks_touched);
  const own = (h: string): RiskId[] =>
    [...new Set(byHolding?.[h] ?? [])].filter((r) => touched.has(r));
  if (!byHolding || holdings.every((h) => own(h).length === touched.size)) return [];
  return holdings.flatMap((holdingId) => own(holdingId).map((riskId) => ({ holdingId, riskId })));
}
