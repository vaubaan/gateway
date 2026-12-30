/**
 * A dev gateway pins the repository's plugins (intent run-a-dev-gateway-that-follows-main, "Write
 * every plugin of the repository as pins in one command"; ADR
 * a-dev-gateway-pins-main-s-plugins-and-runs-main-s-image): a pin of an official id, unsigned,
 * runs instead of the Vaubaan-signed catalog version an earlier start installed, whatever the two
 * versions, and the start downloads nothing for it.
 *
 * The installed version is the catalog's signed notion 2.0.0 fixture; the pin is the
 * repository's notion source bundled as the operator's directory holds it, at an older version
 * than the installed one, so that precedence cannot come from the version.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { STARTUP_ACTOR_ID } from '@vaubaan/gateway-core';
import { SDK_VERSION } from '@vaubaan/plugin-sdk';
import { afterEach, describe, expect, it } from 'vitest';

import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { validEnv } from '../../support/config/testing';
import { WITH_NOTION_FIXTURE } from '../../support/plugins/catalog-fixture';
import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const NOTION_SRC = join(REPO, 'plugins/notion/src');
const NOTION_ARCHIVE = readFileSync(
  new URL('../../fixtures/sigstore/notion-v2.0.0.tgz', import.meta.url),
);
const WITHOUT_NOTION = REPOSITORY_PLUGINS.filter((plugin) => plugin.id !== 'notion');
const ADMIN = { userId: 'user-ops' };
const PIN_VERSION = '1.9.0';

/** The repository's notion as a pin directory holds it: one ESM file, its YAML, its manifest. */
async function writeNotionPin(pins: string): Promise<void> {
  const result = await build({
    stdin: {
      contents: [
        `import { notionPlugin as plugin } from ${JSON.stringify(join(NOTION_SRC, 'index.ts'))};`,
        `export default { ...plugin, version: '${PIN_VERSION}' };`,
      ].join('\n'),
      resolveDir: REPO,
      loader: 'ts',
      sourcefile: 'pin-entry.ts',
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
  const dir = join(pins, 'notion');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.js'), out.text);
  writeFileSync(join(dir, 'actions.yaml'), readFileSync(join(NOTION_SRC, 'actions.yaml')));
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: '@vaubaan/plugin-notion',
      version: PIN_VERSION,
      type: 'module',
      exports: { '.': './index.js' },
      peerDependencies: { '@vaubaan/plugin-sdk': `^${SDK_VERSION}` },
      license: 'Apache-2.0',
    }),
  );
}

describe('a pin of an official plugin over its catalog version', () => {
  let dir: string;
  const roots: GatewayRoot[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((r) => r.close()));
    rmSync(dir, { recursive: true, force: true });
  });

  async function start(options: {
    env?: Record<string, string>;
    catalogFetch: typeof fetch;
  }): Promise<GatewayRoot> {
    await Promise.all(roots.splice(0).map((r) => r.close()));
    const root = await buildRoot({
      loadConfig: () =>
        loadInstanceConfig({
          env: validEnv({ VAUBAAN_STORE_PATH: join(dir, 'gateway.db'), ...options.env }),
        }),
      logWrite: () => undefined,
      bundled: WITHOUT_NOTION,
      requestRestart: () => undefined,
      catalogFetch: options.catalogFetch,
      knownCatalogVersions: WITH_NOTION_FIXTURE,
    });
    roots.push(root);
    return root;
  }

  it('runs the unsigned pin instead of the Vaubaan-signed version installed earlier, older as it is, and downloads nothing at the start', async () => {
    dir = mkdtempSync(join(tmpdir(), 'vbn-pin-over-catalog-'));
    const earlier = await start({
      catalogFetch: async () => new Response('Not Found', { status: 404 }),
    });
    const uploaded = await earlier.pluginInstall.service.upload(NOTION_ARCHIVE, ADMIN);
    if (!uploaded.ok) throw new Error(`${uploaded.code}: ${uploaded.message}`);
    const { digest } = uploaded.version;
    expect(uploaded.version.trust).toBe('vaubaan');
    expect(await earlier.store.pluginVersions.markTrial(digest, ADMIN.userId)).toEqual({
      ok: true,
    });
    await earlier.store.pluginVersions.recordStart(
      [{ digest, outcome: 'activated', replaced: null }],
      STARTUP_ACTOR_ID,
    );
    const ada = await earlier.store.users.upsertFromIdp({
      issuer: 'https://idp.example.com',
      subject: 'ada',
      email: 'ada@example.com',
    });
    await earlier.store.accounts.create({
      service: 'notion',
      firstUserId: ada.id,
      displayName: 'Team space',
      credential: null,
    });

    const pins = join(dir, 'pins');
    await writeNotionPin(pins);
    let fetched = 0;
    const root = await start({
      env: { VAUBAAN_PLUGINS_DIR: pins },
      catalogFetch: async () => {
        fetched += 1;
        return new Response(Buffer.from(NOTION_ARCHIVE));
      },
    });

    expect(root.registry.get('notion')?.plugin.version).toBe(PIN_VERSION);
    expect(root.plugins.entries.filter((e) => e.id === 'notion')).toMatchObject([
      { origin: 'pinned', version: PIN_VERSION, path: join(pins, 'notion') },
    ]);
    expect(fetched).toBe(0);
    expect(root.pluginInstall.outgrown.notServed.size).toBe(0);
    expect(root.pluginInstall.outgrown.replaced).toEqual([]);
  }, 60_000);
});
