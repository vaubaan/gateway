/**
 * What the lots towards the ideal model must know of a gateway's store, as counts only (ADR
 * the-ideal-model-is-the-reference-target; intent "Count what the next releases will move, on a
 * copy of my store"). Read-only: every query is a `SELECT COUNT`, run on a store opened
 * read-only. No value of a row leaves this file but a number: no name, identifier, address,
 * service or secret.
 *
 * A store at any release answers: a count whose table or column the store does not have (too
 * old, or already dropped) is `absent`, never an error.
 */
import { RETIRED_REFUSAL_CODES } from '../migration-dry-run/report-0079';
import type { StoreDb } from '../store/db';

/** A count, or `absent` when the store lacks a table or column it reads. */
export type Count = number | 'absent';

export interface CountLine {
  readonly label: string;
  readonly value: Count;
}

export interface CountSection {
  readonly title: string;
  readonly lines: readonly CountLine[];
}

type Need = readonly (string | readonly [table: string, column: string])[];

class Reader {
  private readonly tables = new Map<string, Set<string> | null>();

  constructor(private readonly db: StoreDb) {}

  private columnsOf(table: string): Set<string> | null {
    if (!this.tables.has(table)) {
      const exists = this.db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table);
      const columns = exists
        ? new Set(
            (this.db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map(
              (c) => c.name,
            ),
          )
        : null;
      this.tables.set(table, columns);
    }
    return this.tables.get(table) ?? null;
  }

  has(need: Need): boolean {
    return need.every((n) => {
      if (typeof n === 'string') return this.columnsOf(n) !== null;
      const [table, column] = n;
      return this.columnsOf(table)?.has(column) ?? false;
    });
  }

  /** `SELECT COUNT(*) …` when every table and column it reads exists. */
  count(need: Need, sql: string, ...params: (string | number)[]): Count {
    if (!this.has(need)) return 'absent';
    const row = this.db.prepare(sql).get(...params) as { n: number } | undefined;
    return row?.n ?? 0;
  }

  rows<T>(sql: string, ...params: (string | number)[]): T[] {
    return this.db.prepare(sql).all(...params) as T[];
  }
}

const line = (label: string, value: Count): CountLine => ({ label, value });

/** The highest schema migration the store recorded. */
function schemaLines(r: Reader): CountLine[] {
  return [
    line(
      'highest schema migration applied',
      r.count(
        ['schema_migrations'],
        'SELECT COALESCE(MAX(version), 0) AS n FROM schema_migrations',
      ),
    ),
    line(
      'labels move runs recorded',
      r.count(['label_migration_runs'], 'SELECT COUNT(*) AS n FROM label_migration_runs'),
    ),
  ];
}

/** Lot 1: the tables only the labels move reads, and the unused label counters. */
function oldTableLines(r: Reader): CountLine[] {
  const rowsOf = (table: string) =>
    line(`rows in ${table}`, r.count([table], `SELECT COUNT(*) AS n FROM ${table}`));
  return [
    rowsOf('mission_label_counters'),
    rowsOf('mission_holdings'),
    line(
      'mission_holdings rows with trust_levels_json set',
      r.count(
        [['mission_holdings', 'trust_levels_json']],
        'SELECT COUNT(*) AS n FROM mission_holdings WHERE trust_levels_json IS NOT NULL',
      ),
    ),
    rowsOf('mission_policy'),
    rowsOf('mission_resources'),
    rowsOf('mission_trust_marks'),
  ];
}

