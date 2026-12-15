/**
 * `migrate-labels` and the labels a plugin's discovery gives (handbook labels-migration,
 * "Fields"). A store file at the schema an alpha.47 gateway has (migrations up to 0057) holds,
 * as such a gateway does, a Depot account whose discovery gave its spaces `staging` and `prod`
 * (level `space`) and a Supabase account whose discovery gave a project `preview` (level
 * `project`). The command knows Supabase's field (`type`), not the Depot's: it loads no plugin.
 *
 * Then, as an operator upgrades: the gateway starts, `migrate-labels` writes the labels (its
 * own check holds), the gateway starts again. Each resource a mission reached lands, with the
 * gateway's own placement (`resourcesByLabel` and the plugins' declarations), in a label the
 * mission picks; and the mission's read of the staging space still answers at the MCP door.
 * The Depot's labels list their resources by identifier, and the report says so.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createRegistry } from '@vaubaan/plugin-sdk';
import { supabasePlugin } from '@vaubaan/plugin-supabase';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { resourcesByLabel } from '../../../src/server/accounts/label-placement';
import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { createEncryptor } from '../../../src/server/crypto';
import { EXIT_OK, runMigrateLabelsCli } from '../../../src/server/migrate-labels/cli';
import { mintMissionToken } from '../../../src/server/missions/token';
import { ManualClock } from '../../../src/server/store/clock';
import { openDb, openReadonlyDb } from '../../../src/server/store/db';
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

// A real store file, two boots and the command: past vitest's 5 s default on a loaded runner.
vi.setConfig({ testTimeout: 30_000 });

/** The last migration of v2.0.0-alpha.47. */
const ALPHA_47_LAST_MIGRATION = 57;
const AT = '2026-10-01T08:00:00.000Z';

type Value = string | number | Buffer | null;

const env = (path: string) =>
  validEnv({ VAUBAAN_PUBLIC_URL: TEST_PUBLIC_URL, VAUBAAN_STORE_PATH: path });

/** What each mission reached before the upgrade: mission, account, resource ids. */
const REACHED: readonly (readonly [mission: string, account: string, resources: string[]])[] = [
  ['m-dev', 'dp', ['s-staging']],
  ['m-ops', 'dp', ['s-prod']],
  ['m-dev', 'sb', ['p-preview']],
  ['m-ops', 'sb', ['p-main']],
];

