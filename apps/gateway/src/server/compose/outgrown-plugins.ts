/**
 * The plugins a gateway update outgrew (intent install-a-plugin-on-my-gateway, "Keep my
 * services served when a gateway update outgrows an installed plugin"; handbook
 * plugin-loading). At a start, an installed version this gateway outgrew — built for an
 * SDK range it no longer runs, or before labels (a catalog qualifier that is no service
 * label) — is replaced by the catalog version this release knows, installed as a first
 * connection installs one and audited as the start. When the catalog cannot give it, and
 * for a pin in that state (never replaced), the start goes on without the plugin: its
 * accounts are not served, and every page and call through them says why in one sentence.
 * The outgrown version's `failure`, on Administration › Plugins, then says what became of
 * it (replaced, or what an administrator does), in place of the loader's pin wording; its
 * log line is `info` when the catalog replaced it, `error` when nothing does.
 */
import { STARTUP_ACTOR_ID } from '@vaubaan/gateway-core';

import type { Logger } from '../logging';
import type { OutgrownCause, OutgrownPin, OutgrownVersion } from '../plugins';
import type { ConnectionInstallCode, PluginInstallService } from '../plugins/install-service';
import type { PluginVersionsRepo } from '../store/repositories/plugin-versions';

/** An installed plugin replaced at this start: what Administration › Plugins shows. */
export interface ReplacedPlugin {
  readonly id: string;
  readonly name: string;
  readonly from: string;
  readonly to: string;
  /** Why `from` no longer ran. */
  readonly outgrown: OutgrownCause;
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
    case 'did-not-load':
      return "the catalog's version does not load either";
    default:
      return message;
  }
}

/** What outgrew it, in a few words (the sentences, Administration › Plugins). */
export const OUTGROWN_BY: Record<OutgrownCause, string> = {
  'sdk-range': 'SDK too old',
  'before-labels': 'built before labels',
};

/** The sentence of an installed plugin the catalog could not replace. Pure. */
export function outgrownInstalledReason(
  name: string,
  version: string,
  outgrown: OutgrownCause,
  code: ConnectionInstallCode,
  message: string,
): string {
  return `The ${name} plugin ${version} is not loaded: ${OUTGROWN_BY[outgrown]}, ${catalogProblem(code, message)}. An administrator installs a version for this gateway from Administration › Plugins.`;
}

/** The sentence of a pin this gateway outgrew. Pure. */
export function outgrownPinReason(name: string, version: string, outgrown: OutgrownCause): string {
  return outgrown === 'before-labels'
    ? `The ${name} plugin is pinned at ${version}, built before labels: unpin or update.`
    : `The ${name} plugin is pinned at ${version}, which this gateway no longer loads: unpin or update.`;
}

/** What outgrew a version, as the start of a sentence. */
function builtFor(version: OutgrownVersion): string {
  return version.outgrown === 'before-labels'
    ? 'Built before labels'
    : `Built for an older plugin SDK (${version.sdkRange})`;
}

/** The `failure` of an installed version the catalog replaced at this start. Pure. */
export function replacedVersionFailure(version: OutgrownVersion, by: string): string {
  return `${builtFor(version)}: replaced by ${by} from the catalog at start.`;
}

/** The `failure` of an installed version the catalog could not replace. Pure. */
export function unreplacedVersionFailure(
  version: OutgrownVersion,
  code: ConnectionInstallCode,
  message: string,
): string {
  return `${builtFor(version)}, and the catalog could not replace it at start (${catalogProblem(code, message)}): an administrator installs a version built for this gateway, from the catalog or as an upload.`;
}

/** Why the start replaced a version, for the log. */
function outgrownBecause(version: OutgrownVersion): string {
  return version.outgrown === 'before-labels'
    ? 'was built before labels'
    : `was built for ${version.sdkRange}`;
}

/**
 * Replaces each outgrown installed plugin from the catalog, unless a pin of the same id
 * was outgrown too (a pin is never replaced); names the rest as not served.
 */
export async function replaceOutgrownPlugins(input: {
  readonly install: Pick<PluginInstallService, 'installForConnection'>;
  /** Where the outgrown version's `failure` is rewritten once its fate is known. */
  readonly versions: Pick<PluginVersionsRepo, 'recordStart'>;
  readonly installed: readonly OutgrownVersion[];
  readonly pinned: readonly OutgrownPin[];
  /** The service's name when the catalog this release knows gives one. */
  readonly nameOf: (id: string) => string;
  readonly logger: Logger;
}): Promise<OutgrownPluginsReport> {
  const replaced: ReplacedPlugin[] = [];
  const notServed = new Map<string, string>();
  for (const pin of input.pinned) {
    notServed.set(pin.id, outgrownPinReason(input.nameOf(pin.id), pin.version, pin.outgrown));
  }
  const leftOut = (version: OutgrownVersion): void =>
    input.logger.error(`plugin ${version.id} ${version.version} no longer loads; it is left out`, {
      digest: version.digest,
      failure: version.failure,
    });
  const failure = (version: OutgrownVersion, text: string): Promise<void> =>
    input.versions.recordStart(
      [{ digest: version.digest, outcome: 'failed', failure: text }],
      STARTUP_ACTOR_ID,
    );
  for (const version of input.installed) {
    if (notServed.has(version.id)) {
      leftOut(version);
      continue;
    }
    const name = input.nameOf(version.id);
    const result = await input.install.installForConnection(
      version.id,
      { userId: STARTUP_ACTOR_ID },
      { version: version.version, digest: version.digest },
    );
    if (result.ok && result.installed !== null) {
      await failure(version, replacedVersionFailure(version, result.installed.version));
      replaced.push({
        id: version.id,
        name,
        from: version.version,
        to: result.installed.version,
        outgrown: version.outgrown,
      });
      input.logger.info(
        `plugin ${version.id} ${version.version} ${outgrownBecause(version)}: replaced by ${result.installed.version} from the catalog`,
        {
          plugin: version.id,
          from: version.version,
          to: result.installed.version,
          digest: version.digest,
        },
      );
      continue;
    }
    if (result.ok) {
      leftOut(version);
      continue;
    }
    await failure(version, unreplacedVersionFailure(version, result.code, result.message));
    const sentence = outgrownInstalledReason(
      name,
      version.version,
      version.outgrown,
      result.code,
      result.message,
    );
    notServed.set(version.id, sentence);
    input.logger.error(`plugin ${version.id} is not served: ${sentence}`, {
      plugin: version.id,
      code: result.code,
      problem: result.message,
    });
  }
  return { replaced, notServed };
}
