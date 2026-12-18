/**
 * `migrate-labels` and the pull requests missions open today (Lot 8; handbook
 * labels-migration, "Pull requests"). Since SDK 4.0 opening one from `feat/x` into `main` is
 * decided on the labels of both branches (GitHub's `alsoNamedBy: ['propose-to']`); before, on
 * the head's alone. A mission reaching a head with `github.create-pr` keeps opening pull
 * requests into the default branch (discovery's `default` mark) and the branches it reaches:
 * it picks the base's label, and that label allows the action, whichever was missing; the
 * report says so under LEFT OPEN, and that other bases now need their label.
 *
 * The calls are written by hand from the old reading; `decide` replays each on the written
 * tables as the gateway decides a pull request since SDK 4.0: on "account", the head's label
 * and the base's label (the first rule that matches places a branch; the mission must pick
 * that label; its rights must allow the action at least as freely).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  labelOfResource,
  resourceFields,
  type SortingRule,
} from '../../../src/lib/labels/sorting.ts';
import { EXIT_OK, runMigrateLabelsCli } from '../../../src/server/migrate-labels/cli.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { openDb, openReadonlyDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';

const AT = '2026-12-01T08:00:00.000Z';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const REPO = 'vaubaan/gateway';
const PR = 'github.create-pr';

type Value = string | number | null;
type Line = [risk: string, gate: 'auto' | 'approval', quota: number];

/** A repository before Lot 7: prod = main, release/*; dev = feat/*; docs = docs/*. */
function writeOldStore(path: string): void {
  const db = openDb({ path });
  try {
    // The schema the move runs on: it refuses a store past 0073.
    runMigrations(
      db,
      loadMigrations().filter((m) => m.version < 73),
      new ManualClock(),
    );
    const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
    run(
      `INSERT INTO users (id, identity_key, subject, email, status, created_at)
       VALUES ('ada', 'k-ada', 's-ada', 'ada@acme.com', 'active', ?)`,
      AT,
    );
    let minute = 0;
    const stamp = () => `2026-12-01T08:${String((minute += 1)).padStart(2, '0')}:00.000Z`;
    run(
      `INSERT INTO accounts (id, service, display_name, status, created_at, updated_at)
       VALUES ('gh', 'github', 'vaubaan-gateway', 'active', ?, ?)`,
      stamp(),
      AT,
    );
    run("INSERT INTO account_users (account_id, user_id, added_at) VALUES ('gh', 'ada', ?)", AT);
    // Discovery marks the default branch (GitHub's `DEFAULT_BRANCH_MARK`).
    for (const name of ['main', 'release/1', 'feat/x', 'feat/y', 'docs/a', 'wip/z']) {
      run(
        `INSERT INTO account_resources (id, account_id, ref, display_name, metadata_json,
           discovered_at)
         VALUES (?, 'gh', ?, ?, ?, ?)`,
        `b-${name}`,
        `${REPO}:${name}`,
        name,
        JSON.stringify({ repository: REPO, default: name === 'main' }),
        AT,
      );
    }
    for (const [id, name, pattern] of [
      ['l-prod', 'prod', 'main, release/*'],
      ['l-dev', 'dev', 'feat/*'],
      ['l-docs', 'docs', 'docs/*'],
    ] as const) {
      run(
        `INSERT INTO account_labels (id, account_id, level, name, kind, pattern, pattern_on,
           created_at)
         VALUES (?, 'gh', 'branch', ?, 'user', ?, 'name', ?)`,
        id,
        name,
        pattern,
        stamp(),
      );
    }
    let position = 0;
    const mission = (
      id: string,
      name: string,
      holdings: { label?: string; items?: string[]; lines: Line[] }[],
    ) => {
      run(
        `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, period_seconds,
           created_at, updated_at)
         VALUES (?, ?, 'ada', 'active', ?, 86400, ?, ?)`,
        id,
        name,
        AT,
        stamp(),
        AT,
      );
      run(`INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, 'gh')`, id);
      holdings.forEach((h, i) => {
        const holdingId = `${id}-h${i}`;
        run(
          `INSERT INTO mission_holdings (id, mission_id, account_id, position, label_id, unlabelled)
           VALUES (?, ?, 'gh', ?, ?, 0)`,
          holdingId,
          id,
          (position += 1),
          h.label ?? null,
        );
        for (const item of h.items ?? []) {
          run(
            `INSERT INTO mission_resources (mission_id, account_id, resource_id, holding_id)
             VALUES (?, 'gh', ?, ?)`,
            id,
            item,
            holdingId,
          );
        }
        for (const [risk, gate, quota] of h.lines) {
          run(
            `INSERT INTO mission_policy (mission_id, holding_id, risk_id, quota, rate_limit,
               rate_window_seconds, gate)
             VALUES (?, ?, ?, ?, 10, 60, ?)`,
            id,
            holdingId,
            risk,
            quota,
            gate,
          );
        }
      });
    };
    // Opens pull requests from its feature branches, holds docs/a to read: not main's label.
    mission('m-pr', 'Ship features', [
      {
        label: 'l-dev',
        lines: [
          ['github.code-read', 'auto', 100],
          [PR, 'auto', 50],
        ],
      },
      { items: ['b-docs/a'], lines: [['github.code-read', 'auto', 20]] },
    ]);
    // Reads feature branches, opens no pull request.
    mission('m-read', 'Read features', [
      { label: 'l-dev', lines: [['github.code-read', 'auto', 10]] },
    ]);
    // Already holds main's label with the right to open pull requests there.
    mission('m-both', 'Release', [
      { label: 'l-dev', lines: [[PR, 'approval', 5]] },
      {
        label: 'l-prod',
        lines: [
          ['github.code-read', 'auto', 10],
          [PR, 'approval', 5],
        ],
      },
    ]);
    // Production upkeep: merges, no pull request.
    mission('m-prod', 'Maintain production', [
      { label: 'l-prod', lines: [['github.merge-protected', 'auto', 3]] },
    ]);
  } finally {
    db.close();
  }
}

