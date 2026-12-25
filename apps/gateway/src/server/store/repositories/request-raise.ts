/**
 * The one way a refusal opens a request (spec §3.3 bis; ADR
 * a-refused-call-raises-one-request-of-five-sorts): the open request of the same mission, sort
 * and subject is reused; past the daily cap of the capped sorts none is raised; otherwise one
 * is inserted (`insertRequestSync`). Every function runs inside an already-open write
 * transaction.
 */
import { policyLineKey } from '@vaubaan/shared';

import { InvariantError } from '../errors.ts';
import type { Iso, RequestLine, RequestRecord, RequestSort, RiskId } from '../types.ts';
import type { RepoContext } from './context.ts';
import { COLUMNS, toRecord, type RequestRow } from './request-rows.ts';
import { insertRequestSync, type InsertRequestInput, type RequestInput } from './requests.ts';

/**
 * What raising a request gave (spec §3.3 bis): the open request of the same mission, sort and
 * subject, reused, or a new one; or none, past the daily cap of the capped sorts.
 */
export type RaisedRequest =
  | { readonly status: 'raised'; readonly record: RequestRecord; readonly opened: boolean }
  | { readonly status: 'capped' };

/**
 * The sorts the daily cap bounds (spec §3.3 bis): at most `DAILY_CAP` new ones per mission per
 * rolling 24 hours.
 */
export const CAPPED_SORTS: readonly RequestSort[] = [
  'reach-resource',
  'sort-resource',
  'add-label',
  'grant-action',
];
export const DAILY_CAP = 10;
const DAY_MS = 24 * 60 * 60_000;

/**
 * Which open request a refusal may reuse: the same mission, sort and subject (spec §3.3 bis).
 * A reset is keyed by its line (label and risk). An approval is keyed by the call — its tool
 * and the fingerprint of its arguments — and must cover every gated line the call needs
 * approved (`lines`): an open request that lists fewer is not reused, since granting it would
 * not let the call through. "Grant this action" is keyed the same way by its lines (each missing
 * action in the label its part landed in): an open one listing every line is reused, one listing
 * fewer is not. "Add this label" is keyed by the label, "sort this resource" by the resource, "reach this resource" by the type and ref the
 * agent gave and the account it named.
 */
export type OpenRequestLookup =
  | { readonly sort: 'reset-counter'; readonly line: RequestLine }
  /** A reset on a risk alone, whatever its label: a caller of one label per account. */
  | { readonly sort: 'reset-counter'; readonly riskId: RiskId }
  | ({
      readonly sort: 'approve-call';
      readonly tool: string;
      readonly fingerprint: string;
    } & (
      | { readonly lines: readonly RequestLine[] }
      /** The gated risks alone, whatever their labels. */
      | { readonly riskIds: readonly RiskId[] }
    ))
  | { readonly sort: 'add-label'; readonly labelId: string }
  | { readonly sort: 'grant-action'; readonly lines: readonly RequestLine[] }
  | { readonly sort: 'sort-resource'; readonly resourceId: string }
  /** The type and ref the agent gave, and the account it named (none: `null`). */
  | {
      readonly sort: 'reach-resource';
      readonly type: string;
      readonly ref: string;
      readonly accountId: string | null;
    };

const OPEN = `r.mission_id = ? AND r.sort = ? AND r.state = 'open' AND r.expires_at > ?`;
const HAS_LINE = `EXISTS (SELECT 1 FROM request_lines l
                WHERE l.request_id = r.id AND l.holding_id = ? AND l.risk_id = r.risk_id)`;
const SELECT_OPEN_OF_LINE = `SELECT ${COLUMNS} FROM requests r
  WHERE ${OPEN} AND r.risk_id = ? AND ${HAS_LINE}
  ORDER BY r.created_at LIMIT 1`;
const SELECT_OPEN_CLAIM_OF_RISK = `SELECT ${COLUMNS} FROM requests r
  WHERE ${OPEN} AND r.risk_id = ? ORDER BY r.created_at LIMIT 1`;
