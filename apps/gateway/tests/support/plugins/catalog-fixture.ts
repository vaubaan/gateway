/**
 * The catalog versions a test release knows (`buildRoot`'s `knownCatalogVersions`): the
 * shipped `catalog-versions.json`, with notion pinned at the archive of
 * `tests/fixtures/sigstore/notion-v2.0.0.tgz`. A release moves the shipped pins to the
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
      version: '2.0.0',
      sha256: '956828a6aa21c2cb049772e7f7819ea76a65b13a9abd68caa95f68606950f16a',
    },
  ],
]);
