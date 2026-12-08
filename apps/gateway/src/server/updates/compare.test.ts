import type { CatalogIndex, VersionsFeed } from '@vaubaan/shared';
import { describe, expect, it } from 'vitest';

import type { PluginInventoryEntry } from '../plugins';
import { compare } from './compare';

function entry(
  id: string,
  version: string,
  more: Partial<PluginInventoryEntry> = {},
): PluginInventoryEntry {
  return {
    id,
    name: id,
    version,
    origin: 'bundled',
    replaces: null,
    enabled: true,
    path: null,
    ...more,
  };
}

const FEED: VersionsFeed = {
  schema: 1,
  generated_at: '2026-11-05T10:00:00Z',
  gateway: { latest: '2.0.0-alpha.17', prerelease: true },
  plugins: { github: { latest: '5.1.0' }, notion: { latest: '0.2.0' }, miro: { latest: '0.5.0' } },
  advisories: [
    {
      id: 'VBN-2026-001',
      subject: 'plugin:github',
      affected: '>=5.0.0 <5.1.0',
      fixed: '5.1.0',
      summary: 'A force push was classified as a plain push.',
      url: 'https://vaubaan.com/advisories/VBN-2026-001',
      date: '2026-11-04',
    },
    {
      id: 'VBN-2026-002',
      subject: 'gateway',
      affected: '<2.0.0-alpha.17',
      fixed: '2.0.0-alpha.17',
      summary: 'A mission edit kept a removed resource.',
      url: 'https://vaubaan.com/advisories/VBN-2026-002',
      date: '2026-11-05',
    },
    {
      id: 'VBN-2026-003',
      subject: 'plugin:notion',
      affected: 'not a range',
      fixed: '0.2.1',
      summary: 'Unreadable range: ignored.',
      url: 'https://vaubaan.com/advisories/VBN-2026-003',
      date: '2026-11-05',
    },
  ],
};

const SHA = 'a'.repeat(64);
/** What this gateway runs and knows: SDK 3.3.0, no catalog version pinned by the release. */
const HERE = { sdkVersion: '3.3.0', known: new Map<string, { version: string; sha256: string }>() };

/** The index the feed's plugins come from, each version listed with the SDK it was built for. */
function indexOf(
  plugins: Record<string, readonly (readonly [version: string, sdk: string])[]>,
): CatalogIndex {
  return {
    schema: 1,
    generated_at: '2026-12-08T10:00:00Z',
    plugins: Object.fromEntries(
      Object.entries(plugins).map(([id, versions]) => [
        id,
        {
          name: id,
          version: versions[0]![0],
          sha256: SHA,
          sdk: versions[0]![1],
          versions: versions.map(([version, sdk]) => ({ version, sha256: SHA, sdk })),
        },
      ]),
    ),
  };
}

const INDEX = indexOf({
  github: [['5.1.0', '^3.0.0']],
  notion: [['0.2.0', '^3.0.0']],
  miro: [['0.5.0', '^3.0.0']],
});