const SELECT_OPEN_FOR_CALL = `SELECT ${COLUMNS} FROM requests r
  WHERE ${OPEN} AND r.tool = ? AND r.fingerprint = ? ORDER BY r.created_at, r.id`;
const SELECT_OPEN_OF_SORT = `SELECT ${COLUMNS} FROM requests r
  WHERE ${OPEN} ORDER BY r.created_at, r.id`;
const SELECT_OPEN_OF_LABEL = `SELECT ${COLUMNS} FROM requests r
  WHERE ${OPEN} AND r.label_id = ? ORDER BY r.created_at LIMIT 1`;
const SELECT_OPEN_OF_RESOURCE = `SELECT ${COLUMNS} FROM requests r
  WHERE ${OPEN} AND r.resource_id = ? ORDER BY r.created_at LIMIT 1`;
const SELECT_OPEN_OF_CITED = `SELECT ${COLUMNS} FROM requests r
  WHERE ${OPEN} AND r.cited_type = ? AND r.cited_ref = ? AND r.account_id IS ?
  ORDER BY r.created_at LIMIT 1`;

/**
 * Synchronous lookup of a still-open request, meant to run inside an already-open
 * write transaction: a replayed refusal reuses the request already in the inbox instead
 * of dropping a new one on every retry.
 */
export function findOpenRequestSync(
  ctx: RepoContext,
  missionId: string,
  lookup: OpenRequestLookup,
  now: Iso,
): RequestRecord | null {
  const one = (sql: string, ...params: (string | null)[]): RequestRecord | null => {
    const row = ctx.db
      .prepare<(string | null)[], RequestRow>(sql)
      .get(missionId, lookup.sort, now, ...params);
    return row ? toRecord(ctx, row) : null;
  };
  switch (lookup.sort) {
    case 'reset-counter':
      return 'line' in lookup
        ? one(SELECT_OPEN_OF_LINE, lookup.line.riskId, lookup.line.holdingId)
        : one(SELECT_OPEN_CLAIM_OF_RISK, lookup.riskId);
    case 'grant-action':
      return findOpenGrantSync(ctx, missionId, lookup, now);
    case 'add-label':
      return one(SELECT_OPEN_OF_LABEL, lookup.labelId);
    case 'sort-resource':
      return one(SELECT_OPEN_OF_RESOURCE, lookup.resourceId);
    case 'reach-resource':
      return one(SELECT_OPEN_OF_CITED, lookup.type, lookup.ref, lookup.accountId);
    case 'approve-call':
      return findOpenApprovalSync(ctx, missionId, lookup, now);
  }
}

function findOpenApprovalSync(
  ctx: RepoContext,
  missionId: string,
  lookup: Extract<OpenRequestLookup, { sort: 'approve-call' }>,
  now: Iso,
): RequestRecord | null {
  if (!lookup.tool || !lookup.fingerprint) {
    throw new InvariantError('an approval request is looked up by its tool and fingerprint');
  }
  const asked = 'lines' in lookup ? lookup.lines : lookup.riskIds;
  if (asked.length === 0) {
    throw new InvariantError('an approval request is looked up for the gated lines of a call');
  }
  // The oldest open request of this call that covers every line (or risk) asked for.
  const open = ctx.db
    .prepare<[string, string, string, string, string], RequestRow>(SELECT_OPEN_FOR_CALL)
    .all(missionId, lookup.sort, now, lookup.tool, lookup.fingerprint)
    .map((row) => toRecord(ctx, row));
  const covering =
    'lines' in lookup
      ? open.find((request) => listsEvery(request, lookup.lines))
      : open.find((request) => lookup.riskIds.every((riskId) => request.riskIds.includes(riskId)));
  return covering ?? null;
}

/** Whether `request` lists every line of `asked`. */
function listsEvery(request: RequestRecord, asked: readonly RequestLine[]): boolean {
  const held = new Set(request.lines.map((l) => policyLineKey(l.holdingId, l.riskId)));
  return asked.every((l) => held.has(policyLineKey(l.holdingId, l.riskId)));
}

