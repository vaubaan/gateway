/**
 * Keys survive the upgrade (intents, Lot 8: "every existing key is still accepted"). A store
 * file at the schema an alpha.47 gateway has (migrations up to 0057, its last) is written in
 * SQL as such a gateway holds it: a Depot account and a GitHub account of Ada, their
 * resources, an active mission holding them the old way (`mission_holdings`), and the
 * mission's keys of every kind 0057 knows (the creator's, a member's, a named one) with no
 * expiry, plus a key rotated long ago. Then, as an operator upgrades: the gateway starts
 * (every later migration runs), `migrate-labels` writes the labels, the gateway starts again.
 *
 * Every `mission_tokens` row is what it was but for its name (migration 0071: a token is a
 * name, `key of <email>` for a person's key); each live key still opens both
 * doors (a read of the Depot space at the MCP door, the ref advertisement of the repository
 * at the git remote), today and years from now; the rotated key stays refused.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { githubPlugin } from '@vaubaan/plugin-github';
import { createRegistry } from '@vaubaan/plugin-sdk';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { EXIT_OK, runMigrateLabelsCli } from '../../../src/server/migrate-labels/cli';
import { memoryStoreDeps } from '../../support/compose/testing';
import { DEPOT, depotPlugin, TEST_PUBLIC_URL, type RpcBody } from '../../support/execution/testing';
import { FakeGithubHost } from '../git/fake-github-host';
import {
  env,
  GITHUB_TOKEN,
  REPOSITORY,
  SPACE,
  NAMES_AFTER_0071,
  tokenRows,
  unchangedByNaming,
  writeAlpha47Store,
  type Seeded,
} from './alpha-47-store';

// A real store file, two boots and the command: past vitest's 5 s default on a loaded runner.
vi.setConfig({ testTimeout: 30_000 });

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

  it('leaves every key row as it was but for its name, none added or removed', () => {
    expect(before).toHaveLength(4);
    const after = tokenRows(path);
    expect(unchangedByNaming(after)).toEqual(unchangedByNaming(before));
    expect(
      Object.fromEntries(
        after.map((r) => [(r as { id: string }).id, (r as { name: string }).name]),
      ),
    ).toEqual(NAMES_AFTER_0071);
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
