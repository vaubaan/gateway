/**
 * The model check (`model-check.mjs` in the image; handbook model-check): counts, on a copy of
 * a gateway's store, what the lots towards the ideal model must move. It reads the given file
 * once, to copy it into a private temporary folder, opens the copy read-only, applies no
 * migration and writes nothing anywhere; the copy is deleted. The report goes to standard
 * output only and holds numbers only (`counts.ts`).
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ConfigError, loadProcessConfig, type LoadedConfig } from '../config';
import type { ServiceTree } from '../resource-tree/plan';
import { releaseTrees } from '../resource-tree/release-trees';
import { backupTo, MEMORY_PATH, openReadonlyDb } from '../store/db.ts';
import { countModel, formatCounts } from './counts';

export const EXIT_OK = 0;
export const EXIT_USAGE = 64;
export const EXIT_NO_INPUT = 66;
export const EXIT_NO_PERMISSION = 77;

export const UNEXPECTED_FAILURE =
  'model-check: unexpected failure (details withheld). The given store was only read; nothing was written to it.\n';

export const USAGE = `Usage: node apps/gateway/model-check.mjs [--db <file>]

Counts what the next releases towards the ideal model will move: old tables
still holding rows, accounts no active person holds, groups, labels without a
resource type, the holders one-call approvals name, missions that expire, open
requests and tokens by sort. Numbers only: no name, identifier or secret.

Reads a private copy of the store, read-only; applies no migration and writes
nothing. A table or column this store does not have reads "absent".

  --db <file>  the store to read (default: store.path of the configuration);
               point it at a copy of the volume when you can
  --help       this text

Handbook: docs/handbook/model-check.md
`;

export interface ModelCheckIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly uid: number | null;
}

export interface ModelCheckDeps {
  readonly loadConfig?: () => LoadedConfig;
  readonly now?: () => Date;
  /** Tests: the trees in place of this release's (`release-trees.json`). */
  readonly trees?: ReadonlyMap<string, ServiceTree>;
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

export function runModelCheckCli(
  argv: readonly string[],
  io: ModelCheckIo,
  deps: ModelCheckDeps = {},
): number {
  if (argv.includes('--help') || argv.includes('-h')) {
    io.stdout(USAGE);
    return EXIT_OK;
  }
  const args = parseArgs(argv);
  if (typeof args === 'string') {
    io.stderr(`model-check: ${args}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  if (io.uid === 0) {
    io.stderr(
      'model-check: refusing to run as root (the copy would belong to root). Prefix the command with `vaubaan-entrypoint`, which drops to the image user.\n',
    );
    return EXIT_NO_PERMISSION;
  }
  let path = args.db;
  if (path === null) {
    try {
      path = (deps.loadConfig ?? loadProcessConfig)().config.store.path;
    } catch (err) {
      if (err instanceof ConfigError) {
        io.stderr(`model-check: this instance is not configured; give --db:\n${err.message}\n`);
        return EXIT_NO_INPUT;
      }
      throw err;
    }
  }
  if (path === MEMORY_PATH || !existsSync(/* turbopackIgnore: true */ path)) {
    io.stderr(`model-check: no store at '${path}': give --db <file>.\n`);
    return EXIT_NO_INPUT;
  }
  const now = (deps.now ?? (() => new Date()))();
  const scratch = mkdtempSync(join(tmpdir(), 'vaubaan-model-check-'));
  try {
    const copy = join(scratch, 'store.sqlite');
    const reader = openReadonlyDb(path);
    try {
      backupTo(reader, copy);
    } finally {
      reader.close();
    }
    const db = openReadonlyDb(copy);
    let report: string;
    try {
      report = formatCounts(countModel(db, { now, trees: deps.trees ?? releaseTrees() }));
    } finally {
      db.close();
    }
    io.stdout(
      `Model check of ${path} (copied, read-only, never written) at ${now.toISOString()}\nCounts only: no name, identifier, address or secret.\n\n${report}\n`,
    );
    return EXIT_OK;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
