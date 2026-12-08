import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  catalogMarkOf,
  catalogVersionsOf,
  isCatalogIndex,
  isCatalogIndexEntry,
  CATALOG_INDEX_LIMITS,
} from './catalog-index.ts';

/** Three entries of the index the catalog published on 2026-12-08, as it wrote them. */
const PUBLISHED = JSON.parse(
  readFileSync(new URL('./catalog-index.fixture.json', import.meta.url), 'utf8'),
) as { plugins: Record<string, Record<string, unknown>> };

const SHA = 'a03544c0fdf5b307329c687a397176fde9ccf437c68b1cfad8b1ac7087a90bed';
const index = (plugins: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  schema: 1,
  generated_at: '2026-11-19T17:00:00Z',
  plugins,
  ...extra,
});

describe('the catalog index an instance reads', () => {
  it('reads each plugin with its service name, version and archive sha256', () => {
    expect(
      isCatalogIndex(index({ vercel: { name: 'Vercel', version: '4.2.1', sha256: SHA } })),
    ).toBe(true);
    expect(isCatalogIndex(index({}, { later: 'field' }))).toBe(true);
  });

  it.each([
    ['another schema', { ...index({}), schema: 2 }],
    ['no date', { schema: 1, plugins: {} }],
    ['an id that is no slug', index({ Vercel: { name: 'Vercel', version: '4.2.1', sha256: SHA } })],
    ['no name', index({ vercel: { version: '4.2.1', sha256: SHA } })],
    ['a name too long', index({ vercel: { name: 'x'.repeat(81), version: '4.2.1', sha256: SHA } })],
    [
      'a version that is no semver',
      index({ vercel: { name: 'Vercel', version: 'latest', sha256: SHA } }),
    ],
    [
      'a sha256 in capitals',
      index({ vercel: { name: 'Vercel', version: '4.2.1', sha256: SHA.toUpperCase() } }),
    ],
    ['an array', []],
  ])('refuses %s', (_why, value) => {
    expect(isCatalogIndex(value)).toBe(false);
  });
});

describe('the mark of a catalog plugin, before it is installed', () => {
  const ICON = 'M12 0C5.37 0 0 5.37 0 12s5.37 12 12 12 12-5.37 12-12S18.63 0 12 0z';

  it('reads the icon and colour an entry carries, and an index with them stays an index', () => {
    const entry = {
      name: 'Vercel',
      version: '4.2.1',
      sha256: SHA,
      icon: ICON,
      iconColor: '#000000',
    };
    expect(isCatalogIndex(index({ vercel: entry }))).toBe(true);
    expect(catalogMarkOf(entry)).toEqual({ path: ICON, color: '#000000' });
  });

  it('draws no mark for an entry without an icon: the lettered fallback stays', () => {
    expect(catalogMarkOf({ iconColor: '#000000' })).toBeNull();
    expect(catalogMarkOf({})).toBeNull();
  });

  it('drops a malformed icon, never the entry', () => {
    const entry = { name: 'Vercel', version: '4.2.1', sha256: SHA, icon: '<script>' };
    expect(isCatalogIndex(index({ vercel: entry }))).toBe(true);
    expect(catalogMarkOf(entry)).toBeNull();
    expect(catalogMarkOf({ icon: `M${'0'.repeat(8192)}` })).toBeNull();
  });

  it('drops a colour that is not #RRGGBB, keeping the icon in the ink', () => {
    expect(catalogMarkOf({ icon: ICON, iconColor: 'red;}' })).toEqual({ path: ICON, color: null });
  });
});

describe('the versions the catalog published', () => {
  it('lists, for each catalog plugin, its published versions with the SDK range each was built for', () => {
    expect(isCatalogIndex(PUBLISHED)).toBe(true);
    const notion = PUBLISHED.plugins['notion']!;
    const versions = catalogVersionsOf(notion);
    expect(versions?.[0]).toEqual({
      version: notion['version'],
      sha256: notion['sha256'],
      sdk: notion['sdk'],
    });
    expect(versions?.map((v) => v.sdk)).toContain('^3.0.0');
    for (const entry of Object.values(PUBLISHED.plugins)) {
      expect(catalogVersionsOf(entry)?.length).toBeGreaterThan(0);
    }
  });

  it('a gateway that reads the index before this change still reads it', () => {
    // The guard of an entry is the one an older gateway runs: the new fields are extra ones.
    for (const entry of Object.values(PUBLISHED.plugins)) {
      const { name, version, sha256 } = entry;
      expect(isCatalogIndexEntry(entry)).toBe(true);
      expect(isCatalogIndexEntry({ name, version, sha256 })).toBe(true);
    }
  });

  it('drops a malformed list of versions, never the entry or the index', () => {
    const entry = { name: 'Vercel', version: '4.2.1', sha256: SHA };
    const one = { version: '4.2.1', sha256: SHA, sdk: '^3.0.0' };
    for (const versions of [
      'all',
      [],
      [{ ...one, sha256: 'nope' }],
      [one, { ...one, sdk: '' }],
      [{ ...one, version: 'latest' }],
      Array.from({ length: CATALOG_INDEX_LIMITS.versions + 1 }, () => one),
    ]) {
      expect(isCatalogIndex(index({ vercel: { ...entry, versions } }))).toBe(true);
      expect(catalogVersionsOf({ ...entry, versions })).toBeNull();
    }
    expect(catalogVersionsOf(entry as { versions?: unknown })).toBeNull();
    expect(catalogVersionsOf({ versions: [{ ...one, extra: 1 }] })).toEqual([one]);
  });
});