describe('compare', () => {
  const inventory = [
    entry('github', '5.0.0'),
    entry('notion', '0.1.0', { origin: 'pinned', replaces: '0.2.0', path: '/plugins/notion' }),
    entry('miro', '0.6.0', { origin: 'pinned', replaces: '0.5.0', path: '/plugins/miro' }),
    entry('acme', '1.0.0', { enabled: false }),
  ];

  it('says the gateway is behind a newer prerelease', () => {
    const result = compare(FEED, { ...HERE, gatewayVersion: '2.0.0-alpha.16', inventory });
    expect(result.gateway).toEqual({
      current: '2.0.0-alpha.16',
      latest: '2.0.0-alpha.17',
      latestIsPrerelease: true,
      behind: true,
    });
    expect(result.feedGeneratedAt).toBe('2026-11-05T10:00:00Z');
  });

  it('never calls a development build behind', () => {
    expect(compare(FEED, { ...HERE, gatewayVersion: 'dev', inventory }).gateway.behind).toBe(false);
    expect(compare(FEED, { ...HERE, gatewayVersion: '2.0.0', inventory }).gateway.behind).toBe(
      false,
    );
  });

  it('lists the plugins older than their release, a pin ahead of it left out', () => {
    const result = compare(FEED, { ...HERE, gatewayVersion: '2.0.0-alpha.17', inventory }, INDEX);
    expect(result.pluginsBehind).toEqual([
      { id: 'github', loaded: '5.0.0', released: '5.1.0' },
      { id: 'notion', loaded: '0.1.0', released: '0.2.0' },
    ]);
  });

  it('offers the catalog’s plugins this instance has no version of, by id', () => {
    const result = compare(
      FEED,
      { ...HERE, gatewayVersion: '2.0.0-alpha.17', inventory },
      indexOf({
        ...{ github: [['5.1.0', '^3.0.0']] },
        zeta: [['1.0.0', '^3.0.0']],
        alpha: [['0.1.0', '^3.0.0']],
      }),
    );
    expect(result.pluginsAvailable).toEqual(
      expect.arrayContaining([
        { id: 'alpha', released: '0.1.0', name: 'alpha' },
        { id: 'zeta', released: '1.0.0', name: 'zeta' },
      ]),
    );
    expect(result.pluginsAvailable.map((p) => p.id)).toEqual(
      [...result.pluginsAvailable.map((p) => p.id)].sort(),
    );
    for (const entry of inventory) {
      expect(result.pluginsAvailable.map((p) => p.id)).not.toContain(entry.id);
    }
  });

  it('carries the mark the catalog index gives a plugin, and none for a malformed one', () => {
    const result = compare(
      FEED,
      { ...HERE, gatewayVersion: '2.0.0-alpha.17', inventory: [] },
      {
        schema: 1,
        generated_at: '2026-11-26T10:00:00Z',
        plugins: {
          vercel: {
            name: 'Vercel',
            version: '4.2.2',
            sha256: SHA,
            icon: 'M0 0z',
            iconColor: '#000000',
          },
          asana: { name: 'Asana', version: '0.1.0', sha256: SHA, icon: '<svg/>' },
        },
      },
    );
    expect(result.catalog['vercel']?.mark).toEqual({ path: 'M0 0z', color: '#000000' });
    expect(result.catalog['asana']).toEqual({ name: 'Asana', version: '0.1.0', sha256: SHA });
  });

  it('lists the pins older than the bundled version they replace', () => {
    const result = compare(FEED, { ...HERE, gatewayVersion: '2.0.0-alpha.17', inventory });
    expect(result.olderPins).toEqual([
      { id: 'notion', pinned: '0.1.0', bundled: '0.2.0', path: '/plugins/notion' },
    ]);
  });

  it('names the advisories whose range holds the loaded version, with the fix', () => {
    const result = compare(FEED, { ...HERE, gatewayVersion: '2.0.0-alpha.16', inventory });
    expect(result.advisories.map((a) => [a.id, a.subject, a.loaded, a.fixed])).toEqual([
      ['VBN-2026-001', { plugin: 'github' }, '5.0.0', '5.1.0'],
      ['VBN-2026-002', 'gateway', '2.0.0-alpha.16', '2.0.0-alpha.17'],
    ]);
    const fixed = compare(FEED, {
      ...HERE,
      gatewayVersion: '2.0.0-alpha.17',
      inventory: [entry('github', '5.1.0')],
    });
    expect(fixed.advisories).toEqual([]);
  });

  it('compares an installed version only when Vaubaan signed it: a private namesake is not the catalog’s', () => {
    const installed = (trust: 'vaubaan' | 'signer' | 'unsigned') =>
      entry('github', '5.0.0', { origin: 'installed', path: '/data/plugins/x', trust });
    for (const trust of ['signer', 'unsigned'] as const) {
      const result = compare(
        FEED,
        { ...HERE, gatewayVersion: '2.0.0-alpha.17', inventory: [installed(trust)] },
        INDEX,
      );
      expect(result.pluginsBehind, trust).toEqual([]);
      expect(result.advisories, trust).toEqual([]);
    }
    const signed = compare(
      FEED,
      { ...HERE, gatewayVersion: '2.0.0-alpha.17', inventory: [installed('vaubaan')] },
      INDEX,
    );
    expect(signed.pluginsBehind).toEqual([{ id: 'github', loaded: '5.0.0', released: '5.1.0' }]);
    expect(signed.advisories.map((a) => a.id)).toEqual(['VBN-2026-001']);
  });
});

