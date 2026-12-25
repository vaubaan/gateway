/**
 * The plugins at start of the migration dry run (intent
 * decide-once-what-an-agent-may-risk-on-my-account, "See on a copy which plugins a release
 * would load"; handbook migration-dry-run). For each service the copy holds accounts for, the
 * version the start would take and whether it loads, read offline: a version this gateway
 * refuses with no other version to take sets its service aside, which stops the run.
 *
 * The store stands for dalae before 2.0.0-alpha.52: Brevo 1.0.0 installed and active, which the
 * release's SDK refuses, and the release pins that same 1.0.0. `acme` stands for Brevo
 * (`tests/support/plugins/acme-build.ts`).
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SDK_VERSION } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadInstanceConfig } from '../../../src/server/config';
import { createEncryptor } from '../../../src/server/crypto';
import {
  EXIT_OK,
  EXIT_STOPPED,
  runMigrationDryRunCli,
} from '../../../src/server/migration-dry-run/cli';
import {
  imagePluginsAtStart,
  type PluginsAtStart,
} from '../../../src/server/migration-dry-run/plugins-at-start';
import { openStore, SetCatalogIndex } from '../../../src/server/store';
import { checksumOf, loadMigrations } from '../../../src/server/store/migrate';
import { validEnv } from '../../support/config/testing';
import { acmeBuild, acmeFiles, REFUSED_COMPLAINT } from '../../support/plugins/acme-build';

const NOW = new Date('2026-12-19T12:00:00.000Z');
const DIGEST = 'a'.repeat(64);

describe('the plugins at start of the migration dry run', () => {
  let dir: string;
  let path: string;
  let out: string;
  const io = {
    stdout: (t: string) => {
      out += t;
    },
    stderr: () => undefined,
    uid: 1000,
  };

  /** What the image knows: its SDK, ssh compiled, and the catalog versions it pins. */
  const image = (known: Record<string, string>, pinsDir: string | null = null): PluginsAtStart => ({
    sdkVersion: SDK_VERSION,
    compiled: new Map([['ssh', '1.0.0']]),
    known: new Map(Object.entries(known).map(([id, version]) => [id, { version }])),
    pinsDir,
    safeMode: false,
    configured: true,
  });

  /** Accounts per service, under a name the report must never show; acme 1.0.0 installed and active. */
  async function seed(installed: 'refused' | 'loads' | null): Promise<void> {
    const encryptor = await createEncryptor(
      loadInstanceConfig({ env: validEnv({ VAUBAAN_STORE_PATH: path }) }).config.encryption,
    );
    const store = openStore({ path, encryptor, catalog: new SetCatalogIndex([]) });
    try {
      const ada = await store.users.upsertFromIdp({
        issuer: 'https://idp.example.com',
        subject: 'ada',
        email: 'ada-zebulon@example.com',
      });
      for (const [service, n] of [
        ['acme', 2],
        ['notion', 1],
        ['ssh', 1],
      ] as const) {
        for (let i = 0; i < n; i += 1) {
          await store.accounts.create({
            service,
            firstUserId: ada.id,
            displayName: `Zebulon ${service} ${i}`,
            credential: null,
          });
        }
      }
      if (installed === null) return;
      await store.pluginVersions.addPending({
        digest: DIGEST,
        pluginId: 'acme',
        version: '1.0.0',
        packageName: '@vaubaan/plugin-acme',
        sdkRange: `^${SDK_VERSION}`,
        trust: 'unsigned',
        signer: null,
        riskIds: [],
        uploadedBy: ada.id,
        viaMissionId: null,
      });
      await store.pluginVersions.markTrial(DIGEST, ada.id);
      await store.pluginVersions.recordStart(
        [{ digest: DIGEST, outcome: 'activated', replaced: null }],
        ada.id,
      );
    } finally {
      await store.close();
    }
    const folder = join(dir, 'plugins', DIGEST);
    mkdirSync(folder, { recursive: true });
    for (const [file, bytes] of acmeFiles(
      '1.0.0',
      await acmeBuild('1.0.0', installed === 'refused'),
    )) {
      writeFileSync(join(folder, file), bytes);
    }
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dry-run-plugins-'));
    path = join(dir, 'store.sqlite');
    out = '';
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('is STOPPED when an installed version is refused and the release pins that same version: the service set aside with the SDK’s complaint', async () => {
    await seed('refused');
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => NOW,
      plugins: () => image({ acme: '1.0.0', notion: '1.0.0' }),
    });
    expect(code).toBe(EXIT_STOPPED);
    expect(out).toContain(
      [
        `## Plugins at start (plugin SDK ${SDK_VERSION})`,
        `  acme, 2 accounts: SET ASIDE: installed 1.0.0, refused by this gateway's SDK (${REFUSED_COMPLAINT}), and the catalog version this release knows is that same 1.0.0`,
        '  notion, 1 account: 1.0.0 from the catalog, downloaded at the start, assumed to load: its SDK range is read only at the start',
        '  ssh, 1 account: compiled 1.0.0 loads',
      ].join('\n'),
    );
    expect(out).toContain(
      'Verdict: STOPPED\n  - plugins at start: acme would be set aside (2 accounts)',
    );
    expect(out).not.toContain('Zebulon');
    expect(out).not.toContain('ada-zebulon');
  }, 60_000);

  it('may go on when the release pins a newer version of a refused one: replaced, downloaded at the start', async () => {
    await seed('refused');
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => NOW,
      plugins: () => image({ acme: '1.1.0', notion: '1.0.0' }),
    });
    expect(code).toBe(EXIT_OK);
    expect(out).toContain(
      `  acme, 2 accounts: installed 1.0.0, refused by this gateway's SDK (${REFUSED_COMPLAINT}): replaced by 1.1.0 from the catalog, downloaded at the start, assumed to load: its SDK range is read only at the start`,
    );
    expect(out).toContain('Verdict: may go on.');
  }, 60_000);

  it('reads an installed version that loads as loading, and writes nothing beside the store', async () => {
    await seed('loads');
    const listed = readdirSync(dir)
      .filter((f) => !/-(wal|shm)$/.test(f))
      .sort();
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => NOW,
      plugins: () => image({ acme: '1.0.0', notion: '1.0.0' }),
    });
    expect(code).toBe(EXIT_OK);
    expect(out).toContain('  acme, 2 accounts: installed 1.0.0 loads');
    expect(
      readdirSync(dir)
        .filter((f) => !/-(wal|shm)$/.test(f))
        .sort(),
    ).toEqual(listed);
  }, 60_000);

  it('still reads the plugins when a report finds a reason to stop: the schema is the image’s', async () => {
    await seed('refused');
    const migrations = loadMigrations();
    const next = Math.max(...migrations.map((m) => m.version)) + 1;
    const sql = 'CREATE TABLE dry_run_probe (id TEXT PRIMARY KEY) STRICT;';
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => NOW,
      migrations: [
        ...migrations,
        { version: next, name: 'probe', sql, checksum: checksumOf(sql), foreignKeysOff: false },
      ],
      reports: [
        {
          version: next,
          before: () => [],
          after: () => [],
          stopped: () => ['a reason of the report'],
        },
      ],
      plugins: () => image({ acme: '1.0.0', notion: '1.0.0' }),
    });
    expect(code).toBe(EXIT_STOPPED);
    expect(out).toContain('a reason of the report');
    expect(out).toContain('  - plugins at start: acme would be set aside (2 accounts)');
  }, 60_000);

  it('still reads the plugins when a migration is blocked, at the schema reached, and says so', async () => {
    await seed('refused');
    const migrations = loadMigrations();
    const next = Math.max(...migrations.map((m) => m.version)) + 1;
    const sql = 'CREATE TABLE dry_run_probe (id TEXT PRIMARY KEY) STRICT;';
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => NOW,
      migrations: [
        ...migrations,
        { version: next, name: 'probe', sql, checksum: checksumOf(sql), foreignKeysOff: false },
      ],
      reports: [
        {
          version: next,
          before: () => [],
          after: () => [],
          stopped: () => [],
          blocked: () => ['a reason its guard would stop on'],
        },
      ],
      plugins: () => image({ acme: '1.0.0', notion: '1.0.0' }),
    });
    expect(code).toBe(EXIT_STOPPED);
    expect(out).toContain('a reason its guard would stop on');
    expect(out).toContain(
      `  read at schema ${String(next - 1)}, before the migration that stopped: accounts and installed versions as the copy holds them`,
    );
    expect(out).toContain('  - plugins at start: acme would be set aside (2 accounts)');
    expect(out).toContain(
      'Counts, account and mission ids only: no name, no resource identifier, address or secret.',
    );
  }, 60_000);

  it('sets aside a pin this gateway refuses, never replaced, and a service no version serves', async () => {
    await seed(null);
    const pins = join(dir, 'pins');
    mkdirSync(join(pins, 'acme'), { recursive: true });
    for (const [file, bytes] of acmeFiles('1.0.0', await acmeBuild('1.0.0', true))) {
      writeFileSync(join(pins, 'acme', file), bytes);
    }
    const code = await runMigrationDryRunCli(['--db', path], io, {
      now: () => NOW,
      plugins: () => image({ acme: '1.1.0' }, pins),
    });
    expect(code).toBe(EXIT_STOPPED);
    expect(out).toContain(
      `  acme, 2 accounts: SET ASIDE: pinned 1.0.0, refused by this gateway's SDK (${REFUSED_COMPLAINT}): unpin or update`,
    );
    expect(out).toContain(
      '  notion, 1 account: SET ASIDE: no version installed, pinned or compiled, and this release knows no catalog version: the start stops',
    );
    expect(out).toContain('  - plugins at start: acme would be set aside (2 accounts)');
    expect(out).toContain('  - plugins at start: notion would be set aside (1 account)');
  }, 60_000);

  it('reads the pins of the configuration without --db: the configuration is loaded once, before its secrets leave the environment', async () => {
    await seed(null);
    const pins = join(dir, 'pins');
    mkdirSync(join(pins, 'acme'), { recursive: true });
    for (const [file, bytes] of acmeFiles('1.0.0', await acmeBuild('1.0.0', false))) {
      writeFileSync(join(pins, 'acme', file), bytes);
    }
    const env = validEnv({ VAUBAAN_STORE_PATH: path, VAUBAAN_PLUGINS_DIR: pins });
    const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    try {
      // The process's own configuration and the image's plugins, as main.ts wires them.
      await runMigrationDryRunCli([], io, {
        now: () => NOW,
        plugins: (config) => imagePluginsAtStart(config),
      });
      // The load scrubbed the master key: a second load would have failed on it.
      expect(process.env.VAUBAAN_MASTER_KEY).toBeUndefined();
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    expect(out).toContain('  acme, 2 accounts: pinned 1.0.0 loads');
    expect(out).not.toContain('pins: not read');
  }, 60_000);
});