/** Lot 2 and D10: who holds the accounts, and the accounts no active person holds. */
function peopleLines(r: Reader): CountLine[] {
  const status = (s: string) =>
    line(
      `accounts ${s}`,
      r.count([['accounts', 'status']], 'SELECT COUNT(*) AS n FROM accounts WHERE status = ?', s),
    );
  const live = "a.status <> 'revoked'";
  const activeMember = `EXISTS (SELECT 1 FROM group_members gm JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = a.owner_group_id AND u.status = 'active')`;
  return [
    status('active'),
    status('expired'),
    status('revoked'),
    status('unowned'),
    line(
      'accounts not revoked, held by a user',
      r.count(
        [['accounts', 'owner_kind']],
        `SELECT COUNT(*) AS n FROM accounts a WHERE ${live} AND a.owner_kind = 'user'`,
      ),
    ),
    line(
      'accounts not revoked, held by a user no longer active',
      r.count(
        [['accounts', 'owner_user_id'], 'users'],
        `SELECT COUNT(*) AS n FROM accounts a JOIN users u ON u.id = a.owner_user_id
         WHERE ${live} AND u.status <> 'active'`,
      ),
    ),
    line(
      'accounts not revoked, held by a group',
      r.count(
        [['accounts', 'owner_kind']],
        `SELECT COUNT(*) AS n FROM accounts a WHERE ${live} AND a.owner_kind = 'group'`,
      ),
    ),
    line(
      'accounts not revoked, held by a group with no active member',
      r.count(
        [['accounts', 'owner_group_id'], 'group_members', 'users'],
        `SELECT COUNT(*) AS n FROM accounts a
         WHERE ${live} AND a.owner_kind = 'group' AND NOT ${activeMember}`,
      ),
    ),
    line(
      'active shares to a user',
      r.count(
        [['shares', 'target_kind']],
        "SELECT COUNT(*) AS n FROM shares WHERE status = 'active' AND target_kind = 'user'",
      ),
    ),
    line(
      'active shares to a group',
      r.count(
        [['shares', 'target_kind']],
        "SELECT COUNT(*) AS n FROM shares WHERE status = 'active' AND target_kind = 'group'",
      ),
    ),
    line('groups', r.count(['groups'], 'SELECT COUNT(*) AS n FROM groups')),
    line(
      'groups with no active member',
      r.count(
        ['groups', 'group_members', 'users'],
        `SELECT COUNT(*) AS n FROM groups g WHERE NOT EXISTS (SELECT 1 FROM group_members gm
           JOIN users u ON u.id = gm.user_id WHERE gm.group_id = g.id AND u.status = 'active')`,
      ),
    ),
    line(
      'account validators naming a user',
      r.count(
        [['account_validators', 'principal_kind']],
        "SELECT COUNT(*) AS n FROM account_validators WHERE principal_kind = 'user'",
      ),
    ),
    line(
      'account validators naming a group',
      r.count(
        [['account_validators', 'principal_kind']],
        "SELECT COUNT(*) AS n FROM account_validators WHERE principal_kind = 'group'",
      ),
    ),
    line(
      'administrators named by group',
      r.count(
        [['administrators', 'kind']],
        "SELECT COUNT(*) AS n FROM administrators WHERE kind = 'group'",
      ),
    ),
    line(
      'users active',
      r.count(['users'], "SELECT COUNT(*) AS n FROM users WHERE status = 'active'"),
    ),
    line(
      'users removed',
      r.count(['users'], "SELECT COUNT(*) AS n FROM users WHERE status = 'removed'"),
    ),
  ];
}

/** Lot 3: members, tokens and the holder a one-call approval names. */
function accessLines(r: Reader, now: string): CountLine[] {
  const activeToken = (kind: string) =>
    line(
      `active ${kind} tokens`,
      r.count(
        [['mission_tokens', 'kind']],
        "SELECT COUNT(*) AS n FROM mission_tokens WHERE status = 'active' AND kind = ?",
        kind,
      ),
    );
  const holder = (label: string, where: string) =>
    line(
      `one-call approvals, holder ${label}`,
      r.count([['approvals', 'holder']], `SELECT COUNT(*) AS n FROM approvals WHERE ${where}`),
    );
  return [
    line(
      'mission members not removed',
      r.count(
        ['mission_members'],
        'SELECT COUNT(*) AS n FROM mission_members WHERE removed_at IS NULL',
      ),
    ),
    activeToken('member'),
    activeToken('named'),
    line(
      'active member tokens of a user no longer active',
      r.count(
        [['mission_tokens', 'holder_user_id'], 'users'],
        `SELECT COUNT(*) AS n FROM mission_tokens t JOIN users u ON u.id = t.holder_user_id
         WHERE t.status = 'active' AND u.status <> 'active'`,
      ),
    ),
    line(
      'active tokens with an expiry',
      r.count(
        [['mission_tokens', 'expires_at']],
        "SELECT COUNT(*) AS n FROM mission_tokens WHERE status = 'active' AND expires_at IS NOT NULL",
      ),
    ),
    line(
      'active missions prepared by a mission',
      r.count(
        [['missions', 'issued_by_mission_id']],
        "SELECT COUNT(*) AS n FROM missions WHERE status = 'active' AND issued_by_mission_id IS NOT NULL",
      ),
    ),
    line(
      'one-call approvals not used and not expired',
      r.count(
        ['approvals'],
        'SELECT COUNT(*) AS n FROM approvals WHERE consumed_at IS NULL AND expires_at > ?',
        now,
      ),
    ),
    holder('none', 'holder IS NULL'),
    holder('member:<user>', "holder LIKE 'member:%'"),
    holder('named:<name>', "holder LIKE 'named:%'"),
    holder('of another form', "holder NOT LIKE 'member:%' AND holder NOT LIKE 'named:%'"),
  ];
}

