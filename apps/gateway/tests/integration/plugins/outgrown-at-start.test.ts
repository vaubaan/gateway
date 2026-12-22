/**
 * A gateway update that outgrows an installed plugin (intent install-a-plugin-on-my-gateway,
 * "Keep my services served when a gateway update outgrows an installed plugin"): the start
 * never stops for it. An installed version refused for its SDK range is replaced by the
 * catalog version this release knows; when the catalog cannot give it, and for a pin refused
 * for its range (never replaced), the gateway starts without the plugin, its accounts say why
 * on their page and on Now, each call through them is refused with that sentence, and every
 * other service keeps serving.
 *
 * The plugin is the SDK's `acme` fixture, built for `^2.0.0` and installed by a first start
 * that runs as SDK 2.5.0 (`sdkVersion`); the next start runs this build's SDK. The catalog's
 * archives are signed by Vaubaan's identity, which a test cannot forge: the replacement
 * itself is covered by `outgrown-plugins.test.ts`, with the install service it calls.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import type { CallRequest, MissionContext } from '@vaubaan/gateway-core';
import { SDK_VERSION } from '@vaubaan/plugin-sdk';
import { ARCHIVE_MANIFEST_FILE, manifestOfFiles, packArchive } from '@vaubaan/plugin-sdk/archive';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { ConfigError, loadInstanceConfig } from '../../../src/server/config';
import { nowDepsOf, readNow } from '../../../src/server/now';
import type { KnownCatalogVersion } from '../../../src/server/plugins/catalog';
import { validEnv } from '../../support/config/testing';
import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const ACME = join(REPO, 'packages/plugin-sdk/tests/fixtures/acme');
/** The SDK 6 Acme: a plugin with no parts() fails its trial (step 17a of lot 7). */
const ACME_SDK6 = join(REPO, 'apps/gateway/tests/support/compose/acme-sdk6.ts');
const ADMIN = { userId: 'user-ops' };
/** An SDK this build's contract no longer loads plugins of. */
const OLD_SDK = '2.5.0';
const OLD_RANGE = '^2.0.0';

