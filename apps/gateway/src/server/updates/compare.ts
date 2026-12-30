/**
 * What the versions feed says about this instance, compared locally (ADR
 * plugins-bundled-or-pinned-by-the-operator): nothing about the instance left it, so
 * everything Administration › Plugins shows is computed here. Pure.
 */
import {
  catalogMarkOf,
  catalogVersionsOf,
  type CatalogIndex,
  type CatalogIndexVersion,
  type CatalogMark,
  type VersionsFeed,
} from '@vaubaan/shared';
import { lt, satisfies, valid, validRange } from 'semver';

import type { PluginInventoryEntry } from '../plugins';
import {
  catalogVersionFor,
  type KnownVersion,
  type PluginAdvisory,
} from '../plugins/catalog-floor';

/** The gateway against the released one. */
export interface GatewayVersionCheck {
  readonly current: string;
  readonly latest: string;
  /** `latest` is a prerelease, as the feed says. */
  readonly latestIsPrerelease: boolean;
  /** `current` is older than `latest`; `false` when `current` is not a release (`dev`). */
  readonly behind: boolean;
  /** The plugin SDK `latest` runs, when the feed says it. */
  readonly latestSdk?: string;
}

/** A plugin whose loaded version is older than the newest catalog version this gateway runs. */
export interface PluginBehind {
  readonly id: string;
  readonly loaded: string;
  readonly released: string;
}

/** A catalog plugin this instance has no version of: offered for a one-click install. */
export interface PluginAvailable {
  readonly id: string;
  readonly released: string;
  /** The service's name, when the catalog's index gives it. */
  readonly name?: string;
}

/** What the catalog says of one plugin: its latest version, and from the index its name and digest. */
export interface CatalogPlugin {
  readonly version: string;
  readonly name?: string;
  /** The sha256 of that version's archive (the index's). */
  readonly sha256?: string;
  /** The service's mark, when the index gives one an instance draws (`catalogMarkOf`). */
  readonly mark?: CatalogMark;
  /** The published versions with their SDK ranges, when the index lists them (`catalogVersionsOf`). */
  readonly versions?: readonly CatalogIndexVersion[];
  /** The feed's advisories about the plugin (id, affected range): what they name is never installed. */
  readonly advised?: readonly PluginAdvisory[];
}

/** An advisory whose affected range holds the version this instance runs. */
export interface AdvisoryHit {
  readonly id: string;
  /** `gateway`, or the plugin's id. */
  readonly subject: 'gateway' | { readonly plugin: string };
  /** The version this instance runs. */
  readonly loaded: string;
  readonly affected: string;
  readonly fixed: string;
  readonly summary: string;
  readonly url: string;
  readonly date: string;
}

/** A pin older than the bundled version it replaces: the image carries newer. */
export interface OlderPin {
  readonly id: string;
  readonly pinned: string;
  readonly bundled: string;
  readonly path: string | null;
}

export interface UpdatesComparison {
  /** When the feed was generated, as it says. */
  readonly feedGeneratedAt: string;
  readonly gateway: GatewayVersionCheck;
  readonly pluginsBehind: readonly PluginBehind[];
  /** Every plugin id the catalog names: reserved to its signature at upload. */
  readonly catalogIds: readonly string[];
  /**
   * The catalog's plugins, by id: from its index when it was read (ADR
   * plugin-catalog-rebuilt-from-source, amendment 2026-11-19), else from the feed.
   */
  readonly catalog: Readonly<Record<string, CatalogPlugin>>;
  /** Where `catalog` was read. */
  readonly catalogSource: 'index' | 'feed';
  /** The feed's plugins the instance knows of no version, sorted by id. */
  readonly pluginsAvailable: readonly PluginAvailable[];
  readonly advisories: readonly AdvisoryHit[];
  readonly olderPins: readonly OlderPin[];
}

export interface CompareInput {
  readonly gatewayVersion: string;
  readonly inventory: readonly PluginInventoryEntry[];
  /** The plugin SDK this gateway runs: a catalog version built for another is never offered. */
  readonly sdkVersion: string;
  /** The catalog versions this release knows (`catalog-versions.json`): the floor of an offer. */
  readonly known: ReadonlyMap<string, KnownVersion>;
}

const PRERELEASES = { includePrerelease: true } as const;

/** `version` is older than `than`; a version semver cannot read is never older. */
export function isOlder(version: string, than: string): boolean {
  return valid(version) !== null && valid(than) !== null && lt(version, than);
}

function affects(range: string, version: string): boolean {
  return (
    validRange(range) !== null && valid(version) !== null && satisfies(version, range, PRERELEASES)
  );
}

