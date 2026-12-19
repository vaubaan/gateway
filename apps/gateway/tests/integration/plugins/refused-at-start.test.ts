/**
 * A plugin version this gateway refuses (intent install-a-plugin-on-my-gateway, "Keep my
 * gateway starting when it refuses a plugin version"; handbook plugin-loading): its SDK range
 * fits, its own SDK copy accepted it at import, but this gateway's registry refuses its
 * definition, as 2.0.0-alpha.52 (SDK 5.1) refused Brevo 1.0.0 on 2026-12-19 and stopped the
 * start. Such a version is handled like an outgrown one: the start goes on, its service is set
 * aside with the SDK's complaint on the account page, on Now and on each call through it.
 *
 * The version stands for Brevo 1.0.0: the SDK's `acme` fixture, uploaded and activated by an
 * earlier start, whose folder is then rewritten with the same plugin and an empty display
 * name (the manifest rewritten with it), which this gateway's registry refuses.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { STARTUP_ACTOR_ID, type CallRequest, type MissionContext } from '@vaubaan/gateway-core';
import { SDK_VERSION } from '@vaubaan/plugin-sdk';
import { ARCHIVE_MANIFEST_FILE, manifestOfFiles, packArchive } from '@vaubaan/plugin-sdk/archive';
import { afterEach, describe, expect, it } from 'vitest';

import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { loadInstanceConfig } from '../../../src/server/config';
import { nowDepsOf, readNow } from '../../../src/server/now';
import type { KnownCatalogVersion } from '../../../src/server/plugins/catalog';
import { validEnv } from '../../support/config/testing';
import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const ACME = join(REPO, 'packages/plugin-sdk/tests/fixtures/acme');
const ADMIN = { userId: 'user-ops' };
const ACME_IN_CATALOG: ReadonlyMap<string, KnownCatalogVersion> = new Map([
  ['acme', { name: 'Acme', version: '1.0.0', sha256: '0'.repeat(64) }],
]);
const COMPLAINT = "plugin 'acme': displayName: expected a non-empty string";

/** acme 1.0.0 through its own `definePlugin`; `refused`: then exported with an empty display name. */
async function acmeBuild(refused: boolean): Promise<string> {
  const result = await build({
    stdin: {
      contents: [
        `import { acmePlugin } from ${JSON.stringify(join(ACME, 'acme-plugin.ts'))};`,
        `import { definePlugin } from '@vaubaan/plugin-sdk';`,
        `const plugin = definePlugin({ ...acmePlugin, version: '1.0.0' });`,
        refused ? `export default { ...plugin, displayName: '' };` : `export default plugin;`,
      ].join('\n'),
      resolveDir: REPO,
      loader: 'ts',
      sourcefile: 'refused-entry.ts',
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

/** The files of acme 1.0.0 with `code` as its entry, and their manifest. */
function acmeFiles(code: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>([
    ['index.js', encode(code)],
    [
      'package.json',
      encode(
        JSON.stringify({
          name: '@vaubaan/plugin-acme',
          version: '1.0.0',
          type: 'module',
          exports: { '.': './index.js' },
          peerDependencies: { '@vaubaan/plugin-sdk': `^${SDK_VERSION}` },
          license: 'UNLICENSED',
        }),
      ),
    ],
    ['risk-catalog.yaml', readFileSync(join(ACME, 'risk-catalog.yaml'))],
  ]);
  files.set(ARCHIVE_MANIFEST_FILE, encode(JSON.stringify(manifestOfFiles(files, 'acme', '1.0.0'))));
  return files;
}

describe('a plugin version this gateway refuses', () => {
  let dir: string;
  const roots: GatewayRoot[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((r) => r.close()));
    rmSync(dir, { recursive: true, force: true });
  });

  async function start(options: {
    env?: Record<string, string>;
    catalogFetch?: typeof fetch;
    knownCatalogVersions?: ReadonlyMap<string, KnownCatalogVersion>;
  }): Promise<GatewayRoot> {
    await Promise.all(roots.splice(0).map((r) => r.close()));
    const root = await buildRoot({
      loadConfig: () =>
        loadInstanceConfig({
          env: validEnv({ VAUBAAN_STORE_PATH: join(dir, 'gateway.db'), ...options.env }),
        }),
      logWrite: () => undefined,
      bundled: REPOSITORY_PLUGINS,
      requestRestart: () => undefined,
      catalogFetch: options.catalogFetch ?? (async () => new Response('', { status: 404 })),
      knownCatalogVersions: options.knownCatalogVersions ?? new Map(),
    });
    roots.push(root);
    return root;
  }

  async function adaWithAccount(root: GatewayRoot): Promise<{ user: string; account: string }> {
    const ada = await root.store.users.upsertFromIdp({
      issuer: 'https://idp.example.com',
      subject: 'ada',
      email: 'ada@example.com',
    });
    const account = await root.store.accounts.create({
      service: 'acme',
      firstUserId: ada.id,
      displayName: 'Acme space',
      credential: null,
    });
    return { user: ada.id, account: account.id };
  }

  /** What Ada reads of her account, on its page and on Now, and what a call through it gets. */
  async function whatAdaSees(root: GatewayRoot, ids: { user: string; account: string }) {
    const user = await root.store.users.getById(ids.user);
    if (user === null) throw new Error('Ada is gone');
    const actor = { user, groups: [] };
    const page = await root.accounts.service.get(actor, ids.account);
    const now = await readNow(nowDepsOf(root), actor);
    const call = await root.execution.stages.resources.resolve(
      { accounts: [] } as unknown as MissionContext,
      { tool: 'acme__list_things', args: {} } as unknown as CallRequest,
    );
    return { page: page.plugin_not_served, now: now.not_served_accounts, call };
  }

  it('goes on starting when an installed version is refused and the catalog cannot replace it: its service set aside with the SDK’s complaint, every other one served', async () => {
    dir = mkdtempSync(join(tmpdir(), 'vbn-refused-'));
    const env = { VAUBAAN_PLUGINS_ALLOW_UNSIGNED: 'acme' };
    const earlier = await start({ env });
    const uploaded = await earlier.pluginInstall.service.upload(
      packArchive(acmeFiles(await acmeBuild(false))),
      ADMIN,
    );
    if (!uploaded.ok) throw new Error(`${uploaded.code}: ${uploaded.message}`);
    const { digest } = uploaded.version;
    expect(await earlier.store.pluginVersions.markTrial(digest, ADMIN.userId)).toEqual({
      ok: true,
    });
    await earlier.store.pluginVersions.recordStart(
      [{ digest, outcome: 'activated', replaced: null }],
      STARTUP_ACTOR_ID,
    );
    const ids = await adaWithAccount(earlier);
    // What an earlier SDK accepted and this one refuses, as the folder holds it.
    const folder = join(earlier.pluginInstall.dir ?? '', digest);
    mkdirSync(folder, { recursive: true });
    for (const [file, bytes] of acmeFiles(await acmeBuild(true))) {
      writeFileSync(join(folder, file), bytes);
    }

    const root = await start({
      env,
      knownCatalogVersions: ACME_IN_CATALOG,
      catalogFetch: async () => {
        throw new Error('offline');
      },
    });

    expect(root.registry.has('acme')).toBe(false);
    expect(root.registry.has('github')).toBe(true);
    const reason = `The Acme plugin 1.0.0 is not loaded: refused by this gateway's SDK (${COMPLAINT}), catalog unreachable. An administrator installs a version for this gateway from Administration › Plugins.`;
    expect(root.pluginInstall.outgrown.notServed.get('acme')).toBe(reason);
    expect(root.pluginInstall.outgrown.replaced).toEqual([]);
    const seen = await whatAdaSees(root, ids);
    expect(seen.page).toBe(reason);
    expect(seen.now).toEqual([
      { account_id: ids.account, name: 'Acme space', service: 'acme', reason },
    ]);
    expect(seen.call).toEqual({ ok: false, reason });
    const versions = await root.pluginInstall.service.list();
    expect(versions.find((v) => v.digest === digest)).toMatchObject({ state: 'failed' });
  }, 60_000);

  it('goes on starting without a pin this gateway refuses, never replaced: unpin or update, with the SDK’s complaint', async () => {
    dir = mkdtempSync(join(tmpdir(), 'vbn-refused-pin-'));
    const pins = join(dir, 'pins');
    mkdirSync(join(pins, 'acme'), { recursive: true });
    for (const [file, bytes] of acmeFiles(await acmeBuild(true))) {
      writeFileSync(join(pins, 'acme', file), bytes);
    }
    let fetched = 0;
    const root = await start({
      env: { VAUBAAN_PLUGINS_DIR: pins },
      knownCatalogVersions: ACME_IN_CATALOG,
      catalogFetch: async () => {
        fetched += 1;
        return new Response('Not Found', { status: 404 });
      },
    });
    const ids = await adaWithAccount(root);

    expect(fetched).toBe(0);
    expect(root.registry.has('acme')).toBe(false);
    const reason = `The Acme plugin is pinned at 1.0.0, which this gateway refuses (${COMPLAINT}): unpin or update.`;
    expect(root.pluginInstall.outgrown.notServed.get('acme')).toBe(reason);
    const seen = await whatAdaSees(root, ids);
    expect(seen.page).toBe(reason);
    expect(seen.call).toEqual({ ok: false, reason });
  }, 60_000);
});
