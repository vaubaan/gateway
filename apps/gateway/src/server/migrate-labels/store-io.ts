/**
 * What `migrate-labels` reads of the store and what it writes there (handbook
 * labels-migration). Raw SQL on purpose: the command runs against a gateway's file, with
 * no master key and no plugin loaded, and reads only rows that hold no secret.
 *
 * The write replaces, in one transaction, every row of `labels`, `label_rules`,
 * `label_rule_conditions`, `label_rights` and `mission_labels`, and records the run in
 * `label_migration_runs`; ids are derived from the account and the label's name, so a
 * second run gives the same ids. It never touches the tables the engine reads today, the
 * validators an owner set, nor the counters.
 */
import { withImmediateTransaction, type StoreDb } from '../store/db.ts';
import type {
  OldAccount,
  OldHolding,
  OldLabel,
  OldLine,
  OldMission,
  OldResource,
  Plan,
  Snapshot,
} from './plan.ts';

/** The migration that brings the tables this command fills. */
export const LABELS_SCHEMA_VERSION = 57;

interface Row {
  readonly [column: string]: string | number | null;
}

const str = (row: Row, column: string): string => String(row[column]);
const strOrNull = (row: Row, column: string): string | null =>
  row[column] === null ? null : String(row[column]);

/** Discovery's facts about a resource; `null` when absent or not a JSON object. */
function metadataOf(json: string | null): Record<string, unknown> | null {
  if (json === null) return null;
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    // expected: a row that does not parse marks nothing (best effort, like the catalogs)
    return null;
  }
}

export function readSnapshot(db: StoreDb): Snapshot {
  const all = (sql: string): Row[] => db.prepare(sql).all() as Row[];
  const accounts: OldAccount[] = all(
    `SELECT id, service, display_name, created_at FROM accounts WHERE status <> 'revoked'`,
  ).map((r) => ({
    id: str(r, 'id'),
    service: str(r, 'service'),
    displayName: str(r, 'display_name'),
    createdAt: str(r, 'created_at'),
  }));
  const kept = new Set(accounts.map((a) => a.id));
  const itemsOf = new Map<string, string[]>();
  for (const r of all('SELECT label_id, resource_id FROM account_label_items')) {
    const id = str(r, 'label_id');
    itemsOf.set(id, [...(itemsOf.get(id) ?? []), str(r, 'resource_id')]);
  }
  const labels: OldLabel[] = all(
    `SELECT id, account_id, level, name, kind, read_from, pattern, pattern_on, created_at
       FROM account_labels`,
  )
    .filter((r) => kept.has(str(r, 'account_id')))
    .map((r) => ({
      id: str(r, 'id'),
      accountId: str(r, 'account_id'),
      level: str(r, 'level'),
      name: str(r, 'name'),
      kind: str(r, 'kind') as OldLabel['kind'],
      readFrom: strOrNull(r, 'read_from') as OldLabel['readFrom'],
      pattern: strOrNull(r, 'pattern'),
      patternOn: strOrNull(r, 'pattern_on') as OldLabel['patternOn'],
      itemIds: itemsOf.get(str(r, 'id')) ?? [],
      createdAt: str(r, 'created_at'),
    }));
  // The level column comes with migration 0063; a store between 0057 and it has none.
  const hasLevel = all('PRAGMA table_info(account_resources)').some((r) => r.name === 'level');
  const resources: OldResource[] = all(
    `SELECT id, account_id, ref, display_name, stale_since, metadata_json,
            ${hasLevel ? 'level' : 'NULL AS level'}
       FROM account_resources ORDER BY rowid`,
  )
    .filter((r) => kept.has(str(r, 'account_id')))
    .map((r) => ({
      id: str(r, 'id'),
      accountId: str(r, 'account_id'),
      ref: str(r, 'ref'),
      displayName: str(r, 'display_name'),
      staleSince: strOrNull(r, 'stale_since'),
      metadata: metadataOf(strOrNull(r, 'metadata_json')),
      level: strOrNull(r, 'level'),
    }));
  const missions: OldMission[] = all(
    'SELECT id, name, status, period_seconds FROM missions ORDER BY created_at, id',
  ).map((r) => ({
    id: str(r, 'id'),
    name: str(r, 'name'),
    status: str(r, 'status'),
    periodSeconds: r.period_seconds === null ? null : Number(r.period_seconds),
  }));
  const missionAccounts = all('SELECT mission_id, account_id FROM mission_accounts')
    .filter((r) => kept.has(str(r, 'account_id')))
    .map((r) => ({ missionId: str(r, 'mission_id'), accountId: str(r, 'account_id') }));
  const namedOf = new Map<string, string[]>();
  for (const r of all('SELECT holding_id, resource_id FROM mission_resources')) {
    const id = str(r, 'holding_id');
    namedOf.set(id, [...(namedOf.get(id) ?? []), str(r, 'resource_id')]);
  }
  const holdings: OldHolding[] = all(
    'SELECT id, mission_id, account_id, position, label_id, unlabelled FROM mission_holdings',
  )
    .filter((r) => kept.has(str(r, 'account_id')))
    .map((r) => ({
      id: str(r, 'id'),
      missionId: str(r, 'mission_id'),
      accountId: str(r, 'account_id'),
      position: Number(r.position),
      labelId: strOrNull(r, 'label_id'),
      unlabelled: Number(r.unlabelled) === 1,
      resourceIds: namedOf.get(str(r, 'id')) ?? [],
    }));
  const lines: OldLine[] = all(
    'SELECT holding_id, risk_id, gate, quota, rate_limit, rate_window_seconds FROM mission_policy',
  ).map((r) => ({
    holdingId: str(r, 'holding_id'),
    riskId: str(r, 'risk_id'),
    gate: str(r, 'gate') as OldLine['gate'],
    quota: Number(r.quota),
    rateLimit: Number(r.rate_limit),
    rateWindowSeconds: Number(r.rate_window_seconds),
  }));
  return { accounts, labels, resources, missions, missionAccounts, holdings, lines };
}

