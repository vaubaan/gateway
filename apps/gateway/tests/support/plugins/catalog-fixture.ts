/**
 * The catalog versions a test release knows (`buildRoot`'s `knownCatalogVersions`): the
 * shipped `catalog-versions.json`, with notion pinned at the archive of
 * `tests/fixtures/sigstore/notion-v0.5.0.tgz`. A release moves the shipped pins to the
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
      version: '0.5.0',
      sha256: 'af7741c30e8e2c90fe45aedef589d2ceae33ddf570d688878ca35eb4e41b3a29',
    },
  ],
]);

/**
 * The fixture is an SDK 4.x build (its range `^4.0.0`, no `level` on its groups): SDK 5.0
 * refuses it, and only the catalog's release workflow can sign its replacement. The tests
 * installing it are skipped until the release publishes the SDK 5 builds and swaps
 * `notion-v*.tgz` here (handbook plugin-sdk, "Release day"; the alpha.38 and alpha.48 swaps);
 * then this goes back to `false`, and is removed.
 */
export const NOTION_FIXTURE_OUTGROWN = true;
