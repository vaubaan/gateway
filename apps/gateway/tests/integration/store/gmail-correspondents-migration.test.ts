/**
 * Migration 0051 — a Gmail mission gets the whole mailbox, and its permissions are written
 * with the owner's labels of the correspondents (intent scope-a-mission-with-my-own-labels,
 * "Keep my Gmail permissions through the change"). The store at schema 50 is written in
 * SQL, as a running instance left it; each test is one default the CHANGELOG lists.
 */
import { describe, expect, it } from 'vitest';

import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';
import { RIGHTS_TO_SDK6 } from '../../support/store/migrations-before.ts';

const AT = '2026-12-01T08:00:00.000Z';

type Db = ReturnType<typeof openDb>;
type Value = string | number | null;

interface Line {
  readonly risk: string;
  readonly quota?: number;
  readonly rate?: number;
  readonly window?: number;
  readonly gate?: 'auto' | 'approval';
}

/** A store at 0050, then the upgrade: the database to read. */
function upgraded(): Db {
  const db = openDb({ path: MEMORY_PATH });
  const migrations = loadMigrations();
  runMigrations(
    db,
    migrations.filter((m) => m.version < 51),
    new ManualClock(),
  );
  const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
  run(
    `INSERT INTO users (id, identity_key, subject, email, status, created_at)
     VALUES ('ada', 'k-ada', 's-ada', 'ada@x', 'active', ?)`,
    AT,
  );
  const account = (id: string, service: string) =>
    run(
      `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status,
         created_at, updated_at)
       VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?)`,
      id,
      service,
      id,
      AT,
      AT,
    );
  const mailbox = (
    id: string,
    accountId: string,
    discovered: Record<string, unknown>,
    owner: Record<string, unknown> | null = null,
  ) =>
    run(
      `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at,
         first_seen_at, metadata_json, owner_metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      accountId,
      `${accountId}@mail`,
      accountId,
      AT,
      AT,
      JSON.stringify(discovered),
      owner === null ? null : JSON.stringify(owner),
    );
  const mission = (id: string, accountId: string) => {
    run(
      `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, period_seconds,
         created_at, updated_at)
       VALUES (?, ?, 'ada', 'active', ?, 86400, ?, ?)`,
      id,
      id,
      AT,
      AT,
      AT,
    );
    run('INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)', id, accountId);
  };
  const holding = (
    id: string,
    missionId: string,
    accountId: string,
    lines: readonly Line[],
    trustLevels: Record<string, string> | null = null,
    labelId: string | null = null,
  ) => {
    run(
      `INSERT INTO mission_holdings (id, mission_id, account_id, position, label_id, trust_levels_json)
       VALUES (?, ?, ?, 1, ?, ?)`,
      id,
      missionId,
      accountId,
      labelId,
      trustLevels === null ? null : JSON.stringify(trustLevels),
    );
    for (const line of lines) {
      run(
        `INSERT INTO mission_policy (mission_id, holding_id, risk_id, quota, rate_limit,
           rate_window_seconds, gate)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        missionId,
        id,
        line.risk,
        line.quota ?? 100,
        line.rate ?? 10,
        line.window ?? 60,
        line.gate ?? 'auto',
      );
    }
  };

  // Internal domains, one of them a public webmail; partners by domain and by address.
  account('gm', 'gmail');
  mailbox(
    'gm-box',
    'gm',
    {
      internal_domains: ['myorg.com', 'gmail.com', 'yahoo.fr'],
      allowlist_domains: ['vendor.com'],
      allowlist_addresses: ['zed@other.example'],
      sensitive_labels: ['HR'],
    },
    // The owner's edit replaces the discovered list.
    { internal_domains: ['MyOrg.com', 'myorg.fr', 'gmail.com', 'yahoo.fr'] },
  );
  run(
    `INSERT INTO account_labels (id, account_id, level, name, kind, pattern, pattern_on, created_at)
     VALUES ('l-box', 'gm', 'mailbox', 'perso', 'user', '*', 'name', ?)`,
    AT,
  );
  mission('m-gm', 'gm');
  holding(
    'h-gm',
    'm-gm',
    'gm',
    [
      { risk: 'gmail.read-mailbox' },
      { risk: 'gmail.read-from-zone-internal' },
      { risk: 'gmail.read-from-zone-unknown', gate: 'approval' },
      { risk: 'gmail.draft-write' },
      { risk: 'gmail.draft-to-zone-self' },
      { risk: 'gmail.draft-to-zone-internal', quota: 20 },
      { risk: 'gmail.draft-to-zone-allowlist' },
      { risk: 'gmail.send-to-zone-internal', quota: 5, gate: 'approval' },
      { risk: 'gmail.send-to-zone-external', quota: 2, gate: 'approval' },
    ],
    { search: 'careful', draft: 'trusting', send: 'careful', tidy: 'careful' },
    'l-box',
  );
  run(
    `INSERT INTO mission_trust_marks (mission_id, holding_id, macro_action_id, level_changed_at)
     VALUES ('m-gm', 'h-gm', 'send', ?), ('m-gm', 'h-gm', 'tidy', ?)`,
    AT,
    AT,
  );
  run(`INSERT INTO mission_logs (id, mission_id, created_at) VALUES ('ml-gm', 'm-gm', ?)`, AT);
  run(
    `INSERT INTO mission_log_counters (mission_log_id, holding_id, risk_id, period_start, consumed)
     VALUES ('ml-gm', 'h-gm', 'gmail.send-to-zone-internal', ?, 3),
            ('ml-gm', 'h-gm', 'gmail.send-to-zone-external', ?, 1)`,
    AT,
    AT,
  );

  // No list at all: no label, and the lines of a zone with no label go.
  account('bare', 'gmail');
  mailbox('bare-box', 'bare', { sensitive_labels: [] });
  mission('m-bare', 'bare');
  holding('h-bare', 'm-bare', 'bare', [
    { risk: 'gmail.read-from-zone-internal' },
    { risk: 'gmail.read-from-zone-known-external' },
    { risk: 'gmail.send-to-zone-allowlist' },
    { risk: 'gmail.send-to-zone-external' },
  ]);

  // Two zones on one label line: the strictest of each.
  account('both', 'gmail');
  mailbox('both-box', 'both', { allowlist_domains: ['vendor.com'] });
  mission('m-both', 'both');
  holding('h-both', 'm-both', 'both', [
    { risk: 'gmail.read-from-zone-known-external', quota: 50, rate: 5, window: 60 },
    { risk: 'gmail.read-from-zone-unknown', quota: 80, rate: 2, window: 3600, gate: 'approval' },
  ]);

  // Another service is left alone.
  account('gh', 'github');
  mission('m-gh', 'gh');
  holding('h-gh', 'm-gh', 'gh', [{ risk: 'github.repo-read' }], { read: 'careful' });

  // Read as it left them, in the 5.x tables 0083 empties for the SDK 6 plugins.
  runMigrations(
    db,
    migrations.filter((m) => m.version < RIGHTS_TO_SDK6),
    new ManualClock(),
  );
  return db;
}

