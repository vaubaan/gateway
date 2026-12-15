/**
 * `migrate-labels` on a local copy shaped like the dogfood (handbook labels-migration;
 * intent decide-once-what-an-agent-may-risk-on-my-account, "Read what the move to labels
 * left open"). A store at the last migration is written in SQL to a file, as the old
 * screens leave it: owner's labels that overlap, a label given by hand, a discovery label,
 * labels read on the path, Gmail's correspondents, holdings of a label now and later, of the
 * unlabelled items, of named items, a one-off mission and an expired one. The command runs
 * on that file as the operator runs it.
 *
 * "Everything that passes today still passes" is checked against `CALLS_TODAY`, written by
 * hand from the old reading (risk model §4.7: a holding reaches its named items and every
 * item carrying its label now; a label read on the path reaches every item; the unlabelled
 * items are those carrying none of the owner's labels): each is replayed on the written
 * tables by `decide` below, the new reading in a few lines (the first rule that matches
 * places the resource; the mission must pick that label; the label's rights must allow the
 * action at least as freely). The command's own check is not trusted for it.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  labelOfResource,
  resourceFields,
  type SortingRule,
} from '../../../src/lib/labels/sorting.ts';
import {
  EXIT_DATA,
  EXIT_FAILED,
  EXIT_NO_PERMISSION,
  EXIT_OK,
  runMigrateLabelsCli,
} from '../../../src/server/migrate-labels/cli.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { openDb, openReadonlyDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';

const AT = '2026-12-01T08:00:00.000Z';
const NOW = new Date('2026-12-13T12:00:00.000Z');

type Value = string | number | null;

/** The fixture: the dogfood's shapes, with names close to its own. */
function writeDogfoodLike(path: string): void {
  const db = openDb({ path });
  try {
    runMigrations(db, loadMigrations(), new ManualClock());
    const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
    run(
      `INSERT INTO users (id, identity_key, subject, email, status, created_at)
       VALUES ('ada', 'k-ada', 's-ada', 'ada@acme.com', 'active', ?)`,
      AT,
    );
    let minute = 0;
    const stamp = () => `2026-12-01T08:${String((minute += 1)).padStart(2, '0')}:00.000Z`;
    const account = (id: string, service: string, name: string, metadata: string | null = null) =>
      run(
        `INSERT INTO accounts (id, service, owner_kind, owner_user_id, display_name, status,
           metadata_json, created_at, updated_at)
         VALUES (?, ?, 'user', 'ada', ?, 'active', ?, ?, ?)`,
        id,
        service,
        name,
        metadata,
        stamp(),
        AT,
      );
    const item = (id: string, accountId: string, ref: string, name: string, stale = false) =>
      run(
        `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at, stale_since)
         VALUES (?, ?, ?, ?, ?, ?)`,
        id,
        accountId,
        ref,
        name,
        AT,
        stale ? AT : null,
      );
    const label = (
      id: string,
      accountId: string,
      level: string,
      name: string,
      kind: 'user' | 'service',
      extra: { readFrom?: string; pattern?: string; on?: string; items?: string[] } = {},
    ) => {
      run(
        `INSERT INTO account_labels (id, account_id, level, name, kind, read_from, pattern,
           pattern_on, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        accountId,
        level,
        name,
        kind,
        extra.readFrom ?? null,
        extra.pattern ?? null,
        extra.pattern === undefined ? null : (extra.on ?? 'name'),
        stamp(),
      );
      for (const itemId of extra.items ?? []) {
        run('INSERT INTO account_label_items (label_id, resource_id) VALUES (?, ?)', id, itemId);
      }
    };
    const mission = (
      id: string,
      name: string,
      accounts: string[],
      opts: { period?: number | null; status?: string } = {},
    ) => {
      run(
        `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, period_seconds,
           created_at, updated_at)
         VALUES (?, ?, 'ada', ?, ?, ?, ?, ?)`,
        id,
        name,
        opts.status ?? 'active',
        AT,
        opts.period === undefined ? 86_400 : opts.period,
        stamp(),
        AT,
      );
      for (const a of accounts) {
        run('INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)', id, a);
      }
    };
    let position = 0;
    const holding = (
      id: string,
      missionId: string,
      accountId: string,
      held: { label?: string; unlabelled?: boolean; items?: string[] },
      lines: [
        risk: string,
        gate: 'auto' | 'approval',
        quota: number,
        rate?: number,
        window?: number,
      ][],
    ) => {
      run(
        `INSERT INTO mission_holdings (id, mission_id, account_id, position, label_id, unlabelled)
         VALUES (?, ?, ?, ?, ?, ?)`,
        id,
        missionId,
        accountId,
        (position += 1),
        held.label ?? null,
        held.unlabelled ? 1 : 0,
      );
      for (const r of held.items ?? []) {
        run(
          `INSERT INTO mission_resources (mission_id, account_id, resource_id, holding_id)
           VALUES (?, ?, ?, ?)`,
          missionId,
          accountId,
          r,
          id,
        );
      }
      for (const [risk, gate, quota, rate = 30, window = 60] of lines) {
        run(
          `INSERT INTO mission_policy (mission_id, holding_id, risk_id, quota, rate_limit,
             rate_window_seconds, gate)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          missionId,
          id,
          risk,
          quota,
          rate,
          window,
          gate,
        );
      }
    };

    // GitHub: one repository, its branches; prod = main, release/*; dev = "*, !main" made
    // after it (so release/* carries both); bots given by hand.
    account('gh', 'github', 'vaubaan-gateway', '{"fields":{"repository":"vaubaan/gateway"}}');
    item('b-main', 'gh', 'vaubaan/gateway:main', 'main');
    item('b-rel', 'gh', 'vaubaan/gateway:release/2.0', 'release/2.0');
    item(
      'b-chore',
      'gh',
      'vaubaan/gateway:chore/release-2.0.0-alpha.46',
      'chore/release-2.0.0-alpha.46',
    );
    item('b-bot', 'gh', 'vaubaan/gateway:dependabot/docker/node-26', 'dependabot/docker/node-26');
    item('b-feat', 'gh', 'vaubaan/gateway:feat/labels', 'feat/labels');
    item('b-gone', 'gh', 'vaubaan/gateway:old/gone', 'old/gone', true);
    label('gh-prod', 'gh', 'branch', 'prod', 'user', { pattern: 'main, release/*' });
    label('gh-dev', 'gh', 'branch', 'dev', 'user', { pattern: '*, !main' });
    label('gh-bots', 'gh', 'branch', 'bots', 'user', { items: ['b-bot'] });

    // Supabase: the main project and a preview branch discovery labelled.
    account('sb', 'supabase', 'Supabase Vaubaan Telemetry');
    item('p-main', 'sb', 'sescafzdvfsayujcsnnn', 'telemetry');
    item('p-prev', 'sb', 'sescafzdvfsayujcsnnn:pr-12', 'pr-12');
    label('sb-preview', 'sb', 'project', 'preview', 'service', {
      readFrom: 'discovery',
      items: ['p-prev'],
    });

    // Vercel: three projects, the environments read on the path.
    account('vc', 'vercel', 'Vercel Vaubaan Website');
    item('v-site', 'vc', 'prj_site', 'website');
    item('v-docs', 'vc', 'prj_docs', 'docs');
    item('v-app', 'vc', 'prj_app', 'app');
    for (const env of ['prod', 'preview', 'development']) {
      label(`vc-${env}`, 'vc', 'env', env, 'service', { readFrom: 'path' });
    }

    // Gmail: the mailbox, and correspondents' labels that qualify (one matches the mailbox).
    account('gm', 'gmail', 'ada@acme.com');
    item('m-box', 'gm', 'ada@acme.com', 'ada@acme.com');
    label('gm-internal', 'gm', 'correspondent', 'internal', 'user', {
      pattern: '*@acme.com',
      on: 'identifier',
    });
    label('gm-partners', 'gm', 'correspondent', 'partners', 'user', {
      pattern: '*@partner.io',
      on: 'identifier',
    });

    // Stripe: its two modes, discovery labelled.
    account('st', 'stripe', 'Stripe Vaubaan');
    item('s-test', 'st', 'acct_1:test', 'test mode');
    item('s-live', 'st', 'acct_1:live', 'live mode');
    label('st-test', 'st', 'mode', 'test', 'service', { readFrom: 'discovery', items: ['s-test'] });
    label('st-live', 'st', 'mode', 'live', 'service', { readFrom: 'discovery', items: ['s-live'] });

    // Fly: an owner's label, and an app no label holds.
    account('fl', 'fly', 'Fly.io Vaubaan');
    item('f-img', 'fl', 'vbn-images', 'vbn-images');
    item('f-stg', 'fl', 'staging-api', 'staging-api');
    label('fl-staging', 'fl', 'app', 'staging', 'user', { pattern: 'staging-*' });

    // The agent's mission, as the dogfood's: dev now and later, a release branch by name.
    mission('m-agent', 'vaubaan-gateway', ['gh', 'sb', 'vc', 'fl']);
    holding('h-dev', 'm-agent', 'gh', { label: 'gh-dev' }, [
      ['github.code-read', 'auto', 1000, 120, 60],
      ['github.write-feature-branch', 'auto', 200],
    ]);
    holding('h-chore', 'm-agent', 'gh', { items: ['b-chore'] }, [
      ['github.code-read', 'auto', 500],
      ['github.merge-protected', 'approval', 5],
    ]);
    holding('h-sb', 'm-agent', 'sb', { unlabelled: true }, [['supabase.read-rows', 'auto', 300]]);
    holding('h-vc', 'm-agent', 'vc', { label: 'vc-prod' }, [
      ['vercel[prod].deploy', 'approval', 10],
      ['vercel.read-logs', 'auto', 500],
    ]);
    holding('h-fl', 'm-agent', 'fl', { items: ['f-img'] }, [['fly.deploy', 'auto', 20]]);

    // Production upkeep: prod now and later, merges without asking.
    mission('m-prod', 'Maintain production', ['gh']);
    holding('h-prod', 'm-prod', 'gh', { label: 'gh-prod' }, [
      ['github.code-read', 'auto', 100],
      ['github.merge-protected', 'auto', 3, 2, 3600],
    ]);

    // Mail: the mailbox by name, one-off.
    mission('m-mail', 'Mail assistant', ['gm'], { period: null });
    holding('h-mail', 'm-mail', 'gm', { items: ['m-box'] }, [
      ['gmail[internal].send-to', 'auto', 50],
      ['gmail[partners].send-to', 'approval', 10],
    ]);

    // Refunds: Stripe's live mode now and later.
    mission('m-refund', 'Refunds', ['st']);
    holding('h-live', 'm-refund', 'st', { label: 'st-live' }, [
      ['stripe[live].refund', 'approval', 5],
    ]);

    // An expired mission is not moved.
    mission('m-old', 'Old experiment', ['gh'], { status: 'expired' });
    holding('h-old', 'm-old', 'gh', { label: 'gh-bots' }, [
      ['github.write-feature-branch', 'auto', 9],
    ]);
  } finally {
    db.close();
  }
}

