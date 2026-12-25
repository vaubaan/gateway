/**
 * The migration dry run (`migration-dry-run.mjs` in the image; handbook migration-dry-run):
 * applies this image's pending schema migrations to a private copy of a gateway's store and
 * reports, migration by migration, what they moved, as counts only (`reports.ts`). The given
 * file is read once, to copy it; the copy is deleted. A migration that fails, or whose report
 * finds a reason to stop, marks the run STOPPED and the command exits non-zero.
 *
 * Only the SQL migrations run here, never the start steps of the gateway (they need the plugins
 * and the master key): what a start step does is reported by the start itself. Once they ran,
 * the plugins the start would load are read, offline, for the services the copy holds accounts
 * for (`plugins-at-start.ts`); a service the start would set aside stops the run too.
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ConfigError, loadProcessConfig, type LoadedConfig } from '../config';
import { systemClock } from '../store/clock';
import { backupTo, MEMORY_PATH, openDb, openReadonlyDb, type StoreDb } from '../store/db.ts';
import { MigrationError } from '../store/errors.ts';
import { listApplied, loadMigrations, runMigrations, type Migration } from '../store/migrate.ts';
import { installedDirFor } from '../plugins';
import { formatHealth, healthOf, healthStops, type CopyHealth } from './copy-health';
import {
  formatPluginsAtStart,
  pluginsAtStartStops,
  readPluginsAtStart,
  type PluginsAtStart,
  type PluginsAtStartReport,
} from './plugins-at-start';
import {
  countOn,
  MIGRATION_REPORTS,
  rowsOn,
  type MigrationReport,
  type ReportLine,
} from './reports';

export const EXIT_OK = 0;
/** A migration failed, or a report found a reason not to go on (EX_DATAERR). */
export const EXIT_STOPPED = 65;
export const EXIT_USAGE = 64;
export const EXIT_NO_INPUT = 66;
export const EXIT_NO_PERMISSION = 77;

export const UNEXPECTED_FAILURE =
  'migration-dry-run: unexpected failure (details withheld). The given store was only read; nothing was written to it.\n';

export const USAGE = `Usage: node apps/gateway/migration-dry-run.mjs [--db <file>]

Applies this image's pending schema migrations to a private copy of the store
and reports what each one moved: counts before and after, and STOPPED when a
migration fails or would widen an access or lose a working key. Numbers only:
no name, identifier or secret. The start steps of the gateway do not run.
Then, for each service with accounts, the plugin version the start would take
and whether it loads, read offline (installed versions from the plugins folder
beside the store, pins from plugins.dir): STOPPED when one would be set aside.

Exits 0 when every migration may go on, 65 when the run is STOPPED.

  --db <file>  the store to copy (default: store.path of the configuration);
               point it at a copy of the volume when you can
  --help       this text

Handbook: docs/handbook/migration-dry-run.md
`;

export interface DryRunIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly uid: number | null;
}

export interface DryRunDeps {
  readonly loadConfig?: () => LoadedConfig;
  readonly now?: () => Date;
  /** Tests: other migrations and reports than the image's. */
  readonly migrations?: readonly Migration[];
  readonly reports?: readonly MigrationReport[];
  /**
   * The plugins the start knows (`imagePluginsAtStart`), given the configuration the command
   * loaded once (`null` when none loads); absent, no plugins section.
   */
  readonly plugins?: (config: LoadedConfig | null) => PluginsAtStart;
}

function parseArgs(argv: readonly string[]): { db: string | null } | string {
  let db: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--db') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return '--db needs a file';
      db = value;
      i += 1;
    } else return `unknown argument '${arg ?? ''}'`;
  }
  return { db };
}

