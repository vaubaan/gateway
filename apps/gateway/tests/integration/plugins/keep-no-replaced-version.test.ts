/**
 * The versions no one can act on leave (intent install-a-plugin-on-my-gateway, "Keep no
 * replaced plugin version"), over a real SQLite file and real archives: an activation keeps
 * each plugin's active version and two previous ones, on the store and on the volume; a
 * version that did not load is removed once a version as new runs; a start clears the ones
 * an earlier release left. The plugin is the SDK's `acme` fixture, as in
 * `install-on-trial.test.ts`.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { SDK_VERSION } from '@vaubaan/plugin-sdk';
import {
  ARCHIVE_MANIFEST_FILE,
  manifestOfFiles,
  packArchive,
  sha256Hex,
} from '@vaubaan/plugin-sdk/archive';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { validEnv } from '../../support/config/testing';
import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const ACME = join(REPO, 'packages/plugin-sdk/tests/fixtures/acme');
/** The SDK 6 Acme: a plugin with no parts() fails its trial (step 17a of lot 7). */
const ACME_SDK6 = join(REPO, 'apps/gateway/tests/support/compose/acme-sdk6.ts');
const ADMIN = { userId: 'user-ops' };

async function acmeBundle(version: string): Promise<string> {
  const result = await build({
    stdin: {
      contents: [
        `import { acmePlugin } from ${JSON.stringify(ACME_SDK6)};`,
        `import { definePlugin } from '@vaubaan/plugin-sdk';`,
        `export default definePlugin({ ...acmePlugin(), version: ${JSON.stringify(version)} });`,
      ].join('\n'),
      resolveDir: REPO,
      loader: 'ts',
      sourcefile: 'acme-entry.ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    write: false,
    logLevel: 'silent',
  });
  const [out] = result.outputFiles;
  if (!out) throw new Error('esbuild wrote nothing');
  return out.text;
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

function archive(version: string, code: string): Uint8Array {
  const files = new Map<string, Uint8Array>([
    ['index.js', encode(code)],
    [
      'package.json',
      encode(
        JSON.stringify({
          name: '@acme/vaubaan-plugin-acme',
          version,
          type: 'module',
          exports: { '.': './index.js' },
          peerDependencies: { '@vaubaan/plugin-sdk': `^${SDK_VERSION}` },
          license: 'UNLICENSED',
        }),
      ),
    ],
    ['risk-catalog.yaml', readFileSync(join(ACME, 'risk-catalog.yaml'))],
  ]);
  files.set(ARCHIVE_MANIFEST_FILE, encode(JSON.stringify(manifestOfFiles(files, 'acme', version))));
  return packArchive(files);
}

describe('keeping no replaced plugin version', () => {
  let dir: string;
  let storePath: string;
  const archives = new Map<string, Uint8Array>();
  const roots: GatewayRoot[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'vbn-tidy-'));
    storePath = join(dir, 'gateway.db');
    for (const version of ['1.0.0', '1.1.0', '1.2.0', '1.3.0']) {
      archives.set(version, archive(version, await acmeBundle(version)));
    }
    archives.set(
      '1.0.5',
      archive('1.0.5', `throw new Error('broken at import');\nexport default {};\n`),
    );
  }, 60_000);

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((r) => r.close()));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function start(): Promise<GatewayRoot> {
    await Promise.all(roots.splice(0).map((r) => r.close()));
    const root = await buildRoot({
      loadConfig: () =>
        loadInstanceConfig({
          env: validEnv({ VAUBAAN_STORE_PATH: storePath, VAUBAAN_PLUGINS_ALLOW_UNSIGNED: 'acme' }),
        }),
      logWrite: () => undefined,
      bundled: REPOSITORY_PLUGINS,
      requestRestart: () => undefined,
    });
    roots.push(root);
    return root;
  }

  const digestOf = (version: string): string => sha256Hex(archives.get(version)!);

  async function activate(root: GatewayRoot, version: string): Promise<void> {
    const uploaded = await root.pluginInstall.service.upload(archives.get(version)!, ADMIN);
    if (!uploaded.ok) throw new Error(`${uploaded.code}: ${uploaded.message}`);
    await root.pluginInstall.service.activate(uploaded.version.digest, 'acme', ADMIN);
  }

  async function stateOf(root: GatewayRoot, version: string): Promise<string | undefined> {
    return (await root.store.pluginVersions.get(digestOf(version)))?.state;
  }

  const folderOf = (root: GatewayRoot, version: string): boolean =>
    existsSync(join(root.pluginInstall.dir!, digestOf(version)));

  it('removes a version that did not load once a version as new runs, with its folder', async () => {
    const root = await start();
    await activate(root, '1.0.0');
    await activate(root, '1.0.5');
    // Newer than what runs: an administrator still has something to read about it.
    expect(await stateOf(root, '1.0.5')).toBe('failed');

    await activate(root, '1.1.0');
    expect(await stateOf(root, '1.0.5')).toBe('removed');
    expect(folderOf(root, '1.0.5')).toBe(false);
  });

  it('keeps, after an activation, the active version and at most two previous ones, on the page and on the data volume', async () => {
    const root = await start();
    await activate(root, '1.2.0');
    await activate(root, '1.3.0');

    expect(await stateOf(root, '1.3.0')).toBe('active');
    expect(await stateOf(root, '1.2.0')).toBe('previous');
    expect(await stateOf(root, '1.1.0')).toBe('previous');
    expect(await stateOf(root, '1.0.0')).toBe('removed');
    expect(folderOf(root, '1.1.0')).toBe(true);
    expect(folderOf(root, '1.0.0')).toBe(false);
  });

  it('removes at a start the versions that did not load that a running version supersedes, as an earlier release left them', async () => {
    const before = await start();
    // What an earlier release left: a replaced version recorded as one that did not load.
    await before.store.pluginVersions.recordStart(
      [{ digest: digestOf('1.1.0'), outcome: 'failed', failure: 'replaced at start' }],
      'test',
    );

    const root = await start();
    expect(root.registry.get('acme')?.plugin.version).toBe('1.3.0');
    expect(await stateOf(root, '1.1.0')).toBe('removed');
    expect(folderOf(root, '1.1.0')).toBe(false);
    expect(await stateOf(root, '1.2.0')).toBe('previous');
  });
});