/**
 * The active people who hold each account not revoked today: its owner, the members of its owner
 * group, and whoever an active share reaches, directly or through a group. What lot 2 writes into
 * the users of an account; the open questions of P761 are counted against it.
 */
const HOLDERS = `WITH holders (account_id, user_id) AS (
    SELECT a.id, a.owner_user_id FROM accounts a WHERE a.owner_kind = 'user'
    UNION SELECT a.id, gm.user_id FROM accounts a
      JOIN group_members gm ON gm.group_id = a.owner_group_id WHERE a.owner_kind = 'group'
    UNION SELECT s.account_id, s.target_user_id FROM shares s
      WHERE s.status = 'active' AND s.target_kind = 'user'
    UNION SELECT s.account_id, gm.user_id FROM shares s
      JOIN group_members gm ON gm.group_id = s.target_group_id
      WHERE s.status = 'active' AND s.target_kind = 'group'
  ),
  people (account_id, user_id) AS (
    SELECT h.account_id, h.user_id FROM holders h
    JOIN users u ON u.id = h.user_id AND u.status = 'active'
    JOIN accounts a ON a.id = h.account_id AND a.status <> 'revoked'
  ),
  named (account_id, user_id) AS (
    SELECT v.account_id, v.user_id FROM account_validators v
    JOIN accounts a ON a.id = v.account_id AND a.status <> 'revoked'
    WHERE v.principal_kind = 'user'
  ),
  named_held (account_id) AS (
    SELECT DISTINCT n.account_id FROM named n
    JOIN people p ON p.account_id = n.account_id AND p.user_id = n.user_id
  ),
  live_parts (mission_id, account_id) AS (
    SELECT ma.mission_id, ma.account_id FROM mission_accounts ma
    JOIN missions m ON m.id = ma.mission_id AND m.status = 'active'
    JOIN accounts a ON a.id = ma.account_id AND a.status <> 'revoked'
  ),
  lacking (mission_id, user_id) AS (
    SELECT lp.mission_id, u.id FROM live_parts lp, users u
    WHERE u.status = 'active' AND NOT EXISTS (
      SELECT 1 FROM people p WHERE p.account_id = lp.account_id AND p.user_id = u.id)
  )`;

const HOLDERS_NEED: Need = [
  ['accounts', 'owner_kind'],
  ['shares', 'target_kind'],
  'group_members',
  'users',
  ['account_validators', 'principal_kind'],
  'mission_accounts',
  'missions',
];

/**
 * P761, the questions the move leaves to the operator, read on a store from before it: who keeps
 * a lit bell (lot 4), the members of a mission who are not users of all its accounts, and the
 * missions an old version refused whole because of their creator ("orphaned", a state gone since
 * lot 3), which a token outliving its author serves again after the move.
 */
