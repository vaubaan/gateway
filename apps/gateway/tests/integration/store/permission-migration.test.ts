import { mkdtempSync, copyFileSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openStore, SetCatalogIndex } from '../../../src/server/store';
import { systemClock } from '../../../src/server/store/clock';
import { openDb } from '../../../src/server/store/db';
import {
  DEFAULT_MIGRATIONS_DIR,
  loadMigrations,
  runMigrations,
} from '../../../src/server/store/migrate';
import { heldArguments, StubEncryptor, TEST_RISK_IDS } from '../../support/store/testing';
import { labelWith } from './mission-labels.ts';

it('upgrades existing requests and approvals without losing encrypted arguments or grants', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'permission-migration-'));
  const oldDir = mkdtempSync(join(tmpdir(), 'permission-old-schema-'));
  for (const file of readdirSync(DEFAULT_MIGRATIONS_DIR)) {
    // Every migration but 0016, the one under test: the repositories of this build
    // read the columns later migrations add (0017 `accounts.default_env`), and the
    // migrator applies a missing version whatever was applied after it. 0043 renames
    // the columns 0016 copies, so it waits too: its statements run by hand for the
    // repositories, and are undone before the upgrade. 0044 and later read the names 0043
    // writes: they run after its statements, before the repositories write.
    // 0052, 0053 and 0058 change the refusals 0016 creates: they wait for the upgrade too.
    // 0059 adds a column to `requests`, which the 0016 rebuild drops: its statement runs by
    // hand for the repositories, and once more on the upgrade, after 0016. 0060 adds a column
    // to `approvals`, which the repositories read, and drops one of `permission_refusals`,
    // which 0016 creates: the first runs by hand, and 0060 whole on the upgrade. 0061 adds
    // columns to `permission_refusals`, which 0016 creates, and to `requests`, which the
    // repositories read and 0016 rebuilds: the second runs by hand, and 0061 whole on the
    // upgrade. 0062 adds a column to `requests` the same way: by hand, then whole on the upgrade.
    // 0071 rewrites the holders of `permission_refusals`, which 0016 creates: it waits for the
    // upgrade too.
    if (
      /^\d{4}_/.test(file) &&
      ![
        16,
        MISSION_LOGS,
        52,
        53,
        58,
        REQUESTS_ACCOUNT,
        ONE_CALL,
        LABEL_REQUESTS,
        ACCOUNT_REQUESTS,
        NAMED_TOKENS,
      ].includes(Number(file.slice(0, 4)))
    )
      copyFileSync(join(DEFAULT_MIGRATIONS_DIR, file), join(oldDir, file));
  }
  const options = {
    path: join(dir, 'store.sqlite'),
    encryptor: new StubEncryptor(),
    catalog: new SetCatalogIndex(TEST_RISK_IDS),
  };
  // The old schema, under the names the repositories of this build read.
  const db = openDb({ path: options.path });
  const old = loadMigrations(oldDir);
  runMigrations(
    db,
    old.filter((m) => m.version < MISSION_LOGS),
    systemClock,
  );
  db.exec(missionLogsMigration());
  runMigrations(db, old, systemClock);
  db.exec(migrationText('0059_'));
  db.exec('ALTER TABLE approvals ADD COLUMN holder TEXT');
  db.exec('ALTER TABLE requests ADD COLUMN label_id TEXT');
  db.exec('ALTER TABLE requests ADD COLUMN service TEXT');
  db.close();
  let store = openStore({ ...options, migrationsDir: oldDir });
  try {
    const user = await store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'owner',
      email: 'owner@example.com',
    });
    const account = await store.accounts.create({
      service: 'github',
      displayName: 'GitHub',
      firstUserId: user.id,
      credential: null,
    });
    const mission = await store.missions.create({
      name: 'Existing mission',
      creatorUserId: user.id,
      accounts: [
        {
          accountId: account.id,
          labelIds: [
            labelWith(store, account.id, [
              {
                riskId: 'github.code-read',
                quota: 10,
                rateLimit: 10,
                rateWindowSeconds: 60,
                gate: 'approval',
              },
            ]),
          ],
        },
      ],
    });
    const request = await store.requests.create({
      missionId: mission.id,
      kind: 'approval',
      riskId: 'github.code-read',
      tool: 'github__read',
      fingerprint: 'fingerprint',
      arguments: { marker: 'preserved encrypted content' },
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    const granted = await store.requests.create({
      missionId: mission.id,
      kind: 'approval',
      riskId: 'github.code-read',
      tool: 'github__read',
      fingerprint: 'granted-fingerprint',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    await store.requests.decideApproval(granted.id, user.id, (ctx) => {
      ctx.createApproval('2099-01-01T00:00:00.000Z');
      return { state: 'granted', decision: { resolution: 'grant' } };
    });
    const approvalBefore = store.db.prepare('SELECT * FROM approvals').all();
    store.db.exec(UNDO_MISSION_LOGS);
    await store.close();
    store = openStore(options);
    expect(store.schemaVersion).toBe(loadMigrations().at(-1)?.version);
    // A request written before 0059 touches no account whose users would answer for it.
    expect(await store.requests.getById(request.id)).toEqual({ ...request, accountId: null });
    expect(await heldArguments(store, request.id)).toEqual({
      marker: 'preserved encrypted content',
    });
    expect(store.db.prepare('SELECT * FROM approvals').all()).toEqual(approvalBefore);
    expect(store.db.pragma('foreign_key_check')).toEqual([]);
    expect(await store.requests.getById(granted.id)).toMatchObject({ state: 'granted' });
  } finally {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(oldDir, { recursive: true, force: true });
  }
});

/** Migration 0043, the mission logs: names the 0016 rebuild of `requests` does not know. */
const MISSION_LOGS = 43;

/** Migration 0059, the account a request touches: a column the 0016 rebuild drops. */
const REQUESTS_ACCOUNT = 59;

/** Migration 0059, one action for one call: columns on `approvals` and on 0016's refusals. */
const ONE_CALL = 60;
const LABEL_REQUESTS = 61;
/** Migration 0062, one more account: a column on `requests`, which 0016 rebuilds. */
const ACCOUNT_REQUESTS = 62;
/** Migration 0071, named tokens: rewrites the holders of 0016's `permission_refusals`. */
const NAMED_TOKENS = 71;

function migrationText(prefix: string): string {
  const file = readdirSync(DEFAULT_MIGRATIONS_DIR).find((f) => f.startsWith(prefix));
  if (!file) throw new Error(`migration ${prefix} not shipped`);
  return readFileSync(join(DEFAULT_MIGRATIONS_DIR, file), 'utf8');
}

function missionLogsMigration(): string {
  return migrationText('0043_');
}

/** The schema before 0043, so that 0016 then 0043 run at the upgrade as an image runs them. */
const UNDO_MISSION_LOGS = `
  ALTER TABLE mission_logs RENAME TO sessions;
  ALTER TABLE mission_log_counters RENAME TO session_counters;
  ALTER TABLE session_counters RENAME COLUMN mission_log_id TO session_id;
  ALTER TABLE events RENAME COLUMN mission_log_id TO session_id;
  ALTER TABLE requests RENAME COLUMN mission_log_id TO session_id;
  ALTER TABLE audit RENAME COLUMN mission_log_id TO session_id;
  DROP INDEX events_mission_log_ts;
  CREATE INDEX events_session_ts ON events (session_id, ts);
  DROP INDEX events_mission_log_label_ts;
  CREATE INDEX events_session_label_ts ON events (session_id, agent_label, ts, id);
  DROP INDEX events_mission_log_holder_ts;
  CREATE INDEX events_session_holder_ts ON events (session_id, token_kind, token_holder, ts, id);
`;