describe('the update a gateway offers: the newest catalog version it can run', () => {
  const github = (version: string) =>
    entry('github', version, { origin: 'installed', trust: 'vaubaan', path: '/data/plugins/x' });
  const quiet = { ...FEED, advisories: [] };

  it('offers the newest listed version this SDK runs, never one built for another SDK', () => {
    const index = indexOf({
      github: [
        ['6.0.0', '^4.0.0'],
        ['5.2.0', '^3.0.0'],
        ['5.1.0', '^0.9.4 || ^1.1.0'],
      ],
      notion: [['0.3.0', '^4.0.0']],
    });
    const result = compare(
      quiet,
      { ...HERE, gatewayVersion: '2.0.0', inventory: [github('5.0.0')] },
      index,
    );
    expect(result.pluginsBehind).toEqual([{ id: 'github', loaded: '5.0.0', released: '5.2.0' }]);
    // No listed notion runs on SDK 3.3.0, and this release knows none: nothing to offer.
    expect(result.pluginsAvailable).toEqual([]);
  });

  it('skips a version an advisory names', () => {
    const index = indexOf({
      github: [
        ['5.0.5', '^3.0.0'],
        ['5.0.2', '^3.0.0'],
      ],
    });
    const advised = {
      ...quiet,
      advisories: [{ ...FEED.advisories[0]!, affected: '>=5.0.3 <5.1.0' }],
    };
    const result = compare(
      advised,
      { ...HERE, gatewayVersion: '2.0.0', inventory: [github('5.0.0')] },
      index,
    );
    expect(result.pluginsBehind).toEqual([{ id: 'github', loaded: '5.0.0', released: '5.0.2' }]);
    // The catalog carries each advisory with its id: a withdrawn plugin is named by it.
    expect(result.catalog.github?.advised).toEqual([
      { id: 'VBN-2026-001', affected: '>=5.0.3 <5.1.0' },
    ]);
  });

  it('when an advisory names every listed version, offers nothing to install', () => {
    const index = indexOf({ github: [['5.0.5', '^3.0.0']] });
    const withdrawn = { ...quiet, advisories: [FEED.advisories[0]!] };
    const result = compare(withdrawn, { ...HERE, gatewayVersion: '2.0.0', inventory: [] }, index);
    expect(result.pluginsAvailable).toEqual([]);
  });

  it('never offers below the version this release knows, and offers only it without an index', () => {
    const known = new Map([['github', { version: '5.3.0', sha256: SHA }]]);
    const input = { ...HERE, known, gatewayVersion: '2.0.0', inventory: [github('5.0.0')] };
    const behind = [{ id: 'github', loaded: '5.0.0', released: '5.3.0' }];
    expect(compare(quiet, input, indexOf({ github: [['5.1.0', '^3.0.0']] })).pluginsBehind).toEqual(
      behind,
    );
    // The feed names 5.1.0 without its SDK range: the known version alone.
    expect(compare(quiet, input).pluginsBehind).toEqual(behind);
    expect(compare(quiet, { ...input, known: new Map() }).pluginsBehind).toEqual([]);
  });

  it('never offers the version this release knows once an advisory names it', () => {
    const known = new Map([['github', { version: '5.3.0', sha256: SHA }]]);
    const input = { ...HERE, known, gatewayVersion: '2.0.0', inventory: [github('5.0.0')] };
    const advised = { ...quiet, advisories: [{ ...FEED.advisories[0]!, affected: '5.3.0' }] };
    expect(
      compare(advised, input, indexOf({ github: [['5.1.0', '^3.0.0']] })).pluginsBehind,
    ).toEqual([{ id: 'github', loaded: '5.0.0', released: '5.1.0' }]);
    // No index: nothing else to offer.
    expect(compare(advised, input).pluginsBehind).toEqual([]);
  });
});
