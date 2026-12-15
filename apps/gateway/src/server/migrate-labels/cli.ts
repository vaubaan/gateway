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
 * transaction. Safe while the gateway runs: until it does, the engine reads an empty labels
 * model and refuses every mission's call on an account; one transaction swaps it whole. It
 * never writes the old tables it reads.
 *
 * Exit codes (sysexits): 0 done, 1 the check failed (nothing written) or an unexpected
 * failure, 64 usage, 65 the store predates migration 0057, 66 no store, 77 run as root,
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
  if (path === MEMORY_PATH || !existsSync(path)) {
    io.stderr(
      `migrate-labels: no store at '${path}': run this command inside the instance's container, or give --db.\n`,
    );
    return EXIT_NO_INPUT;
  }

  const now = (deps.now ?? (() => new Date()))();
  const at = now.toISOString();
  const reversibilityOf = deps.reversibilityOf ?? catalogReversibility(installedDirFor(path));
  const reader = openReadonlyDb(path);
  let plan;
  try {
    const version = schemaVersionOf(reader);
    if (version < LABELS_SCHEMA_VERSION) {
      io.stderr(
        `migrate-labels: this store is at migration ${version}; start the release that brings migration ${LABELS_SCHEMA_VERSION} once, then run this again.\n`,
      );
      return EXIT_DATA;
    }
    plan = planMigration(readSnapshot(reader), reversibilityOf);
  } finally {
    reader.close();
  }

  if (args.dryRun || plan.problems.length > 0) {
    io.stdout(renderReport(plan, { store: path, dryRun: true, at, copy: null }));
    return plan.problems.length > 0 ? EXIT_FAILED : EXIT_OK;
  }

  const copy = join(dirname(path), `pre-labels-${at.replace(/[:.]/g, '-')}.sqlite`);
  const db: StoreDb = openDb({ path });
  try {
    backupTo(db, copy);
    writePlan(db, plan, newId(), at);
  } finally {
    db.close();
  }
  io.stdout(renderReport(plan, { store: path, dryRun: false, at, copy: basename(copy) }));
  io.stdout(`Written: ${JSON.stringify(summaryOf(plan))}\n`);
  return EXIT_OK;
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
      names = readdirSync(folder);
    } catch {
      // expected: a folder that does not read is skipped, best effort
      return;
    }
    for (const name of names) {
      const full = join(folder, name);
      try {
        if (name === 'node_modules') continue;
        if (statSync(full).isDirectory()) visit(full, depth + 1);
        else if (name === 'risk-catalog.yaml') readCatalog(full, known);
      } catch {
        // expected: a file that does not read is skipped, best effort
      }
    }
  };
  if (dir !== null && existsSync(dir)) visit(dir, 0);
  return (riskId) => known.get(riskId.replace(/\[[^\]]*\]/, '')) ?? null;
}

function readCatalog(file: string, known: Map<string, Reversibility>): void {
  const doc = parseYaml(readFileSync(file, 'utf8')) as { risks?: unknown } | null;
  if (doc === null || !Array.isArray(doc.risks)) return;
  for (const risk of doc.risks as { id?: unknown; vector?: { reversibility?: unknown } }[]) {
    const value = risk.vector?.reversibility;
    if (typeof risk.id === 'string' && REVERSIBILITIES.has(value as Reversibility)) {
      known.set(risk.id, value as Reversibility);
    }
  }
}
