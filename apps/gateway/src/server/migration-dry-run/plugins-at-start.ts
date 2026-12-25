/**
 * The plugins at start of the migration dry run (handbook migration-dry-run; intent
 * decide-once-what-an-agent-may-risk-on-my-account, "See on a copy which plugins a release
 * would load"): for each service the migrated copy holds accounts for, the version this image's
 * start would take and whether it loads, read offline with the gateway's own loader. Nothing is
 * written, recorded or audited, no signature is checked, nothing is downloaded: a version the
 * start would download is named with the version this release pins, and reads "downloaded at
 * the start". A service the start would set aside stops the run.
 *
 * The order is the start's (`compose/root.ts`): a pin this gateway refuses sets its service
 * aside, never replaced; else an installed version that loads; else a pin that loads; else an
 * installed version this gateway outgrew, replaced by the version the release knows unless it
 * is that same version; else the compiled plugin; else the version the release knows, which
 * the start installs (`restoreNeededPlugins`).
 */
import { SDK_VERSION } from '@vaubaan/plugin-sdk';

import { ConfigError, type LoadedConfig } from '../config';
import { OUTGROWN_BY } from '../compose/outgrown-plugins';
import { SHIPPED_PLUGINS } from '../compose/shipped-plugins';
import { createLogger } from '../logging';
import { KNOWN_CATALOG_VERSIONS } from '../plugins/catalog';
import {
  loadInstalled,
  readPinnedPlugins,
  type InstalledVersion,
  type OutgrownCause,
  type OutgrownPin,
  type PinnedPlugin,
} from '../plugins';
import type { StoreDb } from '../store/db.ts';

/** What the image's start knows of plugins, beside the store. */
export interface PluginsAtStart {
  /** The plugin SDK this image runs. */
  readonly sdkVersion: string;
  /** The ids and versions of the plugins compiled into the image (`SHIPPED_PLUGINS`). */
  readonly compiled: ReadonlyMap<string, string>;
  /** The catalog versions this release pins (`catalog-versions.json`). */
  readonly known: ReadonlyMap<string, { readonly version: string }>;
  /** The operator's pins (`plugins.dir`); `null` when none is set. */
  readonly pinsDir: string | null;
  /** `plugins.safe_mode`: the start loads no installed version. */
  readonly safeMode: boolean;
  /** Whether a configuration was read: without one, the pins are not read. */
  readonly configured: boolean;
}

export type ServiceVerdict =
  | {
      readonly kind: 'loads';
      readonly from: 'installed' | 'pinned' | 'compiled';
      readonly version: string;
    }
  | { readonly kind: 'replaced'; readonly from: string; readonly to: string; readonly why: string }
  | { readonly kind: 'downloaded'; readonly version: string }
  | { readonly kind: 'set-aside'; readonly why: string };

export interface ServiceAtStart {
  readonly service: string;
  readonly accounts: number;
  readonly verdict: ServiceVerdict;
}

export interface PluginsAtStartReport {
  readonly sdkVersion: string;
  readonly services: readonly ServiceAtStart[];
  /** Notes on what was not read (no configuration, no data directory). */
  readonly notes: readonly string[];
  /** A pin refused for anything else than outgrowing: the start stops on it (exit 78). */
  readonly pinsStop: string | null;
}

const quiet = createLogger({ level: 'error', redact: (s) => s, write: () => undefined });

/**
 * The image's own: its SDK, its compiled plugins, its catalog pins and the configuration's pins.
 * `loaded` is the configuration the command already loaded, `null` when there is none: loading
 * it again here would find its secrets already scrubbed from the environment.
 */
export function imagePluginsAtStart(loaded: LoadedConfig | null): PluginsAtStart {
  const plugins = loaded?.config.plugins ?? null;
  return {
    sdkVersion: SDK_VERSION,
    compiled: new Map(SHIPPED_PLUGINS.map((p) => [p.id, p.version])),
    known: KNOWN_CATALOG_VERSIONS,
    pinsDir: plugins?.dir ?? null,
    safeMode: plugins?.safeMode ?? false,
    configured: plugins !== null,
  };
}