/** A call that passes today: mission, account, resource (`null`: naming none), action. */
type Call = readonly [
  mission: string,
  account: string,
  resource: string | null,
  risk: string,
  gate: 'auto' | 'approval',
  quota: number,
];

/** Written by hand from the old reading, never from the command's output. */
const CALLS_TODAY: readonly Call[] = [
  // dev now and later reaches every live branch but main: release/2.0 too (it carries dev).
  ['m-agent', 'gh', 'vaubaan/gateway:release/2.0', 'github.write-feature-branch', 'auto', 200],
  ['m-agent', 'gh', 'vaubaan/gateway:feat/labels', 'github.write-feature-branch', 'auto', 200],
  ['m-agent', 'gh', 'vaubaan/gateway:dependabot/docker/node-26', 'github.code-read', 'auto', 1000],
  [
    'm-agent',
    'gh',
    'vaubaan/gateway:chore/release-2.0.0-alpha.46',
    'github.merge-protected',
    'approval',
    5,
  ],
  [
    'm-agent',
    'gh',
    'vaubaan/gateway:chore/release-2.0.0-alpha.46',
    'github.code-read',
    'auto',
    1000,
  ],
  ['m-agent', 'gh', null, 'github.code-read', 'auto', 1000],
  // The unlabelled projects: both (a discovery label is no owner's label).
  ['m-agent', 'sb', 'sescafzdvfsayujcsnnn', 'supabase.read-rows', 'auto', 300],
  ['m-agent', 'sb', 'sescafzdvfsayujcsnnn:pr-12', 'supabase.read-rows', 'auto', 300],
  // prod read on the path reaches every project.
  ['m-agent', 'vc', 'prj_docs', 'vercel[prod].deploy', 'approval', 10],
  ['m-agent', 'vc', 'prj_app', 'vercel.read-logs', 'auto', 500],
  ['m-agent', 'fl', 'vbn-images', 'fly.deploy', 'auto', 20],
  ['m-agent', 'fl', null, 'fly.deploy', 'auto', 20],
  ['m-prod', 'gh', 'vaubaan/gateway:main', 'github.merge-protected', 'auto', 3],
  ['m-prod', 'gh', 'vaubaan/gateway:release/2.0', 'github.merge-protected', 'auto', 3],
  ['m-mail', 'gm', 'ada@acme.com', 'gmail[internal].send-to', 'auto', 50],
  ['m-mail', 'gm', 'ada@acme.com', 'gmail[partners].send-to', 'approval', 10],
  ['m-mail', 'gm', null, 'gmail[internal].send-to', 'auto', 50],
  ['m-refund', 'st', 'acct_1:live', 'stripe[live].refund', 'approval', 5],
];

