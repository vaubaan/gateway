import {
  MISSION_TOKEN_STATUSES,
  type MissionPolicyEntry,
  type MissionTokenRecord,
  type RiskId,
} from '../../types.ts';
import { parseEnum } from '../context.ts';
import { GATES } from '../enums.ts';

export interface MissionRow {
  id: string;
  name: string;
  creator_user_id: string;
  status: string;
  period_anchor: string;
  period_seconds: number | null;
  expires_at: string | null;
  issued_by_mission_id: string | null;
  issued_via_client_name: string | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

export interface IssuerRow {
  mission_id: string;
  issued_by_mission_id: string | null;
  issuer_name: string | null;
  issued_via_client_name: string | null;
}

export interface PolicyRow {
  holding_id: string;
  risk_id: string;
  quota: number;
  rate_limit: number;
  rate_window_seconds: number;
  gate: string;
  period_seconds: number;
}

export interface AccountRow {
  account_id: string;
}

export interface TokenRow {
  id: string;
  mission_id: string;
  prefix: string;
  hash: string;
  hash_alg: string;
  status: string;
  name: string;
  created_by: string;
  created_at: string;
  retired_at: string | null;
  last_used_at: string | null;
  expires_at: string | null;
}

export const MS_PER_SECOND = 1000;

export const COLUMNS = `id, name, creator_user_id, status, period_anchor, period_seconds, expires_at,
  issued_by_mission_id, issued_via_client_name, created_at, updated_at, closed_at`;
export const TOKEN_COLUMNS = `id, mission_id, prefix, hash, hash_alg, status, name, created_by,
  created_at, retired_at, last_used_at, expires_at`;

export function tokenToRecord(row: TokenRow): MissionTokenRecord {
  return {
    id: row.id,
    missionId: row.mission_id,
    prefix: row.prefix,
    hash: row.hash,
    hashAlg: row.hash_alg,
    status: parseEnum(MISSION_TOKEN_STATUSES, row.status, 'mission_tokens.status'),
    name: row.name,
    createdBy: row.created_by,
    createdAt: row.created_at,
    retiredAt: row.retired_at,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
  };
}

export function policyToRecord(row: PolicyRow): MissionPolicyEntry {
  return {
    holdingId: row.holding_id,
    riskId: row.risk_id,
    quota: row.quota,
    rateLimit: row.rate_limit,
    rateWindowSeconds: row.rate_window_seconds,
    gate: parseEnum(GATES, row.gate, 'label_rights.gate'),
    periodSeconds: row.period_seconds,
  };
}

/** True for a risk id of this service: its first segment, before `.` or `[`. */
export function isRiskOfService(riskId: RiskId, service: string): boolean {
  return riskId.startsWith(`${service}.`) || riskId.startsWith(`${service}[`);
}

/** The one key of a line, for maps: its set and its risk. */
export function lineKey(line: { readonly holdingId: string; readonly riskId: RiskId }): string {
  return `${line.holdingId}\n${line.riskId}`;
}
