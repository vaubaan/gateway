/**
 * `migrate-labels`: moves one gateway's store to the labels model, by hand, as often as
 * needed (ADR each-label-carries-its-rights-a-mission-picks-labels; handbook
 * labels-migration). Built into `apps/gateway/migrate-labels.mjs` beside the standalone
 * server (`scripts/build-commands.mjs`).
 *
 *   node apps/gateway/migrate-labels.mjs [--dry-run] [--db <file>]
 *
 * Reads the store (`store.path` of the instance's configuration, or `--db`), computes the
 * rules, labels, rights and picks (`plan.ts`), checks that every line that passes today
 * still passes, and prints the report of what the move left open. Without `--dry-run`, and
 * only when the check holds, it first copies the store beside itself (`VACUUM INTO`
 * `pre-labels-<UTC timestamp>.sqlite`), then replaces the rows of the labels model in one
 * transaction. It never writes the old tables it reads.
 *
 * The window: from the first request a labels release serves until a run commits, the engine
 * reads an empty labels model and refuses every mission's call on an account. The release
 * day closes it: the same run (`runLabelsMigration`) inside the server's start, after the
 * schema migrations and before it serves (`VAUBAAN_MIGRATE_LABELS=run`,
 * `compose/labels-at-start.ts`). Run by hand right after a start instead, the window lasts the
 * exec into the container plus one transaction; safe while the gateway runs, the transaction
 * swaps the model whole.
 *
 * Exit codes (sysexits): 0 done, 1 the check failed (nothing written) or an unexpected
 * failure, 64 usage, 65 the store predates migration 0057 or has passed 0073, 66 no store, 77 run as root,
 * 78 not configured.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { parse as parseYaml } from 'yaml';

import { ConfigError, loadProcessConfig, type LoadedConfig } from '../config';
import { installedDirFor } from '../plugins/installed.ts';
import {
  backupTo,
  MEMORY_PATH,
  openDb,
  openReadonlyDb,
  schemaVersionOf,
  type StoreDb,
} from '../store/db.ts';
import { newId } from '../store/ids.ts';
import { planMigration, type Reversibility, type ReversibilityOf } from './plan.ts';
import { renderReport } from './report.ts';
import { LABELS_SCHEMA_VERSION, readSnapshot, summaryOf, writePlan } from './store-io.ts';

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 64;
export const EXIT_DATA = 65;

/**
 * The migration that requires a label's type (0073): the move writes labels without one, so it
 * runs only on a store before it, the path being the release before (R1), the move and its start,
 * then this one.
 */
export const TYPED_LABELS_VERSION = 73;

/**
 * The release that writes every label's type at its start (R1): every store starts once on it
 * before an image carrying migration 0073. Checked against the R1 tag before the release.
 */
export const RELEASE_BEFORE_TYPED_LABELS = 'v2.0.0-alpha.52';

/** Why the move refuses a store at or past migration 0073. */
export function tooNewSentence(version: number): string {
  return `this store is at migration ${version}, past migration ${TYPED_LABELS_VERSION}, which requires every label's type: the move runs only before it. Deploy ${RELEASE_BEFORE_TYPED_LABELS} first, run the move there and start it once, then upgrade.`;
}
export const EXIT_NO_INPUT = 66;
export const EXIT_NO_PERMISSION = 77;
export const EXIT_CONFIG = 78;

export const UNEXPECTED_FAILURE =
  'migrate-labels: unexpected failure (details withheld). Nothing was written unless the report said so; run again with --dry-run to read the state.\n';

export const USAGE = `Usage: node apps/gateway/migrate-labels.mjs [--dry-run] [--db <file>]

Moves this gateway's store to the labels model: ordered rules, labels with their
rights, the labels each mission picks. Optimistic: everything that works today
keeps working, and the report lists what was left open to tighten by hand.
Checks every line first; writes nothing when one would work less well.

  --dry-run    print the report, write nothing
  --db <file>  the store to read (default: store.path of the configuration)
  --help       this text

Without --dry-run it copies the store beside itself first (pre-labels-<time>.sqlite),
then replaces the rows of the labels model; run it again at will.

Handbook: docs/handbook/labels-migration.md
`;

export interface MigrateIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly uid: number | null;
}

export interface MigrateDeps {
  readonly loadConfig?: () => LoadedConfig;
  readonly now?: () => Date;
  /** Tests: the reversibility of each action, in place of the installed catalogs. */
  readonly reversibilityOf?: ReversibilityOf;
}

interface Args {
  readonly dryRun: boolean;
  readonly db: string | null;
}

function parseArgs(argv: readonly string[]): Args | string {
  let dryRun = false;
  let db: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--db') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return '--db needs a file';
      db = value;
      i += 1;
    } else return `unknown argument '${arg ?? ''}'`;
  }
  return { dryRun, db };
}

