/**
 * The model check (`model-check.mjs`; intent "Count what the next releases will move, on a copy
 * of my store"; handbook model-check). On a store file written in SQL at today's schema, it
 * prints the counts each lot needs, only numbers: no name of a person, a service, a label or a
 * mission reaches the report. It never writes the given file, refuses root, and answers on a
 * store too old to have a table with "absent".
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  EXIT_NO_INPUT,
  EXIT_NO_PERMISSION,
  EXIT_OK,
  runModelCheckCli,
} from '../../../src/server/model-check/cli';
import { ManualClock } from '../../../src/server/store/clock';
import { openDb } from '../../../src/server/store/db';
import { loadMigrations, runMigrations } from '../../../src/server/store/migrate';

const AT = '2026-12-01T08:00:00.000Z';
const NOW = new Date('2026-12-17T12:00:00.000Z');

/** Every value the seed writes that the report must never show. */
const PRIVATE = [
  'Zebulon',
  'zebulon@corp.test',
  'Xanthe',
  'quokka-mail',
  'quokka-tasks',
  'zebra-private',
  'Newsletters',
  'Everything',
  'Typed already',
  'Sprint board',
  'Orphan label',
  'Release train',
  'CI runner',
  'news.corp.test',
  'grp-empty-team',
];

type Value = string | number | null;

/** The schema of the stores the check runs on: the last one before account users (0070). */
const RELEASED_SCHEMA = 68;
const releasedMigrations = () => loadMigrations().filter((m) => m.version <= RELEASED_SCHEMA);

