/**
 * A catalog plugin installed when a person first connects its service (ADR
 * plugins-installed-when-first-needed), end to end on a store file. The instance starts
 * without notion; this release knows notion 0.5.0 and the catalog serves the archive
 * its release workflow signed:
 *
 *   - any person's first connection installs it and loads it at once, no restart: the
 *     registry, the connect picker and the inventory have it, the version is active, both
 *     acts audited;
 *   - the next start loads it as an installed version;
 *   - `plugins.enabled` that does not name it refuses, and nothing is installed;
 *   - the version taken is the newest the catalog's index lists for an SDK this gateway runs;
 *     when it lists none, the person reads which gateway to update to, and nothing is
 *     downloaded; when an advisory withdraws every listed version, the person reads which,
 *     and nothing is downloaded.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import { KNOWN_CATALOG_VERSIONS } from '../../../src/server/plugins/catalog';
import {
  WITH_NOTION_FIXTURE,
  NOTION_FIXTURE_OUTGROWN,
} from '../../support/plugins/catalog-fixture';
import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';
import { loadInstanceConfig } from '../../../src/server/config';
import { validEnv } from '../../support/config/testing';

const NOTION = readFileSync(new URL('../../fixtures/sigstore/notion-v0.5.0.tgz', import.meta.url));
const PERSON = { userId: 'user-ada' };
const FEED = {
  schema: 1,
  generated_at: '2026-11-18T10:00:00Z',
  gateway: { latest: '2.0.0', prerelease: false },
  plugins: { notion: { latest: '0.5.0' } },
  advisories: [],
};

describe('a catalog plugin installed at its first connection', () => {
  let dir: string;
  let root: GatewayRoot | null = null;
  /** Every archive the catalog was asked for. */
  let downloads: string[] = [];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'vbn-first-connection-'));
    downloads = [];
  });

  afterEach(async () => {
    await root?.close();
    root = null;
    rmSync(dir, { recursive: true, force: true });
  });

  async function start(
    env: Record<string, string> = {},
    index: unknown = null,
    release: { feed?: unknown; known?: typeof WITH_NOTION_FIXTURE } = {},
  ): Promise<GatewayRoot> {
    await root?.close();
    root = await buildRoot({
      loadConfig: () =>
        loadInstanceConfig({
          env: validEnv({
            VAUBAAN_STORE_PATH: join(dir, 'gateway.db'),
            VAUBAAN_UPDATES_CHECK: 'true',
            VAUBAAN_UPDATES_FEED_URL: 'https://feed.example.com/versions.json',
            ...env,
          }),
        }),
      logWrite: () => undefined,
      requestRestart: () => undefined,
      // The image without notion: only an installed version can bring it.
      bundled: REPOSITORY_PLUGINS.filter((plugin) => plugin.id !== 'notion'),
      updatesFetch: async (url) =>
        String(url).endsWith('/index.json')
          ? new Response(JSON.stringify(index), { status: index === null ? 404 : 200 })
          : new Response(JSON.stringify(release.feed ?? FEED)),
      updatesTimers: { setTimeout: () => 'armed', clearTimeout: () => undefined },
      knownCatalogVersions: release.known ?? WITH_NOTION_FIXTURE,
      catalogFetch: async (url) => {
        downloads.push(String(url));
        return new Response(Buffer.from(NOTION));
      },
    });
    await root.updates.refresh();
    return root;
  }

  it.skipIf(NOTION_FIXTURE_OUTGROWN)(
    'installs it for anyone and loads it at once, then keeps it at the next start',
    async () => {
      const r = await start();
      expect(r.registry.has('notion')).toBe(false);
      expect((await r.accounts.service.services()).map((s) => s.id)).not.toContain('notion');

      const result = await r.pluginInstall.service.installForConnection('notion', PERSON);
      expect(result).toMatchObject({
        ok: true,
        installed: { pluginId: 'notion', version: '0.5.0', state: 'active', trust: 'vaubaan' },
      });
      expect(r.registry.get('notion')?.plugin.version).toBe('0.5.0');
      expect((await r.accounts.service.services()).map((s) => s.id)).toContain('notion');
      expect(r.plugins.entries.find((e) => e.id === 'notion')).toMatchObject({
        origin: 'installed',
        trust: 'vaubaan',
        enabled: true,
      });
      const acts = (await r.store.audit.list({ kind: 'admin' })).flatMap((e) =>
        e.kind === 'admin' ? [{ act: e.act, user: e.user_id }] : [],
      );
      expect(acts).toEqual(
        expect.arrayContaining([
          { act: 'plugin-uploaded', user: PERSON.userId },
          { act: 'plugin-activated', user: PERSON.userId },
        ]),
      );
      // A second person's connection finds it there.
      expect(await r.pluginInstall.service.installForConnection('notion', PERSON)).toEqual({
        ok: true,
        installed: null,
      });

      const next = await start();
      expect(next.registry.get('notion')?.plugin.version).toBe('0.5.0');
      expect(next.plugins.entries.find((e) => e.id === 'notion')?.origin).toBe('installed');
    },
  );

  it('offers it in the connect picker with the mark the catalog index gives, before any install', async () => {
    const r = await start(
      {},
      {
        schema: 1,
        generated_at: '2026-11-26T10:00:00Z',
        plugins: {
          notion: {
            name: 'Notion',
            version: '0.5.0',
            sha256: 'a'.repeat(64),
            icon: 'M4 4h16v16H4z',
            iconColor: '#000000',
          },
        },
      },
    );
    expect(r.registry.has('notion')).toBe(false);
    expect(r.pluginInstall.service.catalogOffer().find((p) => p.id === 'notion')).toEqual({
      id: 'notion',
      released: '0.5.0',
      name: 'Notion',
      icon: { path: 'M4 4h16v16H4z', color: '#000000' },
    });
  });

  it('refuses a plugin the configuration does not enable, and installs nothing', async () => {
    const r = await start({ VAUBAAN_PLUGINS_ENABLED: 'github' });
    expect(await r.pluginInstall.service.installForConnection('notion', PERSON)).toMatchObject({
      ok: false,
      code: 'not-enabled',
    });
    expect(await r.pluginInstall.service.list()).toEqual([]);
    expect(r.registry.has('notion')).toBe(false);
  });

  it('says a service the catalog does not offer', async () => {
    const r = await start();
    expect(await r.pluginInstall.service.installForConnection('nope', PERSON)).toMatchObject({
      ok: false,
      code: 'not-in-catalog',
    });
  });

  describe('the newest catalog version this gateway can run', () => {
    // A release that does not know notion: only the catalog's index names it.
    const UNKNOWN = new Map([...KNOWN_CATALOG_VERSIONS].filter(([id]) => id !== 'notion'));
    const NOTION_SHA = WITH_NOTION_FIXTURE.get('notion')!.sha256;
    const indexListing = (...versions: { version: string; sha256: string; sdk: string }[]) => ({
      schema: 1,
      generated_at: '2026-12-08T10:00:00Z',
      plugins: {
        notion: {
          name: 'Notion',
          version: versions[0]!.version,
          sha256: versions[0]!.sha256,
          sdk: versions[0]!.sdk,
          versions,
        },
      },
    });

    it.skipIf(NOTION_FIXTURE_OUTGROWN)(
      'takes the newest listed version whose SDK range this gateway runs',
      async () => {
        const r = await start(
          {},
          indexListing(
            { version: '0.6.0', sha256: 'e'.repeat(64), sdk: '^99.0.0' },
            { version: '0.5.0', sha256: NOTION_SHA, sdk: '^4.0.0' },
          ),
          { known: UNKNOWN },
        );
        expect(r.pluginInstall.service.catalogOffer().find((p) => p.id === 'notion')).toMatchObject(
          {
            released: '0.5.0',
          },
        );
        expect(await r.pluginInstall.service.installForConnection('notion', PERSON)).toMatchObject({
          ok: true,
          installed: { pluginId: 'notion', version: '0.5.0', state: 'active' },
        });
        expect(downloads).toEqual([expect.stringMatching(/notion-v0\.5\.0\.tgz$/)]);
      },
    );

    it('when no listed version fits, the person reads which gateway version to update to, and nothing is downloaded', async () => {
      const index = indexListing({ version: '0.6.0', sha256: 'e'.repeat(64), sdk: '^99.0.0' });
      const feed = { ...FEED, gateway: { latest: '3.0.0', prerelease: false, sdk: '99.1.0' } };
      const r = await start({}, index, { known: UNKNOWN, feed });
      const sentence = 'Notion 0.6.0 needs a newer gateway: update to 3.0.0.';
      expect(r.pluginInstall.service.catalogOffer().find((p) => p.id === 'notion')).toMatchObject({
        released: '0.6.0',
        unavailable: sentence,
      });
      expect(await r.pluginInstall.service.installForConnection('notion', PERSON)).toEqual({
        ok: false,
        code: 'needs-newer-gateway',
        message: sentence,
      });
      expect(downloads).toEqual([]);
      expect(await r.pluginInstall.service.list()).toEqual([]);

      // No release runs that range yet: the person reads so.
      const unreleased = await start({}, index, { known: UNKNOWN });
      expect(
        await unreleased.pluginInstall.service.installForConnection('notion', PERSON),
      ).toMatchObject({
        code: 'needs-newer-gateway',
        message: 'Notion needs a gateway not released yet (SDK ^99.0.0); nothing was downloaded.',
      });
      expect(downloads).toEqual([]);
    });

    it('when an advisory names every listed version, the person reads that it is withdrawn, and nothing is downloaded', async () => {
      const index = indexListing(
        { version: '0.6.0', sha256: 'e'.repeat(64), sdk: '^4.0.0' },
        { version: '0.5.0', sha256: NOTION_SHA, sdk: '^4.0.0' },
      );
      const advisory = {
        id: 'VBN-2026-009',
        subject: 'plugin:notion',
        affected: '<1.0.0',
        fixed: '1.0.0',
        summary: 'Every page was shared with the workspace.',
        url: 'https://vaubaan.com/advisories/VBN-2026-009',
        date: '2026-12-08',
      };
      const r = await start({}, index, {
        known: UNKNOWN,
        feed: { ...FEED, advisories: [advisory] },
      });
      const sentence =
        'Notion: every published version is withdrawn by an advisory (VBN-2026-009); nothing can be installed.';
      expect(r.pluginInstall.service.catalogOffer().find((p) => p.id === 'notion')).toMatchObject({
        released: '0.6.0',
        unavailable: sentence,
      });
      expect(await r.pluginInstall.service.installForConnection('notion', PERSON)).toEqual({
        ok: false,
        code: 'withdrawn-by-advisory',
        message: sentence,
      });
      expect(downloads).toEqual([]);
      expect(await r.pluginInstall.service.list()).toEqual([]);
    });
  });
});
