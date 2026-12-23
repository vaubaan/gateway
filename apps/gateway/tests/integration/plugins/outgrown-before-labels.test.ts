/**
 * A plugin build made before labels (intent install-a-plugin-on-my-gateway, "Keep my
 * services served when a gateway update outgrows an installed plugin"; handbook
 * plugin-loading): its catalog qualifies a risk by a word that is not one of its service
 * labels, so the missions migrated to labels name risks it does not have. The gateway
 * never runs it as it is: an installed one is replaced at the start by the catalog version
 * this release knows, audited as the start; when the catalog cannot give it, and for a pin
 * (never replaced), the start goes on without it, its accounts say why on their page and
 * on Now, and each call through them is refused with that sentence.
 *
 * The build stands for Stripe 0.6.0 of alpha.38: the SDK's `acme` fixture (and the notion
 * plugin, whose Vaubaan-signed 1.0.0 the replacement installs) with a qualifier its `paths`
 * does not declare, exported without `definePlugin`, which now refuses it. It is set active
 * in the store as an earlier release left it: this release refuses to activate it.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { WITH_NOTION_FIXTURE } from '../../support/plugins/catalog-fixture';
import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const ACME = join(REPO, 'packages/plugin-sdk/tests/fixtures/acme');
const NOTION_SRC = join(REPO, 'plugins/notion/src');
const NOTION_ARCHIVE = readFileSync(
  new URL('../../fixtures/sigstore/notion-v1.0.0.tgz', import.meta.url),
);
const WITHOUT_NOTION = REPOSITORY_PLUGINS.filter((plugin) => plugin.id !== 'notion');
const ADMIN = { userId: 'user-ops' };
const ACME_IN_CATALOG: ReadonlyMap<string, KnownCatalogVersion> = new Map([
  ['acme', { name: 'Acme', version: '1.1.0', sha256: '0'.repeat(64) }],
]);

/** One ESM file of the build: `body` turns `plugin` (imported from `from`) into the default export. */
async function bundle(from: string, name: string, body: string): Promise<string> {
  const result = await build({
    stdin: {
      contents: [`import { ${name} as plugin } from ${JSON.stringify(from)};`, body].join('\n'),
      resolveDir: REPO,
      loader: 'ts',
      sourcefile: 'pre-labels-entry.ts',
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

/** acme 1.0.0 built before labels: SDK 5, no resource types, actions nor parts. */
const acmeBeforeLabels = () =>
  bundle(
    join(ACME, 'acme-plugin.ts'),
    'acmePlugin',
    [
      `const { resourceTypes, actions, toolActions, parts, ...sdk5 } = plugin;`,
      `export default { ...sdk5, version: '1.0.0' };`,
    ].join('\n'),
  );

/**
 * notion 0.3.0 whose first risk is qualified by `prod`, which notion does not declare. A build
 * made before labels declares SDK 5: the SDK 6 members of today's notion are left out, since an
 * SDK 6 plugin's catalog is read without its qualifiers.
 */
const notionBeforeLabels = () =>
  bundle(
    join(NOTION_SRC, 'index.ts'),
    'notionPlugin',
    [
      `const { resourceTypes, actions, toolActions, parts, ...sdk5 } = plugin;`,
      `const [first, ...rest] = sdk5.catalog.risks;`,
      `export default { ...sdk5, version: '0.3.0', catalog: { ...sdk5.catalog,`,
      `  risks: [{ ...first, acceptable_in_envs: ['prod'] }, ...rest] } };`,
    ].join('\n'),
  );

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

function buildFiles(
  id: string,
  version: string,
  code: string,
  catalog: string,
): Map<string, Uint8Array> {
  return new Map<string, Uint8Array>([
    ['index.js', encode(code)],
    [
      'package.json',
      encode(
        JSON.stringify({
          name: `@vaubaan/plugin-${id}`,
          version,
          type: 'module',
          exports: { '.': './index.js' },
          peerDependencies: { '@vaubaan/plugin-sdk': `^${SDK_VERSION}` },
          license: 'UNLICENSED',
        }),
      ),
    ],
    ['risk-catalog.yaml', readFileSync(catalog)],
    // An SDK 6 plugin reads its actions beside its module too, as `vaubaan-plugin build` ships them.
    ...(existsSync(join(dirname(catalog), 'actions.yaml'))
      ? [['actions.yaml', readFileSync(join(dirname(catalog), 'actions.yaml'))] as const]
      : []),
  ]);
}

describe('a plugin build made before labels', () => {
  let dir: string;
  const roots: GatewayRoot[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((r) => r.close()));
    rmSync(dir, { recursive: true, force: true });
  });

  async function start(options: {
    env?: Record<string, string>;
    bundled?: typeof REPOSITORY_PLUGINS;
    catalogFetch?: typeof fetch;
    knownCatalogVersions?: ReadonlyMap<string, KnownCatalogVersion>;
    logWrite?: (level: string, line: string) => void;
  }): Promise<GatewayRoot> {
    await Promise.all(roots.splice(0).map((r) => r.close()));
    const root = await buildRoot({
      loadConfig: () =>
        loadInstanceConfig({
          env: validEnv({ VAUBAAN_STORE_PATH: join(dir, 'gateway.db'), ...options.env }),
        }),
      logWrite: options.logWrite ?? (() => undefined),
      bundled: options.bundled ?? REPOSITORY_PLUGINS,
      requestRestart: () => undefined,
      catalogFetch: options.catalogFetch ?? (async () => new Response('', { status: 404 })),
      knownCatalogVersions: options.knownCatalogVersions ?? new Map(),
    });
    roots.push(root);
    return root;
  }

  /** The build uploaded and set active, as an earlier release left it; Ada's account on it. */
  async function installedEarlier(
    root: GatewayRoot,
    id: string,
    version: string,
    files: Map<string, Uint8Array>,
  ): Promise<{ user: string; account: string; digest: string }> {
    files.set(ARCHIVE_MANIFEST_FILE, encode(JSON.stringify(manifestOfFiles(files, id, version))));
    const uploaded = await root.pluginInstall.service.upload(packArchive(files), ADMIN);
    if (!uploaded.ok) throw new Error(`${uploaded.code}: ${uploaded.message}`);
    const { digest } = uploaded.version;
    expect(await root.store.pluginVersions.markTrial(digest, ADMIN.userId)).toEqual({ ok: true });
    await root.store.pluginVersions.recordStart(
      [{ digest, outcome: 'activated', replaced: null }],
      STARTUP_ACTOR_ID,
    );
    return { ...(await adaWithAccount(root, id)), digest };
  }

  async function adaWithAccount(
    root: GatewayRoot,
    service: string,
  ): Promise<{ user: string; account: string }> {
    const ada = await root.store.users.upsertFromIdp({
      issuer: 'https://idp.example.com',
      subject: 'ada',
      email: 'ada@example.com',
    });
    const account = await root.store.accounts.create({
      service,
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

  it('replaces an installed one at the start by the catalog version this release knows, audited as the start and shown on Administration › Plugins', async () => {
    dir = mkdtempSync(join(tmpdir(), 'vbn-pre-labels-'));
    const env = { VAUBAAN_PLUGINS_ALLOW_UNSIGNED: 'notion' };
    const earlier = await start({ env, bundled: WITHOUT_NOTION });
    await installedEarlier(
      earlier,
      'notion',
      '0.3.0',
      buildFiles(
        'notion',
        '0.3.0',
        await notionBeforeLabels(),
        join(NOTION_SRC, 'risk-catalog.yaml'),
      ),
    );

    const requested: string[] = [];
    const root = await start({
      env,
      bundled: WITHOUT_NOTION,
      knownCatalogVersions: WITH_NOTION_FIXTURE,
      catalogFetch: async (url) => {
        requested.push(String(url));
        return new Response(Buffer.from(NOTION_ARCHIVE));
      },
    });

    expect(requested).toEqual([
      'https://github.com/vaubaan/gateway-plugins/releases/download/notion-v1.0.0/notion-v1.0.0.tgz',
    ]);
    expect(root.registry.get('notion')?.plugin.version).toBe('1.0.0');
    expect(root.pluginInstall.outgrown.replaced).toEqual([
      { id: 'notion', name: 'Notion', from: '0.3.0', to: '1.0.0', outgrown: 'before-labels' },
    ]);
    expect(root.pluginInstall.outgrown.notServed.size).toBe(0);
    const acts = (await root.store.audit.list({ kind: 'admin' })).flatMap((e) =>
      e.kind === 'admin' && e.act === 'plugin-activated' ? [e.user_id] : [],
    );
    expect(acts).toContain(STARTUP_ACTOR_ID);
  }, 60_000);

  it('keeps the replaced version as a previous one, names it in the audit entry of the replacement, and in one info log line', async () => {
    dir = mkdtempSync(join(tmpdir(), 'vbn-pre-labels-'));
    const env = { VAUBAAN_PLUGINS_ALLOW_UNSIGNED: 'notion' };
    const earlier = await start({ env, bundled: WITHOUT_NOTION });
    const { digest: replaced } = await installedEarlier(
      earlier,
      'notion',
      '0.3.0',
      buildFiles(
        'notion',
        '0.3.0',
        await notionBeforeLabels(),
        join(NOTION_SRC, 'risk-catalog.yaml'),
      ),
    );

    const lines: { level: string; msg: string }[] = [];
    const root = await start({
      env,
      bundled: WITHOUT_NOTION,
      knownCatalogVersions: WITH_NOTION_FIXTURE,
      catalogFetch: async () => new Response(Buffer.from(NOTION_ARCHIVE)),
      logWrite: (_level, line) => {
        const { level, msg } = JSON.parse(line) as { level: string; msg: string };
        lines.push({ level, msg });
      },
    });

    const versions = await root.pluginInstall.service.list();
    expect(versions.find((v) => v.digest === replaced)).toMatchObject({
      version: '0.3.0',
      state: 'previous',
      failure: null,
    });
    const activation = (await root.store.audit.list({ kind: 'admin' })).find(
      (e) => e.kind === 'admin' && e.act === 'plugin-activated' && e.user_id === STARTUP_ACTOR_ID,
    );
    expect(activation).toMatchObject({
      after: {
        plugin: 'notion',
        version: '1.0.0',
        state: 'active',
        at: 'start',
        replaced: { version: '0.3.0', digest: replaced },
      },
    });
    const aboutNotion = lines.filter((line) => line.msg.startsWith('plugin notion'));
    expect(aboutNotion).toEqual([
      {
        level: 'info',
        msg: 'plugin notion 0.3.0 was built before labels: replaced by 1.0.0 from the catalog',
      },
    ]);
  }, 60_000);

  it('when the catalog is unreachable, starts without it: its accounts say so on their page and on Now, and each call through them is refused with that sentence', async () => {
    dir = mkdtempSync(join(tmpdir(), 'vbn-pre-labels-'));
    const env = { VAUBAAN_PLUGINS_ALLOW_UNSIGNED: 'acme' };
    const earlier = await start({ env });
    const ids = await installedEarlier(
      earlier,
      'acme',
      '1.0.0',
      buildFiles('acme', '1.0.0', await acmeBeforeLabels(), join(ACME, 'risk-catalog.yaml')),
    );

    const root = await start({
      env,
      knownCatalogVersions: ACME_IN_CATALOG,
      catalogFetch: async () => {
        throw new Error('offline');
      },
    });

    expect(root.registry.has('acme')).toBe(false);
    expect(root.registry.has('github')).toBe(true);
    const reason =
      'The Acme plugin 1.0.0 is not loaded: built before labels, catalog unreachable. An administrator installs a version for this gateway from Administration › Plugins.';
    expect(root.pluginInstall.outgrown.notServed.get('acme')).toBe(reason);
    expect(root.pluginInstall.outgrown.replaced).toEqual([]);
    const seen = await whatAdaSees(root, ids);
    expect(seen.page).toBe(reason);
    expect(seen.now).toEqual([
      { account_id: ids.account, name: 'Acme space', service: 'acme', reason },
    ]);
    expect(seen.call).toEqual({ ok: false, reason });
  }, 60_000);

  it('never replaces a pin made before labels, and starts without it: unpin or update', async () => {
    dir = mkdtempSync(join(tmpdir(), 'vbn-pre-labels-pin-'));
    const pins = join(dir, 'pins');
    mkdirSync(join(pins, 'acme'), { recursive: true });
    const files = buildFiles(
      'acme',
      '1.0.0',
      await acmeBeforeLabels(),
      join(ACME, 'risk-catalog.yaml'),
    );
    for (const [file, bytes] of files) writeFileSync(join(pins, 'acme', file), bytes);
    let fetched = 0;
    const root = await start({
      env: { VAUBAAN_PLUGINS_DIR: pins },
      knownCatalogVersions: ACME_IN_CATALOG,
      catalogFetch: async () => {
        fetched += 1;
        return new Response('Not Found', { status: 404 });
      },
    });
    const ids = await adaWithAccount(root, 'acme');

    expect(fetched).toBe(0);
    expect(root.registry.has('acme')).toBe(false);
    const reason = 'The Acme plugin is pinned at 1.0.0, built before labels: unpin or update.';
    expect(root.pluginInstall.outgrown.notServed.get('acme')).toBe(reason);
    const seen = await whatAdaSees(root, ids);
    expect(seen.page).toBe(reason);
    expect(seen.now).toEqual([
      { account_id: ids.account, name: 'Acme space', service: 'acme', reason },
    ]);
    expect(seen.call).toEqual({ ok: false, reason });
  }, 60_000);
});