function p761Lines(r: Reader): CountLine[] {
  const withHolders = (label: string, sql: string, need: Need = HOLDERS_NEED) =>
    line(label, r.count(need, `${HOLDERS} ${sql}`));
  const memberNeed: Need = [...HOLDERS_NEED, 'mission_members', ['mission_tokens', 'kind']];
  const tokenNeed: Need = [...HOLDERS_NEED, ['mission_tokens', 'status']];
  const activeMember = `FROM mission_members mm
      JOIN missions m ON m.id = mm.mission_id AND m.status = 'active'
      JOIN users u ON u.id = mm.user_id AND u.status = 'active'
      WHERE mm.removed_at IS NULL AND m.creator_user_id <> mm.user_id`;
  const creatorInactive = `SELECT m.id FROM missions m
      LEFT JOIN users c ON c.id = m.creator_user_id
      WHERE m.status = 'active' AND COALESCE(c.status, '') <> 'active'`;
  const creatorLacking = `SELECT m.id FROM missions m
      JOIN users c ON c.id = m.creator_user_id AND c.status = 'active'
      WHERE m.status = 'active' AND EXISTS (
        SELECT 1 FROM lacking l WHERE l.mission_id = m.id AND l.user_id = m.creator_user_id)`;
  return [
    withHolders(
      'accounts with a named validator',
      'SELECT COUNT(DISTINCT account_id) AS n FROM named',
    ),
    withHolders(
      'accounts with a named validator still holding it (only they keep a lit bell)',
      'SELECT COUNT(*) AS n FROM named_held',
    ),
    withHolders(
      'accounts whose named validators all left (every user keeps a lit bell)',
      'SELECT COUNT(DISTINCT n.account_id) AS n FROM named n WHERE n.account_id NOT IN (SELECT account_id FROM named_held)',
    ),
    withHolders(
      'account users whose bell would be off',
      `SELECT COUNT(*) AS n FROM people p WHERE p.account_id IN (SELECT account_id FROM named_held)
         AND NOT EXISTS (SELECT 1 FROM named n WHERE n.account_id = p.account_id AND n.user_id = p.user_id)`,
    ),
    withHolders(
      'mission members, active, who would not reach their mission',
      `SELECT COUNT(*) AS n ${activeMember}
         AND EXISTS (SELECT 1 FROM lacking l WHERE l.mission_id = mm.mission_id AND l.user_id = mm.user_id)`,
      memberNeed,
    ),
    withHolders(
      'active member tokens of those members',
      `SELECT COUNT(*) AS n FROM mission_tokens t
       WHERE t.status = 'active' AND t.kind = 'member' AND EXISTS (SELECT 1 ${activeMember}
         AND mm.mission_id = t.mission_id AND mm.user_id = t.holder_user_id
         AND EXISTS (SELECT 1 FROM lacking l WHERE l.mission_id = mm.mission_id AND l.user_id = mm.user_id))`,
      memberNeed,
    ),
    withHolders(
      'active missions no active user would reach',
      `SELECT COUNT(*) AS n FROM missions m WHERE m.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM users u WHERE u.status = 'active'
           AND NOT EXISTS (SELECT 1 FROM lacking l WHERE l.mission_id = m.id AND l.user_id = u.id))`,
    ),
    withHolders(
      'active users who would newly reach a mission (pairs)',
      `SELECT COUNT(*) AS n FROM missions m JOIN users u ON u.status = 'active'
       WHERE m.status = 'active' AND u.id <> m.creator_user_id
         AND NOT EXISTS (SELECT 1 FROM lacking l WHERE l.mission_id = m.id AND l.user_id = u.id)
         AND NOT EXISTS (SELECT 1 FROM mission_members mm WHERE mm.mission_id = m.id
           AND mm.user_id = u.id AND mm.removed_at IS NULL)`,
      [...HOLDERS_NEED, 'mission_members'],
    ),
    withHolders(
      'active missions stopped by an old version, creator not active',
      `SELECT COUNT(*) AS n FROM (${creatorInactive})`,
    ),
    withHolders(
      'active tokens of those missions, creator not active',
      `SELECT COUNT(*) AS n FROM mission_tokens t
       WHERE t.status = 'active' AND t.mission_id IN (${creatorInactive})`,
      tokenNeed,
    ),
    withHolders(
      'active missions stopped by an old version, creator lacks one of its accounts',
      `SELECT COUNT(*) AS n FROM (${creatorLacking})`,
    ),
    withHolders(
      'active tokens of those missions, creator lacks an account',
      `SELECT COUNT(*) AS n FROM mission_tokens t
       WHERE t.status = 'active' AND t.mission_id IN (${creatorLacking})`,
      tokenNeed,
    ),
  ];
}

/**
 * What migration 0073 stops on, and what it creates: it requires every label's type and no
 * "open" row (both written by the start of the release before), then adds one Unsorted label
 * per account and resource type. A store past 0073 reads 0 on the first two lines.
 */
function migration0073Lines(r: Reader): CountLine[] {
  return [
    line(
      'migration 0073 would stop: labels without a type',
      r.count(
        [['labels', 'level']],
        `SELECT COUNT(*) AS n FROM labels
         WHERE level IS NULL AND (builtin IS NULL OR builtin <> 'open')`,
      ),
    ),
    line(
      'migration 0073 would stop: "open" labels',
      r.count(['labels'], "SELECT COUNT(*) AS n FROM labels WHERE builtin = 'open'"),
    ),
    line(
      'Unsorted labels, one per account and type',
      r.count(
        [
          ['labels', 'level'],
          ['account_resources', 'level'],
        ],
        `SELECT COUNT(*) AS n FROM (
           SELECT account_id, level FROM labels WHERE builtin IS NULL AND level IS NOT NULL
           UNION
           SELECT account_id, level FROM account_resources WHERE level IS NOT NULL
         ) WHERE level <> 'root'`,
      ),
    ),
  ];
}

