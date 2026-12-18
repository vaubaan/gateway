/**
 * Test helper: the "key before, key after" pattern (P679: every mission key made before a
 * schema change answers after it). For the lots that move who holds accounts (users), how a
 * mission is reached (tokens) and what a request is: each adds migrations, and none may break a
 * key already handed to an agent.
 *
 * The store is written in SQL at migration 0068, the last before those lots
 * (`LAST_MIGRATION_BEFORE_THE_MODEL`), as a gateway at that schema holds it. It never moves:
 * a lot's test boots today's code on it, which runs every later migration, then calls with
 * each key. One key of each sort that exists at 0068:
 *
 *   creator    a member token of Ada, who made the mission
 *   member     a member token of Bob, a member of the mission (`mission_members`)
 *   named      a named token ("CI"), no expiry
 *   expiring   a named token with an expiry years ahead
 *   prepared   the named token of a mission another mission prepared (`issued_by_mission_id`)
 *
 * plus a key rotated long ago, refused before and after. Each live key reads the staging space
 * of Ada's Depot through the label "staging" its mission picks.
 *
 * Usage, in a lot's test (`tests/integration/store/keys-before-after.test.ts` is the model):
 *
 *   const seeded = await writeStoreWithEveryKey(path);
 *   const secrets = keySecrets(path);            // prefix, hash, status of every key
 *   startedOnceOnR1(path);                       // what the R1 start writes, before 0073
 *   const root = await bootOn(path);             // today's code: every later migration runs
 *   expect(await answers(root, seeded)).toEqual(EVERY_KEY_PASSES);
 *   expect(keySecrets(path)).toEqual(secrets);   // the secret part is never touched
 *
 * A lot that changes who reaches a mission states here what each key needs after its
 * migration; it never edits the SQL below, which is what a gateway at 0068 holds.
 */
import { createRegistry } from '@vaubaan/plugin-sdk';

import { serializeSecret } from '../../../src/server/accounts';
import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { createEncryptor } from '../../../src/server/crypto';
import { mintMissionToken } from '../../../src/server/missions/token';
import { ManualClock } from '../../../src/server/store/clock';
import { openDb, openReadonlyDb } from '../../../src/server/store/db';
import { sealText } from '../../../src/server/store/encryptor';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate';
import { memoryStoreDeps } from '../compose/testing';
import { validEnv } from '../config/testing';
import { callTool, outcome } from './upgrade-doors';
import { DEPOT, depotPlugin, depotSecret, TEST_PUBLIC_URL } from '../execution/testing';

/** The last migration before the lots towards the ideal model (main `181407b7`, alpha.51). */
export const LAST_MIGRATION_BEFORE_THE_MODEL = 68;
export const AT = '2026-12-15T08:00:00.000Z';
export const SPACE = 'app-staging';

export const KEY_SORTS = ['creator', 'member', 'named', 'expiring', 'prepared'] as const;
export type KeySort = (typeof KEY_SORTS)[number];

/** What `answers` gives when every key still reads the space. */
export const EVERY_KEY_PASSES: Readonly<Record<KeySort, string>> = Object.fromEntries(
  KEY_SORTS.map((sort) => [sort, 'passed']),
) as Record<KeySort, string>;

/** A key as the test keeps it: its row id and the Bearer, revealed once at minting. */
export interface Key {
  readonly id: string;
  readonly bearer: string;
}

export interface EveryKey {
  readonly keys: Readonly<Record<KeySort, Key>>;
  /** Rotated before the change: refused before, refused after. */
  readonly rotated: Key;
}

type Value = string | number | Buffer | null;

export const env = (path: string) =>
  validEnv({ VAUBAAN_PUBLIC_URL: TEST_PUBLIC_URL, VAUBAAN_STORE_PATH: path });

