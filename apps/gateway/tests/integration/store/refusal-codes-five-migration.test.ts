/**
 * Migration 0079 — five refusals, each raising its request (risk model §8), and the plugin's
 * rate ceiling out of the rights (§4bis). A stored `risk-not-accepted` becomes
 * `action-not-granted`, a `budget-exhausted` `limit-reached`; a `resource-not-in-mission`
 * becomes `resource-unsorted` when what is stored says the resource was in Unsorted (its hint,
 * or the "sort this resource" request it raised), `label-not-in-mission` otherwise. In the
 * audit and in the mission log's refused calls. label_rights loses its two rate columns. The
 * dry run counts the refusals per old code before and per new code after, and the rights that
 * carried a rate; one refusal lost, or a rate left, STOPs it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dryRun } from '../../../src/server/migration-dry-run/cli.ts';
import { MIGRATION_REPORTS, valueOf } from '../../../src/server/migration-dry-run/reports.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';

const FIVE_REFUSALS = 79;
const AT = '2026-12-18T08:00:00.000Z';
const FUTURE = '2099-01-01T00:00:00.000Z';
const UNSORTED_HINT =
  "Resource 'app-x' of account 'Account' is in Unsorted: no rule of the account sorts it, so no mission reaches it.";

const rows = (db: StoreDb, sql: string) => db.prepare(sql).all();

describe('migration 0079: five refusals, no rate in a right', () => {
  const clock = new ManualClock();
  const shipped = loadMigrations();
  let db: StoreDb;

  const run = (sql: string, ...params: (string | number | null)[]) =>
    db.prepare(sql).run(...params);

  /** A refused call in the audit: its code, its hint, the arguments it was called with. */
  const refused = (id: string, code: string, hint: string, fingerprint = `f-${id}`) =>
    run(
      `INSERT INTO audit (id, ts, kind, mission_id, tool, arguments_hash, decision, refusal_code,
         refusal_reason)
       VALUES (?, ?, 'call', 'm1', 'svc__write', ?, 'refused', ?, ?)`,
      id,
      AT,
      fingerprint,
      code,
      hint,
    );
  /** A refused call in the mission log, pointing to its request or none. */
  const event = (id: string, code: string, requestId: string | null) =>
    run(
      `INSERT INTO events (id, mission_log_id, ts, kind, details_json)
       VALUES (?, 'ml1', ?, 'call-refused', ?)`,
      id,
      AT,
      JSON.stringify({
        tool: 'svc__write',
        fingerprint: 'f',
        risk_ids: ['svc.write'],
        agent_label: null,
        refusal_code: code,
        request_id: requestId,
      }),
    );
  const request = (id: string, sort: string, fingerprint: string) =>
    run(
      `INSERT INTO requests (id, mission_id, mission_log_id, account_id, sort, state, risk_id,
         label_id, resource_id, tool, fingerprint, created_at, expires_at)
       VALUES (?, 'm1', 'ml1', 'a1', ?, 'open', NULL, ?, ?, 'svc__write', ?, ?, ?)`,
      id,
      sort,
      sort === 'add-label' ? 'l-dev' : null,
      'r1',
      fingerprint,
      AT,
      FUTURE,
    );

  beforeEach(() => {
    db = openDb({ path: MEMORY_PATH });
    runMigrations(
      db,
      shipped.filter((m) => m.version < FIVE_REFUSALS),
      clock,
    );
    run(
      `INSERT INTO users (id, subject, identity_key, email, status, created_at)
       VALUES ('ada', 's', 'k', 'ada@x', 'active', ?)`,
      AT,
    );
    run(
      `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, created_at, updated_at)
       VALUES ('m1', 'm1', 'ada', 'active', ?, ?, ?)`,
      AT,
      AT,
      AT,
    );
    run(`INSERT INTO mission_logs (id, mission_id, created_at) VALUES ('ml1', 'm1', ?)`, AT);
    run(
      `INSERT INTO accounts (id, service, display_name, status, created_at, updated_at)
       VALUES ('a1', 'svc', 'Account', 'active', ?, ?)`,
      AT,
      AT,
    );
    run(
      `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at, level)
       VALUES ('r1', 'a1', 'app-x', 'app-x', ?, 'space')`,
      AT,
    );
    run(
      `INSERT INTO labels (id, account_id, name, builtin, level, created_at)
       VALUES ('l-dev', 'a1', 'dev', NULL, 'space', ?)`,
      AT,
    );
    run(
      `INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds, rate_limit,
         rate_window_seconds) VALUES ('l-dev', 'svc.write', 'auto', 10, 86400, 60, 60),
         ('l-dev', 'svc.read', 'approval', 5, 3600, 1, 1)`,
    );
    refused('a-risk', 'risk-not-accepted', 'Permission svc.write is not in this mission.');
    refused('a-budget', 'budget-exhausted', 'Limit reached.');
    // In Unsorted, said by its hint (a request raised, or the daily cap reached).
    refused(
      'a-unsorted-hint',
      'resource-not-in-mission',
      `${UNSORTED_HINT} No request was raised.`,
    );
    // In Unsorted, said by the "sort this resource" request of the same call.
    refused('a-unsorted-request', 'resource-not-in-mission', 'Outside the mission.', 'f-sorted');
    request('q-sort', 'sort-resource', 'f-sorted');
    // In a label the mission does not hold: its request is "add this label".
    refused('a-label', 'resource-not-in-mission', 'In the label "dev".', 'f-label');
    request('q-label', 'add-label', 'f-label');
    // A revoked account: no request.
    refused('a-revoked', 'resource-not-in-mission', "Account 'Account' was revoked.");
    // Untouched.
    refused('a-approval', 'approval-required', 'Asked first.');
    refused('a-rate', 'rate-limited', 'Too fast.');
    event('e-budget', 'budget-exhausted', null);
    event('e-risk', 'risk-not-accepted', null);
    event('e-unsorted', 'resource-not-in-mission', 'q-sort');
    event('e-label', 'resource-not-in-mission', 'q-label');
    event('e-approval', 'approval-required', null);
  });
  afterEach(() => {
    db.close();
  });

  const migrate = () => runMigrations(db, shipped, clock);

  it('rewrites the audit: each old code to its new one, Unsorted told apart', () => {
    migrate();
    expect(rows(db, "SELECT id, refusal_code FROM audit WHERE kind = 'call' ORDER BY id")).toEqual([
      { id: 'a-approval', refusal_code: 'approval-required' },
      { id: 'a-budget', refusal_code: 'limit-reached' },
      { id: 'a-label', refusal_code: 'label-not-in-mission' },
      { id: 'a-rate', refusal_code: 'rate-limited' },
      { id: 'a-revoked', refusal_code: 'label-not-in-mission' },
      { id: 'a-risk', refusal_code: 'action-not-granted' },
      { id: 'a-unsorted-hint', refusal_code: 'resource-unsorted' },
      { id: 'a-unsorted-request', refusal_code: 'resource-unsorted' },
    ]);
  });

  it('keeps the audit append-only after it', () => {
    migrate();
    expect(() => run("UPDATE audit SET refusal_code = 'x' WHERE id = 'a-risk'")).toThrow(
      /append-only/,
    );
  });

  it('rewrites the refused calls of the mission log, by the request each points to', () => {
    migrate();
    const codes = Object.fromEntries(
      (
        rows(db, "SELECT id, details_json FROM events WHERE kind = 'call-refused'") as {
          id: string;
          details_json: string;
        }[]
      ).map((e) => [e.id, (JSON.parse(e.details_json) as { refusal_code: string }).refusal_code]),
    );
    expect(codes).toEqual({
      'e-budget': 'limit-reached',
      'e-risk': 'action-not-granted',
      'e-unsorted': 'resource-unsorted',
      'e-label': 'label-not-in-mission',
      'e-approval': 'approval-required',
    });
  });

  it('drops the rate of every right, keeping its quota, period and gate', () => {
    migrate();
    const columns = (rows(db, 'PRAGMA table_info(label_rights)') as { name: string }[]).map(
      (c) => c.name,
    );
    expect(columns).not.toContain('rate_limit');
    expect(columns).not.toContain('rate_window_seconds');
    expect(
      rows(db, 'SELECT risk_id, gate, quota, period_seconds FROM label_rights ORDER BY risk_id'),
    ).toEqual([
      { risk_id: 'svc.read', gate: 'approval', quota: 5, period_seconds: 3600 },
      { risk_id: 'svc.write', gate: 'auto', quota: 10, period_seconds: 86400 },
    ]);
  });

  it('in a dry run, counts the refusals per old code and per new code, and the rates dropped', () => {
    const outcome = dryRun(db, shipped, MIGRATION_REPORTS);
    expect(outcome.stopped).toEqual([]);
    const section = outcome.sections.find((s) => s.label.startsWith('0079'))!;
    expect(valueOf(section.before, 'audit risk-not-accepted')).toBe(1);
    expect(valueOf(section.before, 'audit budget-exhausted')).toBe(1);
    expect(valueOf(section.before, 'audit resource-not-in-mission')).toBe(4);
    expect(valueOf(section.after, 'audit action-not-granted')).toBe(1);
    expect(valueOf(section.after, 'audit limit-reached')).toBe(1);
    expect(valueOf(section.after, 'audit resource-unsorted')).toBe(2);
    expect(valueOf(section.after, 'audit label-not-in-mission')).toBe(2);
    expect(valueOf(section.after, 'audit resource-not-in-mission')).toBe(0);
    expect(valueOf(section.before, 'refused-call events resource-not-in-mission')).toBe(2);
    expect(valueOf(section.after, 'refused-call events resource-unsorted')).toBe(1);
    expect(valueOf(section.after, 'refused-call events label-not-in-mission')).toBe(1);
    expect(valueOf(section.before, 'label rights carrying a rate')).toBe(2);
    expect(valueOf(section.after, 'label rights carrying a rate')).toBe(0);
    expect(valueOf(section.after, 'label rights')).toBe(2);
    expect(section.stopped).toEqual([]);
  });

  it('in a dry run, stops when a refusal is lost or a rate remains', () => {
    const report = MIGRATION_REPORTS.find((r) => r.version === FIVE_REFUSALS)!;
    const before = [
      { label: 'audit risk-not-accepted', value: 2 },
      { label: 'audit resource-not-in-mission', value: 1 },
      { label: 'label rights', value: 3 },
      { label: 'label rights carrying a rate', value: 3 },
    ];
    const after = [
      { label: 'audit action-not-granted', value: 1 },
      { label: 'audit label-not-in-mission', value: 1 },
      { label: 'audit risk-not-accepted', value: 1 },
      { label: 'label rights', value: 3 },
      { label: 'label rights carrying a rate', value: 3 },
    ];
    expect(report.stopped(before, after)).toEqual([
      'audit: 3 refusals under an old code before, 2 moved to the new codes after',
      'audit: 1 refusals still under an old code after',
      'label rights carrying a rate: 3 after, 0 expected',
    ]);
  });
});