function labelLines(r: Reader): CountLine[] {
  const builtin = (b: string, word: string) =>
    line(
      `built-in labels ${word}`,
      r.count(['labels'], 'SELECT COUNT(*) AS n FROM labels WHERE builtin = ?', b),
    );
  const hold = (state: string) =>
    line(
      `resources held out of their label, ${state}`,
      r.count(
        ['resource_holds'],
        'SELECT COUNT(*) AS n FROM resource_holds WHERE state = ?',
        state,
      ),
    );
  return [
    line(
      'owner labels',
      r.count(['labels'], 'SELECT COUNT(*) AS n FROM labels WHERE builtin IS NULL'),
    ),
    line(
      'owner labels without a type',
      r.count(
        [['labels', 'level']],
        'SELECT COUNT(*) AS n FROM labels WHERE builtin IS NULL AND level IS NULL',
      ),
    ),
    ...migration0073Lines(r),
    builtin('account', 'root (stored as account, before 0073)'),
    builtin('root', 'root'),
    builtin('open', 'open'),
    line('rules', r.count(['label_rules'], 'SELECT COUNT(*) AS n FROM label_rules')),
    line(
      'rules that place in no label',
      r.count(['label_rules'], 'SELECT COUNT(*) AS n FROM label_rules WHERE label_id IS NULL'),
    ),
    // The rules the next release's migration cannot point at an Unsorted label: their account
    // names no type, no owner's label and no resource with a level. It stops on them; 0 first.
    line(
      'rules in no label on an account with no resource and no label',
      r.count(
        ['label_rules', ['labels', 'level'], ['account_resources', 'level']],
        `SELECT COUNT(*) AS n FROM label_rules r
         WHERE r.label_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM labels l
                           WHERE l.account_id = r.account_id AND l.builtin IS NULL)
           AND NOT EXISTS (SELECT 1 FROM account_resources a
                           WHERE a.account_id = r.account_id AND a.level IS NOT NULL)`,
      ),
    ),
    line(
      'live resources without a type',
      r.count(
        [['account_resources', 'level']],
        'SELECT COUNT(*) AS n FROM account_resources WHERE stale_since IS NULL AND level IS NULL',
      ),
    ),
    hold('never'),
    hold('asked'),
    hold('refused'),
    // What migration 0078 converts into exact rules into Unsorted (report 0078 counts the same),
    // and the holds it stops on: their type has no Unsorted label. 0 before the release.
    line(
      'resources held out of their label (to exact rules into Unsorted by 0078)',
      r.count(['resource_holds'], 'SELECT COUNT(*) AS n FROM resource_holds'),
    ),
    line(
      'resources held out of their label with no Unsorted label of their type',
      r.count(
        ['resource_holds', ['labels', 'builtin'], ['account_resources', 'level']],
        `SELECT COUNT(*) AS n FROM resource_holds h
         JOIN account_resources r ON r.id = h.resource_id
         JOIN labels l ON l.id = h.label_id
         WHERE NOT EXISTS (SELECT 1 FROM labels u
                           WHERE u.account_id = h.account_id AND u.builtin = 'unsorted'
                             AND u.level = COALESCE(r.level, l.level))`,
      ),
    ),
  ];
}