export async function runMigrationDryRunCli(
  argv: readonly string[],
  io: DryRunIo,
  deps: DryRunDeps = {},
): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    io.stdout(USAGE);
    return EXIT_OK;
  }
  const args = parseArgs(argv);
  if (typeof args === 'string') {
    io.stderr(`migration-dry-run: ${args}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  if (io.uid === 0) {
    io.stderr(
      'migration-dry-run: refusing to run as root (the copy would belong to root). Prefix the command with `vaubaan-entrypoint`, which drops to the image user.\n',
    );
    return EXIT_NO_PERMISSION;
  }
  // Loaded once and passed down: loading scrubs the secrets from the environment, so a second
  // load would fail on them (the plugins section then read no pins).
  let loaded: LoadedConfig | null = null;
  let notConfigured: ConfigError | null = null;
  // With --db, only the plugins section needs it.
  if (args.db === null || deps.plugins !== undefined) {
    try {
      loaded = (deps.loadConfig ?? loadProcessConfig)();
    } catch (err) {
      if (!(err instanceof ConfigError)) throw err;
      notConfigured = err;
    }
  }
  const path = args.db ?? loaded?.config.store.path ?? null;
  if (path === null) {
    io.stderr(
      `migration-dry-run: this instance is not configured; give --db:\n${notConfigured?.message ?? ''}\n`,
    );
    return EXIT_NO_INPUT;
  }
  if (path === MEMORY_PATH || !existsSync(/* turbopackIgnore: true */ path)) {
    io.stderr(`migration-dry-run: no store at '${path}': give --db <file>.\n`);
    return EXIT_NO_INPUT;
  }
  const now = (deps.now ?? (() => new Date()))();
  const scratch = mkdtempSync(join(tmpdir(), 'vaubaan-migration-dry-run-'));
  try {
    const copy = join(scratch, 'store.sqlite');
    const reader = openReadonlyDb(path);
    try {
      backupTo(reader, copy);
    } finally {
      reader.close();
    }
    const db = openDb({ path: copy });
    let outcome: DryRunOutcome;
    try {
      const migrations = deps.migrations ?? loadMigrations();
      outcome = dryRun(db, migrations, deps.reports ?? MIGRATION_REPORTS);
      // On the schema the migrations reached: the plugins read only accounts and installed
      // versions, which a migration that failed or was blocked leaves as they were; the
      // section then says the schema it was read at.
      if (deps.plugins !== undefined && readsPlugins(db)) {
        const read = await readPluginsAtStart(db, installedDirFor(path), deps.plugins(loaded));
        const plugins = atSchemaOf(db, migrations)
          ? read
          : {
              ...read,
              notes: [
                `read at schema ${outcome.to}, before the migration that stopped: accounts and installed versions as the copy holds them`,
                ...read.notes,
              ],
            };
        outcome = {
          ...outcome,
          plugins,
          stopped: [...outcome.stopped, ...pluginsAtStartStops(plugins)],
        };
      }
      // Last, on the copy as the migrations left it: nobody can open it once it is deleted.
      const health = healthOf(db, migrations);
      outcome = { ...outcome, health, stopped: [...outcome.stopped, ...healthStops(health)] };
    } finally {
      db.close();
    }
    io.stdout(
      `Migration dry run of ${path} (copied; the copy migrated, then deleted) at ${now.toISOString()}\nCounts, account and mission ids only: no name, no resource identifier, address or secret.\n\n${formatOutcome(outcome)}\n`,
    );
    return outcome.stopped.length > 0 ? EXIT_STOPPED : EXIT_OK;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export interface MigrationSection {
  readonly label: string;
  readonly before: readonly ReportLine[];
  readonly after: readonly ReportLine[];
  readonly stopped: readonly string[];
  /** What it takes away by design (`MigrationReport.losses`): never a reason to stop. */
  readonly losses?: readonly string[];
  /** How long the migration took on the copy, when it ran (not when its guard stopped it). */
  readonly ms?: number;
}

export interface DryRunOutcome {
  readonly from: number;
  readonly to: number;
  readonly sections: readonly MigrationSection[];
  /** The plugins the start would load, when read. */
  readonly plugins?: PluginsAtStartReport;
  /** The migrated copy's health, read before it is deleted (`copy-health.ts`). */
  readonly health?: CopyHealth;
  /** Every reason not to go on: a failed migration, a report's own, or a service set aside. */
  readonly stopped: readonly string[];
}

/** Whether `db` has the two tables the plugins at start read. */
function readsPlugins(db: StoreDb): boolean {
  const n = db
    .prepare<[], { readonly n: number }>(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('accounts', 'plugin_versions')",
    )
    .get();
  return n?.n === 2;
}

/** Whether every migration of the image is applied on `db`. */
function atSchemaOf(db: StoreDb, migrations: readonly Migration[]): boolean {
  const applied = new Set(listApplied(db).map((m) => m.version));
  return migrations.every((m) => applied.has(m.version));
}

const labelOf = (m: Pick<Migration, 'version' | 'name'>) =>
  `${String(m.version).padStart(4, '0')}_${m.name}`;

/**
 * Runs the pending migrations on `db` (the private copy) one at a time, each report counted
 * just before and just after its own migration: a report reads the schema its migration meets.
 */
export function dryRun(
  db: StoreDb,
  migrations: readonly Migration[],
  reports: readonly MigrationReport[],
): DryRunOutcome {
  const applied = new Set(listApplied(db).map((m) => m.version));
  const from = Math.max(0, ...applied);
  const pending = [...migrations]
    .filter((m) => !applied.has(m.version))
    .sort((a, b) => a.version - b.version);
  const count = countOn(db);
  const rows = rowsOn(db);
  const reportOf = new Map(reports.map((r) => [r.version, r]));
  const sections: MigrationSection[] = [];
  for (const m of pending) {
    const report = reportOf.get(m.version);
    try {
      const exec = (sql: string) => void db.exec(sql);
      report?.prepare?.(exec);
      let was: readonly ReportLine[];
      let blocked: readonly string[];
      try {
        was = report ? report.before(count, rows) : [];
        blocked = report?.blocked?.(rows) ?? [];
      } finally {
        report?.release?.(exec);
      }
      if (blocked.length > 0) {
        // Its own guard would stop it: the dry run stops here, naming why, the migration not run.
        return {
          from,
          to: Math.max(from, ...listApplied(db).map((done) => done.version)),
          sections: [...sections, { label: labelOf(m), before: was, after: [], stopped: blocked }],
          stopped: blocked.map((reason) => `${labelOf(m)}: ${reason}`),
        };
      }
      const started = performance.now();
      runMigrations(
        db,
        migrations.filter((other) => other.version <= m.version),
        systemClock,
      );
      const ms = Math.round(performance.now() - started);
      const is = report ? report.after(count) : [];
      sections.push({
        label: labelOf(m),
        before: was,
        after: is,
        stopped: report ? report.stopped(was, is) : [],
        losses: report?.losses?.(was, is) ?? [],
        ms,
      });
    } catch (err) {
      return {
        from,
        to: Math.max(from, ...listApplied(db).map((done) => done.version)),
        sections,
        stopped: [`${labelOf(m)} failed: ${failureText(err)}`],
      };
    }
  }
  return {
    from,
    to: Math.max(from, ...pending.map((m) => m.version)),
    sections,
    stopped: sections.flatMap((s) => s.stopped.map((reason) => `${s.label}: ${reason}`)),
  };
}

/**
 * What a failure may say: the runner's own sentences name migrations and tables, never a row;
 * SQLite's are reduced to their code (a constraint message could quote a value).
 */
function failureText(err: unknown): string {
  if (err instanceof MigrationError) return err.message;
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^SQLITE_[A-Z_]+$/.test(code)
    ? `${code} (details withheld)`
    : 'details withheld';
}

export function formatOutcome(outcome: DryRunOutcome): string {
  const out: string[] = [`Schema ${outcome.from} → ${outcome.to}`];
  if (outcome.sections.length === 0 && outcome.stopped.length === 0) {
    out.push('', 'No migration pending: the store is at this image’s schema.');
  }
  for (const section of outcome.sections) {
    out.push('', `## ${section.label}`);
    if (section.before.length === 0 && section.after.length === 0) {
      out.push('  applied (no report)');
    }
    for (const [when, lines] of [
      ['before', section.before],
      ['after', section.after],
    ] as const) {
      for (const l of lines) out.push(`  ${when.padEnd(6)} ${l.label}: ${l.value}`);
    }
    if (section.ms !== undefined) out.push(`  took   ${section.ms} ms on the copy`);
  }
  if (outcome.plugins !== undefined) out.push('', ...formatPluginsAtStart(outcome.plugins));
  if (outcome.health !== undefined) out.push('', ...formatHealth(outcome.health));
  out.push('');
  const losses = outcome.sections.flatMap((s) =>
    (s.losses ?? []).map((loss) => `${s.label}: ${loss}`),
  );
  if (losses.length > 0) {
    out.push(
      'Decided losses, taken away by design and not a reason to stop:',
      ...losses.map((l) => `  - ${l}`),
      '',
    );
  }
  if (outcome.stopped.length > 0) {
    out.push('Verdict: STOPPED', ...outcome.stopped.map((r) => `  - ${r}`));
  } else if (losses.length > 0) {
    out.push('Verdict: may go on, with the decided losses above.');
  } else out.push('Verdict: may go on.');
  return out.join('\n');
}
