/**
 * Migration 0082 — the sort "reach this resource" (spec §3.3 bis; ADR
 * a-refused-resource-raises-one-reach-request-telling-nothing-of-it; P852, option B). `requests`
 * is rebuilt with `reach-resource` and its `cited_type` / `cited_ref`: every row is copied as it
 * is, the open "sort this resource" and "add this label" ones keeping their sort, and the rows
 * referencing a request (an approval) still point at it. A reach request carries the type and
 * ref the agent gave, never a label or a resource the gateway found; no other sort carries them.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';

const REACH_RESOURCE = 82;
const AT = '2026-12-21T08:00:00.000Z';
const FUTURE = '2099-01-01T00:00:00.000Z';

describe('migration 0082: the sort reach this resource', () => {
  const clock = new ManualClock();
  const shipped = loadMigrations();
  let db: StoreDb;

  const run = (sql: string, ...params: (string | number | null)[]) =>
    db.prepare(sql).run(...params);
  const requestRows = () =>
    db
      .prepare(
        `SELECT id, mission_id, mission_log_id, account_id, sort, state, risk_id, label_id,
           resource_id, tool, fingerprint, created_at, expires_at FROM requests ORDER BY id`,
      )
      .all();
  /** A reach request as the gateway raises it, or with the fields given instead. */
  const reach = (id: string, fields: Partial<Record<string, string | null>> = {}) => {
    const row = {
      account_id: null,
      label_id: null,
      resource_id: null,
      cited_type: 'space',
      cited_ref: 'scratch',
      ...fields,
    };
    return run(
      `INSERT INTO requests (id, mission_id, account_id, sort, state, label_id, resource_id,
         cited_type, cited_ref, tool, fingerprint, created_at, expires_at)
       VALUES (?, 'm1', ?, 'reach-resource', 'open', ?, ?, ?, ?, 'svc__read', 'f', ?, ?)`,
      id,
      row.account_id,
      row.label_id,
      row.resource_id,
      row.cited_type,
      row.cited_ref,
      AT,
      FUTURE,
    );
  };

  beforeEach(() => {
    db = openDb({ path: MEMORY_PATH });
    runMigrations(
      db,
      shipped.filter((m) => m.version < REACH_RESOURCE),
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
    const insert = (id: string, sort: string, fields: Record<string, string | null>) =>
      run(
        `INSERT INTO requests (id, mission_id, mission_log_id, account_id, sort, state, risk_id,
           label_id, resource_id, tool, fingerprint, created_at, expires_at)
         VALUES (?, 'm1', 'ml1', 'a1', ?, 'open', ?, ?, ?, 'svc__write', ?, ?, ?)`,
        id,
        sort,
        fields.risk_id ?? null,
        fields.label_id ?? null,
        fields.resource_id ?? null,
        `f-${id}`,
        AT,
        FUTURE,
      );
    insert('q-add', 'add-label', { label_id: 'l-dev', resource_id: 'r1' });
    insert('q-approve', 'approve-call', { risk_id: 'svc.write' });
    insert('q-grant', 'grant-action', { risk_id: 'svc.write' });
    insert('q-reset', 'reset-counter', { risk_id: 'svc.write' });
    insert('q-sort', 'sort-resource', { resource_id: 'r1' });
    run(
      `INSERT INTO approvals (id, mission_id, request_id, risk_id, tool, fingerprint, created_at,
         expires_at) VALUES ('ap1', 'm1', 'q-approve', 'svc.write', 'svc__write', 'f-q-approve', ?, ?)`,
      AT,
      FUTURE,
    );
  });
  afterEach(() => {
    db.close();
  });

  const migrate = () => runMigrations(db, shipped, clock);

  it('copies every request as it is, the open sort-resource and add-label ones included, and keeps what references them', () => {
    const before = requestRows();
    expect(before.map((r) => (r as { sort: string }).sort).sort()).toEqual([
      'add-label',
      'approve-call',
      'grant-action',
      'reset-counter',
      'sort-resource',
    ]);
    migrate();
    expect(requestRows()).toEqual(before);
    expect(
      db.prepare('SELECT cited_type, cited_ref FROM requests WHERE cited_ref IS NOT NULL').all(),
    ).toEqual([]);
    expect(db.prepare('SELECT request_id FROM approvals').all()).toEqual([
      { request_id: 'q-approve' },
    ]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    const indexes = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'requests' AND sql IS NOT NULL ORDER BY name",
      )
      .all();
    expect(indexes).toEqual([
      { name: 'requests_mission_state' },
      { name: 'requests_open_by_account' },
      { name: 'requests_open_expiry' },
    ]);
  });

  it('a reach request carries the type and the ref the agent gave, with or without the account it named', () => {
    migrate();
    reach('q-reach');
    reach('q-reach-named', { account_id: 'a1', cited_ref: 'app-prod' });
    expect(
      db
        .prepare(
          "SELECT id, account_id, cited_type, cited_ref FROM requests WHERE sort = 'reach-resource' ORDER BY id",
        )
        .all(),
    ).toEqual([
      { id: 'q-reach', account_id: null, cited_type: 'space', cited_ref: 'scratch' },
      { id: 'q-reach-named', account_id: 'a1', cited_type: 'space', cited_ref: 'app-prod' },
    ]);
  });

  it('refuses a reach request without what the call cited, or carrying a label or a resource the gateway found', () => {
    migrate();
    expect(() => reach('no-type', { cited_type: null })).toThrow(/CHECK/);
    expect(() => reach('no-ref', { cited_ref: null })).toThrow(/CHECK/);
    expect(() => reach('a-label', { label_id: 'l-dev' })).toThrow(/CHECK/);
    expect(() => reach('a-resource', { resource_id: 'r1' })).toThrow(/CHECK/);
  });

  it('refuses a cited type or ref on any other sort', () => {
    migrate();
    expect(() =>
      run(
        `INSERT INTO requests (id, mission_id, account_id, sort, state, label_id, cited_type,
           cited_ref, created_at, expires_at)
         VALUES ('bad', 'm1', 'a1', 'add-label', 'open', 'l-dev', 'space', 'scratch', ?, ?)`,
        AT,
        FUTURE,
      ),
    ).toThrow(/CHECK/);
  });
});
