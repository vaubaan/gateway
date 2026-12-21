/**
 * A `requests` row read as a `RequestRecord`: the columns, the lines and the risks read off
 * them. Shared by the repository (`requests.ts`) and the raise path (`request-raise.ts`).
 */
import type { RequestLine, RequestRecord, RequestSort, RiskId } from '../types.ts';
import { riskIdsOf } from './approvals.ts';
import { parseEnum, parseJsonObject, type RepoContext } from './context.ts';
import { REQUEST_SORTS, REQUEST_STATES } from './enums.ts';

export interface RequestRow {
  id: string;
  mission_id: string;
  mission_log_id: string | null;
  sort: string;
  state: string;
  risk_id: string | null;
  risk_ids_json: string | null;
  tool: string | null;
  fingerprint: string | null;
  has_args: number;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  decided_by_user_id: string | null;
  decision_json: string | null;
  account_id: string | null;
  label_id: string | null;
  resource_id: string | null;
  cited_type: string | null;
  cited_ref: string | null;
  reason: string | null;
}

export const COLUMNS = `r.id, r.mission_id, r.mission_log_id, r.sort, r.state, r.risk_id, r.risk_ids_json,
  r.tool, r.fingerprint,
  CASE WHEN r.args_blob IS NULL THEN 0 ELSE 1 END AS has_args, r.created_at, r.expires_at,
  r.decided_at, r.decided_by_user_id, r.decision_json, r.account_id,
  r.label_id, r.resource_id, r.cited_type, r.cited_ref, r.reason`;

/** The sorts about no action: no risk, no line ("reach this resource", "add this label"…). */
export const ACTIONLESS: ReadonlySet<RequestSort> = new Set([
  'reach-resource',
  'add-label',
  'sort-resource',
]);

/**
 * The risks a request lists, read off its lines: a migration that rewrites a
 * permission's id rewrites the lines (0051), so a request reads what it asks today,
 * never an id it was written with. In the order it was written, the rewritten ones
 * after; its stored `risk_id` / `risk_ids_json` only when no line is left.
 */
export function requestRiskIdsOf(
  row: { readonly risk_id: string | null; readonly risk_ids_json: string | null },
  lines: readonly RequestLine[],
): readonly RiskId[] {
  if (row.risk_id === null) return [];
  const stored = riskIdsOf(row.risk_id, row.risk_ids_json);
  if (lines.length === 0) return stored;
  const held = new Set(lines.map((line) => line.riskId));
  return [...new Set([...stored.filter((r) => held.has(r)), ...lines.map((l) => l.riskId)])];
}

/** The `request_lines` rows of one request. */
export function storedLinesOf(ctx: RepoContext, requestId: string): RequestLine[] {
  return ctx.db
    .prepare<[string], { holding_id: string; risk_id: string }>(
      `SELECT holding_id, risk_id FROM request_lines
       WHERE request_id = ? ORDER BY holding_id, risk_id`,
    )
    .all(requestId)
    .map((l) => ({ holdingId: l.holding_id, riskId: l.risk_id }));
}

export function toRecord(ctx: RepoContext, row: RequestRow): RequestRecord {
  const lines = storedLinesOf(ctx, row.id);
  const riskIds = requestRiskIdsOf(row, lines);
  return {
    id: row.id,
    missionId: row.mission_id,
    accountId: row.account_id,
    missionLogId: row.mission_log_id,
    sort: parseEnum(REQUEST_SORTS, row.sort, 'requests.sort'),
    labelId: row.label_id,
    resourceId: row.resource_id,
    cited:
      row.cited_type !== null && row.cited_ref !== null
        ? { type: row.cited_type, ref: row.cited_ref }
        : null,
    reason: row.reason,
    state: parseEnum(REQUEST_STATES, row.state, 'requests.state'),
    riskId: riskIds[0] ?? row.risk_id,
    riskIds,
    lines,
    tool: row.tool,
    fingerprint: row.fingerprint,
    hasArguments: row.has_args === 1,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    decidedAt: row.decided_at,
    decidedByUserId: row.decided_by_user_id,
    decision: parseJsonObject(row.decision_json, 'requests.decision_json'),
  };
}

const SELECT_BY_ID = `SELECT ${COLUMNS} FROM requests r WHERE r.id = ?`;

export function getRequestRecord(ctx: RepoContext, id: string): RequestRecord | null {
  const row = ctx.db.prepare<[string], RequestRow>(SELECT_BY_ID).get(id);
  return row ? toRecord(ctx, row) : null;
}
