/**
 * Migration 0068 — a Gmail mailbox's `sensitive_labels` (v4's, kept by migration 0051) become
 * the account's setting "Gmail labels treated as sensitive", unless the owner already saved
 * one; the key leaves the mailbox's metadata.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';

const AT = '2026-12-16T08:00:00.000Z';

describe('migration 0068 on a store holding sensitive labels on a Gmail mailbox', () => {
  const clock = new ManualClock();
  const shipped = loadMigrations();
  let db: StoreDb;

  const run = (sql: string, ...params: unknown[]) => db.prepare(sql).run(...params);
  const settingsOf = (id: string): unknown => {
    const row = db.prepare('SELECT settings_json AS s FROM accounts WHERE id = ?').get(id) as {
      s: string | null;
    };
    return row.s === null ? null : JSON.parse(row.s);
  };
  const metadataOf = (id: string): unknown =>
    db
      .prepare(
        'SELECT metadata_json AS m, owner_metadata_json AS o FROM account_resources WHERE id = ?',
      )
      .get(id);

  beforeEach(() => {
    db = openDb({ path: MEMORY_PATH });
    runMigrations(
      db,
      shipped.filter((m) => m.version < 68),
      clock,
    );
    run(
      "INSERT INTO users (id, subject, identity_key, email, status, created_at) VALUES ('ada', 's', 'k', 'ada@x', 'active', ?)",
      AT,
    );
    const account = `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status, created_at, updated_at, settings_json)
       VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?, ?)`;
    run(account, 'gm-old', 'gmail', 'Old', AT, AT, null);
    run(account, 'gm-set', 'gmail', 'Set', AT, AT, JSON.stringify({ sensitive_labels: 'Finance' }));
    run(account, 'gm-none', 'gmail', 'None', AT, AT, null);
    run(account, 'ol', 'outlook', 'Outlook', AT, AT, null);
    const resource = `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at, metadata_json, owner_metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`;
    run(
      resource,
      'r-old',
      'gm-old',
      'old@x',
      'old@x',
      AT,
      JSON.stringify({ account_email: 'old@x', sensitive_labels: ['Discovered'] }),
      JSON.stringify({ sensitive_labels: ['Legal', 'HR/Paie', 'Legal', 'A, B', ' '] }),
    );
    run(
      resource,
      'r-set',
      'gm-set',
      'set@x',
      'set@x',
      AT,
      JSON.stringify({ account_email: 'set@x', sensitive_labels: ['Legal'] }),
      null,
    );
    run(resource, 'r-none', 'gm-none', 'none@x', 'none@x', AT, '{"account_email":"none@x"}', null);
    run(resource, 'r-ol', 'ol', 'o@x', 'o@x', AT, '{"sensitive_labels":["Kept"]}', null);
    runMigrations(db, shipped, clock);
  });
  afterEach(() => {
    db.close();
  });

  it('copies the labels into the setting, the owner edit winning, each once', () => {
    expect(settingsOf('gm-old')).toEqual({ sensitive_labels: 'HR/Paie, Legal' });
  });

  it('keeps a setting the owner already saved', () => {
    expect(settingsOf('gm-set')).toEqual({ sensitive_labels: 'Finance' });
  });

  it('writes nothing for a mailbox without labels, nor on another service', () => {
    expect(settingsOf('gm-none')).toBeNull();
    expect(settingsOf('ol')).toBeNull();
    expect(metadataOf('r-ol')).toEqual({ m: '{"sensitive_labels":["Kept"]}', o: null });
  });

  it('drops the key from both metadata columns of a Gmail mailbox', () => {
    expect(metadataOf('r-old')).toEqual({ m: '{"account_email":"old@x"}', o: '{}' });
    expect(metadataOf('r-set')).toEqual({ m: '{"account_email":"set@x"}', o: null });
  });
});