/** The new reading on the written tables: does the call pass, at least as freely? */
function decide(db: StoreDb, [missionId, accountId, ref, risk, gate, quota]: Call): string | null {
  const rows = db
    .prepare(
      `SELECT r.id, r.label_id, r.operator, c.field, c.glob, c.negated
         FROM label_rules r JOIN label_rule_conditions c ON c.rule_id = r.id
        WHERE r.account_id = ? ORDER BY r.position, c.position`,
    )
    .all(accountId) as {
    id: string;
    label_id: string | null;
    operator: 'and' | 'or';
    field: string;
    glob: string;
    negated: number;
  }[];
  type Draft = {
    id: string;
    labelId: string | null;
    operator: 'and' | 'or';
    conditions: SortingRule['conditions'][number][];
  };
  const rules: Draft[] = [];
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
  let labelId: string | null;
  if (ref === null) {
    labelId = (
      db
        .prepare(`SELECT id FROM labels WHERE account_id = ? AND builtin = 'account'`)
        .get(accountId) as { id: string }
    ).id;
  } else {
    const r = db
      .prepare(
        'SELECT id, ref, display_name FROM account_resources WHERE account_id = ? AND ref = ?',
      )
      .get(accountId, ref) as { id: string; ref: string; display_name: string };
    const typed = db
      .prepare(
        `SELECT l.name, l.level FROM account_labels l JOIN account_label_items i ON i.label_id = l.id
          WHERE i.resource_id = ? AND l.kind = 'service'`,
      )
      .all(r.id) as { name: string; level: string }[];
    labelId = labelOfResource(
      rules,
      resourceFields(
        { ref: r.ref, displayName: r.display_name },
        (field) =>
          typed.find((t) => (field === 'type' && accountId === 'sb') || field === t.level)?.name ??
          (field === 'type' ? 'main' : null),
      ),
    );
  }
  if (labelId === null) return `${ref} is in no label`;
  const picked = db
    .prepare('SELECT 1 FROM mission_labels WHERE mission_id = ? AND label_id = ?')
    .get(missionId, labelId);
  if (picked === undefined) return `${missionId} does not pick ${labelId}`;
  const right = db
    .prepare('SELECT gate, quota FROM label_rights WHERE label_id = ? AND risk_id = ?')
    .get(labelId, risk) as { gate: string; quota: number } | undefined;
  if (right === undefined) return `${labelId} does not allow ${risk}`;
  if (gate === 'auto' && right.gate !== 'auto') return `${labelId} asks first for ${risk}`;
  if (right.quota < quota) return `${labelId} allows ${right.quota} ${risk}, not ${quota}`;
  return null;
}