/** The store an alpha.47 gateway leaves, written in SQL; returns a key of `m-dev`. */
async function writeAlpha47Store(path: string): Promise<string> {
  const encryptor = await createEncryptor(loadInstanceConfig({ env: env(path) }).config.encryption);
  const db = openDb({ path });
  try {
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version <= ALPHA_47_LAST_MIGRATION),
      new ManualClock(),
    );
    const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
    run(
      `INSERT INTO users (id, identity_key, issuer, subject, email, display_name, status, created_at)
       VALUES ('ada', 'k-ada', 'http://idp.test', 'idp|ada', 'ada@example.com', 'ada', 'active', ?)`,
      AT,
    );
    const account = async (id: string, service: string, credential: string) => {
      const sealed = await sealText(encryptor, id, credential);
      run(
        `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status,
           credential_blob, key_version, created_at, updated_at)
         VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?, ?, ?)`,
        id,
        service,
        `${service} of Ada`,
        sealed.blob,
        sealed.keyVersion,
        AT,
        AT,
      );
    };
    const item = (id: string, accountId: string, ref: string) =>
      run(
        `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at,
           first_seen_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        id,
        accountId,
        ref,
        ref,
        AT,
        AT,
      );
    /** A service label discovery gave, with the items it gave it to. */
    const discoveryLabel = (accountId: string, level: string, name: string, items: string[]) => {
      const id = `label:${accountId}:${name}`;
      run(
        `INSERT OR IGNORE INTO account_labels (id, account_id, level, name, kind, read_from,
           created_at)
         VALUES (?, ?, ?, ?, 'service', 'discovery', ?)`,
        id,
        accountId,
        level,
        name,
        AT,
      );
      for (const resource of items) {
        run('INSERT INTO account_label_items (label_id, resource_id) VALUES (?, ?)', id, resource);
      }
      return id;
    };

    // The Depot, a plugin the command does not know: staging and prod given at discovery.
    await account('dp', DEPOT, serializeSecret(depotSecret()));
    item('s-staging', 'dp', 'app-staging');
    item('s-prod', 'dp', 'app-prod');
    item('s-scratch', 'dp', 'scratch');
    const staging = discoveryLabel('dp', 'space', 'staging', ['s-staging']);
    const prod = discoveryLabel('dp', 'space', 'prod', ['s-prod']);

    // Supabase, whose field the command knows: one project, one preview branch.
    await account(
      'sb',
      'supabase',
      serializeSecret({ kind: 'api-key', fields: { token: 'sbp_x' }, metadata: {} }),
    );
    item('p-main', 'sb', 'abcdefghijklmnopqrst');
    item('p-preview', 'sb', 'tsrqponmlkjihgfedcba');
    // 0048 gave every Supabase account its `preview` row: the item is given here.
    const preview = discoveryLabel('sb', 'project', 'preview', ['p-preview']);

    let position = 0;
    const mission = (id: string, name: string) =>
      run(
        `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, period_seconds,
           created_at, updated_at)
         VALUES (?, ?, 'ada', 'active', ?, 86400, ?, ?)`,
        id,
        name,
        AT,
        AT,
        AT,
      );
    const holding = (
      missionId: string,
      accountId: string,
      held: { label: string } | { item: string },
      risk: string,
    ) => {
      const id = `${missionId}-${accountId}-h${(position += 1)}`;
      run(
        'INSERT OR IGNORE INTO mission_accounts (mission_id, account_id) VALUES (?, ?)',
        missionId,
        accountId,
      );
      run(
        `INSERT INTO mission_holdings (id, mission_id, account_id, position, label_id)
         VALUES (?, ?, ?, ?, ?)`,
        id,
        missionId,
        accountId,
        position,
        'label' in held ? held.label : null,
      );
      if ('item' in held) {
        run(
          `INSERT INTO mission_resources (mission_id, account_id, resource_id, holding_id)
           VALUES (?, ?, ?, ?)`,
          missionId,
          accountId,
          held.item,
          id,
        );
      }
      run(
        `INSERT INTO mission_policy (mission_id, holding_id, risk_id, quota, rate_limit,
           rate_window_seconds, gate)
         VALUES (?, ?, ?, 1000, 1000, 60, 'auto')`,
        missionId,
        id,
        risk,
      );
    };
    // Holds the discovery labels now and later.
    mission('m-dev', 'Develop');
    holding('m-dev', 'dp', { label: staging }, `${DEPOT}.read`);
    holding('m-dev', 'sb', { label: preview }, 'supabase.read-data');
    // Holds by name: prod, and the main project.
    mission('m-ops', 'Operate');
    holding('m-ops', 'dp', { label: prod }, `${DEPOT}.read`);
    holding('m-ops', 'sb', { item: 'p-main' }, 'supabase.read-data');

    const minted = await mintMissionToken();
    run(
      `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, kind,
         holder_user_id, created_by, created_at)
       VALUES ('t-dev', 'm-dev', ?, ?, ?, 'active', 'member', 'ada', 'ada', ?)`,
      minted.prefix,
      minted.hash,
      minted.hashAlg,
      AT,
    );
    return minted.secret;
  } finally {
    db.close();
  }
}

describe('migrate-labels on the labels discovery gave', () => {
  let dir: string;
  let path: string;
  let bearer: string;
  let report: string;
  let code: number;
  let root: GatewayRoot;

  /** A gateway on the file, as the image starts it: the production store opener. */
  const boot = () =>
    buildRoot({
      loadConfig: () => loadInstanceConfig({ env: env(path) }),
      logWrite: () => undefined,
      buildRegistry: async () => createRegistry([depotPlugin().plugin, supabasePlugin]),
      requestRestart: memoryStoreDeps.requestRestart,
      bundled: memoryStoreDeps.bundled,
      passwords: memoryStoreDeps.passwords,
    });

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'labels-discovery-fields-'));
    path = join(dir, 'gateway.sqlite');
    bearer = await writeAlpha47Store(path);
    // The upgraded image starts: every migration after 0057 runs.
    await (await boot()).close();
    const out: string[] = [];
    code = await runMigrateLabelsCli(['--db', path], {
      stdout: (t) => out.push(t),
      stderr: (t) => out.push(t),
      uid: 1000,
    });
    report = out.join('');
    root = await boot();
  }, 60_000);

  afterAll(async () => {
    await root?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('passes its own check and writes', () => {
    expect(report).not.toContain('STOPPED');
    expect(report).toContain('all still pass, at least as freely.');
    expect(code).toBe(EXIT_OK);
  });

  it("writes Supabase's label on its field, the Depot's by identifier, and says so", () => {
    const db = openReadonlyDb(path);
    try {
      const statement = db.prepare(
        `SELECT l.name, c.field, c.glob FROM label_rules r
           JOIN label_rule_conditions c ON c.rule_id = r.id JOIN labels l ON l.id = r.label_id
          WHERE r.account_id = ? ORDER BY r.position, c.position`,
      );
      const rules = (accountId: string) =>
        statement.all(accountId) as { name: string; field: string; glob: string }[];
      expect(rules('sb')).toContainEqual({ name: 'preview', field: 'type', glob: 'preview' });
      expect(rules('dp')).toEqual(
        expect.arrayContaining([
          { name: 'prod', field: 'identifier', glob: 'app-prod' },
          { name: 'staging', field: 'identifier', glob: 'app-staging' },
        ]),
      );
      // Never a rule on a field the gateway cannot read without the plugin.
      expect(rules('dp').map((r) => r.field)).not.toContain('space');
    } finally {
      db.close();
    }
    expect(report).toContain(
      '"staging", which discovery gave, lists its resources by identifier (app-staging): new ones will not follow the label.',
    );
  });

  it('places every resource a mission reached, as the gateway reads it, in a label it picks', async () => {
    const failures: string[] = [];
    for (const [missionId, accountId, reached] of REACHED) {
      const service = (await root.store.accounts.getById(accountId))?.service ?? '';
      const sorting = root.store.accountSorting.sortingOf(accountId);
      const placed = resourcesByLabel(
        root.registry.get(service)?.plugin.paths ?? null,
        sorting,
        await root.store.accounts.listResources(accountId),
        () => false,
      );
      const picked = new Set(root.store.accountSorting.pickedLabels(missionId, accountId));
      for (const resourceId of reached) {
        const label = [...placed].find(([, rs]) => rs.some((r) => r.id === resourceId))?.[0];
        if (label === undefined || !picked.has(label)) {
          failures.push(`${missionId}: ${resourceId} in ${label ?? 'no label'}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("still answers the mission's read of the staging space at the MCP door", async () => {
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
          id: 1,
          method: 'tools/call',
          params: {
            name: `${DEPOT}__read_item`,
            arguments: { space: 'app-staging', item: 'readme' },
          },
        }),
      }),
    );
    const text = await response.text();
    const answer = (text ? JSON.parse(text) : {}) as RpcBody;
    expect(answer.error).toBeUndefined();
    expect(answer.result?.isError).toBeUndefined();
  });
});
