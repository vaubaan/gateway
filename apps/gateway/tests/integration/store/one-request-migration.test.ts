/**
 * Migration 0077 — a refused call raises one request, of one of five sorts (ADR
 * a-refused-call-raises-one-request-of-five-sorts). A claim becomes "reset the counter", an
 * approval request "approve this call", a request for a label "add this label" with its reason;
 * a request for an account goes; a one-call permission request becomes "grant this action",
 * closed when it was open. The refusal references and the one-call yes's holder go. The dry run
 * counts the requests per kind before and per sort after; one claim, approval or label request
 * lost, or one of them open closed, STOPs it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dryRun } from '../../../src/server/migration-dry-run/cli.ts';
import { MIGRATION_REPORTS, valueOf } from '../../../src/server/migration-dry-run/reports.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';

const ONE_REQUEST = 77;
const AT = '2026-12-01T08:00:00.000Z';
/** Far from the real clock: the migration reads `now` from SQLite. */
const FUTURE = '2099-01-01T00:00:00.000Z';

const rows = (db: StoreDb, sql: string) => db.prepare(sql).all();

describe('migration 0077: one request, of five sorts', () => {
  const clock = new ManualClock();
  const shipped = loadMigrations();
  let db: StoreDb;

  const run = (sql: string, ...params: (string | number | Buffer | null)[]) =>
    db.prepare(sql).run(...params);

  /** A request of the old table: kind, state, and the columns that told label and account apart. */
  const request = (
    id: string,
    kind: string,
    state: string,
    extra: { label?: string; service?: string; args?: boolean } = {},
  ) =>
    run(
      `INSERT INTO requests (id, mission_id, mission_log_id, kind, state, risk_id, risk_ids_json,
         tool, fingerprint, args_blob, key_version, created_at, expires_at, decided_at,
         account_id, label_id, service)
       VALUES (?, 'm1', 'ml1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      kind,
      state,
      extra.label || extra.service ? '' : 'svc.write',
      kind === 'claim' ? null : extra.label || extra.service ? '[]' : '["svc.write"]',
      kind === 'claim' ? null : 'svc__write',
      kind === 'claim' ? null : 'f1',
      extra.args ? Buffer.from('sealed') : null,
      extra.args ? 1 : null,
      AT,
      FUTURE,
      state === 'open' ? null : AT,
      extra.service ? null : 'a1',
      extra.label ?? null,
      extra.service ?? null,
    );

  const asked = (requestId: string, reason: string) =>
    run(
      `INSERT INTO permission_requests (request_id, holder, token_id, reason, risk_set)
       VALUES (?, 'agent', 't1', ?, '[]')`,
      requestId,
      reason,
    );

  const event = (id: string, details: object) =>
    run(
      `INSERT INTO events (id, mission_log_id, ts, kind, details_json)
       VALUES (?, 'ml1', ?, 'request', ?)`,
      id,
      AT,
      JSON.stringify(details),
    );

  beforeEach(() => {
    db = openDb({ path: MEMORY_PATH });
    runMigrations(
      db,
      shipped.filter((m) => m.version < ONE_REQUEST),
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
      `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, name,
         created_by, created_at) VALUES ('t1', 'm1', 'p1', 'h', 'argon2id', 'active', 'agent', 'ada', ?)`,
      AT,
    );
    request('claim-open', 'claim', 'open');
    request('claim-done', 'claim', 'granted');
    request('approval-open', 'approval', 'open', { args: true });
    request('approval-done', 'approval', 'refused');
    request('label-open', 'permission', 'open', { label: 'l1', args: true });
    asked('label-open', 'Need the docs label.');
    request('label-done', 'permission', 'granted', { label: 'l2' });
    asked('label-done', 'Need the other label.');
    request('account-open', 'permission', 'open', { service: 'svc' });
    asked('account-open', 'Need an account.');
    request('permission-open', 'permission', 'open', { args: true });
    asked('permission-open', 'Need to write once.');
    request('permission-done', 'permission', 'granted');
    asked('permission-done', 'Needed to write once.');
    run(
      `INSERT INTO approvals (id, mission_id, request_id, risk_id, fingerprint, created_at,
         expires_at, tool, risk_ids_json, holder)
       VALUES ('ap-call', 'm1', 'approval-done', 'svc.write', 'f1', ?, ?, 'svc__write', NULL, NULL),
              ('ap-once', 'm1', 'permission-done', 'svc.write', 'f1', ?, ?, 'svc__write', NULL, 'agent')`,
      AT,
      FUTURE,
      AT,
      FUTURE,
    );
    run(
      `INSERT INTO permission_refusals (id, mission_id, token_id, holder, tool, fingerprint,
         risk_ids_json, created_at, expires_at) VALUES ('ref1', 'm1', 't1', 'agent', 'svc__write', 'f1', '[]', ?, ?)`,
      AT,
      FUTURE,
    );
    event('e-claim', {
      request_id: 'claim-open',
      request_kind: 'claim',
      tool: 't',
      fingerprint: 'f',
    });
    event('e-approval', {
      request_id: 'approval-done',
      request_kind: 'approval',
      state: 'refused',
    });
    event('e-label', {
      request_id: 'label-open',
      request_kind: 'label',
      tool: 't',
      fingerprint: 'f',
    });
    event('e-perm', {
      request_id: 'permission-open',
      request_kind: 'permission',
      tool: 't',
      fingerprint: 'f',
    });
    event('e-account', { request_id: 'account-open', request_kind: 'account', tool: 't' });
  });
  afterEach(() => {
    db.close();
  });

  const migrate = () => runMigrations(db, shipped, clock);

  it('maps every kind to its sort, deletes the requests for an account and closes the open one-call ones', () => {
    migrate();
    expect(rows(db, 'SELECT id, sort, state, risk_id, reason FROM requests ORDER BY id')).toEqual([
      {
        id: 'approval-done',
        sort: 'approve-call',
        state: 'refused',
        risk_id: 'svc.write',
        reason: null,
      },
      {
        id: 'approval-open',
        sort: 'approve-call',
        state: 'open',
        risk_id: 'svc.write',
        reason: null,
      },
      {
        id: 'claim-done',
        sort: 'reset-counter',
        state: 'granted',
        risk_id: 'svc.write',
        reason: null,
      },
      {
        id: 'claim-open',
        sort: 'reset-counter',
        state: 'open',
        risk_id: 'svc.write',
        reason: null,
      },
      {
        id: 'label-done',
        sort: 'add-label',
        state: 'granted',
        risk_id: null,
        reason: 'Need the other label.',
      },
      {
        id: 'label-open',
        sort: 'add-label',
        state: 'open',
        risk_id: null,
        reason: 'Need the docs label.',
      },
      {
        id: 'permission-done',
        sort: 'grant-action',
        state: 'granted',
        risk_id: 'svc.write',
        reason: 'Needed to write once.',
      },
      {
        id: 'permission-open',
        sort: 'grant-action',
        state: 'expired',
        risk_id: 'svc.write',
        reason: 'Need to write once.',
      },
    ]);
    const sealed = rows(db, `SELECT id FROM requests WHERE args_blob IS NOT NULL ORDER BY id`) as {
      id: string;
    }[];
    expect(sealed.map((r) => r.id)).toEqual(['approval-open', 'label-open']);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('drops the refusal references and the old columns, and refuses a sort it does not know', () => {
    migrate();
    const tables = (
      rows(db, "SELECT name FROM sqlite_master WHERE type = 'table'") as {
        name: string;
      }[]
    ).map((t) => t.name);
    expect(tables).not.toContain('permission_refusals');
    expect(tables).not.toContain('permission_refusal_lines');
    expect(tables).not.toContain('permission_requests');
    const columns = (table: string) =>
      (rows(db, `PRAGMA table_info(${table})`) as { name: string }[]).map((c) => c.name);
    expect(columns('requests')).not.toContain('kind');
    expect(columns('requests')).not.toContain('service');
    expect(columns('requests')).toEqual(expect.arrayContaining(['sort', 'resource_id', 'reason']));
    expect(columns('approvals')).not.toContain('holder');
    expect(() => run("UPDATE requests SET sort = 'claim' WHERE id = 'claim-open'")).toThrow(
      /CHECK/,
    );
    expect(() => run("UPDATE requests SET reason = '' WHERE id = 'claim-open'")).toThrow(/CHECK/);
  });

  it('expires a one-call yes not used yet, and keeps the approval of a call', () => {
    migrate();
    const approvals = rows(db, 'SELECT id, expires_at FROM approvals ORDER BY id') as {
      id: string;
      expires_at: string;
    }[];
    expect(approvals.find((a) => a.id === 'ap-call')?.expires_at).toBe(FUTURE);
    expect(approvals.find((a) => a.id === 'ap-once')!.expires_at < FUTURE).toBe(true);
  });

  it('writes the sort in the mission log events, the kind gone', () => {
    migrate();
    const details = Object.fromEntries(
      (
        rows(db, "SELECT id, details_json FROM events WHERE kind = 'request'") as {
          id: string;
          details_json: string;
        }[]
      ).map((e) => [e.id, JSON.parse(e.details_json) as Record<string, unknown>]),
    );
    expect(details['e-claim']).toMatchObject({ request_sort: 'reset-counter' });
    expect(details['e-approval']).toMatchObject({ request_sort: 'approve-call', state: 'refused' });
    expect(details['e-label']).toMatchObject({ request_sort: 'add-label' });
    expect(details['e-perm']).toMatchObject({ request_sort: 'grant-action' });
    expect(details['e-account']).toMatchObject({ request_sort: 'grant-action' });
    expect(Object.values(details).some((d) => 'request_kind' in d)).toBe(false);
  });

  it('in a dry run, counts the requests per kind and per sort, none lost, none closed', () => {
    const outcome = dryRun(db, shipped, MIGRATION_REPORTS);
    expect(outcome.stopped).toEqual([]);
    const section = outcome.sections.find((s) => s.label.startsWith('0077'))!;
    expect(valueOf(section.before, 'claims')).toBe(2);
    expect(valueOf(section.before, 'requests for an account (deleted)')).toBe(1);
    expect(valueOf(section.before, 'open requests')).toBe(5);
    expect(valueOf(section.after, 'requests reset-counter')).toBe(2);
    expect(valueOf(section.after, 'requests add-label')).toBe(2);
    expect(valueOf(section.after, 'requests grant-action')).toBe(2);
    expect(valueOf(section.after, 'open requests')).toBe(3);
    expect(valueOf(section.after, 'open requests grant-action')).toBe(0);
    expect(section.stopped).toEqual([]);
  });

  it('in a dry run, counts what it closes and deletes for the operator to read', () => {
    const outcome = dryRun(db, shipped, MIGRATION_REPORTS);
    const section = outcome.sections.find((s) => s.label.startsWith('0077'))!;
    expect(valueOf(section.before, 'open requests for an account (deleted)')).toBe(1);
    expect(valueOf(section.before, 'one-call permission requests')).toBe(2);
    expect(valueOf(section.before, 'open one-call permission requests (closed)')).toBe(1);
    expect(valueOf(section.before, 'one-call yeses bound to a token name, unused (expired)')).toBe(
      1,
    );
    expect(valueOf(section.before, 'approvals')).toBe(2);
    expect(valueOf(section.after, 'approvals')).toBe(2);
  });

  it('in a dry run, stops when a one-call permission request or an approval does not match', () => {
    const report = MIGRATION_REPORTS.find((r) => r.version === ONE_REQUEST)!;
    const before = [
      { label: 'one-call permission requests', value: 2 },
      { label: 'approvals', value: 3 },
      { label: 'approvals of requests for an account (deleted)', value: 1 },
    ];
    const after = [
      { label: 'requests grant-action', value: 1 },
      { label: 'open requests grant-action', value: 1 },
      { label: 'approvals', value: 1 },
    ];
    expect(report.stopped(before, after)).toEqual([
      'one-call permission requests: 2 before, 1 grant-action after',
      'open requests grant-action: 1 after, 0 expected',
      'approvals: 3 before, 1 after, 2 expected',
    ]);
  });

  it('in a dry run, stops when an open claim would close', () => {
    const report = MIGRATION_REPORTS.find((r) => r.version === ONE_REQUEST)!;
    const before = [
      { label: 'claims', value: 1 },
      { label: 'open claims', value: 1 },
    ];
    const after = [
      { label: 'requests reset-counter', value: 1 },
      { label: 'open requests reset-counter', value: 0 },
    ];
    expect(report.stopped(before, after)).toEqual([
      'open claims: 1 before, 0 open reset-counter after',
    ]);
  });
});