async function acmeBundle(): Promise<string> {
  const result = await build({
    stdin: {
      contents: [
        `import { acmePlugin } from ${JSON.stringify(ACME_SDK6)};`,
        `import { definePlugin } from '@vaubaan/plugin-sdk';`,
        `export default definePlugin({ ...acmePlugin(), version: '1.0.0' });`,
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

/** The files of acme 1.0.0 built for `^2.0.0`, as an archive or a pin carries them. */
function acmeFiles(code: string, range: string = OLD_RANGE): Map<string, Uint8Array> {
  return new Map<string, Uint8Array>([
    ['index.js', encode(code)],
    [
      'package.json',
      encode(
        JSON.stringify({
          name: '@vaubaan/plugin-acme',
          version: '1.0.0',
          type: 'module',
          exports: { '.': './index.js' },
          peerDependencies: { '@vaubaan/plugin-sdk': range },
          license: 'UNLICENSED',
        }),
      ),
    ],
    ['risk-catalog.yaml', readFileSync(join(ACME, 'risk-catalog.yaml'))],
  ]);
}

const ACME_IN_CATALOG: ReadonlyMap<string, KnownCatalogVersion> = new Map([
  ['acme', { name: 'Acme', version: '1.1.0', sha256: '0'.repeat(64) }],
]);

describe('a gateway update that outgrows a plugin', () => {
  let dir: string;
  let code: string;
  const roots: GatewayRoot[] = [];

  beforeAll(async () => {
    code = await acmeBundle();
  }, 60_000);

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((r) => r.close()));
    rmSync(dir, { recursive: true, force: true });
  });

  async function start(
    options: {
      sdkVersion?: string;
      env?: Record<string, string>;
      catalogFetch?: typeof fetch;
      knownCatalogVersions?: ReadonlyMap<string, KnownCatalogVersion>;
      logWrite?: (level: string, line: string) => void;
    } = {},
  ): Promise<GatewayRoot> {
    await Promise.all(roots.splice(0).map((r) => r.close()));
    const root = await buildRoot({
      loadConfig: () =>
        loadInstanceConfig({
          env: validEnv({
            VAUBAAN_STORE_PATH: join(dir, 'gateway.db'),
            VAUBAAN_PLUGINS_ALLOW_UNSIGNED: 'acme',
            ...options.env,
          }),
        }),
      logWrite: options.logWrite ?? (() => undefined),
      bundled: REPOSITORY_PLUGINS,
      requestRestart: () => undefined,
      ...(options.sdkVersion !== undefined ? { sdkVersion: options.sdkVersion } : {}),
      ...(options.catalogFetch !== undefined ? { catalogFetch: options.catalogFetch } : {}),
      ...(options.knownCatalogVersions !== undefined
        ? { knownCatalogVersions: options.knownCatalogVersions }
        : {}),
    });
    roots.push(root);
    return root;
  }

  /** One acme account of Ada's, on the instance as it is now; Ada's id and the account's. */
  async function adaWithAcmeAccount(root: GatewayRoot): Promise<{ user: string; account: string }> {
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

  /** acme 1.0.0 installed and active on a gateway running SDK 2.5.0, with Ada's account. */
  async function installedOnTheOldGateway(): Promise<{
    user: string;
    account: string;
    digest: string;
  }> {
    dir = mkdtempSync(join(tmpdir(), 'vbn-outgrown-'));
    const old = await start({ sdkVersion: OLD_SDK });
    const files = acmeFiles(code);
    files.set(
      ARCHIVE_MANIFEST_FILE,
      encode(JSON.stringify(manifestOfFiles(files, 'acme', '1.0.0'))),
    );
    const uploaded = await old.pluginInstall.service.upload(packArchive(files), ADMIN);
    if (!uploaded.ok) throw new Error(`${uploaded.code}: ${uploaded.message}`);
    const activated = await old.pluginInstall.service.activate(
      uploaded.version.digest,
      'acme',
      ADMIN,
    );
    expect(activated).toMatchObject({ ok: true });
    expect(old.registry.get('acme')?.plugin.version).toBe('1.0.0');
    return { ...(await adaWithAcmeAccount(old)), digest: uploaded.version.digest };
  }

  /** acme 1.0.0 pinned on a gateway running SDK 2.5.0, with Ada's account. */
  async function pinnedOnTheOldGateway(): Promise<{
    user: string;
    account: string;
    env: Record<string, string>;
  }> {
    dir = mkdtempSync(join(tmpdir(), 'vbn-outgrown-pin-'));
    const pins = join(dir, 'pins');
    mkdirSync(join(pins, 'acme'), { recursive: true });
    for (const [file, bytes] of acmeFiles(code)) writeFileSync(join(pins, 'acme', file), bytes);
    const env = { VAUBAAN_PLUGINS_DIR: pins };
    const old = await start({ sdkVersion: OLD_SDK, env });
    expect(old.plugins.entries.find((e) => e.id === 'acme')).toMatchObject({ origin: 'pinned' });
    return { ...(await adaWithAcmeAccount(old)), env };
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

  it.each([
    [
      'the catalog is unreachable',
      {
        knownCatalogVersions: ACME_IN_CATALOG,
        catalogFetch: async () => {
          throw new Error('offline');
        },
      },
      'Acme',
      'catalog unreachable',
    ],
    [
      'the catalog does not list it',
      { knownCatalogVersions: new Map() },
      'acme',
      'not in the catalog',
    ],
  ] as const)(
    'when %s, the gateway still starts without it: its accounts say so on their page and on Now, each call through them is refused with that sentence, and every other service keeps serving',
    async (_case, catalog, name, why) => {
      const ids = await installedOnTheOldGateway();
      const root = await start(catalog);

      expect(root.registry.has('acme')).toBe(false);
      expect(root.registry.has('github')).toBe(true);
      const reason = root.pluginInstall.outgrown.notServed.get('acme');
      expect(reason).toBe(
        `The ${name} plugin 1.0.0 is not loaded: SDK too old, ${why}. An administrator installs a version for this gateway from Administration › Plugins.`,
      );
      expect(root.pluginInstall.outgrown.replaced).toEqual([]);

      const seen = await whatAdaSees(root, ids);
      expect(seen.page).toBe(reason);
      expect(seen.now).toEqual([
        { account_id: ids.account, name: 'Acme space', service: 'acme', reason },
      ]);
      expect(seen.call).toEqual({ ok: false, reason });
    },
    60_000,
  );

  it('when the catalog cannot replace it, says so on the version in Administration › Plugins, with what an administrator does, and logs it at error', async () => {
    const { digest } = await installedOnTheOldGateway();
    const lines: { level: string; msg: string }[] = [];
    const root = await start({
      knownCatalogVersions: ACME_IN_CATALOG,
      catalogFetch: async () => {
        throw new Error('offline');
      },
      logWrite: (_level, line) => {
        const { level, msg } = JSON.parse(line) as { level: string; msg: string };
        lines.push({ level, msg });
      },
    });

    const versions = await root.pluginInstall.service.list();
    expect(versions.find((v) => v.digest === digest)).toMatchObject({
      state: 'failed',
      failure: `Built for an older plugin SDK (${OLD_RANGE}), and the catalog could not replace it at start (catalog unreachable): an administrator installs a version built for this gateway, from the catalog or as an upload.`,
    });
    const aboutAcme = lines.filter((line) => line.msg.startsWith('plugin acme'));
    expect(aboutAcme.map((line) => line.level)).toEqual(['error']);
    expect(aboutAcme[0]?.msg).toMatch(/^plugin acme is not served: The Acme plugin 1\.0\.0/);
  }, 60_000);

  it('never replaces a pin the gateway refuses, and no longer stops the start for it: its accounts say it is pinned at a version this gateway no longer loads', async () => {
    const ids = await pinnedOnTheOldGateway();
    let fetched = 0;
    const root = await start({
      env: ids.env,
      knownCatalogVersions: ACME_IN_CATALOG,
      catalogFetch: async () => {
        fetched += 1;
        return new Response('Not Found', { status: 404 });
      },
    });

    expect(fetched).toBe(0);
    expect(root.registry.has('acme')).toBe(false);
    expect(root.registry.has('github')).toBe(true);
    const reason =
      'The Acme plugin is pinned at 1.0.0, which this gateway no longer loads: unpin or update.';
    expect(root.pluginInstall.outgrown.notServed.get('acme')).toBe(reason);

    const seen = await whatAdaSees(root, ids);
    expect(seen.page).toBe(reason);
    expect(seen.now).toEqual([
      { account_id: ids.account, name: 'Acme space', service: 'acme', reason },
    ]);
    expect(seen.call).toEqual({ ok: false, reason });
  }, 60_000);

  it('keeps stopping the start, exit 78, for a pin refused for any other reason', async () => {
    dir = mkdtempSync(join(tmpdir(), 'vbn-outgrown-pin-'));
    const pins = join(dir, 'pins');
    mkdirSync(join(pins, 'acme'), { recursive: true });
    for (const [file, bytes] of acmeFiles(
      `throw new Error('broken at import');\n`,
      `^${SDK_VERSION}`,
    )) {
      writeFileSync(join(pins, 'acme', file), bytes);
    }
    const started = start({ env: { VAUBAAN_PLUGINS_DIR: pins } });
    await expect(started).rejects.toBeInstanceOf(ConfigError);
    await expect(started).rejects.toThrow(/broken at import/);
  }, 60_000);
});
