/**
 * `npm run release:check-pins [-- --catalog-versions <file>]`: before a release is tagged,
 * downloads every catalog version `catalog-versions.json` pins and loads it with this
 * release's SDK (`checkCatalogPins`, workflow "Release"). `--catalog-versions` reads another
 * release's file, for a release branch cut from an older tag that runs the same SDK. Prints one
 * line per version; exits 1 when one would be refused or could not be downloaded, 64 on a
 * wrong argument. Run on the release commit, after `release:prepare`.
 */
import { readFileSync } from 'node:fs';

import { SDK_VERSION } from '@vaubaan/plugin-sdk';

import { KNOWN_CATALOG_VERSIONS, type KnownCatalogVersion } from '../src/server/plugins/catalog';
import { checkCatalogPins } from '../src/server/plugins/check-pins';

function pinsFrom(argv: readonly string[]): ReadonlyMap<string, KnownCatalogVersion> | string {
  if (argv.length === 0) return KNOWN_CATALOG_VERSIONS;
  const [flag, file, ...rest] = argv;
  if (flag !== '--catalog-versions' || file === undefined || rest.length > 0) {
    return 'usage: npm run release:check-pins [-- --catalog-versions <file>]';
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      plugins?: Record<string, KnownCatalogVersion>;
    };
    if (typeof parsed.plugins !== 'object' || parsed.plugins === null) {
      return `${file} is not a catalog-versions.json (no plugins)`;
    }
    return new Map(Object.entries(parsed.plugins));
  } catch (err) {
    return `${file} could not be read: ${err instanceof Error ? err.message : 'unreadable'}`;
  }
}

const pins = pinsFrom(process.argv.slice(2));
if (typeof pins === 'string') {
  process.stderr.write(`release:check-pins: ${pins}\n`);
  process.exit(64);
}
const checks = await checkCatalogPins(pins, { sdkVersion: SDK_VERSION, fetch });
for (const { id, version, problem } of checks) {
  process.stdout.write(
    `${problem === null ? 'ok    ' : 'REFUSED'} ${id} ${version}${problem === null ? '' : `: ${problem}`}\n`,
  );
}
const refused = checks.filter((c) => c.problem !== null);
process.stdout.write(
  refused.length === 0
    ? `\n${checks.length} pinned versions load with the plugin SDK ${SDK_VERSION}.\n`
    : `\n${refused.length} of ${checks.length} pinned versions would not load with the plugin SDK ${SDK_VERSION}: publish versions built for it in the catalog, then run release:prepare again.\n`,
);
process.exitCode = refused.length === 0 ? 0 : 1;
