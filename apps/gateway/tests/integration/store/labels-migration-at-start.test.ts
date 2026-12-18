/**
 * The labels migration run by the server's start (`VAUBAAN_MIGRATE_LABELS=run`, handbook
 * labels-migration, "Procedure"): on the store an alpha.47 gateway leaves, the start runs the
 * schema migrations then the command's own run, before anything is served, so the first call
 * of every key is answered. Once only; a stop fails the start with nothing written; unset,
 * nothing runs; and the commands that open the store in the same container (backup, reseal,
 * migrate-labels itself) or a root built elsewhere never run it, the variable set.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { githubPlugin } from '@vaubaan/plugin-github';
import { createRegistry } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runBackupCli } from '../../../src/server/backup/cli';
import {
  bootOrExit,
  EXIT_BOOT_ERROR,
  startInstance,
  type BootDeps,
} from '../../../src/server/compose/boot';
import { migrateLabelsAtStart } from '../../../src/server/compose/labels-at-start';
import {
  buildRoot,
  getRoot,
  resetRoot,
  rootStarted,
  type GatewayRoot,
} from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { runMigrateLabelsCli } from '../../../src/server/migrate-labels/cli';
import { planMigration } from '../../../src/server/migrate-labels/plan';
import { runResealCli } from '../../../src/server/reseal/cli';
import { openReadonlyDb } from '../../../src/server/store/db';
import { memoryStoreDeps } from '../../support/compose/testing';
import { DEPOT, depotPlugin, TEST_PUBLIC_URL, type RpcBody } from '../../support/execution/testing';
import { FakeGithubHost } from '../git/fake-github-host';
import {
  env,
  GITHUB_TOKEN,
  REPOSITORY,
  SPACE,
  tokenRows,
  unchangedByNaming,
  writeAlpha47Store,
  type Seeded,
} from './alpha-47-store';

// A real store file, a start or two: past vitest's 5 s default on a loaded runner.
vi.setConfig({ testTimeout: 30_000 });

const RUN = { VAUBAAN_MIGRATE_LABELS: 'run' };

describe('the labels migration run by the start', () => {
  let dir: string;
  let path: string;
  let host: FakeGithubHost;
  let seeded: Seeded;
  let log: string[];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'labels-at-start-'));
    path = join(dir, 'gateway.sqlite');
    host = await FakeGithubHost.start();
    await host.createRepository(REPOSITORY);
    host.acceptToken(GITHUB_TOKEN, { metadata: 'read', contents: 'read' });
    seeded = await writeAlpha47Store(path);
    log = [];
  });

  afterEach(async () => {
    await resetRoot();
    await host.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const loadConfig = (extra: Record<string, string>) => () =>
    loadInstanceConfig({ env: { ...env(path), ...extra } });

  /** The root's own dependencies, as the K test boots it. */
  const rootDeps = (extra: Record<string, string>) => ({
    loadConfig: loadConfig(extra),
    logWrite: (_level: string, line: string) => log.push(line),
    buildRegistry: async () => createRegistry([depotPlugin().plugin, githubPlugin]),
    serviceFetch: host.fetch,
    requestRestart: memoryStoreDeps.requestRestart,
    bundled: memoryStoreDeps.bundled,
    passwords: memoryStoreDeps.passwords,
  });

  /** The server's start (`instrumentation.ts` → `bootOrExit` → `startInstance`). */
  const start = (extra: Record<string, string>, deps: Partial<BootDeps> = {}) =>
    startInstance({ ...rootDeps(extra), ...deps });

  const runs = () => {
    const db = openReadonlyDb(path);
    try {
      return (db.prepare('SELECT COUNT(*) AS n FROM label_migration_runs').get() as { n: number })
        .n;
    } finally {
      db.close();
    }
  };
  const labelsModel = () => {
    const db = openReadonlyDb(path);
    try {
      return ['label_rules', 'label_rule_conditions', 'label_rights', 'mission_labels'].map((t) =>
        db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all(),
      );
    } finally {
      db.close();
    }
  };
  const beside = (prefix: string) => readdirSync(dir).filter((f) => f.startsWith(prefix));

  let nextId = 1;
  const read = async (root: GatewayRoot, bearer: string) => {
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
    const body = (text ? JSON.parse(text) : {}) as RpcBody;
    return (
      body.error === undefined && body.result !== undefined && body.result.isError === undefined
    );
  };

  it('runs after the schema migrations and before the first request: every key is answered at once, its row unchanged but for its name', async () => {
    const before = tokenRows(path);
    expect(await start(RUN)).toBe('ready');
    // Recorded by the time the start says ready, before any request reaches it.
    expect(runs()).toBe(1);
    // Every key row as it was but for its name, 0071's (compared before the calls, which
    // stamp `last_used_at`).
    expect(unchangedByNaming(tokenRows(path))).toEqual(unchangedByNaming(before));
    const root = await getRoot();
    for (const key of seeded.live) {
      expect({ key: key.id, answered: await read(root, key.bearer) }).toEqual({
        key: key.id,
        answered: true,
      });
    }

    // The command's pre-labels copy, and its report in the start log and beside the store.
    expect(beside('pre-labels-')).toHaveLength(1);
    const reports = beside('labels-migration-');
    expect(reports).toHaveLength(1);
    const report = readFileSync(join(dir, reports[0] as string), 'utf8');
    expect(report).toContain('Labels migration');
    expect(report).toContain('Written: ');
    expect(
      log.some((l) => l.includes('labels migration run at start') && l.includes('LEFT OPEN')),
    ).toBe(true);
  });

  it('runs once: a later start with the variable still set leaves the store alone', async () => {
    await start(RUN);
    const model = labelsModel();
    await resetRoot();
    await start(RUN);
    expect(runs()).toBe(1);
    expect(labelsModel()).toEqual(model);
    expect(beside('labels-migration-')).toHaveLength(1);
    expect(beside('pre-labels-')).toHaveLength(1);
    expect(log.some((l) => l.includes('labels migration already recorded'))).toBe(true);
  });

  it('when the check stops: the start fails, the store keeps no labels model, nothing is served', async () => {
    const stopping: typeof planMigration = (snapshot, reversibilityOf) => {
      const plan = planMigration(snapshot, reversibilityOf);
      return {
        ...plan,
        problems: [...plan.problems, 'Develop the app / Depot main: a line stops'],
      };
    };
    const exits: number[] = [];
    const stderr: string[] = [];
    await bootOrExit(
      { ...rootDeps(RUN), atStoreOpen: (root) => migrateLabelsAtStart(root, { plan: stopping }) },
      { stderr: (t) => stderr.push(t), exit: (code) => exits.push(code) },
    );
    expect(exits).toEqual([EXIT_BOOT_ERROR]);
    expect(stderr.join('')).toContain('labels migration at start STOPPED');
    expect(rootStarted()).toBe(false);
    expect(runs()).toBe(0);
    expect(labelsModel()).toEqual([[], [], [], []]);
    expect(beside('pre-labels-')).toEqual([]);
    // The report names why, in the log and beside the store.
    const reports = beside('labels-migration-');
    expect(reports).toHaveLength(1);
    expect(readFileSync(join(dir, reports[0] as string), 'utf8')).toContain('a line stops');
    expect(log.some((l) => l.includes('STOPPED') && l.includes('a line stops'))).toBe(true);
  });

  it('with the variable unset, the start runs nothing', async () => {
    expect(await start({})).toBe('ready');
    expect(runs()).toBe(0);
    expect(beside('labels-migration-')).toEqual([]);
    expect(beside('pre-labels-')).toEqual([]);
    // The window the variable closes: until the command runs, the calls are refused.
    const root = await getRoot();
    expect(await read(root, (seeded.live[0] as { bearer: string }).bearer)).toBe(false);
  });

  it('never runs from the commands that open the store, nor from a root built elsewhere, the variable set', async () => {
    // The schema migrations first, as the release's start (without the variable) leaves it.
    await start({});
    await resetRoot();
    const io = () => ({ stdout: () => undefined, stderr: () => undefined, uid: 1000 });

    expect(await runBackupCli(['taken.sqlite'], io(), { loadConfig: loadConfig(RUN) })).toBe(0);
    await runResealCli([], io(), { loadConfig: loadConfig(RUN) });
    expect(
      await runMigrateLabelsCli(['--dry-run', '--db', path], io(), { loadConfig: loadConfig(RUN) }),
    ).toBe(0);
    const root = await buildRoot(rootDeps(RUN));
    await root.close();

    expect(runs()).toBe(0);
    expect(labelsModel()).toEqual([[], [], [], []]);
    expect(beside('labels-migration-')).toEqual([]);
    expect(existsSync(join(dir, 'pre-labels-'))).toBe(false);
    expect(beside('pre-labels-')).toEqual([]);
  });
});
