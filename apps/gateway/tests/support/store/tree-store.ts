/**
 * Test helper: a store at migration 0066, before the resource tree (ADR
 * a-plugin-declares-its-resource-tree-from-root), as the labels move left it: two accounts
 * (Supabase, GitHub), each with "*account", "*open" and "prod"; two missions, picks, an untick
 * of "open", a counter. For the 0067 migration test and the start steps' tests.
 */
import type { StoreDb } from '../../../src/server/store/db.ts';

export const AT = '2026-12-15T08:00:00.000Z';

export function populateBeforeTree(db: StoreDb): void {
  const run = (sql: string, ...params: (string | number | null)[]) =>
    db.prepare(sql).run(...params);
  run(
    "INSERT INTO users (id, subject, identity_key, email, status, created_at) VALUES ('ada', 's', 'k', 'ada@x', 'active', ?)",
    AT,
  );
  const account = `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status, created_at, updated_at)
     VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?)`;
  run(account, 'acc-sb', 'supabase', 'Supabase', AT, AT);
  run(account, 'acc-gh', 'github', 'GitHub', AT, AT);
  const resource = `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at)
     VALUES (?, ?, ?, ?, ?)`;
  run(resource, 'r-1', 'acc-sb', 'prj_a', 'a', AT);
  run(resource, 'r-2', 'acc-gh', 'acme/app:main', 'main', AT);
  const label =
    'INSERT INTO labels (id, account_id, name, builtin, created_at) VALUES (?, ?, ?, ?, ?)';
  for (const acc of ['acc-sb', 'acc-gh']) {
    run(label, `${acc}-account`, acc, '*account', 'account', AT);
    run(label, `${acc}-open`, acc, '*open', 'open', AT);
    run(label, `${acc}-prod`, acc, 'prod', null, AT);
  }
  run(
    "INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at) VALUES ('rule-1', 'acc-sb', 1, 'acc-sb-prod', 'and', 'auto', ?)",
    AT,
  );
  run(
    "INSERT INTO label_rule_conditions (rule_id, position, field, glob) VALUES ('rule-1', 1, 'name', 'prj_*')",
  );
  const right = `INSERT INTO label_rights (label_id, risk_id, gate, quota, period_seconds, rate_limit, rate_window_seconds)
     VALUES (?, ?, ?, ?, 86400, 10, 60)`;
  run(right, 'acc-sb-account', 'supabase.list-projects', 'auto', 100);
  run(right, 'acc-sb-prod', 'supabase.read-data', 'approval', 5);
  run(right, 'acc-gh-account', 'github.read-meta', 'auto', 50);
  const mission = `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, created_at, updated_at)
     VALUES (?, ?, 'ada', 'active', ?, ?, ?)`;
  run(mission, 'm-1', 'one', AT, AT, AT);
  run(mission, 'm-2', 'two', AT, AT, AT);
  const ma = 'INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)';
  run(ma, 'm-1', 'acc-sb');
  run(ma, 'm-1', 'acc-gh');
  run(ma, 'm-2', 'acc-sb');
  const pick = 'INSERT INTO mission_labels (mission_id, account_id, label_id) VALUES (?, ?, ?)';
  run(pick, 'm-1', 'acc-sb', 'acc-sb-account');
  run(pick, 'm-1', 'acc-sb', 'acc-sb-prod');
  run(pick, 'm-1', 'acc-gh', 'acc-gh-prod');
  run(pick, 'm-2', 'acc-sb', 'acc-sb-prod');
  run("INSERT INTO mission_open_left_out (mission_id, account_id) VALUES ('m-2', 'acc-sb')");
  run(
    "INSERT INTO mission_label_counters (mission_id, label_id, risk_id, period_start, consumed) VALUES ('m-1', 'acc-sb-account', 'supabase.list-projects', ?, 3)",
    AT,
  );
}
