/**
 * Plugins: the bundled ones of the image, the pins of `plugins.dir`, `plugins.enabled`
 * (ADR plugins-bundled-or-pinned-by-the-operator; handbook plugin-loading).
 *
 * `loadPlugins` is what the composition root runs at boot: read the pins, compose the
 * set, build the registry (the single service list), log what was pinned or left out.
 * The inventory it returns is `GatewayRoot.plugins`, what Administration › Plugins shows.
 */
import {
  createRegistry,
  SDK_VERSION,
  type PluginRegistry,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';

import type { InstanceConfig } from '../config';
import type { Logger } from '../logging';
import { KNOWN_CATALOG_VERSIONS } from './catalog';
import { composePlugins, type PluginInventoryEntry } from './inventory';
import {
  readPinnedPlugins,
  type OutgrownPin,
  type PinnedPlugin,
  type PinReadOptions,
} from './loader';

export {
  bundledInventory,
  checkAccountsServed,
  composePlugins,
  unservedServices,
  type PluginInventoryEntry,
  type PluginOrigin,
  type PluginSet,
  type UnservedService,
} from './inventory';
export {
  BUNDLED_PLUGINS_DIR,
  connectFileUrl,
  readConnectFile,
  type ConnectFile,
  type ConnectFileSources,
} from './connect-files';
export {
  importEntryFile,
  PINNED_CATALOG_FILE,
  readPinManifest,
  pluginIdOfPackage,
  readPinnedPlugins,
  SDK_PACKAGE,
  sdkInRange,
  OutgrownRefusal,
  type OutgrownCause,
  type OutgrownPin,
  type PinManifest,
  type PinnedPlugin,
  type PinReadOptions,
  readPluginDirectory,
} from './loader';

/** Every plugin the instance knows, as `GatewayRoot.plugins` exposes it. */
export interface PluginInventory {
  /** `plugins.dir`; `null` when the configuration sets none. */
  readonly dir: string | null;
  /** Bundled and pinned, registered or not, in registration order. */
  readonly entries: readonly PluginInventoryEntry[];
}

export interface LoadedPlugins {
  readonly registry: PluginRegistry;
  readonly inventory: PluginInventory;
  /**
   * The pins this gateway's SDK outgrew: left out, never replaced, and neither the image's
   * nor an installed version of the same id stands in; the start shows their accounts as
   * not served.
   */
  readonly outgrownPins: readonly OutgrownPin[];
}

export interface LoadPluginsOptions {
  /** The plugins the image bundles (`SHIPPED_PLUGINS`). */
  readonly bundled: readonly ServicePlugin[];
  /** Tests: another SDK version than this build's. */
  readonly sdkVersion?: string;
  /** Tests: a fake `import()`. */
  readonly importEntry?: PinReadOptions['importEntry'];
  /** The installed versions this start loads (`loadInstalled`); none by default. */
  readonly installed?: readonly PinnedPlugin[];
  /** The catalog ids `plugins.enabled` may name before they are installed; default: those this release knows. */
  readonly installable?: ReadonlySet<string>;
}

/**
 * Reads the pins, composes the set and builds the registry. Throws a `ConfigError`
 * (exit 78) for every refusal of the ADR's "fail closed at boot" that does not need the
 * store; the accounts check runs once the store is open (`checkAccountsServed`).
 */
export async function loadPlugins(
  config: Pick<InstanceConfig, 'plugins'>,
  logger: Logger,
  options: LoadPluginsOptions,
): Promise<LoadedPlugins> {
  const { dir, enabled } = config.plugins;
  const outgrownPins: OutgrownPin[] = [];
  const pinned =
    dir === null
      ? []
      : await readPinnedPlugins(dir, {
          sdkVersion: options.sdkVersion ?? SDK_VERSION,
          importEntry: options.importEntry,
          outgrown: (pin) => outgrownPins.push(pin),
        });
  for (const pin of outgrownPins) {
    logger.error(
      `plugin ${pin.id} is pinned at ${pin.version}, built for ${pin.sdkRange}, which this gateway no longer loads: its accounts are not served`,
      { plugin: pin.id, version: pin.version, path: pin.path },
    );
  }
  // A refused pin is never replaced: neither the image's version nor an installed one serves.
  const left = new Set(outgrownPins.map((pin) => pin.id));
  const set = composePlugins({
    bundled: options.bundled.filter((plugin) => !left.has(plugin.id)),
    pinned,
    installed: (options.installed ?? []).filter((version) => !left.has(version.id)),
    enabled: enabled === null ? null : enabled.filter((id) => !left.has(id)),
    installable: options.installable ?? new Set(KNOWN_CATALOG_VERSIONS.keys()),
  });
  const registry = createRegistry(set.plugins);
  logInventory(logger, set.inventory);
  return { registry, inventory: { dir, entries: set.inventory }, outgrownPins };
}

/** One line per pin and one for the plugins left out: a pin is never silent (ADR). */
function logInventory(logger: Logger, inventory: readonly PluginInventoryEntry[]): void {
  for (const entry of inventory) {
    if (entry.origin === 'installed') {
      const replaces = entry.replaces === null ? '' : ` (replaces the image's ${entry.replaces})`;
      logger.info(`plugin ${entry.id} ${entry.version} installed from ${entry.path}${replaces}`, {
        plugin: entry.id,
      });
      continue;
    }
    if (entry.origin !== 'pinned') continue;
    const replaces = entry.replaces === null ? '' : ` (replaces bundled ${entry.replaces})`;
    logger.info(`plugin ${entry.id} ${entry.version} pinned from ${entry.path}${replaces}`, {
      plugin: entry.id,
      version: entry.version,
      path: entry.path,
      replaces: entry.replaces,
      enabled: entry.enabled,
    });
  }
  const disabled = inventory.filter((entry) => !entry.enabled).map((entry) => entry.id);
  if (disabled.length > 0) {
    logger.info(`plugins not enabled by plugins.enabled: ${disabled.join(', ')}`, {
      disabled,
    });
  }
}
export {
  examplesProblem,
  INSTALLED_DIR_NAME,
  installedDirFor,
  installedFolderProblem,
  InstallRefusal,
  loadInstalled,
  storeArchive,
  type InstalledLoad,
  type InstalledOutcome,
  type InstalledVersion,
  type InstallRefusalCode,
  type OutgrownVersion,
  type StoredArchive,
} from './installed';