const rows = <T>(db: Db, sql: string, ...params: string[]): T[] =>
  db.prepare(sql).all(...params) as T[];

function withDb(test: (db: Db) => void): void {
  const db = upgraded();
  try {
    test(db);
  } finally {
    db.close();
  }
}

describe('migration 0051: Gmail correspondents labelled, permissions per label', () => {
  it('turns the internal domains into "internal", one pattern each, never a public webmail', () => {
    withDb((db) => {
      expect(
        rows(
          db,
          `SELECT account_id, name, level, kind, pattern, pattern_on FROM account_labels
           WHERE account_id IN ('gm', 'bare', 'both') ORDER BY account_id, name`,
        ),
      ).toEqual([
        {
          account_id: 'both',
          name: 'partners',
          level: 'correspondent',
          kind: 'user',
          pattern: '*@vendor.com',
          pattern_on: 'identifier',
        },
        {
          account_id: 'gm',
          name: 'internal',
          level: 'correspondent',
          kind: 'user',
          pattern: expect.stringMatching(/^\*@myorg\.(com|fr), \*@myorg\.(com|fr)$/) as string,
          pattern_on: 'identifier',
        },
        {
          account_id: 'gm',
          name: 'partners',
          level: 'correspondent',
          kind: 'user',
          pattern: '*@vendor.com',
          pattern_on: 'identifier',
        },
      ]);
    });
  });

  it('gives the allow-listed addresses to "partners" by hand', () => {
    withDb((db) => {
      expect(
        rows(
          db,
          `SELECT l.name, i.identifier FROM account_label_identifiers i
           JOIN account_labels l ON l.id = i.label_id ORDER BY i.identifier`,
        ),
      ).toEqual([{ name: 'partners', identifier: 'zed@other.example' }]);
    });
  });

  it('writes each zone line on its label, same gate and limits; drops draft-write', () => {
    withDb((db) => {
      expect(
        rows(
          db,
          `SELECT risk_id, quota, gate FROM mission_policy WHERE holding_id = 'h-gm' ORDER BY risk_id`,
        ),
      ).toEqual([
        { risk_id: 'gmail.draft-to-zone-self', quota: 100, gate: 'auto' },
        { risk_id: 'gmail.read-mailbox', quota: 100, gate: 'auto' },
        { risk_id: 'gmail[internal].draft-to', quota: 20, gate: 'auto' },
        { risk_id: 'gmail[internal].read-from', quota: 100, gate: 'auto' },
        { risk_id: 'gmail[internal].send-to', quota: 5, gate: 'approval' },
        { risk_id: 'gmail[partners].draft-to', quota: 100, gate: 'auto' },
        { risk_id: 'gmail[unlabelled].read-from', quota: 100, gate: 'approval' },
        { risk_id: 'gmail[unlabelled].send-to', quota: 2, gate: 'approval' },
      ]);
    });
  });

  it('drops the lines of a zone whose label the account does not get', () => {
    withDb((db) => {
      expect(
        rows(db, `SELECT risk_id FROM mission_policy WHERE holding_id = 'h-bare' ORDER BY risk_id`),
      ).toEqual([{ risk_id: 'gmail[unlabelled].send-to' }]);
    });
  });

  it('keeps the strictest of two zones that fall on one label line', () => {
    withDb((db) => {
      expect(
        rows(
          db,
          `SELECT risk_id, quota, rate_limit, rate_window_seconds, gate FROM mission_policy
           WHERE holding_id = 'h-both' ORDER BY risk_id`,
        ),
      ).toEqual([
        {
          risk_id: 'gmail[partners].read-from',
          quota: 50,
          rate_limit: 5,
          rate_window_seconds: 60,
          gate: 'auto',
        },
        {
          risk_id: 'gmail[unlabelled].read-from',
          quota: 80,
          rate_limit: 2,
          rate_window_seconds: 3600,
          gate: 'approval',
        },
      ]);
    });
  });

  it('moves the counters with their lines', () => {
    withDb((db) => {
      expect(
        rows(
          db,
          `SELECT risk_id, consumed FROM mission_log_counters WHERE holding_id = 'h-gm' ORDER BY risk_id`,
        ),
      ).toEqual([
        { risk_id: 'gmail[internal].send-to', consumed: 3 },
        { risk_id: 'gmail[unlabelled].send-to', consumed: 1 },
      ]);
    });
  });

  it('redraws the trust levels per label, and drops the marks of the split macro-actions', () => {
    withDb((db) => {
      const [held] = rows<{ trust_levels_json: string }>(
        db,
        "SELECT trust_levels_json FROM mission_holdings WHERE id = 'h-gm'",
      );
      expect(JSON.parse(held?.trust_levels_json ?? '{}')).toEqual({
        search: 'careful',
        tidy: 'careful',
        'draft-self': 'trusting',
        'send-self': 'careful',
        'read[internal]': 'careful',
        'read[unlabelled]': 'careful',
        'draft[internal]': 'trusting',
        'draft[partners]': 'trusting',
        'send[internal]': 'careful',
        'send[unlabelled]': 'careful',
      });
      expect(rows(db, 'SELECT macro_action_id FROM mission_trust_marks')).toEqual([
        { macro_action_id: 'tidy' },
      ]);
    });
  });

  it('gives the mission the whole mailbox: the mailbox label goes, the holding names it', () => {
    withDb((db) => {
      expect(rows(db, "SELECT label_id FROM mission_holdings WHERE id = 'h-gm'")).toEqual([
        { label_id: null },
      ]);
      expect(
        rows(db, "SELECT resource_id FROM mission_resources WHERE holding_id = 'h-gm'"),
      ).toEqual([{ resource_id: 'gm-box' }]);
      expect(rows(db, "SELECT id FROM account_labels WHERE id = 'l-box'")).toEqual([]);
    });
  });

  it('takes the zoning lists out of the mailbox; the sensitive labels end in the account setting (0068)', () => {
    withDb((db) => {
      const [box] = rows<{ metadata_json: string; owner_metadata_json: string }>(
        db,
        "SELECT metadata_json, owner_metadata_json FROM account_resources WHERE id = 'gm-box'",
      );
      expect(JSON.parse(box?.metadata_json ?? '{}')).toEqual({});
      expect(JSON.parse(box?.owner_metadata_json ?? '{}')).toEqual({});
      expect(rows(db, "SELECT settings_json FROM accounts WHERE id = 'gm'")).toEqual([
        { settings_json: JSON.stringify({ sensitive_labels: 'HR' }) },
      ]);
    });
  });

  it('leaves another service alone', () => {
    withDb((db) => {
      expect(rows(db, "SELECT risk_id FROM mission_policy WHERE holding_id = 'h-gh'")).toEqual([
        { risk_id: 'github.repo-read' },
      ]);
      expect(rows(db, "SELECT trust_levels_json FROM mission_holdings WHERE id = 'h-gh'")).toEqual([
        { trust_levels_json: '{"read":"careful"}' },
      ]);
    });
  });
});