/** Writes the store at 0068; returns every key. */
export async function writeStoreWithEveryKey(path: string): Promise<EveryKey> {
  const encryptor = await createEncryptor(loadInstanceConfig({ env: env(path) }).config.encryption);
  const db = openDb({ path });
  try {
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version <= LAST_MIGRATION_BEFORE_THE_MODEL),
      new ManualClock(),
    );
    const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
    for (const id of ['ada', 'bob']) {
      run(
        `INSERT INTO users (id, identity_key, issuer, subject, email, display_name, status, created_at)
         VALUES (?, ?, 'http://idp.test', ?, ?, ?, 'active', ?)`,
        id,
        `k-${id}`,
        `idp|${id}`,
        `${id}@example.com`,
        id,
        AT,
      );
    }

    // Ada's Depot: two spaces; "staging" holds one and reads freely, root grants nothing.
    const sealed = await sealText(encryptor, 'dp', serializeSecret(depotSecret()));
    run(
      `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status,
         credential_blob, key_version, created_at, updated_at)
       VALUES ('dp', ?, 'user', 'ada', 'Depot main', 'active', ?, ?, ?, ?)`,
      DEPOT,
      sealed.blob,
      sealed.keyVersion,
      AT,
      AT,
    );
    for (const [id, ref] of [
      ['s-staging', SPACE],
      ['s-prod', 'app-prod'],
    ] as const) {
      run(
        `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at,
           first_seen_at, level)
         VALUES (?, 'dp', ?, ?, ?, ?, 'space')`,
        id,
        ref,
        ref,
        AT,
        AT,
      );
    }
    run(
      `INSERT INTO labels (id, account_id, name, builtin, created_at)
       VALUES ('lbl-root', 'dp', '*root', 'account', ?), ('lbl-staging', 'dp', 'staging', NULL, ?)`,
      AT,
      AT,
    );
    run(
      `INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at)
       VALUES ('rule-staging', 'dp', 1, 'lbl-staging', 'and', 'auto', ?)`,
      AT,
    );
    run(
      `INSERT INTO label_rule_conditions (rule_id, position, field, glob)
       VALUES ('rule-staging', 1, 'name', ?)`,
      SPACE,
    );
    run(
      `INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds, rate_limit,
         rate_window_seconds)
       VALUES ('lbl-staging', ?, 'auto', 1000, 86400, 1000, 60)`,
      `${DEPOT}.read`,
    );
    run(
      "INSERT INTO label_migration_runs (id, ran_at, summary_json) VALUES ('run-before', ?, '{}')",
      AT,
    );

    const mission = (id: string, name: string, parent: string | null) => {
      run(
        `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, period_seconds,
           created_at, updated_at, issued_by_mission_id)
         VALUES (?, ?, 'ada', 'active', ?, 86400, ?, ?, ?)`,
        id,
        name,
        AT,
        AT,
        AT,
        parent,
      );
      run("INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, 'dp')", id);
      run(
        "INSERT INTO mission_labels (mission_id, account_id, label_id) VALUES (?, 'dp', 'lbl-staging')",
        id,
      );
    };
    mission('m', 'Develop the app', null);
    mission('m-prepared', 'Read staging', 'm');
    run(
      "INSERT INTO mission_members (mission_id, user_id, added_by, added_at) VALUES ('m', 'bob', 'ada', ?)",
      AT,
    );

    const key = async (
      id: string,
      missionId: string,
      holder: { member: string } | { named: string },
      options: { rotated?: boolean; expiresAt?: string } = {},
    ): Promise<Key> => {
      const minted = await mintMissionToken();
      run(
        `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, kind,
           holder_user_id, name, created_by, created_at, retired_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ada', ?, ?, ?)`,
        id,
        missionId,
        minted.prefix,
        minted.hash,
        minted.hashAlg,
        options.rotated ? 'rotated' : 'active',
        'member' in holder ? 'member' : 'named',
        'member' in holder ? holder.member : null,
        'named' in holder ? holder.named : null,
        AT,
        options.rotated ? AT : null,
        options.expiresAt ?? null,
      );
      return { id, bearer: minted.secret };
    };
    const rotated = await key('t-ada-old', 'm', { member: 'ada' }, { rotated: true });
    const keys: Record<KeySort, Key> = {
      creator: await key('t-ada', 'm', { member: 'ada' }),
      member: await key('t-bob', 'm', { member: 'bob' }),
      named: await key('t-ci', 'm', { named: 'CI' }),
      expiring: await key(
        't-nightly',
        'm',
        { named: 'nightly' },
        { expiresAt: '2031-01-01T00:00:00.000Z' },
      ),
      prepared: await key('t-prepared', 'm-prepared', { named: 'prepared by Develop the app' }),
    };
    db.pragma('wal_checkpoint(TRUNCATE)');
    return { keys, rotated };
  } finally {
    db.close();
  }
}

/** The secret part of every key, which no migration may touch: id, prefix, hash, status. */
export function keySecrets(path: string): unknown[] {
  const db = openReadonlyDb(path);
  try {
    return db
      .prepare('SELECT id, prefix, hash, hash_alg, status FROM mission_tokens ORDER BY id')
      .all();
  } finally {
    db.close();
  }
}

/**
 * What the start of the release before the typed labels (R1, `RELEASE_BEFORE_TYPED_LABELS`)
 * writes on this store, which every gateway runs once before migration 0073: root's type, and
 * the type of the Depot's labels, its one level. The store held no "open" row to fold.
 */
export function startedOnceOnR1(path: string): void {
  const db = openDb({ path });
  try {
    db.exec(`
      UPDATE labels SET level = 'root' WHERE builtin = 'account';
      UPDATE labels SET level = 'space' WHERE builtin IS NULL AND level IS NULL;
    `);
  } finally {
    db.close();
  }
}

/** A gateway on the file, as the image starts it: the production store opener, every migration. */
export function bootOn(path: string): Promise<GatewayRoot> {
  return buildRoot({
    loadConfig: () => loadInstanceConfig({ env: env(path) }),
    logWrite: () => undefined,
    buildRegistry: async () => createRegistry([depotPlugin().plugin]),
    serviceFetch: () => Promise.reject(new Error('no service is reached in this test')),
    requestRestart: memoryStoreDeps.requestRestart,
    bundled: memoryStoreDeps.bundled,
    passwords: memoryStoreDeps.passwords,
  });
}

/** A read of the staging space with `key`: `passed`, or the refusal's code. */
export async function readWith(root: Pick<GatewayRoot, 'execution'>, key: Key): Promise<string> {
  return outcome(
    await callTool(root, key.bearer, `${DEPOT}__read_item`, { space: SPACE, item: 'readme' }),
  );
}

/** What each key's read of the staging space gives. */
export async function answers(
  root: Pick<GatewayRoot, 'execution'>,
  seeded: EveryKey,
): Promise<Record<KeySort, string>> {
  const result = {} as Record<KeySort, string>;
  for (const sort of KEY_SORTS) result[sort] = await readWith(root, seeded.keys[sort]);
  return result;
}