function writeStore(path: string, upTo?: number): void {
  const db = openDb({ path });
  try {
    runMigrations(
      db,
      releasedMigrations().filter((m) => upTo === undefined || m.version <= upTo),
      new ManualClock(),
    );
    if (upTo !== undefined) return;
    const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
    const user = (id: string, name: string, status: 'active' | 'removed') =>
      run(
        `INSERT INTO users (id, identity_key, issuer, subject, email, display_name, status, created_at)
         VALUES (?, ?, 'http://idp.test', ?, ?, ?, ?, ?)`,
        id,
        `k-${id}`,
        `idp|${id}`,
        `${name.toLowerCase()}@corp.test`,
        name,
        status,
        AT,
      );
    user('u-z', 'Zebulon', 'active');
    user('u-x', 'Xanthe', 'removed');
    run(
      "INSERT INTO groups (id, name, source, created_at) VALUES ('g-empty', 'grp-empty-team', 'local', ?)",
      AT,
    );
    run(
      "INSERT INTO groups (id, name, source, created_at) VALUES ('g-gone', 'grp-gone', 'local', ?)",
      AT,
    );
    run("INSERT INTO group_members (group_id, user_id, added_at) VALUES ('g-gone', 'u-x', ?)", AT);

    const account = (
      id: string,
      service: string,
      owner: { user: string } | { group: string },
      status: string,
    ) =>
      run(
        `INSERT INTO accounts (id, service, owner_kind, owner_user_id, owner_group_id, display_name,
           status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        service,
        'user' in owner ? 'user' : 'group',
        'user' in owner ? owner.user : null,
        'group' in owner ? owner.group : null,
        `${service} account`,
        status,
        AT,
        AT,
      );
    account('a-mail', 'quokka-mail', { user: 'u-z' }, 'active');
    account('a-tasks', 'quokka-tasks', { user: 'u-x' }, 'active');
    account('a-priv', 'zebra-private', { group: 'g-empty' }, 'active');
    account('a-gone', 'quokka-tasks', { group: 'g-gone' }, 'active');
    account('a-unowned', 'quokka-tasks', { user: 'u-z' }, 'unowned');
    account('a-old', 'quokka-tasks', { user: 'u-z' }, 'revoked');
    run(
      `INSERT INTO shares (id, account_id, target_kind, target_group_id, status, created_by_user_id, created_at)
       VALUES ('s-1', 'a-mail', 'group', 'g-empty', 'active', 'u-z', ?)`,
      AT,
    );
    run(
      "INSERT INTO account_validators (account_id, principal_kind, group_id) VALUES ('a-mail', 'group', 'g-empty')",
    );

    const label = (id: string, accountId: string, name: string, level: string | null) =>
      run(
        'INSERT INTO labels (id, account_id, name, builtin, created_at, level) VALUES (?, ?, ?, NULL, ?, ?)',
        id,
        accountId,
        name,
        AT,
        level,
      );
    run(
      "INSERT INTO labels (id, account_id, name, builtin, created_at) VALUES ('l-root', 'a-mail', '*root', 'account', ?)",
      AT,
    );
    label('l-news', 'a-mail', 'Newsletters', null);
    label('l-all', 'a-mail', 'Everything', null);
    label('l-typed', 'a-mail', 'Typed already', 'domain');
    label('l-board', 'a-tasks', 'Sprint board', null);
    label('l-orphan', 'a-priv', 'Orphan label', null);
    run(
      "INSERT INTO labels (id, account_id, name, builtin, created_at) VALUES ('l-open', 'a-mail', '*open', 'open', ?)",
      AT,
    );
    let position = 0;
    const rule = (id: string, labelId: string | null, conditions: [string, string][]) => {
      run(
        `INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at)
         VALUES (?, 'a-mail', ?, ?, 'and', 'auto', ?)`,
        id,
        (position += 1),
        labelId,
        AT,
      );
      conditions.forEach(([field, glob], i) =>
        run(
          'INSERT INTO label_rule_conditions (rule_id, position, field, glob) VALUES (?, ?, ?, ?)',
          id,
          i + 1,
          field,
          glob,
        ),
      );
    };
    // Two rules placing in a label, one placing nowhere.
    rule('r-news', 'l-news', [
      ['level', 'domain'],
      ['name', 'news.*'],
    ]);
    rule('r-all', 'l-all', [['name', '*']]);
    rule('r-none', null, [['name', 'tmp-*']]);
    // On an account with no resource and no label: no type to point it at.
    run(
      `INSERT INTO label_rules (id, account_id, position, label_id, operator, future, created_at)
       VALUES ('r-bare', 'a-gone', 1, NULL, 'and', 'auto', ?)`,
      AT,
    );
    run(
      `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at, level)
       VALUES ('res-1', 'a-mail', 'news.corp.test', 'news.corp.test', ?, 'domain')`,
      AT,
    );
    run(
      `INSERT INTO account_resources (id, account_id, ref, display_name, discovered_at)
       VALUES ('res-2', 'a-mail', 'old-list', 'old-list', ?)`,
      AT,
    );

    const mission = (id: string, status: string, expires: string | null, parent: string | null) =>
      run(
        `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, period_seconds,
           expires_at, created_at, updated_at, issued_by_mission_id)
         VALUES (?, ?, 'u-z', ?, ?, 86400, ?, ?, ?, ?)`,
        id,
        id === 'm-1' ? 'Release train' : `mission ${id}`,
        status,
        AT,
        expires,
        AT,
        AT,
        parent,
      );
    mission('m-1', 'active', '2026-12-10T00:00:00.000Z', null);
    mission('m-2', 'active', '2027-01-10T00:00:00.000Z', 'm-1');
    mission('m-3', 'expired', '2026-12-02T00:00:00.000Z', null);
    mission('m-4', 'revoked', null, null);
    run(
      "INSERT INTO mission_members (mission_id, user_id, added_by, added_at) VALUES ('m-1', 'u-x', 'u-z', ?)",
      AT,
    );
    const token = (
      id: string,
      kind: 'member' | 'named',
      holder: string | null,
      expires: string | null,
    ) =>
      run(
        `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, kind,
           holder_user_id, name, created_by, created_at, expires_at)
         VALUES (?, 'm-1', ?, 'h', 'argon2id', 'active', ?, ?, ?, 'u-z', ?, ?)`,
        id,
        `p-${id}`,
        kind,
        holder,
        kind === 'named' ? 'CI runner' : null,
        AT,
        expires,
      );
    token('t-z', 'member', 'u-z', null);
    token('t-x', 'member', 'u-x', null);
    token('t-ci', 'named', null, '2027-06-01T00:00:00.000Z');

    const request = (id: string, kind: string, state: string) =>
      run(
        `INSERT INTO requests (id, mission_id, kind, state, risk_id, tool, fingerprint, created_at, expires_at)
         VALUES (?, 'm-1', ?, ?, 'quokka-mail.send', ?, ?, ?, '2026-12-31T00:00:00.000Z')`,
        id,
        kind,
        state,
        kind === 'claim' ? null : 'quokka-mail__send',
        kind === 'claim' ? null : 'f',
        AT,
      );
    request('q-claim', 'claim', 'open');
    request('q-perm', 'permission', 'open');
    request('q-a1', 'approval', 'granted');
    request('q-a2', 'approval', 'granted');
    request('q-a3', 'approval', 'granted');
    const approval = (id: string, requestId: string, holder: string | null, expires: string) =>
      run(
        `INSERT INTO approvals (id, mission_id, request_id, risk_id, fingerprint, created_at, expires_at, holder)
         VALUES (?, 'm-1', ?, 'quokka-mail.send', 'f', ?, ?, ?)`,
        id,
        requestId,
        AT,
        expires,
        holder,
      );
    approval('ap-1', 'q-a1', 'member:u-z', '2026-12-31T00:00:00.000Z');
    approval('ap-2', 'q-a2', 'named:CI runner', '2026-12-01T09:00:00.000Z');
    approval('ap-3', 'q-a3', null, '2026-12-31T00:00:00.000Z');
  } finally {
    db.close();
  }
}

const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

function check(path: string, uid: number | null = 1000) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runModelCheckCli(
    ['--db', path],
    { stdout: (t) => out.push(t), stderr: (t) => err.push(t), uid },
    { now: () => NOW },
  );
  const report = out.join('');
  /** The count on the line whose label is exactly `label`. */
  const value = (label: string): string => {
    const found = report
      .split('\n')
      .map((l) => /^ {2}(.+?)\s{2,}(\S+)$/.exec(l))
      .find((m) => m?.[1] === label);
    if (!found) throw new Error(`no line '${label}' in:\n${report}`);
    return found[2] ?? '';
  };
  return { code, report, err: err.join(''), value };
}

describe('the model check', () => {
  let dir: string;
  let path: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'model-check-'));
    path = join(dir, 'store.sqlite');
    writeStore(path);
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('counts what each lot must move', () => {
    const { code, err, value } = check(path);
    expect(err).toBe('');
    expect(code).toBe(EXIT_OK);
    const latest = Math.max(...releasedMigrations().map((m) => m.version));
    expect(
      Object.fromEntries(
        [
          'highest schema migration applied',
          'labels move runs recorded',
          'rows in mission_holdings',
          'accounts unowned',
          'accounts not revoked, held by a user',
          'accounts not revoked, held by a user no longer active',
          'accounts not revoked, held by a group',
          'accounts not revoked, held by a group with no active member',
          'active shares to a group',
          'groups with no active member',
          'account validators naming a group',
          'users removed',
          'mission members not removed',
          'active member tokens',
          'active named tokens',
          'active member tokens of a user no longer active',
          'active tokens with an expiry',
          'active missions prepared by a mission',
          'one-call approvals not used and not expired',
          'one-call approvals, holder none',
          'one-call approvals, holder member:<user>',
          'one-call approvals, holder named:<name>',
          'one-call approvals, holder of another form',
          'owner labels',
          'owner labels without a type',
          'migration 0073 would stop: labels without a type',
          'migration 0073 would stop: "open" labels',
          'Unsorted labels, one per account and type',
          'built-in labels root (stored as account, before 0073)',
          'built-in labels root',
          'rules that place in no label',
          'rules in no label on an account with no resource and no label',
          'live resources without a type',
          'missions expired',
          'missions revoked',
          'active missions with an expiry',
          'active missions past their expiry',
          'open requests, claim',
          'open requests, permission',
          'open requests, approval',
          'claims (to reset-counter)',
          'open claims (to reset-counter)',
          'approval requests (to approve-call)',
          'requests for a label (to add-label)',
          'requests for an account (deleted)',
          'open requests for an account (deleted)',
          'one-call permission requests (to grant-action, open ones closed)',
          'open one-call permission requests (to grant-action, open ones closed)',
          'one-call yeses bound to a token name, unused (expired by 0077)',
        ].map((l) => [l, value(l)]),
      ),
    ).toEqual({
      'highest schema migration applied': String(latest),
      'labels move runs recorded': '0',
      'rows in mission_holdings': '0',
      'accounts unowned': '1',
      'accounts not revoked, held by a user': '3',
      'accounts not revoked, held by a user no longer active': '1',
      'accounts not revoked, held by a group': '2',
      'accounts not revoked, held by a group with no active member': '2',
      'active shares to a group': '1',
      'groups with no active member': '2',
      'account validators naming a group': '1',
      'users removed': '1',
      'mission members not removed': '1',
      'active member tokens': '2',
      'active named tokens': '1',
      'active member tokens of a user no longer active': '1',
      'active tokens with an expiry': '1',
      'active missions prepared by a mission': '1',
      'one-call approvals not used and not expired': '2',
      'one-call approvals, holder none': '1',
      'one-call approvals, holder member:<user>': '1',
      'one-call approvals, holder named:<name>': '1',
      'one-call approvals, holder of another form': '0',
      'owner labels': '5',
      'owner labels without a type': '4',
      'migration 0073 would stop: labels without a type': '5',
      'migration 0073 would stop: "open" labels': '1',
      'Unsorted labels, one per account and type': '1',
      'built-in labels root (stored as account, before 0073)': '1',
      'built-in labels root': '0',
      'rules that place in no label': '2',
      'rules in no label on an account with no resource and no label': '1',
      'live resources without a type': '1',
      'missions expired': '1',
      'missions revoked': '1',
      'active missions with an expiry': '2',
      'active missions past their expiry': '1',
      'open requests, claim': '1',
      'open requests, permission': '1',
      'open requests, approval': '0',
      'claims (to reset-counter)': '1',
      'open claims (to reset-counter)': '1',
      'approval requests (to approve-call)': '3',
      'requests for a label (to add-label)': '0',
      'requests for an account (deleted)': '0',
      'open requests for an account (deleted)': '0',
      'one-call permission requests (to grant-action, open ones closed)': '1',
      'open one-call permission requests (to grant-action, open ones closed)': '1',
      'one-call yeses bound to a token name, unused (expired by 0077)': '1',
    });
  });

  it('prints numbers only: no person, service, label, mission or token name', () => {
    const { report } = check(path);
    expect(PRIVATE.filter((v) => report.includes(v))).toEqual([]);
    const counts = report.split('\n').filter((l) => l.startsWith('  '));
    expect(counts.length).toBeGreaterThan(40);
    expect(counts.filter((l) => !/\s(\d+|absent)$/.test(l))).toEqual([]);
  });

  it('never writes the given store, nor anything beside it', () => {
    const before = { digest: digest(path), mtime: statSync(path).mtimeMs, files: readdirSync(dir) };
    expect(check(path).code).toBe(EXIT_OK);
    expect({
      digest: digest(path),
      mtime: statSync(path).mtimeMs,
      files: readdirSync(dir),
    }).toEqual(before);
  });

  it('refuses to run as root', () => {
    const { code, err, report } = check(path, 0);
    expect(code).toBe(EXIT_NO_PERMISSION);
    expect(err).toContain('refusing to run as root');
    expect(report).toBe('');
  });

  it('says so when there is no store at the path', () => {
    const { code, err } = check(join(dir, 'missing.sqlite'));
    expect(code).toBe(EXIT_NO_INPUT);
    expect(err).toContain('no store at');
  });

  it('reads "absent" where an old store lacks a table or column, and counts the rest', () => {
    const old = join(dir, 'old.sqlite');
    writeStore(old, 10);
    const { code, value } = check(old);
    expect(code).toBe(EXIT_OK);
    expect({
      schema: value('highest schema migration applied'),
      runs: value('labels move runs recorded'),
      typeless: value('owner labels without a type'),
      stop: value('migration 0073 would stop: labels without a type'),
      holder: value('one-call approvals, holder none'),
      tokens: value('active named tokens'),
      unowned: value('accounts unowned'),
      users: value('users removed'),
    }).toEqual({
      schema: '10',
      runs: 'absent',
      typeless: 'absent',
      stop: 'absent',
      holder: 'absent',
      tokens: '0',
      unowned: 'absent',
      users: '0',
    });
  });
});

/**
 * P761: who keeps a lit bell, the members who would not reach their mission, and the missions
 * stopped by their creator ("orphaned" in an old version). Ada owns Alpha, shared with Bob,
 * who is its named validator; Beta belongs to a team of Ada and Cy, its named validator Dee
 * was deactivated; Gamma's owner is Dee.
 */
describe('the model check, questions of P761', () => {
  let dir: string;
  let path: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'model-check-p761-'));
    path = join(dir, 'store.sqlite');
    const db = openDb({ path });
    try {
      runMigrations(db, releasedMigrations(), new ManualClock());
      const run = (sql: string, ...params: Value[]) => db.prepare(sql).run(...params);
      for (const [id, status] of [
        ['ada', 'active'],
        ['bob', 'active'],
        ['cy', 'active'],
        ['dee', 'removed'],
      ] as const) {
        run(
          `INSERT INTO users (id, identity_key, issuer, subject, email, status, created_at)
           VALUES (?, ?, 'http://idp.test', ?, ?, ?, ?)`,
          id,
          `k-${id}`,
          id,
          `${id}@corp.test`,
          status,
          AT,
        );
      }
      run(
        "INSERT INTO groups (id, name, source, created_at) VALUES ('g1', 'team', 'local', ?)",
        AT,
      );
      for (const u of ['ada', 'cy']) {
        run(
          'INSERT INTO group_members (group_id, user_id, added_at) VALUES (?, ?, ?)',
          'g1',
          u,
          AT,
        );
      }
      const account = (id: string, kind: 'user' | 'group', owner: string) =>
        run(
          `INSERT INTO accounts (id, service, owner_kind, owner_user_id, owner_group_id, display_name,
             status, created_at, updated_at)
           VALUES (?, 'quokka-mail', ?, ?, ?, ?, 'active', ?, ?)`,
          id,
          kind,
          kind === 'user' ? owner : null,
          kind === 'group' ? owner : null,
          id,
          AT,
          AT,
        );
      account('alpha', 'user', 'ada');
      account('beta', 'group', 'g1');
      account('gamma', 'user', 'dee');
      run(
        `INSERT INTO shares (id, account_id, target_kind, target_user_id, status, created_by_user_id, created_at)
         VALUES ('s1', 'alpha', 'user', 'bob', 'active', 'ada', ?)`,
        AT,
      );
      for (const [accountId, userId] of [
        ['alpha', 'bob'],
        ['beta', 'dee'],
      ] as const) {
        run(
          "INSERT INTO account_validators (account_id, principal_kind, user_id) VALUES (?, 'user', ?)",
          accountId,
          userId,
        );
      }
      const mission = (id: string, creator: string, accounts: string[]) => {
        run(
          `INSERT INTO missions (id, name, creator_user_id, status, period_anchor, created_at, updated_at)
           VALUES (?, ?, ?, 'active', ?, ?, ?)`,
          id,
          id,
          creator,
          AT,
          AT,
          AT,
        );
        for (const a of accounts) {
          run('INSERT INTO mission_accounts (mission_id, account_id) VALUES (?, ?)', id, a);
        }
      };
      mission('m-ok', 'ada', ['alpha', 'beta']);
      mission('m-dee', 'dee', ['alpha']);
      mission('m-lack', 'cy', ['alpha']);
      mission('m-none', 'ada', ['gamma']);
      run(
        "INSERT INTO mission_members (mission_id, user_id, added_by, added_at) VALUES ('m-ok', 'bob', 'ada', ?)",
        AT,
      );
      const token = (id: string, missionId: string, holder: string | null) =>
        run(
          `INSERT INTO mission_tokens (id, mission_id, prefix, hash, hash_alg, status, kind,
             holder_user_id, name, created_by, created_at)
           VALUES (?, ?, ?, 'h', 'argon2id', 'active', ?, ?, ?, 'ada', ?)`,
          id,
          missionId,
          `p-${id}`,
          holder ? 'member' : 'named',
          holder,
          holder ? null : 'CI',
          AT,
        );
      token('t-bob', 'm-ok', 'bob');
      token('t-dee', 'm-dee', null);
      token('t-cy', 'm-lack', 'cy');
    } finally {
      db.close();
    }
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('counts the lit bells, the members left out and the missions stopped by their creator', () => {
    const { code, err, value } = check(path);
    expect(err).toBe('');
    expect(code).toBe(EXIT_OK);
    const labels = [
      'accounts with a named validator',
      'accounts with a named validator still holding it (only they keep a lit bell)',
      'accounts whose named validators all left (every user keeps a lit bell)',
      'account users whose bell would be off',
      'mission members, active, who would not reach their mission',
      'active member tokens of those members',
      'active missions no active user would reach',
      'active users who would newly reach a mission (pairs)',
      'active missions stopped by an old version, creator not active',
      'active tokens of those missions, creator not active',
      'active missions stopped by an old version, creator lacks one of its accounts',
      'active tokens of those missions, creator lacks an account',
    ];
    expect(labels.map((l) => value(l))).toEqual([
      '2', // Alpha and Beta
      '1', // Alpha: Bob still holds it
      '1', // Beta: Dee left, Ada and Cy both keep a lit bell
      '1', // Ada on Alpha
      '1', // Bob on m-ok: he lacks Beta
      '1',
      '1', // m-none: nobody active holds Gamma
      '4', // Ada and Bob newly reach m-dee and m-lack
      '1', // m-dee
      '1',
      '2', // m-lack (Cy lacks Alpha), m-none (Ada lacks Gamma)
      '1',
    ]);
  });
});
