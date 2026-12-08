/**
 * The catalog version a gateway offers or installs for a plugin (ADR
 * plugin-catalog-rebuilt-from-source, amendment 2026-12-08): the newest version the catalog's
 * index lists whose SDK range this gateway's SDK runs (`sdkInRange`) and no advisory names,
 * never below the version this release knows (`catalog-versions.json`). The index is read
 * over the network and is not signed: it may name a newer version, which the catalog's
 * signature then vouches for, but never take an instance back to an older signed release
 * with a flaw this release already moved past. An index not read, or an entry that lists
 * no versions, gives the known version alone.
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

/**
 * The version to install, and the sha256 its archive must have; or, when the index lists
 * versions and none runs on this SDK, the newest of them and its range; `null` when neither
 * the index nor this release names one.
 */
export type CatalogVersionChoice =
  | { readonly version: string; readonly sha256: string }
  | { readonly none: { readonly newest: string; readonly sdk: string } }
  | null;

const PRERELEASES = { includePrerelease: true } as const;

/** `version` lies in one of the `affected` ranges (an advisory's); an unreadable range names none. */
function advised(version: string, affected: readonly string[]): boolean {
  return affected.some(
    (range) => validRange(range) !== null && satisfies(version, range, PRERELEASES),
  );
}

/**
 * The version of a plugin this gateway takes from the catalog: see the module. `advisories`:
 * the affected ranges of the versions feed's advisories about that plugin.
 */
export function catalogVersionFor(
  listed: ListedVersions | undefined,
  known: KnownVersion | undefined,
  sdkVersion: string,
  advisories: readonly string[] = [],
): CatalogVersionChoice {
  const clean = (listed?.versions ?? [])
    .filter((v) => valid(v.version) !== null && !advised(v.version, advisories))
    .sort((a, b) => rcompare(a.version, b.version));
  const fit = clean.find((v) => sdkInRange(sdkVersion, v.sdk));
  if (known !== undefined) {
    return fit !== undefined && gt(fit.version, known.version)
      ? { version: fit.version, sha256: fit.sha256 }
      : { version: known.version, sha256: known.sha256 };
  }
  if (fit !== undefined) return { version: fit.version, sha256: fit.sha256 };
  const newest = clean[0];
  return newest === undefined ? null : { none: { newest: newest.version, sdk: newest.sdk } };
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
