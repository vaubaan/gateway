/**
 * A store just before migration 0083 (the one migration of rights of the release), seeded row by
 * row as a 5.x gateway left it, then migrated: for the tests of that migration.
 */
import { ManualClock } from '../../../src/server/store/clock.ts';
import { MEMORY_PATH, openDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';

const AT = '2026-12-01T08:00:00.000Z';
const RIGHTS_TO_SDK6 = 83;

export interface Right {
  readonly risk: string;
  readonly gate: 'auto' | 'approval';
  readonly quota: number;
  readonly period: number;
}

export class StoreBefore0083 {
  readonly db: StoreDb;
  private readonly shipped = loadMigrations();
  private readonly clock = new ManualClock();

  constructor() {
    this.db = openDb({ path: MEMORY_PATH });
    runMigrations(
      this.db,
      this.shipped.filter((m) => m.version < RIGHTS_TO_SDK6),
      this.clock,
    );
    this.run(
      `INSERT INTO users (id, identity_key, email, status, created_at, subject)
       VALUES ('u', 'u', 'u@example.test', 'active', ?, 'u')`,
      AT,
    );
  }

  run(sql: string, ...params: (string | number | null)[]): void {
    this.db.prepare(sql).run(...params);
  }

  all<T>(sql: string, ...params: (string | number | null)[]): T[] {
    return this.db.prepare(sql).all(...params) as T[];
  }

  /** Runs 0083 (and any migration after it). */
  migrate(): void {
    runMigrations(this.db, this.shipped, this.clock);
  }

  /** Runs every shipped migration up to `version` (a later migration of rights, say). */
  migrateThrough(version: number): void {
    runMigrations(
      this.db,
      this.shipped.filter((m) => m.version <= version),
      this.clock,
    );
  }

  account(id: string, service: string): this {
    this.run(
      `INSERT INTO accounts (id, service, display_name, status, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?)`,
      id,
      service,
      id,
      AT,
      AT,
    );
    return this;
  }

  /** A label; `builtin` 'root' is the account's root (level root), 'unsorted' an Unsorted. */
  label(
    id: string,
    account: string,
    name: string,
    level: string,
    builtin?: 'root' | 'unsorted',
  ): this {
    this.run(
      `INSERT INTO labels (id, account_id, name, builtin, level, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      account,
      name,
      builtin ?? null,
      level,
      AT,
    );
    return this;
  }

  root(id: string, account: string): this {
    return this.label(id, account, '*root', 'root', 'root');
  }

  right(
    label: string,
    risk: string,
    gate: 'auto' | 'approval' = 'auto',
    quota = 10,
    period = 86_400,
  ): this {
    this.run(
      `INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds) VALUES (?, ?, ?, ?, ?)`,
      label,
      risk,
      gate,
      quota,
      period,
    );
    return this;
  }

  mission(id: string, ...accounts: string[]): this {
    this.run(
      `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, created_at, updated_at)
       VALUES (?, ?, 'u', 'active', ?, ?, ?)`,
      id,
      id,
      AT,
      AT,
      AT,
    );
    for (const account of accounts) {
      this.run('INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)', id, account);
    }
    return this;
  }

  pick(mission: string, account: string, label: string): this {
    this.run(
      'INSERT INTO mission_labels (mission_id, account_id, label_id) VALUES (?, ?, ?)',
      mission,
      account,
      label,
    );
    return this;
  }

  resource(
    id: string,
    account: string,
    level: string | null,
    metadata?: Record<string, unknown>,
  ): this {
    this.run(
      `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at, level, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      account,
      id,
      id,
      AT,
      level,
      metadata === undefined ? null : JSON.stringify(metadata),
    );
    return this;
  }

  /** A 5.x account label: a correspondent label (`user`, a pattern) or a service label. */
  accountLabel(
    id: string,
    account: string,
    level: string,
    name: string,
    kind: 'user' | 'service',
    pattern?: string,
  ): this {
    this.run(
      `INSERT INTO account_labels (id, account_id, level, name, kind, read_from, pattern, pattern_on, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      account,
      level,
      name,
      kind,
      kind === 'service' ? 'discovery' : null,
      pattern ?? null,
      pattern === undefined ? null : 'identifier',
      AT,
    );
    return this;
  }

  identifier(label: string, identifier: string): this {
    this.run(
      'INSERT INTO account_label_identifiers (label_id, identifier) VALUES (?, ?)',
      label,
      identifier,
    );
    return this;
  }

  item(label: string, resource: string): this {
    this.run(
      'INSERT INTO account_label_items (label_id, resource_id) VALUES (?, ?)',
      label,
      resource,
    );
    return this;
  }

  // ── Reads after ─────────────────────────────────────────────────────────────────────

  rightsOf(label: string): Right[] {
    return this.all<Right>(
      `SELECT risk_id AS risk, gate, quota, period_seconds AS period FROM label_rights
       WHERE label_id = ? ORDER BY risk_id`,
      label,
    );
  }

  labelNamed(
    account: string,
    name: string,
  ): { id: string; level: string; builtin: string | null } | undefined {
    return this.all<{ id: string; level: string; builtin: string | null }>(
      'SELECT id, level, builtin FROM labels WHERE account_id = ? AND name = ?',
      account,
      name,
    )[0];
  }

  rootOf(account: string): string {
    const root = this.all<{ id: string }>(
      "SELECT id FROM labels WHERE account_id = ? AND builtin = 'root'",
      account,
    )[0];
    if (!root) throw new Error(`no root on ${account}`);
    return root.id;
  }

  rulesOf(label: string): { field: string; glob: string }[] {
    return this.all<{ field: string; glob: string }>(
      `SELECT c.field, c.glob FROM label_rules r JOIN label_rule_conditions c ON c.rule_id = r.id
       WHERE r.label_id = ? ORDER BY c.field, c.glob`,
      label,
    );
  }

  picksOf(mission: string, account: string): string[] {
    return this.all<{ label_id: string }>(
      'SELECT label_id FROM mission_labels WHERE mission_id = ? AND account_id = ? ORDER BY label_id',
      mission,
      account,
    ).map((r) => r.label_id);
  }

  /**
   * The rights a mission holds on an account by its picks, per action: the loosest a label it
   * picks gives (what the engine lets one call through on at best).
   */
  missionRights(mission: string, account: string): Map<string, Right> {
    const rows = this.all<Right>(
      `SELECT g.risk_id AS risk, g.gate, g.quota, g.period_seconds AS period
       FROM mission_labels ml JOIN label_rights g ON g.label_id = ml.label_id
       WHERE ml.mission_id = ? AND ml.account_id = ?`,
      mission,
      account,
    );
    const out = new Map<string, Right>();
    for (const r of rows) {
      const was = out.get(r.risk);
      if (!was || looser(r, was)) out.set(r.risk, r);
    }
    return out;
  }
}

/** `a` lets more through than `b`: no ask where `b` asks, or more calls per second. */
export function looser(a: Right, b: Right): boolean {
  if (a.gate !== b.gate) return a.gate === 'auto';
  return a.quota / a.period > b.quota / b.period;
}

/** Every action `after` holds, `before` held, no looser (nothing widens). */
export function narrowerOrSame(after: Map<string, Right>, before: Map<string, Right>): string[] {
  const widened: string[] = [];
  for (const [risk, right] of after) {
    const was = before.get(risk);
    if (!was || looser(right, was)) widened.push(risk);
  }
  return widened;
}