/**
 * Compares the feed with the gateway version and every plugin the instance knows,
 * registered or not (a disabled plugin is still in the image). An advisory with a range
 * semver cannot read is ignored, never a hit. A plugin is behind, or available, at the
 * newest catalog version this gateway runs (`catalogVersionFor`): no offer names an archive
 * built for another SDK.
 */
export function compare(
  feed: VersionsFeed,
  input: CompareInput,
  index: CatalogIndex | null = null,
): UpdatesComparison {
  const { gatewayVersion, inventory } = input;
  const advised = new Map<string, PluginAdvisory[]>();
  for (const { subject, id: advisory, affected } of feed.advisories) {
    if (subject === 'gateway') continue;
    const id = subject.slice('plugin:'.length);
    advised.set(id, [...(advised.get(id) ?? []), { id: advisory, affected }]);
  }
  const advisedOf = (id: string): Pick<CatalogPlugin, 'advised'> => {
    const named = advised.get(id);
    return named === undefined ? {} : { advised: named };
  };
  const catalog: Record<string, CatalogPlugin> = index
    ? Object.fromEntries(
        Object.entries(index.plugins).map(([id, entry]) => {
          const { name, version, sha256 } = entry;
          const mark = catalogMarkOf(entry);
          const versions = catalogVersionsOf(entry);
          return [
            id,
            {
              version,
              name,
              sha256,
              ...(mark === null ? {} : { mark }),
              ...(versions === null ? {} : { versions }),
              ...advisedOf(id),
            },
          ];
        }),
      )
    : Object.fromEntries(
        Object.entries(feed.plugins).map(([id, { latest }]) => [
          id,
          { version: latest, ...advisedOf(id) },
        ]),
      );
  /** The newest catalog version this gateway runs, never below the known one; else `null`. */
  const offered = (id: string): string | null => {
    const plugin = catalog[id];
    if (plugin === undefined) return null;
    const choice = catalogVersionFor(plugin, input.known.get(id), input.sdkVersion, plugin.advised);
    return choice !== null && 'version' in choice ? choice.version : null;
  };
  const pluginsBehind: PluginBehind[] = [];
  const olderPins: OlderPin[] = [];
  for (const entry of inventory) {
    // The feed speaks of the catalog's plugins: an installed version Vaubaan did not sign
    // shares, at most, an id with one of them (a private `crm`, a catalog `crm`).
    if (entry.origin === 'installed' && entry.trust !== 'vaubaan') continue;
    const released = offered(entry.id);
    // A pin changes when the operator changes the directory (spec §7.11): a catalog version
    // installed beside it would never run, the pin winning; it is never behind.
    if (entry.origin !== 'pinned' && released !== null && isOlder(entry.version, released)) {
      pluginsBehind.push({ id: entry.id, loaded: entry.version, released });
    }
    if (
      entry.origin === 'pinned' &&
      entry.replaces !== null &&
      isOlder(entry.version, entry.replaces)
    ) {
      olderPins.push({
        id: entry.id,
        pinned: entry.version,
        bundled: entry.replaces,
        path: entry.path,
      });
    }
  }

  const advisories: AdvisoryHit[] = [];
  for (const advisory of feed.advisories) {
    const { subject, ...rest } = advisory;
    const hit = (loaded: string, about: AdvisoryHit['subject']): void => {
      if (affects(advisory.affected, loaded)) {
        advisories.push({ ...rest, subject: about, loaded });
      }
    };
    if (subject === 'gateway') {
      hit(gatewayVersion, 'gateway');
      continue;
    }
    const pluginId = subject.slice('plugin:'.length);
    for (const entry of inventory) {
      if (entry.id !== pluginId) continue;
      if (entry.origin === 'installed' && entry.trust !== 'vaubaan') continue;
      hit(entry.version, { plugin: entry.id });
    }
  }

  return {
    feedGeneratedAt: feed.generated_at,
    gateway: {
      current: gatewayVersion,
      latest: feed.gateway.latest,
      latestIsPrerelease: feed.gateway.prerelease,
      behind: isOlder(gatewayVersion, feed.gateway.latest),
      ...(feed.gateway.sdk !== undefined ? { latestSdk: feed.gateway.sdk } : {}),
    },
    pluginsBehind,
    catalogIds: Object.keys(catalog).sort(),
    catalog,
    catalogSource: index ? 'index' : 'feed',
    pluginsAvailable: Object.entries(catalog)
      .filter(([id]) => !inventory.some((entry) => entry.id === id))
      .flatMap(([id, { name }]) => {
        const released = offered(id);
        if (released === null) return [];
        return [name === undefined ? { id, released } : { id, released, name }];
      })
      .sort((a, b) => a.id.localeCompare(b.id)),
    advisories,
    olderPins,
  };
}