/** The oldest open "grant this action" of the mission that lists every line asked for. */
function findOpenGrantSync(
  ctx: RepoContext,
  missionId: string,
  lookup: Extract<OpenRequestLookup, { sort: 'grant-action' }>,
  now: Iso,
): RequestRecord | null {
  if (lookup.lines.length === 0) throw new InvariantError('a grant names its lines');
  const open = ctx.db
    .prepare<[string, string, string], RequestRow>(SELECT_OPEN_OF_SORT)
    .all(missionId, lookup.sort, now)
    .map((row) => toRecord(ctx, row));
  return open.find((request) => listsEvery(request, lookup.lines)) ?? null;
}

/**
 * The subject a new request is reused by: what `findOpenRequestSync` looks up for it. A caller
 * that gives risk ids without lines (a caller of one label per account) is looked up by them.
 */
function lookupOf(input: RequestInput): OpenRequestLookup {
  const [line] = input.lines ?? [];
  switch (input.sort) {
    case 'reset-counter':
      if (line) return { sort: 'reset-counter', line };
      if (!input.riskId) throw new InvariantError('a reset names its line or its risk');
      return { sort: 'reset-counter', riskId: input.riskId };
    case 'grant-action':
      if (!input.lines?.length) throw new InvariantError('a grant names its lines');
      return { sort: 'grant-action', lines: input.lines };
    case 'approve-call': {
      if (!input.tool || !input.fingerprint) {
        throw new InvariantError('an approval request names its call');
      }
      const call = {
        sort: 'approve-call',
        tool: input.tool,
        fingerprint: input.fingerprint,
      } as const;
      if (input.lines?.length) return { ...call, lines: input.lines };
      const riskIds = input.riskIds ?? (input.riskId ? [input.riskId] : []);
      return { ...call, riskIds };
    }
    case 'add-label':
      if (!input.labelId) throw new InvariantError('a request to add a label names it');
      return { sort: 'add-label', labelId: input.labelId };
    case 'sort-resource':
      if (!input.resourceId) throw new InvariantError('a request to sort a resource names it');
      return { sort: 'sort-resource', resourceId: input.resourceId };
    case 'reach-resource':
      if (!input.cited) throw new InvariantError('a request to reach a resource names it');
      return {
        sort: 'reach-resource',
        ...input.cited,
        accountId: input.accountId ?? null,
      };
  }
}

/** Whether the mission raised its `DAILY_CAP` requests of the capped sorts in the last 24 h. */
function overDailyCapSync(ctx: RepoContext, missionId: string, now: Iso): boolean {
  const since = new Date(Date.parse(now) - DAY_MS).toISOString();
  const row = ctx.db
    .prepare<string[], { n: number }>(
      `SELECT COUNT(*) AS n FROM requests
       WHERE mission_id = ? AND created_at > ? AND sort IN (${CAPPED_SORTS.map(() => '?').join(', ')})`,
    )
    .get(missionId, since, ...CAPPED_SORTS);
  return (row?.n ?? 0) >= DAILY_CAP;
}

/**
 * The one way a refusal opens a request (spec §3.3 bis), meant to run inside an already-open
 * write transaction: the open request of the same mission, sort and subject is reused;
 * otherwise, past the daily cap of the capped sorts, none is raised; otherwise one is opened.
 */
export function raiseRequestSync(
  ctx: RepoContext,
  input: InsertRequestInput,
  now: Iso,
): RaisedRequest {
  const open = findOpenRequestSync(ctx, input.missionId, lookupOf(input), now);
  if (open) return { status: 'raised', record: open, opened: false };
  if (CAPPED_SORTS.includes(input.sort) && overDailyCapSync(ctx, input.missionId, now)) {
    return { status: 'capped' };
  }
  if (input.sort === 'approve-call' && !input.prepared) {
    throw new InvariantError('an approval request holds the sealed arguments of its call');
  }
  return { status: 'raised', record: insertRequestSync(ctx, input, now), opened: true };
}