/** Lot 6: missions that expire, and the requests of every kind. */
function requestLines(r: Reader, now: string): CountLine[] {
  const mission = (s: string) =>
    line(
      `missions ${s}`,
      r.count(['missions'], 'SELECT COUNT(*) AS n FROM missions WHERE status = ?', s),
    );
  const open = (kind: string) =>
    line(
      `open requests, ${kind}`,
      // `kind` is gone since 0077 (one request of five sorts): absent on a store past it.
      r.count(
        [['requests', 'kind']],
        "SELECT COUNT(*) AS n FROM requests WHERE state = 'open' AND kind = ?",
        kind,
      ),
    );
  return [
    mission('active'),
    mission('expired'),
    mission('revoked'),
    line(
      'active missions with an expiry',
      r.count(
        [['missions', 'expires_at']],
        "SELECT COUNT(*) AS n FROM missions WHERE status = 'active' AND expires_at IS NOT NULL",
      ),
    ),
    line(
      'active missions past their expiry',
      r.count(
        [['missions', 'expires_at']],
        "SELECT COUNT(*) AS n FROM missions WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?",
        now,
      ),
    ),
    open('claim'),
    open('approval'),
    open('permission'),
    // What migration 0077 converts, closes or deletes (report 0077 counts the same).
    ...(
      [
        ['claims (to reset-counter)', "kind = 'claim'"],
        ['approval requests (to approve-call)', "kind = 'approval'"],
        ['requests for a label (to add-label)', "kind = 'permission' AND label_id IS NOT NULL"],
        [
          'requests for an account (deleted)',
          "kind = 'permission' AND label_id IS NULL AND service IS NOT NULL",
        ],
        [
          'one-call permission requests (to grant-action, open ones closed)',
          "kind = 'permission' AND label_id IS NULL AND service IS NULL",
        ],
      ] as const
    ).flatMap(([label, where]) => [
      line(
        label,
        r.count(
          [
            ['requests', 'kind'],
            ['requests', 'service'],
          ],
          `SELECT COUNT(*) AS n FROM requests WHERE ${where}`,
        ),
      ),
      line(
        `open ${label}`,
        r.count(
          [
            ['requests', 'kind'],
            ['requests', 'service'],
          ],
          `SELECT COUNT(*) AS n FROM requests WHERE ${where} AND state = 'open'`,
        ),
      ),
    ]),
    line(
      'one-call yeses bound to a token name, unused (expired by 0077)',
      r.count(
        [['approvals', 'holder']],
        'SELECT COUNT(*) AS n FROM approvals WHERE holder IS NOT NULL AND consumed_at IS NULL AND expires_at > ?',
        now,
      ),
    ),
    line(
      'rows in permission_refusals',
      r.count(['permission_refusals'], 'SELECT COUNT(*) AS n FROM permission_refusals'),
    ),
    line('rows in approvals', r.count(['approvals'], 'SELECT COUNT(*) AS n FROM approvals')),
    // What migration 0079 rewrites and drops (report 0079 counts the same).
    line(
      'audited refusals under a retired code (to the five by 0079)',
      r.count(
        [['audit', 'refusal_code']],
        `SELECT COUNT(*) AS n FROM audit
         WHERE refusal_code IN (${RETIRED_REFUSAL_CODES.map((code) => `'${code}'`).join(', ')})`,
      ),
    ),
    line(
      'label rights carrying a rate (dropped by 0079)',
      r.count([['label_rights', 'rate_limit']], 'SELECT COUNT(*) AS n FROM label_rights'),
    ),
  ];
}

/** Lot 7: the second sort of label. */
function serviceLabelLines(r: Reader): CountLine[] {
  const kind = (k: string) =>
    line(
      `account_labels of kind ${k}`,
      r.count(['account_labels'], 'SELECT COUNT(*) AS n FROM account_labels WHERE kind = ?', k),
    );
  return [kind('service'), kind('user')];
}

export function countModel(db: StoreDb, input: { readonly now: Date }): CountSection[] {
  const r = new Reader(db);
  const now = input.now.toISOString();
  return [
    { title: 'Store', lines: schemaLines(r) },
    { title: 'Lot 1 — tables only the labels move reads', lines: oldTableLines(r) },
    { title: 'Lot 2 — who holds the accounts (D10)', lines: peopleLines(r) },
    { title: 'Lot 3 — members, tokens, one-call approvals', lines: accessLines(r, now) },
    { title: 'P761 — lit bells, members, missions stopped by their creator', lines: p761Lines(r) },
    { title: 'Lot 5 — labels, types, Unsorted', lines: labelLines(r) },
    { title: 'Lot 6 — missions that expire, requests (D3)', lines: requestLines(r, now) },
    { title: 'Lot 7 — service labels', lines: serviceLabelLines(r) },
  ];
}

export function formatCounts(sections: readonly CountSection[]): string {
  const width = Math.max(...sections.flatMap((s) => s.lines.map((l) => l.label.length)));
  return sections
    .map(
      (s) =>
        `${s.title}\n${s.lines.map((l) => `  ${l.label.padEnd(width)}  ${String(l.value)}`).join('\n')}`,
    )
    .join('\n\n');
}