const io = () => {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t), uid: 1000 },
  };
};

const count = (db: StoreDb, table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('migrate-labels on a local copy shaped like the dogfood', () => {
  let dir: string;
  let path: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'labels-migration-'));
    path = join(dir, 'gateway.sqlite');
    writeDogfoodLike(path);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('dry run: prints the report, writes nothing, makes no copy', async () => {
    const run = io();
    const code = await runMigrateLabelsCli(['--dry-run', '--db', path], run.io, { now: () => NOW });
    expect(code).toBe(EXIT_OK);
    const report = run.out.join('');
    expect(report).toContain('dry run: nothing written');
    expect(report).toContain('all still pass');
    expect(report).toContain('LEFT OPEN');
    const db = openReadonlyDb(path);
    try {
      expect(count(db, 'labels')).toBe(0);
      expect(count(db, 'label_migration_runs')).toBe(0);
    } finally {
      db.close();
    }
    expect(readdirSync(dir).some((f) => f.startsWith('pre-labels-'))).toBe(false);
  });

  it('writes, after a copy, and every call that passes today still passes', async () => {
    const run = io();
    const code = await runMigrateLabelsCli(['--db', path], run.io, {
      now: () => NOW,
      reversibilityOf: (risk) => (risk.includes('merge-protected') ? 'irreversible' : 'reversible'),
    });
    expect(run.err).toEqual([]);
    expect(code).toBe(EXIT_OK);
    expect(readdirSync(dir).filter((f) => f.startsWith('pre-labels-'))).toHaveLength(1);
    const db = openReadonlyDb(path);
    try {
      const failures = CALLS_TODAY.map((call) => decide(db, call)).filter((f) => f !== null);
      expect(failures).toEqual([]);
      expect(count(db, 'label_migration_runs')).toBe(1);
      // Nothing of the expired mission moved; the tables the engine reads are untouched.
      expect(
        db.prepare(`SELECT 1 FROM mission_labels WHERE mission_id = 'm-old'`).get(),
      ).toBeUndefined();
      expect(count(db, 'mission_holdings')).toBe(9);
      // Every migrated rule places later resources at once, so no resource of a production
      // gateway is ever held by the move (risk model §4.7 "Future resources", D3 condition).
      expect(count(db, 'label_rules')).toBeGreaterThan(0);
      expect(
        db.prepare(`SELECT count(*) AS n FROM label_rules WHERE future <> 'auto'`).get(),
      ).toEqual({ n: 0 });
      expect(count(db, 'resource_holds')).toBe(0);
    } finally {
      db.close();
    }
  });

  it('sorts in the labels’ order, the first rule winning, and says what it opened', async () => {
    const run = io();
    await runMigrateLabelsCli(['--dry-run', '--db', path], run.io, {
      now: () => NOW,
      reversibilityOf: (risk) => (risk.includes('merge-protected') ? 'irreversible' : 'reversible'),
    });
    const report = run.out.join('');
    // GitHub: what was given by hand first, then prod, then dev with its exclusion.
    expect(report).toContain('1. identifier vaubaan/gateway:dependabot/docker/node-26 → bots');
    expect(report).toContain('2. name main OR name release/* → prod');
    expect(report).toContain('3. name * AND not name main → dev');
    // release/2.0 now lands in prod: the agent's mission picks prod and gains its merges.
    expect(report).toMatch(
      /Mission "vaubaan-gateway"[\s\S]*"prod": may now github\.merge-protected/,
    );
    expect(report).toContain(
      '"prod" runs without asking what cannot easily be undone: github.merge-protected',
    );
    // Supabase: preview on its field, the rest in a last rule; Vercel: everything, now and later.
    expect(report).toContain('1. type preview → preview');
    expect(report).toContain('2. name * → unlabelled');
    // Gmail: the correspondents stay qualifiers; the mailbox by name, in a label named after it.
    expect(report).toContain('1. identifier ada@acme.com → ada-acme-com');
    expect(report).toContain('gmail[partners].send-to: asks first');
    // Stripe: its modes on their field.
    expect(report).toContain('1. mode live → live');
    expect(report).toContain('its quotas, one-off until now, restart every day');
    expect(report).toContain('"account" is open for calls naming no resource');
    expect(report).toContain('Not moved (not active): Old experiment (expired).');
  });

  it('gives the same rows when run again', async () => {
    const snapshot = () => {
      const db = openReadonlyDb(path);
      try {
        return [
          'labels',
          'label_rules',
          'label_rule_conditions',
          'label_rights',
          'mission_labels',
        ].map((t) =>
          db
            .prepare(`SELECT * FROM ${t} ORDER BY 1, 2`)
            .all()
            .map((r) => JSON.stringify({ ...(r as object), created_at: undefined })),
        );
      } finally {
        db.close();
      }
    };
    const first = snapshot();
    const code = await runMigrateLabelsCli(['--db', path], io().io, {
      now: () => new Date('2026-12-14T00:00:00.000Z'),
    });
    expect(code).toBe(EXIT_OK);
    expect(snapshot()).toEqual(first);
  });

  it('leaves each mission holding "open" exactly where it picks a label, and keeps an untick on a re-run', async () => {
    // The command never writes "open" (migration 0064): what a mission holds is read whole.
    const heldOpen = (db: StoreDb) =>
      db
        .prepare(
          `SELECT h.mission_id, h.account_id FROM mission_held_labels h
           JOIN labels l ON l.id = h.label_id WHERE l.builtin = 'open'
           ORDER BY h.mission_id, h.account_id`,
        )
        .all() as { mission_id: string; account_id: string }[];
    const pairs = (db: StoreDb) =>
      db
        .prepare(
          `SELECT DISTINCT m.mission_id, m.account_id FROM mission_labels m
           JOIN labels l ON l.id = m.label_id WHERE l.builtin IS NULL OR l.builtin <> 'open'
           ORDER BY m.mission_id, m.account_id`,
        )
        .all() as { mission_id: string; account_id: string }[];
    let picking: { mission_id: string; account_id: string }[];
    {
      const db = openReadonlyDb(path);
      try {
        picking = pairs(db);
        expect(picking.length).toBeGreaterThan(1);
        expect(heldOpen(db)).toEqual(picking);
      } finally {
        db.close();
      }
    }
    // An owner leaves "open" out on one of them, then the command runs again.
    const [untick, ...rest] = picking;
    const rw = openDb({ path });
    try {
      rw.prepare('INSERT INTO mission_open_left_out (mission_id, account_id) VALUES (?, ?)').run(
        untick!.mission_id,
        untick!.account_id,
      );
    } finally {
      rw.close();
    }
    const code = await runMigrateLabelsCli(['--db', path], io().io, {
      now: () => new Date('2026-12-14T01:00:00.000Z'),
    });
    expect(code).toBe(EXIT_OK);
    const db = openReadonlyDb(path);
    try {
      expect(count(db, 'mission_open_left_out')).toBe(1);
      expect(heldOpen(db)).toEqual(rest);
    } finally {
      db.close();
    }
  });

  it('refuses root, and a store older than migration 0057', async () => {
    const root = io();
    expect(await runMigrateLabelsCli(['--db', path], { ...root.io, uid: 0 })).toBe(
      EXIT_NO_PERMISSION,
    );
    const old = join(dir, 'old.sqlite');
    const db = openDb({ path: old });
    try {
      runMigrations(
        db,
        loadMigrations().filter((m) => m.version < 57),
        new ManualClock(),
      );
    } finally {
      db.close();
    }
    const run = io();
    expect(await runMigrateLabelsCli(['--dry-run', '--db', old], run.io)).toBe(EXIT_DATA);
    expect(run.err.join('')).toContain('migration 56');
    expect(existsSync(old)).toBe(true);
    void EXIT_FAILED;
  });
});