/** Accounts per service on the copy, revoked ones aside, as `countByService` counts them. */
function accountsByService(db: StoreDb): Map<string, number> {
  try {
    const rows = db
      .prepare<[], { readonly service: string; readonly n: number }>(
        `SELECT service, COUNT(*) AS n FROM accounts WHERE status <> 'revoked'
         GROUP BY service ORDER BY service`,
      )
      .all();
    return new Map(rows.map((r) => [r.service, r.n]));
  } catch {
    // expected: a store before the accounts table holds no account
    return new Map();
  }
}

/** The versions the store marks `trial` or `active`, as `forStart` reads them. */
function installedVersions(db: StoreDb): InstalledVersion[] {
  try {
    return db
      .prepare<
        [],
        {
          readonly digest: string;
          readonly plugin_id: string;
          readonly version: string;
          readonly state: 'trial' | 'active';
        }
      >(
        "SELECT digest, plugin_id, version, state FROM plugin_versions WHERE state IN ('trial', 'active') ORDER BY plugin_id",
      )
      .all()
      .map((r) => ({
        digest: r.digest,
        pluginId: r.plugin_id,
        version: r.version,
        state: r.state,
      }));
  } catch {
    // expected: a store before installed plugins holds none
    return [];
  }
}

function outgrownWords(outgrown: OutgrownCause, complaint: string | undefined): string {
  return outgrown === 'refused' && complaint !== undefined
    ? `${OUTGROWN_BY.refused} (${complaint})`
    : OUTGROWN_BY[outgrown];
}

/**
 * What this image's start would make of each service the copy holds accounts for. `installedDir`
 * is the data directory's `plugins` folder beside the given store (`installedDirFor`).
 */
export async function readPluginsAtStart(
  db: StoreDb,
  installedDir: string | null,
  input: PluginsAtStart,
): Promise<PluginsAtStartReport> {
  const notes: string[] = [];
  const accounts = accountsByService(db);

  const installedLoaded = new Map<string, PinnedPlugin>();
  const installedOutgrown = new Map<string, { version: string; why: string }>();
  const rows = installedVersions(db);
  if (input.safeMode) {
    notes.push('plugins.safe_mode: no installed version is loaded.');
  } else if (rows.length > 0 && installedDir === null) {
    notes.push('installed versions: not read, the store has no data directory.');
  } else if (installedDir !== null && rows.length > 0) {
    const loaded = await loadInstalled(installedDir, rows, {
      sdkVersion: input.sdkVersion,
      logger: quiet,
    });
    for (const p of loaded.plugins) installedLoaded.set(p.id, p);
    for (const o of loaded.outgrown) {
      installedOutgrown.set(o.id, {
        version: o.version,
        why: outgrownWords(o.outgrown, o.complaint),
      });
    }
  }

  const pinsLoaded = new Map<string, PinnedPlugin>();
  const pinsOutgrown = new Map<string, OutgrownPin>();
  let pinsStop: string | null = null;
  if (!input.configured) {
    notes.push('pins: not read, no configuration (plugins.dir).');
  } else if (input.pinsDir !== null) {
    try {
      const pins = await readPinnedPlugins(input.pinsDir, {
        sdkVersion: input.sdkVersion,
        outgrown: (pin) => pinsOutgrown.set(pin.id, pin),
      });
      for (const p of pins) pinsLoaded.set(p.id, p);
    } catch (err) {
      if (!(err instanceof ConfigError)) throw err;
      pinsStop = err.message;
    }
  }

  const services: ServiceAtStart[] = [];
  for (const [service, n] of accounts) {
    services.push({
      service,
      accounts: n,
      verdict: verdictOf(service, {
        pinOutgrown: pinsOutgrown.get(service),
        installed: installedLoaded.get(service),
        pinned: pinsLoaded.get(service),
        outgrown: installedOutgrown.get(service),
        compiled: input.compiled.get(service),
        known: input.known.get(service)?.version,
      }),
    });
  }
  return { sdkVersion: input.sdkVersion, services, notes, pinsStop };
}

