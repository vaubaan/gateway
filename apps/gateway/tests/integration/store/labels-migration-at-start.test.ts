/**
 * The labels migration run by the server's start (`VAUBAAN_MIGRATE_LABELS=run`, handbook
 * labels-migration, "Procedure"), on the store an alpha.47 gateway leaves, with this image: its
 * schema migrations take the store past 0073, which the move cannot run on, so the start fails
 * naming the release to deploy first (R1), nothing written. Unset, nothing runs. The move
 * itself is tested by the code of that release.
 */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { githubPlugin } from '@vaubaan/plugin-github';
import { createRegistry } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  bootOrExit,
  EXIT_BOOT_ERROR,
  startInstance,
  type BootDeps,
} from '../../../src/server/compose/boot';
import {
  getRoot,
  resetRoot,
  rootStarted,
  type GatewayRoot,
} from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { RELEASE_BEFORE_TYPED_LABELS } from '../../../src/server/migrate-labels/cli';
import { openReadonlyDb } from '../../../src/server/store/db';
import { memoryStoreDeps } from '../../support/compose/testing';
import { DEPOT, depotPlugin, TEST_PUBLIC_URL, type RpcBody } from '../../support/execution/testing';
import { FakeGithubHost } from '../git/fake-github-host';
import {
  env,
  GITHUB_TOKEN,
  REPOSITORY,
  SPACE,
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

  it('refuses on a store past migration 0073: the start fails naming the release to deploy first, nothing written, nothing served', async () => {
    const exits: number[] = [];
    const stderr: string[] = [];
    await bootOrExit(rootDeps(RUN), {
      stderr: (t) => stderr.push(t),
      exit: (code) => exits.push(code),
    });
    expect(exits).toEqual([EXIT_BOOT_ERROR]);
    expect(stderr.join('')).toContain(`Deploy ${RELEASE_BEFORE_TYPED_LABELS} first`);
    expect(rootStarted()).toBe(false);
    expect(runs()).toBe(0);
    expect(labelsModel()).toEqual([[], [], [], []]);
    expect(beside('labels-migration-')).toEqual([]);
    expect(beside('pre-labels-')).toEqual([]);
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
});