/** A pull request that opens today: mission, head, base, gate and quota of its line. */
type PullRequest = readonly [
  mission: string,
  head: string,
  base: string,
  gate: 'auto' | 'approval',
  quota: number,
];

/** Written by hand from the old reading (decided on the head's holding alone). */
const PULL_REQUESTS_TODAY: readonly PullRequest[] = [
  ['m-pr', 'feat/x', 'main', 'auto', 50],
  ['m-pr', 'feat/y', 'main', 'auto', 50],
  ['m-pr', 'feat/x', 'docs/a', 'auto', 50],
  ['m-pr', 'feat/x', 'feat/y', 'auto', 50],
  ['m-both', 'feat/x', 'main', 'approval', 5],
  ['m-both', 'release/1', 'main', 'approval', 5],
];

/** The label a branch lands in (`null`: "account", for a call naming no branch). */
function labelOf(db: StoreDb, branch: string | null): string | null {
  if (branch === null) {
    return (
      db.prepare(`SELECT id FROM labels WHERE account_id = 'gh' AND builtin = 'account'`).get() as {
        id: string;
      }
    ).id;
  }
  const rows = db
    .prepare(
      `SELECT r.id, r.label_id, r.operator, c.field, c.glob, c.negated
         FROM label_rules r JOIN label_rule_conditions c ON c.rule_id = r.id
        WHERE r.account_id = 'gh' ORDER BY r.position, c.position`,
    )
    .all() as {
    id: string;
    label_id: string | null;
    operator: 'and' | 'or';
    field: string;
    glob: string;
    negated: number;
  }[];
  const rules: (SortingRule & { id: string; conditions: SortingRule['conditions'][number][] })[] =
    [];
  for (const row of rows) {
    const condition = { field: row.field, glob: row.glob, negated: row.negated === 1 };
    const last = rules.at(-1);
    if (last?.id === row.id) last.conditions.push(condition);
    else
      rules.push({
        id: row.id,
        labelId: row.label_id,
        operator: row.operator,
        conditions: [condition],
      });
  }
  return labelOfResource(
    rules,
    resourceFields({ ref: `${REPO}:${branch}`, displayName: branch }, () => null),
  );
}

/** The gateway's reading since SDK 4.0: "account", the head's label and the base's label. */
function decide(db: StoreDb, [missionId, head, base, gate, quota]: PullRequest): string | null {
  for (const branch of [null, head, base]) {
    const where = branch ?? 'account';
    const labelId = labelOf(db, branch);
    if (labelId === null) return `${where} is in no label`;
    const picked = db
      .prepare('SELECT 1 FROM mission_labels WHERE mission_id = ? AND label_id = ?')
      .get(missionId, labelId);
    if (picked === undefined) return `${missionId} does not pick ${labelId} (${where})`;
    const right = db
      .prepare('SELECT gate, quota FROM label_rights WHERE label_id = ? AND risk_id = ?')
      .get(labelId, PR) as { gate: string; quota: number } | undefined;
    if (right === undefined) return `${labelId} does not allow ${PR} (${where})`;
    if (gate === 'auto' && right.gate !== 'auto') return `${labelId} asks first (${where})`;
    if (right.quota < quota) return `${labelId} allows ${right.quota}, not ${quota} (${where})`;
  }
  return null;
}

