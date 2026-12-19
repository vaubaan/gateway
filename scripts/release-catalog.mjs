// The catalog versions a gateway release knows (`npm run release:prepare`). Apart from
// release-lib.mjs because it needs `semver`: the release workflow's plan job runs
// release-plan.mjs on a bare checkout, with no package installed, so release-lib.mjs and
// release-plan.mjs import nothing but node: modules (release-lib.test.mjs holds it).

import semver from 'semver';

import { ReleaseError, parseVersion } from './release-lib.mjs';

const PRERELEASES = { includePrerelease: true };

/**
 * Whether a host of the SDK `sdkVersion` runs a build that declares `range`: the gateway
 * loader's `sdkInRange` (apps/gateway/src/server/plugins/loader.ts), the run-time contract
 * kept since `contractSince` included.
 * @param {string} sdkVersion
 * @param {string} range
 * @param {string} contractSince
 */
export function sdkRunsRange(sdkVersion, range, contractSince) {
  if (semver.validRange(range) === null || semver.valid(sdkVersion) === null) return false;
  if (semver.satisfies(sdkVersion, range, PRERELEASES)) return true;
  return semver.subset(range, `>=${contractSince} <=${sdkVersion}`, PRERELEASES);
}

/**
 * `catalog-versions.json` of a gateway release, from the catalog's index of that day (ADR
 * plugin-catalog-rebuilt-from-source, amendments 2026-11-19 and 2026-12-08): every plugin
 * the catalog published, its name, version and archive sha256, sorted by id. The compiled
 * plugins (`compiled`) are never listed. Throws on an index that is not one, and on a
 * version whose SDK range the release's own SDK (`sdk`) does not run: a version the release
 * knows is the floor a gateway installs, so it must run there.
 * @param {unknown} index
 * @param {string} comment
 * @param {readonly string[]} compiled
 * @param {{ version: string, contractSince: string }} sdk
 */
export function catalogVersionsFrom(index, comment, compiled, sdk) {
  const isRecord = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
  if (!isRecord(index) || index.schema !== 1 || !isRecord(index.plugins)) {
    throw new ReleaseError('the catalog index is not { schema: 1, plugins }');
  }
  /** @type {Record<string, { name: string, version: string, sha256: string, icon?: string, iconColor?: string }>} */
  const plugins = {};
  for (const id of Object.keys(index.plugins).sort()) {
    if (compiled.includes(id)) continue;
    const entry = index.plugins[id];
    if (
      !/^[a-z][a-z0-9-]*$/.test(id) ||
      !isRecord(entry) ||
      typeof entry.name !== 'string' ||
      entry.name.trim() === '' ||
      !/^[0-9a-f]{64}$/.test(String(entry.sha256))
    ) {
      throw new ReleaseError(`the catalog index entry '${id}' is not { name, version, sha256 }`);
    }
    const range = typeof entry.sdk === 'string' ? entry.sdk : '(none)';
    if (!sdkRunsRange(sdk.version, range, sdk.contractSince)) {
      throw new ReleaseError(
        `the catalog's ${id} ${String(entry.version)} is built for the SDK ${range}; this release runs the SDK ${sdk.version}: publish a ${id} built for it in the catalog first`,
      );
    }
    // The service's mark, when the archive declared one (ADR service-icons-declared-by-the-
    // plugin, amendment 2026-11-26): kept only as definePlugin accepts it, else left out.
    const icon =
      typeof entry.icon === 'string' &&
      entry.icon.length <= 8192 &&
      /^[Mm][0-9A-Za-z.,\s+-]*$/.test(entry.icon)
        ? entry.icon
        : undefined;
    const iconColor =
      icon !== undefined &&
      typeof entry.iconColor === 'string' &&
      /^#[0-9A-Fa-f]{6}$/.test(entry.iconColor)
        ? entry.iconColor
        : undefined;
    plugins[id] = {
      name: entry.name,
      version: parseVersion(String(entry.version)).raw,
      sha256: entry.sha256,
      ...(icon !== undefined ? { icon } : {}),
      ...(iconColor !== undefined ? { iconColor } : {}),
    };
  }
  return { $comment: comment, plugins };
}

/**
 * Refuses a catalog that lags the repository (the R1 incident, 2026-12-19: alpha.52 pinned
 * Brevo and Resend 1.0.0 while the repository held 1.1.0, and never listed GitHub
 * Organization): every plugin of `plugins/` the catalog publishes (`repository`, by id; the
 * compiled ones aside) must be in the index at the repository's version or a later one.
 * Throws naming each lagging plugin and what to publish first.
 * @param {{ plugins: Record<string, { version: string }> }} known what catalogVersionsFrom returned
 * @param {Record<string, string>} repository plugins/<id>/package.json versions, by id
 * @param {readonly string[]} compiled
 */
export function assertCatalogFollowsRepository(known, repository, compiled) {
  const lagging = [];
  for (const id of Object.keys(repository).sort()) {
    if (compiled.includes(id)) continue;
    const ours = repository[id];
    const theirs = known.plugins[id]?.version;
    if (theirs === undefined) {
      lagging.push(`${id}: the catalog does not publish it (the repository holds ${ours})`);
    } else if (semver.lt(theirs, ours, PRERELEASES)) {
      lagging.push(`${id}: the catalog's ${theirs} is older than the repository's ${ours}`);
    }
  }
  if (lagging.length > 0) {
    throw new ReleaseError(
      `the catalog lags the repository; publish these first (catalog/<id>.yaml on vaubaan/gateway-plugins), then run release:prepare again:\n  ${lagging.join('\n  ')}`,
    );
  }
}
