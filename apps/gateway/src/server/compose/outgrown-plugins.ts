/**
 * The plugins a gateway update outgrew (intent install-a-plugin-on-my-gateway, "Keep my
 * services served when a gateway update outgrows an installed plugin"; handbook
 * plugin-loading). At a start, an installed version refused for its SDK range alone is
 * replaced by the catalog version this release knows, installed as a first connection
 * installs one and audited as the start. When the catalog cannot give it, and for a pin
 * refused for its range (never replaced), the start goes on without the plugin: its
 * accounts are not served, and every page and call through them says why in one sentence.
 */
import { STARTUP_ACTOR_ID } from '@vaubaan/gateway-core';

import type { Logger } from '../logging';
import type { OutgrownPin, OutgrownVersion } from '../plugins';
import type { ConnectionInstallCode, PluginInstallService } from '../plugins/install-service';

/** An installed plugin replaced at this start: what Administration › Plugins shows. */
export interface ReplacedPlugin {
  readonly id: string;
  readonly name: string;
  readonly from: string;
  readonly to: string;
}

/** What this start did about the plugins it outgrew. */
export interface OutgrownPluginsReport {
  readonly replaced: readonly ReplacedPlugin[];
  /** Service id → why its accounts are not served, one sentence. */
  readonly notServed: ReadonlyMap<string, string>;
}

/** Why the catalog could not give a newer version, in a few words. */
function catalogProblem(code: ConnectionInstallCode, message: string): string {
  switch (code) {
    case 'catalog-unreachable':
      return 'catalog unreachable';
    case 'not-in-catalog':
      return 'not in the catalog';
    case 'signature-invalid':
    case 'not-the-catalog-version':
    case 'unsigned-not-allowed':
    case 'reserved-id':
      return 'catalog signature refused';
    case 'sdk-out-of-range':
      return "the catalog's version is too old as well";
    default:
      return message;
  }
}

/** The sentence of an installed plugin the catalog could not replace. Pure. */
export function outgrownInstalledReason(
  name: string,
  version: string,
  code: ConnectionInstallCode,
  message: string,
): string {
  return `The ${name} plugin ${version} is not loaded: SDK too old, ${catalogProblem(code, message)}. An administrator installs a version for this gateway from Administration › Plugins.`;
}

/** The sentence of a pin refused for its SDK range. Pure. */
export function outgrownPinReason(name: string, version: string): string {
  return `The ${name} plugin is pinned at ${version}, which this gateway no longer loads: unpin or update.`;
}

/**
 * Replaces each outgrown installed plugin from the catalog, unless a pin of the same id
 * was refused too (a pin is never replaced); names the rest as not served.
 */
export async function replaceOutgrownPlugins(input: {
  readonly install: Pick<PluginInstallService, 'installForConnection'>;
  readonly installed: readonly OutgrownVersion[];
  readonly pinned: readonly OutgrownPin[];
  /** The service's name when the catalog this release knows gives one. */
  readonly nameOf: (id: string) => string;
  readonly logger: Logger;
}): Promise<OutgrownPluginsReport> {
  const replaced: ReplacedPlugin[] = [];
  const notServed = new Map<string, string>();
  for (const pin of input.pinned) {
    notServed.set(pin.id, outgrownPinReason(input.nameOf(pin.id), pin.version));
  }
  for (const version of input.installed) {
    if (notServed.has(version.id)) continue;
    const name = input.nameOf(version.id);
    const result = await input.install.installForConnection(version.id, {
      userId: STARTUP_ACTOR_ID,
    });
    if (result.ok && result.installed !== null) {
      replaced.push({ id: version.id, name, from: version.version, to: result.installed.version });
      input.logger.info(
        `plugin ${version.id} ${version.version} was built for ${version.sdkRange}: replaced by ${result.installed.version} from the catalog`,
        { plugin: version.id, from: version.version, to: result.installed.version },
      );
      continue;
    }
    if (result.ok) continue;
    const sentence = outgrownInstalledReason(name, version.version, result.code, result.message);
    notServed.set(version.id, sentence);
    input.logger.error(`plugin ${version.id} is not served: ${sentence}`, {
      plugin: version.id,
      code: result.code,
      problem: result.message,
    });
  }
  return { replaced, notServed };
}
