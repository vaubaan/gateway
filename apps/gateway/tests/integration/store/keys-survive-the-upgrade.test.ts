/**
 * Keys survive the upgrade (intents, Lot 8: "every existing key is still accepted"). A store
 * file at the schema an alpha.47 gateway has (migrations up to 0057, its last) is written in
 * SQL as such a gateway holds it: a Depot account and a GitHub account of Ada, their
 * resources, an active mission holding them the old way (`mission_holdings`), and the
 * mission's keys of every kind 0057 knows (the creator's, a member's, a named one) with no
 * expiry, plus a key rotated long ago. Then, as an operator upgrades: the gateway starts
 * (every later migration runs), `migrate-labels` writes the labels, the gateway starts again.
 *
 * Every `mission_tokens` row is byte for byte what it was; each live key still opens both
 * doors (a read of the Depot space at the MCP door, the ref advertisement of the repository
 * at the git remote), today and years from now; the rotated key stays refused.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { githubPlugin } from '@vaubaan/plugin-github';
import { createRegistry } from '@vaubaan/plugin-sdk';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { createEncryptor } from '../../../src/server/crypto';
import { EXIT_OK, runMigrateLabelsCli } from '../../../src/server/migrate-labels/cli';
import { mintMissionToken } from '../../../src/server/missions/token';
import { ManualClock } from '../../../src/server/store/clock';
import { openDb, openReadonlyDb, type StoreDb } from '../../../src/server/store/db';
import { sealText } from '../../../src/server/store/encryptor';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate';
import { memoryStoreDeps } from '../../support/compose/testing';
import { validEnv } from '../../support/config/testing';
import {
  DEPOT,
  depotPlugin,
  depotSecret,
  TEST_PUBLIC_URL,
  type RpcBody,
} from '../../support/execution/testing';
import { FakeGithubHost } from '../git/fake-github-host';

// A real store file, two boots and the command: past vitest's 5 s default on a loaded runner.
vi.setConfig({ testTimeout: 30_000 });

/** The last migration of v2.0.0-alpha.47. */
const ALPHA_47_LAST_MIGRATION = 57;
const AT = '2026-10-01T08:00:00.000Z';
const REPOSITORY = 'acme/app';
const GITHUB_TOKEN = 'github_pat_11AAAAAAA0KEYSSURVIVE_0123456789abcdefghijklmnopq';
const SPACE = 'app-staging';

type Value = string | number | Buffer | null;

/** A key as the test keeps it: its row id and the Bearer, revealed once at minting. */
interface Key {
  readonly id: string;
  readonly bearer: string;
}

interface Seeded {
  /** The keys that worked before the upgrade. */
  readonly live: readonly Key[];
  /** A key rotated before the upgrade: refused before, refused after. */
  readonly rotated: Key;
}

const env = (path: string) =>
  validEnv({ VAUBAAN_PUBLIC_URL: TEST_PUBLIC_URL, VAUBAAN_STORE_PATH: path });

/** The store an alpha.47 gateway leaves: written in SQL, since the repositories read the current schema. */
async function writeAlpha47Store(path: string): Promise<Seeded> {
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
function tokenRows(path: string): unknown[] {
  const db: StoreDb = openReadonlyDb(path);
  try {
    return db.prepare('SELECT * FROM mission_tokens ORDER BY id').all();
  } finally {
    db.close();
  }
}

describe('the keys made before the upgrade to labels', () => {
  let dir: string;
  let path: string;
  let host: FakeGithubHost;
  let seeded: Seeded;
  let before: unknown[];
  let root: GatewayRoot;

  /** A gateway on the file, as the image starts it: the production store opener. */
  const boot = () => {
    const depot = depotPlugin();
    return buildRoot({
      loadConfig: () => loadInstanceConfig({ env: env(path) }),
      logWrite: () => undefined,
      buildRegistry: async () => createRegistry([depot.plugin, githubPlugin]),
      serviceFetch: host.fetch,
      requestRestart: memoryStoreDeps.requestRestart,
      bundled: memoryStoreDeps.bundled,
      passwords: memoryStoreDeps.passwords,
    });
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'keys-survive-'));
    path = join(dir, 'gateway.sqlite');
    host = await FakeGithubHost.start();
    await host.createRepository(REPOSITORY);
    host.acceptToken(GITHUB_TOKEN, { metadata: 'read', contents: 'read' });
    seeded = await writeAlpha47Store(path);
    before = tokenRows(path);

    // The upgraded image starts: every migration after 0057 runs.
    await (await boot()).close();
    // The operator moves the store to labels.
    const err: string[] = [];
    const code = await runMigrateLabelsCli(['--db', path], {
      stdout: () => undefined,
      stderr: (t) => err.push(t),
      uid: 1000,
    });
    expect(err).toEqual([]);
    expect(code).toBe(EXIT_OK);
  }, 60_000);

  afterAll(async () => {
    await root?.close();
    await host?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('leaves every key row byte for byte as it was, none added or removed', () => {
    expect(before).toHaveLength(4);
    expect(tokenRows(path)).toEqual(before);
    expect(before.every((r) => (r as { expires_at: unknown }).expires_at === null)).toBe(true);
  });

  describe('on the gateway started again', () => {
    beforeAll(async () => {
      root = await boot();
    });

    let nextId = 1;
    const read = async (bearer: string): Promise<RpcBody> => {
      const response = await root.execution.handlers.mcp(
        new Request(`${TEST_PUBLIC_URL}/mcp`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            authorization: `Bearer ${bearer}`,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: nextId++,
            method: 'tools/call',
            params: { name: `${DEPOT}__read_item`, arguments: { space: SPACE, item: 'readme' } },
          }),
        }),
      );
      const text = await response.text();
      return (text ? JSON.parse(text) : {}) as RpcBody;
    };
    const advertise = async (bearer: string) => {
      const response = await root.git.handle(
        new Request(
          `${TEST_PUBLIC_URL}/git/github/${REPOSITORY}.git/info/refs?service=git-upload-pack`,
          {
            headers: {
              authorization: `Basic ${Buffer.from(`mission:${bearer}`).toString('base64')}`,
            },
          },
        ),
      );
      return { status: response.status, text: await response.text() };
    };

    const expectBothDoorsOpen = async () => {
      for (const key of seeded.live) {
        const answer = await read(key.bearer);
        expect({
          key: key.id,
          error: answer.error,
          answered: answer.result !== undefined && answer.result.isError === undefined,
        }).toEqual({ key: key.id, error: undefined, answered: true });
        const refs = await advertise(key.bearer);
        expect({ key: key.id, status: refs.status }).toEqual({ key: key.id, status: 200 });
        expect(refs.text).toContain('refs/heads/main');
      }
    };

    it('lets each key read the space at the MCP door and list the refs at the git remote', async () => {
      await expectBothDoorsOpen();
    });

    it('still lets them in years from now: no expiry means none', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2046-06-01T00:00:00.000Z'));
        await expectBothDoorsOpen();
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps the key rotated before the upgrade refused at both doors', async () => {
      const answer = await read(seeded.rotated.bearer);
      expect(answer.error?.data).toMatchObject({ reason: 'token-rotated' });
      const refs = await advertise(seeded.rotated.bearer);
      expect(refs.status).toBe(401);
      expect(refs.text).toContain('token-rotated');
    });
  });
});
