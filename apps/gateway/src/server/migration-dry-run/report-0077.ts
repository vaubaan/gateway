/**
 * Migration 0077 (one request, of five sorts) in a dry run: the requests per kind before, per
 * sort after, and the open ones. No claim, approval request or request for a label may be lost,
 * and none of them that was open may close: only the one-call permission requests close, and the
 * requests for an account go (ADR a-refused-call-raises-one-request-of-five-sorts).
 *
 * What it closes or deletes of a gateway's data is counted for the operator, who reads it before
 * the release (as for R1): the one-call permission requests closed, open and in all; the requests
 * for an account deleted, open and in all; the one-call yeses bound to a token name expired; and
 * every kept kind converted. A converted count that does not match stops it.
 */
import { valueOf, type Count, type MigrationReport, type ReportLine } from './report-lines';

/** What each kept kind of the old table became, with its two labels: before and after. */
const KEPT = [
  { kind: "kind = 'claim'", sort: 'reset-counter', before: 'claims' },
  { kind: "kind = 'approval'", sort: 'approve-call', before: 'approval requests' },
  {
    kind: "kind = 'permission' AND label_id IS NOT NULL",
    sort: 'add-label',
    before: 'requests for a label',
  },
] as const;

const SORTS = ['sort-resource', 'add-label', 'grant-action', 'reset-counter', 'approve-call'];

const OPEN = "state = 'open'";
const ACCOUNT = "kind = 'permission' AND label_id IS NULL AND service IS NOT NULL";
const ONE_CALL = "kind = 'permission' AND label_id IS NULL AND service IS NULL";
const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
const ONE_CALL_BEFORE = 'one-call permission requests';
const APPROVALS = 'approvals';
const APPROVALS_OF_ACCOUNT_REQUESTS = 'approvals of requests for an account (deleted)';

export const REPORT_0077: MigrationReport = {
  version: 77,
  before: (count: Count): ReportLine[] => [
    ...KEPT.map((k) => ({
      label: k.before,
      value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${k.kind}`),
    })),
    {
      label: 'requests for an account (deleted)',
      value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${ACCOUNT}`),
    },
    {
      label: 'open requests for an account (deleted)',
      value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${ACCOUNT} AND ${OPEN}`),
    },
    {
      label: ONE_CALL_BEFORE,
      value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${ONE_CALL}`),
    },
    { label: APPROVALS, value: count('SELECT COUNT(*) AS n FROM approvals') },
    {
      label: APPROVALS_OF_ACCOUNT_REQUESTS,
      value: count(
        `SELECT COUNT(*) AS n FROM approvals a JOIN requests r ON r.id = a.request_id
         WHERE r.${ACCOUNT}`,
      ),
    },
    {
      label: 'one-call yeses bound to a token name, unused (expired)',
      value: count(
        `SELECT COUNT(*) AS n FROM approvals
         WHERE holder IS NOT NULL AND consumed_at IS NULL AND expires_at > ${NOW}`,
      ),
    },
    { label: 'open requests', value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${OPEN}`) },
    ...KEPT.map((k) => ({
      label: `open ${k.before}`,
      value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${k.kind} AND ${OPEN}`),
    })),
    {
      label: 'open one-call permission requests (closed)',
      value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${ONE_CALL} AND ${OPEN}`),
    },
  ],
  after: (count: Count): ReportLine[] => [
    ...SORTS.map((sort) => ({
      label: `requests ${sort}`,
      value: count('SELECT COUNT(*) AS n FROM requests WHERE sort = ?', sort),
    })),
    { label: 'open requests', value: count(`SELECT COUNT(*) AS n FROM requests WHERE ${OPEN}`) },
    ...SORTS.map((sort) => ({
      label: `open requests ${sort}`,
      value: count(`SELECT COUNT(*) AS n FROM requests WHERE sort = ? AND ${OPEN}`, sort),
    })),
    { label: APPROVALS, value: count('SELECT COUNT(*) AS n FROM approvals') },
  ],
  stopped: (before, after) => [
    ...KEPT.flatMap((k) => {
      const reasons: string[] = [];
      const [was, is] = [valueOf(before, k.before), valueOf(after, `requests ${k.sort}`)];
      if (is !== was) reasons.push(`${k.before}: ${was} before, ${is} ${k.sort} after`);
      const [open, stillOpen] = [
        valueOf(before, `open ${k.before}`),
        valueOf(after, `open requests ${k.sort}`),
      ];
      if (stillOpen !== open) {
        reasons.push(`open ${k.before}: ${open} before, ${stillOpen} open ${k.sort} after`);
      }
      return reasons;
    }),
    // Every one-call permission request becomes one closed "grant this action", none open.
    ...(valueOf(after, 'requests grant-action') !== valueOf(before, ONE_CALL_BEFORE)
      ? [
          `${ONE_CALL_BEFORE}: ${valueOf(before, ONE_CALL_BEFORE)} before, ` +
            `${valueOf(after, 'requests grant-action')} grant-action after`,
        ]
      : []),
    ...(valueOf(after, 'open requests grant-action') !== 0
      ? [
          `open requests grant-action: ${valueOf(after, 'open requests grant-action')} after, 0 expected`,
        ]
      : []),
    // Only the yeses of the deleted requests for an account go.
    ...(valueOf(after, APPROVALS) !==
    valueOf(before, APPROVALS) - valueOf(before, APPROVALS_OF_ACCOUNT_REQUESTS)
      ? [
          `${APPROVALS}: ${valueOf(before, APPROVALS)} before, ${valueOf(after, APPROVALS)} after, ` +
            `${valueOf(before, APPROVALS) - valueOf(before, APPROVALS_OF_ACCOUNT_REQUESTS)} expected`,
        ]
      : []),
  ],
};
