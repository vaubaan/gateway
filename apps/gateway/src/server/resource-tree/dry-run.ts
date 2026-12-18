/**
 * The dry run of the resource tree's start steps (`resource-tree.mjs` in the image; handbook
 * labels-migration, "Dry run before the deploy"). It reads the store it is given once, to copy
 * it into a private temporary folder, and never opens it for writing. On the copy: the schema
 * migrations up to this release (0067), the labels move when the store never ran it, then the
 * plan of steps 3 and 4 with the trees of this release's plugins (`release-trees.json`). The
 * report goes to standard output and to `resource-tree-dry-run-<UTC time>.txt` beside the
 * given file; the copy is deleted.
 *
 * The real apply is the start's (`at-start.ts`): idempotent, its carry rules recorded.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { ConfigError, loadProcessConfig, type LoadedConfig } from '../config';
import { readSelfResources } from '../config/self-resources';
import {
  catalogReversibility,
  labelsMigrationRecorded,
  runLabelsMigration,
} from '../migrate-labels/cli';
import { installedDirFor } from '../plugins/installed.ts';
import { systemClock } from '../store/clock.ts';
import { backupTo, MEMORY_PATH, openDb, openReadonlyDb } from '../store/db.ts';
import { loadMigrations, runMigrations } from '../store/migrate.ts';
import { readTreeSnapshot } from '../store/repositories/resource-tree.ts';
import { planAndReport } from './at-start';
import type { ServiceTree } from './plan';
import { releaseTrees } from './release-trees';

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 64;
export const EXIT_NO_INPUT = 66;
export const EXIT_NO_PERMISSION = 77;

export const UNEXPECTED_FAILURE =
  'resource-tree: unexpected failure (details withheld). The given store was only read; nothing was written to it.\n';

export const USAGE = `Usage: node apps/gateway/resource-tree.mjs [--db <file>]

Dry run of the resource tree's start steps of this release: "open" folded into
root, rights carried to the level of their permission, the missions that now pick
root. Plans on a private copy of the store and prints the report; the store given
is only read, never written.

  --db <file>  the store to read (default: store.path of the configuration);
               point it at a copy of the volume when you can
  --help       this text

The report is also written beside the given file
(resource-tree-dry-run-<time>.txt). The start of this release writes the same
plan, once.

Handbook: docs/handbook/labels-migration.md
`;

export interface DryRunIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly uid: number | null;
}

export interface DryRunDeps {
  readonly loadConfig?: () => LoadedConfig;
  readonly now?: () => Date;
  /** Tests: the trees in place of this release's (`release-trees.json`). */
  readonly trees?: ReadonlyMap<string, ServiceTree>;
  /** Tests: the instance's environment (`VAUBAAN_SELF_RESOURCES`, `FLY_APP_NAME`). */
  readonly env?: Readonly<Record<string, string | undefined>>;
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

export async function runResourceTreeCli(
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
    io.stderr(`resource-tree: ${args}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  if (io.uid === 0) {
    io.stderr(
      'resource-tree: refusing to run as root (the report would belong to root). Prefix the command with `vaubaan-entrypoint`, which drops to the image user.\n',
    );
    return EXIT_NO_PERMISSION;
  }
  let path = args.db;
  if (path === null) {
    try {
      path = (deps.loadConfig ?? loadProcessConfig)().config.store.path;
    } catch (err) {
      if (err instanceof ConfigError) {
        io.stderr(`resource-tree: this instance is not configured; give --db:\n${err.message}\n`);
        return EXIT_NO_INPUT;
      }
      throw err;
    }
  }
  if (path === MEMORY_PATH || !existsSync(/* turbopackIgnore: true */ path)) {
    io.stderr(`resource-tree: no store at '${path}': give --db <file>.\n`);
    return EXIT_NO_INPUT;
  }
  const now = (deps.now ?? (() => new Date()))();
  const env = deps.env ?? process.env;
  const selfEntries = (env.VAUBAAN_SELF_RESOURCES ?? '')
    .split(',')
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
  const selfResources = readSelfResources(selfEntries, env, () => undefined);

  const scratch = mkdtempSync(join(tmpdir(), 'vaubaan-resource-tree-'));
  try {
    const copy = join(scratch, 'store.sqlite');
    const reader = openReadonlyDb(path);
    try {
      backupTo(reader, copy);
    } finally {
      reader.close();
    }
    const db = openDb({ path: copy });
    let report: string;
    try {
      runMigrations(db, loadMigrations(), systemClock);
      const recorded = labelsMigrationRecorded(db);
      db.close();
      if (!recorded) {
        const labels = runLabelsMigration(copy, {
          dryRun: false,
          now,
          reversibilityOf: catalogReversibility(installedDirFor(path)),
        });
        if (labels.kind !== 'written') {
          io.stdout(labels.kind === 'too-old' || labels.kind === 'too-new' ? '' : labels.report);
          io.stderr(
            'resource-tree: the labels move this store never ran stops on the copy: read its report above; nothing was written to the store.\n',
          );
          return EXIT_FAILED;
        }
      }
      const planned = openReadonlyDb(copy);
      try {
        report = planAndReport({
          snapshot: readTreeSnapshot(planned),
          trees: deps.trees ?? releaseTrees(),
          selfResources,
          now,
          dryRun: true,
        }).report;
      } finally {
        planned.close();
      }
    } finally {
      if (db.open) db.close();
    }
    const header = `Store read: ${path} (copied, never written)${recordedLine(path)}\n`;
    const text = `${header}${report}\n`;
    const file = join(
      /* turbopackIgnore: true */ dirname(path),
      `resource-tree-dry-run-${now.toISOString().replace(/[:.]/g, '-')}.txt`,
    );
    try {
      writeFileSync(/* turbopackIgnore: true */ file, text, { mode: 0o600 });
      io.stdout(`${text}\nReport written: ${file}\n`);
    } catch {
      // expected: a read-only folder beside the store; the report is printed all the same
      io.stdout(`${text}\nReport not written beside the store (folder not writable).\n`);
    }
    return EXIT_OK;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function recordedLine(path: string): string {
  const reader = openReadonlyDb(path);
  try {
    return labelsMigrationRecorded(reader)
      ? ''
      : '\nThe labels move never ran on it: planned on the copy first.';
  } catch {
    // expected: a store before migration 0057 has no labels-run table
    return '\nThe labels move never ran on it: planned on the copy first.';
  } finally {
    reader.close();
  }
}