const picksOf = (db: StoreDb, missionId: string) =>
  (
    db
      .prepare(
        `SELECT l.name FROM mission_labels m JOIN labels l ON l.id = m.label_id
          WHERE m.mission_id = ? ORDER BY l.name`,
      )
      .all(missionId) as { name: string }[]
  ).map((r) => r.name);

/** The report's block of one mission, under LEFT OPEN or MISSIONS. */
function blockOf(report: string, heading: string): string {
  const start = report.indexOf(heading);
  if (start === -1) return '';
  const rest = report.slice(start + heading.length);
  const end = rest.search(/\n {2}\S/);
  return end === -1 ? rest : rest.slice(0, end);
}

describe('migrate-labels keeps the pull requests missions open today', () => {
  let dir: string;
  let path: string;
  let report: string;
  let code: number;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'labels-migration-pr-'));
    path = join(dir, 'gateway.sqlite');
    writeOldStore(path);
    const out: string[] = [];
    code = await runMigrateLabelsCli(
      ['--db', path],
      { stdout: (t) => out.push(t), stderr: (t) => out.push(t), uid: 1000 },
      { now: () => NOW },
    );
    report = out.join('');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('writes, and every pull request opened today still opens, decided on both branches', () => {
    expect(report).not.toContain('STOPPED');
    expect(code).toBe(EXIT_OK);
    const db = openReadonlyDb(path);
    try {
      const failures = PULL_REQUESTS_TODAY.map((pr) => decide(db, pr)).filter((f) => f !== null);
      expect(failures).toEqual([]);
    } finally {
      db.close();
    }
    expect(report).toMatch(/and \d+ pull request\(s\) from a branch reached/);
  });

  it('widens the mission that opened them: picks prod, docs allows the action, both said', () => {
    const db = openReadonlyDb(path);
    try {
      expect(picksOf(db, 'm-pr')).toEqual(['*root', 'dev', 'docs', 'prod']);
    } finally {
      db.close();
    }
    const open = blockOf(report, 'Mission "Ship features"');
    expect(open).toContain(
      'vaubaan-gateway: picks "prod" too, the label of main, so it keeps opening pull requests into main, which now need its label; it now reaches main, release/1 there',
    );
    expect(open).toContain(
      'vaubaan-gateway: "docs" now allows github.create-pr: automatic, 50 per day',
    );
    expect(open).toContain(
      'so it keeps opening pull requests into docs/a, which now need its label; every mission picking "docs" may open pull requests there',
    );
    // Picking prod gives it what prod carries: said by the rights line.
    expect(open).toMatch(/"prod": may now [^\n]*github\.merge-protected/);
    expect(blockOf(report, '\n  Ship features')).toContain(
      "now needs a label: vaubaan-gateway: opens pull requests into docs/a, feat/x, feat/y, main as today; into any other branch, only when it picks that branch's label",
    );
  });

  it('leaves a mission that opens no pull request as it was: no prod, no line', () => {
    const db = openReadonlyDb(path);
    try {
      expect(picksOf(db, 'm-read')).toEqual(['*root', 'dev']);
    } finally {
      db.close();
    }
    expect(blockOf(report, 'Mission "Read features"')).not.toContain('pull requests');
    expect(blockOf(report, '\n  Read features')).not.toContain('now needs a label');
  });

  it("leaves a mission already holding main's label with the action: no pick, no widening", () => {
    const db = openReadonlyDb(path);
    try {
      expect(picksOf(db, 'm-both')).toEqual(['*root', 'dev', 'prod']);
    } finally {
      db.close();
    }
    expect(blockOf(report, 'Mission "Release"')).not.toContain('pull requests');
  });

  it('says every right a mission had that a label it picks now grants more freely', () => {
    const release = blockOf(report, 'Mission "Release"');
    // On prod, raised by the widening for "Ship features"' pull requests into main.
    expect(release).toContain(
      'vaubaan-gateway, on "prod": github.create-pr now automatic (was ask first), now 50 per day (was 5)',
    );
    // On dev, raised by the ordinary merge: "Ship features" had it automatic, 50 a day.
    expect(release).toContain(
      'vaubaan-gateway, on "dev": github.create-pr now automatic (was ask first), now 50 per day (was 5)',
    );
    expect(blockOf(report, 'Mission "Read features"')).toContain(
      'vaubaan-gateway, on "dev": github.code-read now 100 per day (was 10)',
    );
    // A right no other mission raised gets no line.
    expect(blockOf(report, 'Mission "Ship features"')).not.toMatch(/on "dev": github\.code-read/);
  });
});