function verdictOf(
  service: string,
  found: {
    readonly pinOutgrown: OutgrownPin | undefined;
    readonly installed: PinnedPlugin | undefined;
    readonly pinned: PinnedPlugin | undefined;
    readonly outgrown: { readonly version: string; readonly why: string } | undefined;
    readonly compiled: string | undefined;
    readonly known: string | undefined;
  },
): ServiceVerdict {
  const { pinOutgrown, installed, pinned, outgrown, compiled, known } = found;
  if (pinOutgrown !== undefined) {
    return {
      kind: 'set-aside',
      why: `pinned ${pinOutgrown.version}, ${outgrownWords(pinOutgrown.outgrown, pinOutgrown.complaint)}: unpin or update`,
    };
  }
  if (installed !== undefined)
    return { kind: 'loads', from: 'installed', version: installed.version };
  if (pinned !== undefined) return { kind: 'loads', from: 'pinned', version: pinned.version };
  if (outgrown !== undefined) {
    if (known === undefined) {
      return {
        kind: 'set-aside',
        why: `installed ${outgrown.version}, ${outgrown.why}, and this release knows no catalog version of ${service}`,
      };
    }
    if (known === outgrown.version) {
      return {
        kind: 'set-aside',
        why: `installed ${outgrown.version}, ${outgrown.why}, and the catalog version this release knows is that same ${known}`,
      };
    }
    return { kind: 'replaced', from: outgrown.version, to: known, why: outgrown.why };
  }
  if (compiled !== undefined) return { kind: 'loads', from: 'compiled', version: compiled };
  if (known !== undefined) return { kind: 'downloaded', version: known };
  return {
    kind: 'set-aside',
    why: 'no version installed, pinned or compiled, and this release knows no catalog version: the start stops',
  };
}

/**
 * A version the start downloads is known here by its number only (`catalog-versions.json`): its
 * SDK range is read at the start, which may still refuse it (`sdk-out-of-range`). The release's
 * own pins are proven to load by `release:check-pins`; a preview image's are not.
 */
const ASSUMED = ', assumed to load: its SDK range is read only at the start';

const accountsWord = (n: number) => `${n} ${n === 1 ? 'account' : 'accounts'}`;

function lineOf({ service, accounts, verdict }: ServiceAtStart): string {
  const head = `  ${service}, ${accountsWord(accounts)}: `;
  switch (verdict.kind) {
    case 'loads':
      return `${head}${verdict.from} ${verdict.version} loads`;
    case 'replaced':
      return `${head}installed ${verdict.from}, ${verdict.why}: replaced by ${verdict.to} from the catalog, downloaded at the start${ASSUMED}`;
    case 'downloaded':
      return `${head}${verdict.version} from the catalog, downloaded at the start${ASSUMED}`;
    case 'set-aside':
      return `${head}SET ASIDE: ${verdict.why}`;
  }
}

/** The section's lines, under its title. Pure. */
export function formatPluginsAtStart(report: PluginsAtStartReport): string[] {
  const out = [`## Plugins at start (plugin SDK ${report.sdkVersion})`];
  if (report.services.length === 0) out.push('  no service has an account');
  out.push(...report.services.map(lineOf));
  out.push(...report.notes.map((note) => `  ${note}`));
  return out;
}

/** The reasons not to go on: a service set aside, or a pin that stops the start. Pure. */
export function pluginsAtStartStops(report: PluginsAtStartReport): string[] {
  const stops = report.services.flatMap((s) =>
    s.verdict.kind === 'set-aside'
      ? [`plugins at start: ${s.service} would be set aside (${accountsWord(s.accounts)})`]
      : [],
  );
  if (report.pinsStop !== null)
    stops.push(`plugins at start: a pin stops the start: ${report.pinsStop}`);
  return stops;
}
