/**
 * The store an alpha.47 gateway leaves (migrations up to 0057, its last), written in SQL as
 * such a gateway holds it: a Depot account and a GitHub account of Ada, their resources, an
 * active mission holding them the old way (`mission_holdings`), and the mission's keys of
 * every kind 0057 knows (the creator's, a member's, a named one) with no expiry, plus a key
 * rotated long ago. Shared by the upgrade tests (`keys-survive-the-upgrade.test.ts`,
 * `labels-migration-at-start.test.ts`, `resource-tree-upgrade.test.ts`).
 */
import { serializeSecret } from '../../../src/server/accounts';
import { loadInstanceConfig } from '../../../src/server/config';
import { createEncryptor } from '../../../src/server/crypto';
import { mintMissionToken } from '../../../src/server/missions/token';
import { ManualClock } from '../../../src/server/store/clock';
import { openDb, openReadonlyDb, type StoreDb } from '../../../src/server/store/db';
import { sealText } from '../../../src/server/store/encryptor';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate';
import { validEnv } from '../../support/config/testing';
import { DEPOT, depotSecret, TEST_PUBLIC_URL } from '../../support/execution/testing';

/** The last migration of v2.0.0-alpha.47. */
export const ALPHA_47_LAST_MIGRATION = 57;
export const AT = '2026-10-01T08:00:00.000Z';
export const REPOSITORY = 'acme/app';
export const GITHUB_TOKEN = 'github_pat_11AAAAAAA0KEYSSURVIVE_0123456789abcdefghijklmnopq';
export const SPACE = 'app-staging';

type Value = string | number | Buffer | null;

/** A key as the test keeps it: its row id and the Bearer, revealed once at minting. */
export interface Key {
  readonly id: string;
  readonly bearer: string;
}

export interface Seeded {
  /** The keys that worked before the upgrade. */
  readonly live: readonly Key[];
  /** A key rotated before the upgrade: refused before, refused after. */
  readonly rotated: Key;
}

export const env = (path: string) =>
  validEnv({ VAUBAAN_PUBLIC_URL: TEST_PUBLIC_URL, VAUBAAN_STORE_PATH: path });

