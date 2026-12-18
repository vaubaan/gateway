/**
 * Migration 0075 (a mission lasts until it is revoked) in a dry run: the missions running before
 * are exactly the ones active after, and every expired one is revoked (decision D3: no migration
 * widens an access, and no working key is lost).
 */
import { valueOf, type Count, type MigrationReport, type ReportLine } from './report-lines';

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
const RUNNING = 'missions running';
const ENDED = 'missions ended';
const REVOKED = 'missions revoked';

export const REPORT_0075: MigrationReport = {
  version: 75,
  before: (count: Count): ReportLine[] => [
    {
      label: RUNNING,
      value: count(
        `SELECT COUNT(*) AS n FROM missions
         WHERE status = 'active' AND (expires_at IS NULL OR expires_at > ${NOW})`,
      ),
    },
    {
      label: ENDED,
      value: count(
        `SELECT COUNT(*) AS n FROM missions
         WHERE status = 'expired' OR (status = 'active' AND expires_at <= ${NOW})`,
      ),
    },
    {
      label: 'missions running whose end is dropped',
      value: count(
        `SELECT COUNT(*) AS n FROM missions WHERE status = 'active' AND expires_at > ${NOW}`,
      ),
    },
    {
      label: REVOKED,
      value: count(`SELECT COUNT(*) AS n FROM missions WHERE status = 'revoked'`),
    },
  ],
  after: (count: Count): ReportLine[] => [
    {
      label: RUNNING,
      value: count(`SELECT COUNT(*) AS n FROM missions WHERE status = 'active'`),
    },
    {
      label: REVOKED,
      value: count(`SELECT COUNT(*) AS n FROM missions WHERE status = 'revoked'`),
    },
  ],
  stopped: (before, after) => {
    const reasons: string[] = [];
    const [runningBefore, runningAfter] = [valueOf(before, RUNNING), valueOf(after, RUNNING)];
    if (runningAfter !== runningBefore) {
      reasons.push(`${RUNNING}: ${runningBefore} before, ${runningAfter} after`);
    }
    const revokedAfter = valueOf(after, REVOKED);
    const expected = valueOf(before, REVOKED) + valueOf(before, ENDED);
    if (revokedAfter !== expected) {
      reasons.push(
        `${REVOKED}: ${revokedAfter} after, ${expected} expected (revoked or ended before)`,
      );
    }
    return reasons;
  },
};
