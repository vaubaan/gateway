/**
 * The catalog versions a test release knows (`buildRoot`'s `knownCatalogVersions`): the
 * shipped `catalog-versions.json`, with notion pinned at the archive of
 * `tests/fixtures/sigstore/notion-v0.4.0.tgz`. A release moves the shipped pins to the
 * catalog's latest; the tests that install notion from that fixture keep their own pin.
 */
import {
  KNOWN_CATALOG_VERSIONS,
  type KnownCatalogVersion,
} from '../../../src/server/plugins/catalog';

export const WITH_NOTION_FIXTURE: ReadonlyMap<string, KnownCatalogVersion> = new Map([
  ...KNOWN_CATALOG_VERSIONS,
  [
    'notion',
    {
      name: 'Notion',
      version: '0.4.0',
      sha256: 'd820f1e5708919ac349acb7158eb568c4dbe3462a0b4a2fc3fb68aa0f564d0de',
    },
  ],
]);

/**
 * The SDK the tests installing that fixture run as: the catalog's notion 0.4.0 is a 3.x build,
 * which a 4.0 gateway refuses by its range (SDK 4.0, labels Lot 7). They test signatures and
 * installs, not the range. The release after Lot 8 replaces the fixture with the catalog's
 * 4.x notion, as alpha.38 did for 3.0, and drops this.
 */
export const NOTION_FIXTURE_SDK = '3.6.0';
