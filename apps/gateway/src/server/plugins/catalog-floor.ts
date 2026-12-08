/**
 * The catalog version a gateway offers or installs for a plugin (ADR
 * plugin-catalog-rebuilt-from-source, amendment 2026-12-08): the newest version the catalog's
 * index lists whose SDK range this gateway's SDK runs (`sdkInRange`) and no advisory names,
 * never below the version this release knows (`catalog-versions.json`). The index is read
 * over the network and is not signed: it may name a newer version, which the catalog's
 * signature then vouches for, but never take an instance back to an older signed release
 * with a flaw this release already moved past. An index not read, or an entry that lists
 * no versions, gives the known version alone. An advisory that names the known version
 * says it is that flawed release: the floor yields, and the newest version no advisory
 * names is taken even below it. When advisories name every version listed and the known
 * one too (or this release knows none), the plugin is withdrawn: the ids of those advisories.
 */
import type { CatalogIndexVersion } from '@vaubaan/shared';
import { gt, rcompare, satisfies, valid, validRange } from 'semver';

import { sdkInRange } from './loader';

export interface KnownVersion {
  readonly version: string;
  readonly sha256: string;
}

/** What the index lists of a plugin: its published versions with their SDK ranges. */
export interface ListedVersions {
  readonly versions?: readonly CatalogIndexVersion[];
}

/** An advisory of the versions feed about a plugin: its id and the range of versions it names. */
export interface PluginAdvisory {
  readonly id: string;
  readonly affected: string;
}

/**
 * The version to install, and the sha256 its archive must have; or, when the index lists
 * versions and none runs on this SDK, the newest of them and its range; or, when advisories
 * name every listed version and the known one, the newest of them and the ids of those
 * advisories (in the feed's order, once each); `null` when neither the index nor this
 * release names one.
 */
export type CatalogVersionChoice =
  | { readonly version: string; readonly sha256: string }
  | { readonly none: { readonly newest: string; readonly sdk: string } }
  | { readonly withdrawn: { readonly newest: string; readonly advisories: readonly string[] } }
  | null;

const PRERELEASES = { includePrerelease: true } as const;

/** `version` lies in the advisory's `affected` range; an unreadable range names none. */
function names(advisory: PluginAdvisory, version: string): boolean {
  return (
    validRange(advisory.affected) !== null && satisfies(version, advisory.affected, PRERELEASES)
  );
}

/**
 * The version of a plugin this gateway takes from the catalog: see the module. `advisories`:
 * the versions feed's advisories about that plugin.
 */
export function catalogVersionFor(
  listed: ListedVersions | undefined,
  known: KnownVersion | undefined,
  sdkVersion: string,
  advisories: readonly PluginAdvisory[] = [],
): CatalogVersionChoice {
  const readable = (listed?.versions ?? [])
    .filter((v) => valid(v.version) !== null)
    .sort((a, b) => rcompare(a.version, b.version));
  const clean = readable.filter((v) => advisedBy(advisories, v.version).length === 0);
  const fit = clean.find((v) => sdkInRange(sdkVersion, v.sdk));
  // The floor stops a downgrade to a flawed release; an advisory naming the known version
  // says it is one, so the floor yields to the newest version no advisory names.
  const floor = known !== undefined && advisedBy(advisories, known.version).length === 0;
  if (floor) {
    return fit !== undefined && gt(fit.version, known.version)
      ? { version: fit.version, sha256: fit.sha256 }
      : { version: known.version, sha256: known.sha256 };
  }
  if (fit !== undefined) return { version: fit.version, sha256: fit.sha256 };
  const newest = clean[0];
  if (newest !== undefined) return { none: { newest: newest.version, sdk: newest.sdk } };
  const advised = [...readable.map((v) => v.version), ...(known ? [known.version] : [])].sort(
    rcompare,
  );
  const newestAdvised = advised[0];
  if (newestAdvised === undefined) return null;
  const withdrawing = advisories.filter((a) => advised.some((v) => names(a, v)));
  const ids = [...new Set(withdrawing.map((a) => a.id))];
  return { withdrawn: { newest: newestAdvised, advisories: ids } };
}

/** The ids of the advisories that name that version, in the feed's order, once each. */
export function advisedBy(advisories: readonly PluginAdvisory[], version: string): string[] {
  return [...new Set(advisories.filter((a) => names(a, version)).map((a) => a.id))];
}

/**
 * The SDK range the index lists for that very version, when this gateway's SDK cannot run
 * it; `null` when it runs, or when the index does not list that version.
 */
export function listedRangeRefused(
  listed: ListedVersions | undefined,
  version: string,
  sdkVersion: string,
): string | null {
  const entry = listed?.versions?.find((v) => v.version === version);
  return entry === undefined || sdkInRange(sdkVersion, entry.sdk) ? null : entry.sdk;
}
