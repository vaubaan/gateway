/**
 * `migrate-labels` and what Lot 7's discoveries turn resources into (supervisor, 2026-12-14:
 * lose a little security, never break). A Railway project becomes its environments (ref
 * `project:environment`, name `project/environment`); an Outlook mailbox gains its calendars.
 * The migrated rules catch both forms, so a mission keeps every call it passes today, on each
 * environment and on the default calendar, whether the discovery runs before the command or
 * after it.
 *
 * The calls are written by hand from the old reading; `decide` replays them on the written
 * tables with the gateway's own placement (`fieldsOfResource`, the plugins' declarations), and
 * the Outlook calendar a call naming `default` reaches is the one the real classifier names.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { serializeSlice, type Resource } from '@vaubaan/plugin-sdk';
import outlookPlugin from '@vaubaan/plugin-outlook';
import railwayPlugin from '@vaubaan/plugin-railway';

import { labelOfResource, type SortingRule } from '../../../src/lib/labels/sorting.ts';
import { fieldsOfResource } from '../../../src/server/accounts/label-placement.ts';
import { EXIT_OK, runMigrateLabelsCli } from '../../../src/server/migrate-labels/cli.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { openDb, openReadonlyDb, type StoreDb } from '../../../src/server/store/db.ts';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate.ts';

const AT = '2026-12-01T08:00:00.000Z';
const NOW = new Date('2026-12-13T12:00:00.000Z');
const P_API = '00000000-0000-4000-8000-000000000001';
const P_WEB = '00000000-0000-4000-8000-000000000002';
const P_TOOLS = '00000000-0000-4000-8000-000000000003';
const MAILBOX = 'ada~acme.com';

type Value = string | number | null;

/** The old store: Railway projects sorted by hand, by a name pattern, and left unlabelled. */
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
    for (const [id, service, name] of [
      ['rw', 'railway', 'Railway dalae'],
      ['ol', 'outlook', 'Outlook Ada'],
    ] as const) {
      run(
        `INSERT INTO accounts (id, service, display_name, status, created_at, updated_at)
         VALUES (?, ?, ?, 'active', ?, ?)`,
        id,
        service,
        name,
        stamp(),
        AT,
      );
      run("INSERT INTO account_users (account_id, user_id, added_at) VALUES (?, 'ada', ?)", id, AT);
    }
    const item = (id: string, accountId: string, ref: string, name: string, meta?: object) =>
      run(
        `INSERT INTO account_resources (id, account_id, ref, display_name, metadata_json,
           discovered_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        id,
        accountId,
        ref,
        name,
        meta === undefined ? null : JSON.stringify(meta),
        AT,
      );
    item('r-api', 'rw', P_API, 'api');
    item('r-web', 'rw', P_WEB, 'web');
    item('r-tools', 'rw', P_TOOLS, 'tools');
    item('o-mb', 'ol', MAILBOX, 'Ada <ada@acme.com>', {
      account_email: 'ada@acme.com',
      internal_domains: ['acme.com'],
      allowlist_domains: [],
      allowlist_addresses: [],
    });
    const label = (
      id: string,
      accountId: string,
      level: string,
      name: string,
      extra: { pattern?: string; items?: string[] },
    ) => {
      run(
        `INSERT INTO account_labels (id, account_id, level, name, kind, pattern, pattern_on,
           created_at)
         VALUES (?, ?, ?, ?, 'user', ?, ?, ?)`,
        id,
        accountId,
        level,
        name,
        extra.pattern ?? null,
        extra.pattern === undefined ? null : 'name',
        stamp(),
      );
      for (const itemId of extra.items ?? []) {
        run('INSERT INTO account_label_items (label_id, resource_id) VALUES (?, ?)', id, itemId);
      }
    };
    label('l-critical', 'rw', 'project', 'critical', { items: ['r-api'] });
    // An exact name: `web` matches no environment's name, only its later form `web/*` does.
    label('l-front', 'rw', 'project', 'front', { pattern: 'web, docs' });
    label('l-mine', 'ol', 'mailbox', 'mine', { items: ['o-mb'] });
    let position = 0;
    const mission = (
      id: string,
      accountId: string,
      held: { label?: string; unlabelled?: boolean },
      lines: [risk: string, gate: 'auto' | 'approval', quota: number][],
    ) => {
      run(
        `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, period_seconds,
           created_at, updated_at)
         VALUES (?, ?, 'ada', 'active', ?, 86400, ?, ?)`,
        id,
        id,
        AT,
        stamp(),
        AT,
      );
      run('INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)', id, accountId);
      const holding = `h-${id}`;
      run(
        `INSERT INTO mission_holdings (id, mission_id, account_id, position, label_id, unlabelled)
         VALUES (?, ?, ?, ?, ?, ?)`,
        holding,
        id,
        accountId,
        (position += 1),
        held.label ?? null,
        held.unlabelled ? 1 : 0,
      );
      for (const [risk, gate, quota] of lines) {
        run(
          `INSERT INTO mission_policy (mission_id, holding_id, risk_id, quota, rate_limit,
             rate_window_seconds, gate)
           VALUES (?, ?, ?, ?, 30, 60, ?)`,
          id,
          holding,
          risk,
          quota,
          gate,
        );
      }
    };
    mission('m-deploy', 'rw', { label: 'l-critical' }, [['railway.deploy', 'approval', 20]]);
    mission('m-front', 'rw', { label: 'l-front' }, [['railway.read-logs', 'auto', 100]]);
    // dalae's "All": the unlabelled projects, now and later.
    mission('m-all', 'rw', { unlabelled: true }, [['railway.read-logs', 'auto', 50]]);
    mission('m-cal', 'ol', { label: 'l-mine' }, [['outlook.event-create', 'auto', 30]]);
  } finally {
    db.close();
  }
}

/** Lot 7's discoveries: each project's environments, the mailbox's calendars. */
function discover(path: string): void {
  const db = openDb({ path });
  try {
    const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
    run(`UPDATE account_resources SET stale_since = ? WHERE account_id = 'rw'`, AT);
    run(`UPDATE account_resources SET level = 'mailbox' WHERE account_id = 'ol'`);
    const add = (
      id: string,
      accountId: string,
      ref: string,
      name: string,
      level: string,
      meta: object,
    ) =>
      run(
        `INSERT INTO account_resources (id, account_id, ref, display_name, level, metadata_json,
           discovered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        accountId,
        ref,
        name,
        level,
        JSON.stringify(meta),
        AT,
      );
    const env = (
      id: string,
      project: string,
      projectName: string,
      envId: string,
      envName: string,
    ) =>
      add(id, 'rw', `${project}:${envId}`, `${projectName}/${envName}`, 'environment', {
        project: { id: project, name: projectName },
        environment: envName,
        environments: [{ id: envId, name: envName }],
        services: [],
      });
    env('e-api-prod', P_API, 'api', 'e1', 'production');
    env('e-api-stg', P_API, 'api', 'e2', 'staging');
    env('e-web-prod', P_WEB, 'web', 'e3', 'production');
    env('e-tools-prod', P_TOOLS, 'tools', 'e4', 'production');
    // SDK 6 discovery: the account as the root, which names the mailbox and the default calendar.
    add('o-root', 'ol', 'ada-account', 'ada@acme.com', 'account', {
      account_email: 'ada@acme.com',
      default_calendar: 'AAMkDefaultCal',
    });
    add('c-default', 'ol', 'AAMkDefaultCal', 'Calendar', 'calendar', { default: true });
    add('c-team', 'ol', 'AAMkTeamCal', 'Team', 'calendar', { default: false });
  } finally {
    db.close();
  }
}

type Call = [
  mission: string,
  account: string,
  ref: string,
  risk: string,
  gate: string,
  quota: number,
];

/** Written by hand from the old reading: each environment of a project the mission reached. */
const CALLS: readonly Call[] = [
  ['m-deploy', 'rw', `${P_API}:e1`, 'railway.deploy', 'approval', 20],
  ['m-deploy', 'rw', `${P_API}:e2`, 'railway.deploy', 'approval', 20],
  ['m-front', 'rw', `${P_WEB}:e3`, 'railway.read-logs', 'auto', 100],
  ['m-all', 'rw', `${P_TOOLS}:e4`, 'railway.read-logs', 'auto', 50],
];

interface ResourceRow {
  ref: string;
  display_name: string;
  level: string | null;
  metadata_json: string | null;
}

const resourcesOf = (db: StoreDb, accountId: string): ResourceRow[] =>
  db
    .prepare(
      `SELECT ref, display_name, level, metadata_json FROM account_resources
        WHERE account_id = ? AND stale_since IS NULL`,
    )
    .all(accountId) as ResourceRow[];

/** The new reading on the written tables, with the gateway's placement. */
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
  const r = resourcesOf(db, accountId).find((x) => x.ref === ref);
  if (r === undefined) return `${ref} is not a live resource`;
  const paths = accountId === 'rw' ? railwayPlugin.paths : outlookPlugin.paths;
  const labelId = labelOfResource(
    rules,
    fieldsOfResource(paths ?? null, {
      ref: r.ref,
      displayName: r.display_name,
      serviceLabel: null,
      level: r.level,
      metadata:
        r.metadata_json === null ? null : (JSON.parse(r.metadata_json) as Record<string, unknown>),
    }),
  );
  if (labelId === null) return `${ref} is in no label`;
  const picked = db
    .prepare('SELECT 1 FROM mission_labels WHERE mission_id = ? AND label_id = ?')
    .get(missionId, labelId);
  if (picked === undefined) return `${missionId} does not pick ${labelId} (${ref})`;
  const right = db
    .prepare('SELECT gate, quota FROM label_rights WHERE label_id = ? AND risk_id = ?')
    .get(labelId, risk) as { gate: string; quota: number } | undefined;
  if (right === undefined) return `${labelId} does not allow ${risk}`;
  if (gate === 'auto' && right.gate !== 'auto') return `${labelId} asks first for ${risk}`;
  if (right.quota < quota) return `${labelId} allows ${right.quota} ${risk}, not ${quota}`;
  return null;
}

/** The calendar the real Outlook classifier names for a new event on `default`. */
function defaultCalendarRef(db: StoreDb): string {
  const resources: Resource[] = resourcesOf(db, 'ol').map((r) => ({
    service: 'outlook',
    ref: r.ref,
    displayName: r.display_name,
    ...(r.level === null ? {} : { level: r.level, type: r.level }),
    ...(r.metadata_json === null
      ? {}
      : { metadata: JSON.parse(r.metadata_json) as Record<string, unknown> }),
  }));
  const out = outlookPlugin.classify(
    'outlook__create_event',
    {
      calendar: 'default',
      subject: 'review',
      start: '2026-12-15T10:00:00Z',
      end: '2026-12-15T11:00:00Z',
    },
    resources,
  );
  if ('denied' in out) throw new Error(out.denied);
  const match = /calendar\[([^\]]+)\]/.exec(out.slices.map(serializeSlice).join(' '));
  return match?.[1] ?? '';
}

async function migrate(path: string): Promise<void> {
  const err: string[] = [];
  const code = await runMigrateLabelsCli(
    ['--db', path],
    { stdout: () => {}, stderr: (t) => err.push(t), uid: 1000 },
    { now: () => NOW, reversibilityOf: () => 'reversible' },
  );
  expect(err).toEqual([]);
  expect(code).toBe(EXIT_OK);
}

function expectEveryCallStillPasses(path: string): void {
  const db = openReadonlyDb(path);
  try {
    expect(CALLS.map((call) => decide(db, call)).filter((f) => f !== null)).toEqual([]);
    const calendar = defaultCalendarRef(db);
    expect(calendar).toBe('AAMkDefaultCal');
    expect(decide(db, ['m-cal', 'ol', calendar, 'outlook.event-create', 'auto', 30])).toBeNull();
  } finally {
    db.close();
  }
}

describe('migrate-labels: Railway environments and Outlook calendars keep their missions', () => {
  let dir: string;
  let path: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'labels-later-forms-'));
    path = join(dir, 'gateway.sqlite');
    writeOldStore(path);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('the command, then the discovery: every call passes on each environment and the default calendar', async () => {
    await migrate(path);
    discover(path);
    expectEveryCallStillPasses(path);
  });

  it('the discovery, then the command: the same', async () => {
    discover(path);
    await migrate(path);
    expectEveryCallStillPasses(path);
  });
});