/** The counts a run leaves, recorded with it and printed. */
export interface RunSummary {
  readonly accounts: number;
  readonly labels: number;
  readonly rules: number;
  readonly rights: number;
  readonly picks: number;
  readonly missions: number;
  readonly open: number;
}

export function summaryOf(plan: Plan): RunSummary {
  return {
    accounts: plan.report.accounts.length,
    labels: plan.labels.length,
    rules: plan.rules.length,
    rights: plan.rights.length,
    picks: plan.picks.length,
    missions: plan.report.checked.missions,
    open:
      plan.report.accounts.reduce((n, a) => n + a.open.length, 0) +
      plan.report.missions.reduce((n, m) => n + m.widened.length, 0),
  };
}

export function writePlan(db: StoreDb, plan: Plan, runId: string, now: string): void {
  withImmediateTransaction(db, () => {
    for (const table of [
      'mission_labels',
      'label_rights',
      'label_rule_conditions',
      'label_rules',
      'labels',
    ]) {
      db.prepare(`DELETE FROM ${table}`).run();
    }
    const label = db.prepare(
      'INSERT INTO labels (id, account_id, name, builtin, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (const l of plan.labels) label.run(l.id, l.accountId, l.name, l.builtin, now);
    const rule = db.prepare(
      `INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const condition = db.prepare(
      `INSERT INTO label_rule_conditions (rule_id, position, field, glob, negated)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const r of plan.rules) {
      rule.run(r.id, r.accountId, r.position, r.labelId, r.operator, r.future, now);
      r.conditions.forEach((c, i) =>
        condition.run(r.id, i + 1, c.field, c.glob, c.negated ? 1 : 0),
      );
    }
    const right = db.prepare(
      `INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds, rate_limit,
         rate_window_seconds) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of plan.rights) {
      right.run(
        r.labelId,
        r.riskId,
        r.gate,
        r.quota,
        r.periodSeconds,
        r.rateLimit,
        r.rateWindowSeconds,
      );
    }
    const pick = db.prepare(
      'INSERT INTO mission_labels (mission_id, account_id, label_id) VALUES (?, ?, ?)',
    );
    for (const p of plan.picks) pick.run(p.missionId, p.accountId, p.labelId);
    db.prepare('INSERT INTO label_migration_runs (id, ran_at, summary_json) VALUES (?, ?, ?)').run(
      runId,
      now,
      JSON.stringify(summaryOf(plan)),
    );
  });
}
