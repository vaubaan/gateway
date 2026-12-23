/**
 * The health of the migrated copy, read just before the copy is deleted: the migration it
 * reached, `PRAGMA integrity_check` and `PRAGMA foreign_key_check`. Nobody can open the copy
 * afterwards, so the report says it. Table, index, row id and parent table only: a check line
 * never carries a row's value (a quoted literal, should SQLite ever print one, is withheld).
 */
import type { StoreDb } from '../store/db.ts';
import { listApplied, type Migration } from '../store/migrate.ts';

/** Lines kept of each check; the count says how many there were. */
export const HEALTH_LINES_KEPT = 10;

export interface CopyHealth {
  /** The last migration applied on the copy (`0083_rights_to_sdk6`), or null when none. */
  readonly reached: string | null;
  /** The last migration of this image, to read `reached` against. */
  readonly last: string | null;
  /** `PRAGMA integrity_check`: `['ok']` on a sound copy, else its first lines. */
  readonly integrity: readonly string[];
  /** How many lines `integrity_check` gave in all. */
  readonly integrityCount: number;
  /** `PRAGMA foreign_key_check`: one line per row whose parent is missing, first lines only. */
  readonly foreignKeys: readonly string[];
  /** How many rows `foreign_key_check` found in all. */
  readonly foreignKeyCount: number;
}

const labelOf = (m: Pick<Migration, 'version' | 'name'>) =>
  `${String(m.version).padStart(4, '0')}_${m.name}`;

/** A check line with any quoted literal withheld. */
const withheld = (line: string) => line.replace(/'[^']*'/g, "'…'");

export function healthOf(db: StoreDb, migrations: readonly Migration[]): CopyHealth {
  const applied = listApplied(db).sort((a, b) => a.version - b.version);
  const top = applied.at(-1);
  const named = top ? migrations.find((m) => m.version === top.version) : undefined;
  const reached = top ? labelOf(named ?? top) : null;
  const newest = [...migrations].sort((a, b) => a.version - b.version).at(-1);
  const integrityRows = db
    .prepare<[], { readonly integrity_check: string }>('PRAGMA integrity_check')
    .all();
  const fkRows = db
    .prepare<
      [],
      {
        readonly table: string;
        readonly rowid: number | null;
        readonly parent: string;
        readonly fkid: number;
      }
    >('PRAGMA foreign_key_check')
    .all();
  return {
    reached,
    last: newest ? labelOf(newest) : null,
    integrity: integrityRows.slice(0, HEALTH_LINES_KEPT).map((r) => withheld(r.integrity_check)),
    integrityCount: integrityRows.length,
    foreignKeys: fkRows
      .slice(0, HEALTH_LINES_KEPT)
      .map(
        (r) =>
          `${r.table} rowid ${r.rowid === null ? '(none)' : String(r.rowid)} → ${r.parent} (foreign key ${r.fkid})`,
      ),
    foreignKeyCount: fkRows.length,
  };
}

/** The reasons to stop that the copy's health gives, for the verdict. */
export function healthStops(health: CopyHealth): string[] {
  const stops: string[] = [];
  if (!(health.integrityCount === 1 && health.integrity[0] === 'ok')) {
    stops.push(`the migrated copy fails integrity_check (${health.integrityCount} lines)`);
  }
  if (health.foreignKeyCount > 0) {
    stops.push(
      `the migrated copy fails foreign_key_check (${health.foreignKeyCount} rows without their parent)`,
    );
  }
  return stops;
}

export function formatHealth(health: CopyHealth): string[] {
  const out = [
    '## The migrated copy, before it is deleted',
    `  reached           ${health.reached ?? '(no migration applied)'} (this image's last: ${health.last ?? '(none)'})`,
  ];
  if (health.integrityCount === 1 && health.integrity[0] === 'ok') {
    out.push('  integrity_check   ok');
  } else {
    out.push(`  integrity_check   ${health.integrityCount} lines, the first:`);
    for (const line of health.integrity) out.push(`    ${line}`);
  }
  if (health.foreignKeyCount === 0) {
    out.push('  foreign_key_check ok');
  } else {
    out.push(`  foreign_key_check ${health.foreignKeyCount} rows without their parent, the first:`);
    for (const line of health.foreignKeys) out.push(`    ${line}`);
  }
  return out;
}