export async function runMigrateLabelsCli(
  argv: readonly string[],
  io: MigrateIo,
  deps: MigrateDeps = {},
): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    io.stdout(USAGE);
    return EXIT_OK;
  }
  const args = parseArgs(argv);
  if (typeof args === 'string') {
    io.stderr(`migrate-labels: ${args}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  if (io.uid === 0) {
    io.stderr(
      'migrate-labels: refusing to run as root (the copy would belong to root). Prefix the command with `vaubaan-entrypoint`, which drops to the image user.\n',
    );
    return EXIT_NO_PERMISSION;
  }
  let path = args.db;
  if (path === null) {
    try {
      path = (deps.loadConfig ?? loadProcessConfig)().config.store.path;
    } catch (err) {
      if (err instanceof ConfigError) {
        io.stderr(`migrate-labels: this instance is not configured:\n${err.message}\n`);
        return EXIT_CONFIG;
      }
      throw err;
    }
  }
  if (path === MEMORY_PATH || !existsSync(/* turbopackIgnore: true */ path)) {
    io.stderr(
      `migrate-labels: no store at '${path}': run this command inside the instance's container, or give --db.\n`,
    );
    return EXIT_NO_INPUT;
  }

  const run = runLabelsMigration(path, {
    dryRun: args.dryRun,
    now: (deps.now ?? (() => new Date()))(),
    reversibilityOf: deps.reversibilityOf,
  });
  if (run.kind === 'too-old') {
    io.stderr(
      `migrate-labels: this store is at migration ${run.version}; start the release that brings migration ${LABELS_SCHEMA_VERSION} once, then run this again.\n`,
    );
    return EXIT_DATA;
  }
  if (run.kind === 'too-new') {
    io.stderr(`migrate-labels: ${tooNewSentence(run.version)}\n`);
    return EXIT_DATA;
  }
  io.stdout(run.report);
  return run.kind === 'stopped' ? EXIT_FAILED : EXIT_OK;
}

/** What one run of the labels migration did: its report, printed by the CLI and the start. */
export type LabelsRun =
  | { readonly kind: 'too-old'; readonly version: number }
  /** The store has passed migration 0073: labels are typed, the move must have run before. */
  | { readonly kind: 'too-new'; readonly version: number }
  /** The check failed: the report lists why under STOPPED; nothing was written. */
  | { readonly kind: 'stopped'; readonly report: string }
  | { readonly kind: 'dry-run'; readonly report: string }
  | { readonly kind: 'written'; readonly report: string; readonly copy: string };

/**
 * The command's run on the store at `path`, shared by the CLI and the start
 * (`compose/labels-at-start.ts`): the same check, the same pre-labels copy beside the store,
 * the same report.
 */
export function runLabelsMigration(
  path: string,
  options: {
    readonly dryRun: boolean;
    readonly now: Date;
    readonly reversibilityOf?: ReversibilityOf | undefined;
    /** Tests: the planner (a stop cannot be made from data, the planner is built not to). */
    readonly plan?: typeof planMigration | undefined;
  },
): LabelsRun {
  const at = options.now.toISOString();
  const reversibilityOf = options.reversibilityOf ?? catalogReversibility(installedDirFor(path));
  const reader = openReadonlyDb(path);
  let plan;
  try {
    const version = schemaVersionOf(reader);
    if (version < LABELS_SCHEMA_VERSION) return { kind: 'too-old', version };
    if (version >= TYPED_LABELS_VERSION) return { kind: 'too-new', version };
    plan = (options.plan ?? planMigration)(readSnapshot(reader), reversibilityOf);
  } finally {
    reader.close();
  }

  if (options.dryRun || plan.problems.length > 0) {
    const report = renderReport(plan, { store: path, dryRun: true, at, copy: null });
    return plan.problems.length > 0 ? { kind: 'stopped', report } : { kind: 'dry-run', report };
  }

  // turbopackIgnore: computed paths the bundler would otherwise trace as the whole app (the
  // start imports this run: `compose/labels-at-start.ts`).
  const copy = join(
    /* turbopackIgnore: true */ dirname(path),
    `pre-labels-${at.replace(/[:.]/g, '-')}.sqlite`,
  );
  const db: StoreDb = openDb({ path });
  try {
    backupTo(db, copy);
    writePlan(db, plan, newId(), at);
  } finally {
    db.close();
  }
  const report =
    renderReport(plan, { store: path, dryRun: false, at, copy: basename(copy) }) +
    `Written: ${JSON.stringify(summaryOf(plan))}\n`;
  return { kind: 'written', report, copy };
}

/** Whether a run of the command already wrote the labels model of this store. */
export function labelsMigrationRecorded(db: StoreDb): boolean {
  return db.prepare('SELECT 1 FROM label_migration_runs LIMIT 1').get() !== undefined;
}

const REVERSIBILITIES = new Set<Reversibility>(['reversible', 'costly', 'irreversible']);

/**
 * The reversibility of each action, from the `risk-catalog.yaml` of every plugin installed
 * beside the store. Best effort: a catalog that does not read is skipped, and an action
 * of no catalog read is reported without it.
 */
export function catalogReversibility(dir: string | null): ReversibilityOf {
  const known = new Map<string, Reversibility>();
  const visit = (folder: string, depth: number) => {
    if (depth > 6) return;
    let names: string[];
    try {
      names = readdirSync(/* turbopackIgnore: true */ folder);
    } catch {
      // expected: a folder that does not read is skipped, best effort
      return;
    }
    for (const name of names) {
      const full = join(/* turbopackIgnore: true */ folder, name);
      try {
        if (name === 'node_modules') continue;
        if (statSync(/* turbopackIgnore: true */ full).isDirectory()) visit(full, depth + 1);
        else if (name === 'risk-catalog.yaml') readCatalog(full, known);
      } catch {
        // expected: a file that does not read is skipped, best effort
      }
    }
  };
  if (dir !== null && existsSync(/* turbopackIgnore: true */ dir)) visit(dir, 0);
  return (riskId) => known.get(riskId.replace(/\[[^\]]*\]/, '')) ?? null;
}

function readCatalog(file: string, known: Map<string, Reversibility>): void {
  const doc = parseYaml(readFileSync(/* turbopackIgnore: true */ file, 'utf8')) as {
    risks?: unknown;
  } | null;
  if (doc === null || !Array.isArray(doc.risks)) return;
  for (const risk of doc.risks as { id?: unknown; vector?: { reversibility?: unknown } }[]) {
    const value = risk.vector?.reversibility;
    if (typeof risk.id === 'string' && REVERSIBILITIES.has(value as Reversibility)) {
      known.set(risk.id, value as Reversibility);
    }
  }
}