/** The store an alpha.47 gateway leaves: written in SQL, since the repositories read the current schema. */
export async function writeAlpha47Store(path: string): Promise<Seeded> {
  const encryptor = await createEncryptor(loadInstanceConfig({ env: env(path) }).config.encryption);
  const db = openDb({ path });
  try {
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version <= ALPHA_47_LAST_MIGRATION),
      new ManualClock(),
    );
    const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
    const user = (id: string, email: string) =>
      run(
        `INSERT INTO users (id, identity_key, issuer, subject, email, display_name, status, created_at)
         VALUES (?, ?, 'http://idp.test', ?, ?, ?, 'active', ?)`,
        id,
        `k-${id}`,
        `idp|${id}`,
        email,
        id,
        AT,
      );
    user('ada', 'ada@example.com');
    user('bob', 'bob@example.com');

    const account = async (
      id: string,
      service: string,
      name: string,
      credential: string,
      metadata: string | null,
    ) => {
      const sealed = await sealText(encryptor, id, credential);
      run(
        `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status,
           credential_blob, key_version, metadata_json, created_at, updated_at)
         VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?, ?, ?, ?)`,
        id,
        service,
        name,
        sealed.blob,
        sealed.keyVersion,
        metadata,
        AT,
        AT,
      );
    };
    const item = (id: string, accountId: string, ref: string, name: string, meta: string | null) =>
      run(
        `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at,
           metadata_json, first_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        accountId,
        ref,
        name,
        AT,
        meta,
        AT,
      );
    // The Depot: three spaces. (No discovery label: `migrate-labels` reads those on the
    // fields of the shipped plugins it names, and the Depot is not one.)
    await account('dp', DEPOT, 'Depot main', serializeSecret(depotSecret()), null);
    item('s-staging', 'dp', SPACE, SPACE, null);
    item('s-scratch', 'dp', 'scratch', 'scratch', null);
    item('s-prod', 'dp', 'app-prod', 'app-prod', null);

    // GitHub: one repository, its main branch.
    await account(
      'gh',
      'github',
      REPOSITORY,
      serializeSecret({
        kind: 'api-key',
        fields: { token: GITHUB_TOKEN, repository: REPOSITORY },
        metadata: {},
      }),
      JSON.stringify({ fields: { repository: REPOSITORY } }),
    );
    item(
      'b-main',
      'gh',
      `${REPOSITORY}:main`,
      'main',
      JSON.stringify({ repository: REPOSITORY, default: true, protected: false }),
    );

    // The mission: the staging space and main by name, reads without asking.
    run(
      `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, period_seconds,
         created_at, updated_at)
       VALUES ('m', 'Develop the app', 'ada', 'active', ?, 86400, ?, ?)`,
      AT,
      AT,
      AT,
    );
    run(
      `INSERT INTO mission_members (mission_id, user_id, added_by, added_at)
       VALUES ('m', 'bob', 'ada', ?)`,
      AT,
    );
    let position = 0;
    const holding = (id: string, accountId: string, resourceId: string, risks: string[]) => {
      run('INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)', 'm', accountId);
      run(
        `INSERT INTO mission_holdings (id, mission_id, account_id, position) VALUES (?, 'm', ?, ?)`,
        id,
        accountId,
        (position += 1),
      );
      run(
        `INSERT INTO mission_resources (mission_id, account_id, resource_id, holding_id)
         VALUES ('m', ?, ?, ?)`,
        accountId,
        resourceId,
        id,
      );
      for (const risk of risks) {
        run(
          `INSERT INTO mission_policy (mission_id, holding_id, risk_id, quota, rate_limit,
             rate_window_seconds, gate)
           VALUES ('m', ?, ?, 1000, 1000, 60, 'auto')`,
          id,
          risk,
        );
      }
    };
    holding('h-dp', 'dp', 's-staging', [`${DEPOT}.read`]);
    holding('h-gh', 'gh', 'b-main', ['github.read-code']);

    // The keys, each with a real secret; none expires (0057 gave the column, NULL).
    const key = async (
      id: string,
      holder: { member: string } | { named: string },
      status: 'active' | 'rotated',
    ): Promise<Key> => {
      const minted = await mintMissionToken();
      run(
        `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, kind,
           holder_user_id, name, created_by, created_at, retired_at, last_used_at, expires_at)
         VALUES (?, 'm', ?, ?, ?, ?, ?, ?, ?, 'ada', ?, ?, ?, NULL)`,
        id,
        minted.prefix,
        minted.hash,
        minted.hashAlg,
        status,
        'member' in holder ? 'member' : 'named',
        'member' in holder ? holder.member : null,
        'named' in holder ? holder.named : null,
        AT,
        status === 'rotated' ? AT : null,
        status === 'active' ? AT : null,
      );
      return { id, bearer: minted.secret };
    };
    const rotated = await key('t-ada-old', { member: 'ada' }, 'rotated');
    const live = [
      await key('t-ada', { member: 'ada' }, 'active'),
      await key('t-bob', { member: 'bob' }, 'active'),
      await key('t-ci', { named: 'CI' }, 'active'),
    ];
    return { live, rotated };
  } finally {
    db.close();
  }
}

/** Every `mission_tokens` row, every column, in id order. */
export function tokenRows(path: string): unknown[] {
  const db: StoreDb = openReadonlyDb(path);
  try {
    return db.prepare('SELECT * FROM mission_tokens ORDER BY id').all();
  } finally {
    db.close();
  }
}

/**
 * A key row without the columns migration 0071 rewrites (`kind`, `holder_user_id`, `name`:
 * a token became a name). The rest — id, prefix, hash, status, dates — never changes.
 */
export function unchangedByNaming(rows: readonly unknown[]): unknown[] {
  return rows.map((row) => {
    const rest: Record<string, unknown> = { ...(row as Record<string, unknown>) };
    delete rest.kind;
    delete rest.holder_user_id;
    delete rest.name;
    return rest;
  });
}

/** The names 0071 gives the keys `writeAlpha47Store` wrote, by id. */
export const NAMES_AFTER_0071 = {
  't-ada': 'key of ada@example.com',
  't-ada-old': 'key of ada@example.com',
  't-bob': 'key of bob@example.com',
  't-ci': 'CI',
};
