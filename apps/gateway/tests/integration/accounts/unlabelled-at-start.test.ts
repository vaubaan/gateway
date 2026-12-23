/**
 * The upgrade to alpha.41: the items no longer found cleaned at the start
 * (`accounts/unlabelled-at-start.ts`), and a mission's label reaching an item made since,
 * by the account's rules (ADR each-label-carries-its-rights-a-mission-picks-labels). Four
 * shapes of GitHub account as the update finds them. What the repair still does to the
 * old holdings is not proven here: no mission reads them (they go with their tables). The real composition root with the shipped GitHub plugin; GitHub is a fake behind
 * `serviceFetch`, never the real API.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { githubPlugin } from '@vaubaan/plugin-github';
import { afterEach, describe, expect, it } from 'vitest';

import { openMemoryStore } from '../../../src/server/store';
import type { AccountRecord } from '../../../src/server/store/types';
import {
  branchRef,
  createGithubAccount,
  createGithubAccountNamingNoRepository,
} from '../../support/accounts/github';
import { executionInstance, line, type ExecutionInstance } from '../../support/execution/testing';
import { rightsOfLines, sortAccount } from '../../support/store/labels';

const TOKEN = 'github_pat_11AAAAAAA0UNLABELLED_0123456789abcdefghijklmnopqrs';
const STALE = '2026-11-01T00:00:00.000Z';

/** GitHub's REST API: any file read answers; the rest is not found. */
function fakeGithub() {
  const paths: string[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    paths.push(`${url.pathname}${url.search}`);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    // The repository a reconnect names, and its one branch.
    if (url.pathname === '/user') return json({ login: 'ada', id: 1 });
    if (url.pathname === '/repos/acme/a') {
      return json({
        full_name: 'acme/a',
        name: 'a',
        owner: { login: 'acme' },
        default_branch: 'main',
        private: true,
        permissions: { admin: false, push: true, pull: true },
      });
    }
    if (url.pathname === '/repos/acme/a/branches') {
      // None is protected: the filter discovery reads (`?protected=true`) returns none.
      if (url.searchParams.get('protected') === 'true') return json([]);
      return json(url.searchParams.get('page') === '2' ? [] : [{ name: 'main', protected: false }]);
    }
    if (url.pathname.includes('/contents/')) {
      return new Response(
        JSON.stringify({
          type: 'file',
          name: 'README.md',
          path: 'README.md',
          sha: 'a'.repeat(40),
          size: 5,
          encoding: 'base64',
          content: Buffer.from('hello').toString('base64'),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response('{"message":"Not Found"}', { status: 404 });
  };
  return { fetch, paths };
}

/**
 * Migration 0083's own statements that type a resource stored without one, read from the
 * migration file and run on this store: its definitions, `m83_typed` with its index, then its
 * write. A change of that rule in 0083 changes what this test sees.
 */
function typeAs0083(db: { exec(sql: string): unknown }): void {
  const sql = readFileSync(
    join(import.meta.dirname, '../../../migrations/0083_rights_to_sdk6.sql'),
    'utf8',
  );
  const statement = (start: string): string => {
    const at = sql.indexOf(start);
    if (at === -1) throw new Error(`0083 has no statement ${start}`);
    return sql.slice(at, sql.indexOf(';\n', at) + 1);
  };
  db.exec(
    [
      statement('CREATE TEMP TABLE m83_plugin AS'),
      statement('CREATE TEMP TABLE m83_acct AS'),
      statement('CREATE TEMP TABLE m83_onetype AS'),
      statement('CREATE TEMP TABLE m83_typed AS'),
      statement('CREATE INDEX temp.m83_typed_resource'),
      statement('UPDATE account_resources SET level = (SELECT t.type FROM m83_typed'),
      'DROP TABLE m83_typed; DROP TABLE m83_onetype; DROP TABLE m83_acct; DROP TABLE m83_plugin;',
    ].join('\n'),
  );
}

interface Rig extends ExecutionInstance {
  readonly before: AccountRecord;
  readonly multi: AccountRecord;
  readonly post: AccountRecord;
  readonly upstream: ReturnType<typeof fakeGithub>;
}

async function rig(): Promise<Rig> {
  const upstream = fakeGithub();
  const instance = await executionInstance({
    plugins: [githubPlugin],
    deps: { serviceFetch: upstream.fetch },
  });
  const { store } = instance.root;
  const firstUserId = instance.ada.id;
  // Connected before 2026-11-16: names no repository, kept the repositories of its key.
  const before = await createGithubAccountNamingNoRepository(store, {
    firstUserId,
    displayName: 'before',
    token: TOKEN,
  });
  await store.accounts.syncDiscoveredResources(
    before.id,
    ['acme/a', 'acme/b'].map((ref) => ({ ref, displayName: ref, serviceLabel: null })),
  );
  // Reconnected naming acme/app: the repository rows of its old key are still there.
  const multi = await createGithubAccount(store, {
    firstUserId,
    displayName: 'multi',
    token: TOKEN,
    repository: 'acme/app',
    branches: ['main'],
  });
  await store.accounts.syncDiscoveredResources(multi.id, [
    { ref: branchRef('acme/app', 'main'), displayName: 'main', serviceLabel: null },
    ...['acme/app', 'acme/old'].map((ref) => ({ ref, displayName: ref, serviceLabel: null })),
  ]);
  // Connected after 2026-11-16: its branches only, one label of its user by pattern.
  const post = await createGithubAccount(store, {
    firstUserId,
    displayName: 'post',
    token: TOKEN,
    repository: 'acme/post',
    branches: ['main', 'dev', 'release-1'],
  });
  await store.labels.createUserLabel({
    accountId: post.id,
    level: 'branch',
    name: 'release',
    pattern: { glob: 'release-*', on: 'name' },
    itemIds: [],
  });
  // The rows stay as a 5.x GitHub discovery wrote them, without a type; the update to R3 runs
  // migration 0083 on them, which types `owner/repo` a repository and `owner/repo:branch` a
  // branch: the placement reads no type from the plugin.
  typeAs0083(store.db);
  return { ...instance, before, multi, post, upstream };
}

/**
 * Sorts the account by these rules (first match wins), each label reading code, and
 * issues a mission picking `pick`; throws when refused.
 */
async function issue(
  r: Pick<ExecutionInstance, 'root' | 'ada'>,
  accountId: string,
  rules: Readonly<Record<string, readonly string[]>>,
  pick: string,
) {
  const rights = rightsOfLines([line('github.read-code')]);
  sortAccount(r.root.store, accountId, {
    // The account lists its root repository and its branches: the labels hold branches.
    level: 'branch',
    labels: Object.fromEntries(
      Object.entries(rules).map(([name, when]) => [name, { when, rights }]),
    ),
  });
  const result = await r.root.missions.service.issue(r.ada, {
    name: `On ${accountId}`,
    accounts: [{ account_id: accountId, labels: [pick] }],
  });
  if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
  return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
}

const refsOf = async (r: Pick<ExecutionInstance, 'root'>, accountId: string) =>
  (await r.root.store.accounts.listResources(accountId)).map((x) => x.ref).sort();

describe('the update to alpha.41: items no longer found and the unlabelled items', () => {
  let r: Rig | null = null;
  afterEach(async () => {
    await r?.close();
    r = null;
  });

  it('cleans the repository row no longer found of a reconnected account and keeps its root, idempotent', async () => {
    r = await rig();
    r.root.store.db
      .prepare(`UPDATE account_resources SET stale_since = ? WHERE account_id = ? AND ref = ?`)
      .run(STALE, r.multi.id, 'acme/old');

    await r.root.accounts.unlabelledAtStart.runAll();

    // acme/old, a repository no longer found, goes: no mission names an item (a mission picks
    // labels), so nothing holds it back. The account's own repository, its top, is the root
    // row (SDK 6: every call reads the root from it) and stays.
    expect(await refsOf(r, r.multi.id)).toEqual(['acme/app', 'acme/app:main']);
    // Idempotent: a second start changes nothing.
    await r.root.accounts.unlabelledAtStart.runAll();
    expect(await refsOf(r, r.multi.id)).toEqual(['acme/app', 'acme/app:main']);
    // A mission whose label catches the branch reads it.
    const onMain = await issue(r, r.multi.id, { app: ['name main'] }, 'app');
    const body = await r.call(onMain, 'github__get_file_contents', {
      owner: 'acme',
      repo: 'app',
      path: 'README.md',
      ref: 'main',
    });
    expect(body.error).toBeUndefined();
  });

  it('leaves an account connected before 2026-11-16 alone: its repository is not known', async () => {
    r = await rig();
    r.root.store.db
      .prepare(`UPDATE account_resources SET stale_since = ? WHERE account_id = ?`)
      .run(STALE, r.before.id);

    await r.root.accounts.unlabelledAtStart.runAll();

    expect(await refsOf(r, r.before.id)).toEqual(['acme/a', 'acme/b']);
  });

  it('an account connected before 2026-11-16, reconnected naming one of its repositories, its token left blank: its branches are listed, the other repository no longer found is cleaned, and a mission whose label catches the branch reads it', async () => {
    r = await rig();
    // Rows listed long ago: the reconnect's discovery finds them gone, past the grace.
    r.root.store.db
      .prepare(`UPDATE account_resources SET first_seen_at = ? WHERE account_id = ?`)
      .run(STALE, r.before.id);

    // Accounts › the account › Reconnect: Repository filled in once, the token left blank (the
    // stored one is checked again).
    await r.root.accounts.service.start({ user: r.ada }, 'github', {
      reconnectId: r.before.id,
      fields: { token: '', repository: 'acme/a' },
    });

    // acme/b, no longer found, goes; acme/a, the repository it names now, is its root and stays.
    expect(await refsOf(r, r.before.id)).toEqual(['acme/a', 'acme/a:main']);
    const onA = await issue(r, r.before.id, { a: ['name main'] }, 'a');
    const body = await r.call(onA, 'github__get_file_contents', {
      owner: 'acme',
      repo: 'a',
      path: 'README.md',
      ref: 'main',
    });
    expect(body.error).toBeUndefined();
  });

  it('leaves an account connected after 2026-11-16 as it is', async () => {
    r = await rig();

    await r.root.accounts.unlabelledAtStart.runAll();

    expect(await refsOf(r, r.post.id)).toEqual([
      'acme/post:dev',
      'acme/post:main',
      'acme/post:release-1',
    ]);
  });

  it("a mission's label catching every branch reaches a branch made since, and not one an earlier rule places elsewhere", async () => {
    r = await rig();
    // First match wins: release-* in `release`, every other branch in `work`.
    const unlabelled = await issue(
      r,
      r.post.id,
      { release: ['name release-*'], work: ['name *'] },
      'work',
    );
    const read = (ref: string) =>
      r!.call(unlabelled, 'github__get_file_contents', {
        owner: 'acme',
        repo: 'post',
        path: 'README.md',
        ref,
      });

    expect((await read('main')).error).toBeUndefined();
    expect((await read('feat/new')).error).toBeUndefined();
    expect(JSON.stringify((await read('release-1')).error)).toContain('label-not-in-mission');
    expect(JSON.stringify((await read('release-2')).error)).toContain('label-not-in-mission');
  });
});

describe('a repair that fails at the start', () => {
  it('is logged at error with the account and the reason, listed for an administrator, and does not stop the start; the next repair that succeeds clears it', async () => {
    const lines: string[] = [];
    let multi: AccountRecord | null = null;
    let broken = true;
    const instance = await executionInstance({
      plugins: [githubPlugin],
      deps: {
        serviceFetch: fakeGithub().fetch,
        logWrite: (_level: string, line: string) => lines.push(line),
        openStore: async ({ encryptor, catalog }) => {
          const store = openMemoryStore({ encryptor, catalog });
          const ada = await store.users.upsertFromIdp({
            issuer: 'http://idp.test',
            subject: 'idp|ada',
            email: 'ada@example.com',
            displayName: 'Ada',
          });
          multi = await createGithubAccount(store, {
            firstUserId: ada.id,
            displayName: 'multi',
            token: TOKEN,
            repository: 'acme/app',
            branches: ['main'],
          });
          const clean = store.missions.cleanGoneItems.bind(store.missions);
          store.missions.cleanGoneItems = async (accountId, top, root) => {
            if (broken) throw new Error('database is locked');
            return clean(accountId, top, root);
          };
          return store;
        },
      },
    });
    try {
      if (multi === null) throw new Error('the store was not opened');
      const account: AccountRecord = multi;
      // The gateway started: it serves.
      expect(instance.root.store.schemaVersion).toBeGreaterThan(0);
      const failed = lines.find((line) => line.includes('items no longer found: not cleaned'));
      expect(failed).toContain('"level":"error"');
      expect(failed).toContain(account.id);
      expect(failed).toContain('database is locked');
      expect(instance.root.accounts.unlabelledAtStart.failures()).toEqual([
        { account_id: account.id, display_name: 'multi', reason: 'database is locked' },
      ]);

      broken = false;
      await instance.root.accounts.unlabelledAtStart.forAccount(account.id);
      expect(instance.root.accounts.unlabelledAtStart.failures()).toEqual([]);
    } finally {
      await instance.close();
    }
  });
});

describe('a GitHub outage never cleans an item nor touches a holding', () => {
  type Mode = 'answers' | 'unreachable' | 'http-500' | 'http-401' | 'http-403' | 'timeout';
  /** GitHub as the discovery reaches it, its behaviour switched by the test. */
  function switchableGithub(branches: () => readonly string[]) {
    let mode: Mode = 'answers';
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const fetch: typeof globalThis.fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (mode === 'unreachable') throw new TypeError('fetch failed');
      if (mode === 'timeout') throw new DOMException('The operation timed out.', 'TimeoutError');
      if (mode !== 'answers') {
        return json({ message: 'GitHub is down' }, Number(mode.slice('http-'.length)));
      }
      if (url.pathname === '/repos/acme/post') {
        return json({ full_name: 'acme/post', default_branch: 'main' });
      }
      if (url.pathname === '/repos/acme/post/branches') {
        // None is protected: the filter discovery reads (`?protected=true`) returns none.
        if (url.searchParams.get('protected') === 'true') return json([]);
        return json(branches().map((name) => ({ name, protected: false })));
      }
      return json({ message: 'Not Found' }, 404);
    };
    return { fetch, set: (next: Mode) => (mode = next) };
  }

  for (const mode of ['unreachable', 'http-500', 'http-401', 'http-403', 'timeout'] as const) {
    it(`GitHub ${mode}: no item goes stale, none is deleted`, async () => {
      const github = switchableGithub(() => ['main']);
      const instance = await executionInstance({
        plugins: [githubPlugin],
        deps: { serviceFetch: github.fetch },
      });
      try {
        const { store } = instance.root;
        const post = await createGithubAccount(store, {
          firstUserId: instance.ada.id,
          displayName: 'post',
          token: TOKEN,
          repository: 'acme/post',
          branches: ['main', 'dev'],
        });
        // Past the grace a new item has: a discovery that answered would mark dev stale.
        store.db
          .prepare(`UPDATE account_resources SET first_seen_at = ? WHERE account_id = ?`)
          .run(STALE, post.id);

        github.set(mode);
        const outcome = await instance.root.accounts.service.refreshOnItsOwn(post.id, 'scheduled');
        await instance.root.accounts.unlabelledAtStart.runAll();

        expect(outcome?.record.ok ?? false).toBe(false);
        const rows = await store.accounts.listResources(post.id);
        expect(rows.map((x) => [x.ref, x.staleSince])).toEqual([
          ['acme/post:dev', null],
          ['acme/post:main', null],
        ]);
      } finally {
        await instance.close();
      }
    });
  }

  it('GitHub down at the first start, then up: only the discovery that answered cleans the deleted branch', async () => {
    let listed: readonly string[] = ['main'];
    const github = switchableGithub(() => listed);
    const instance = await executionInstance({
      plugins: [githubPlugin],
      deps: { serviceFetch: github.fetch },
    });
    try {
      const { store } = instance.root;
      const post = await createGithubAccount(store, {
        firstUserId: instance.ada.id,
        displayName: 'post',
        token: TOKEN,
        repository: 'acme/post',
        branches: ['main', 'dev'],
      });
      store.db
        .prepare(`UPDATE account_resources SET first_seen_at = ? WHERE account_id = ?`)
        .run(STALE, post.id);
      const r = instance;

      github.set('http-500');
      await instance.root.accounts.service.refreshOnItsOwn(post.id, 'scheduled');
      await instance.root.accounts.unlabelledAtStart.runAll();
      expect(await refsOf(r, post.id)).toEqual(['acme/post:dev', 'acme/post:main']);

      // Up again: dev was deleted on GitHub, the discovery says so, the next repair cleans it.
      github.set('answers');
      listed = ['main'];
      await instance.root.accounts.service.refreshOnItsOwn(post.id, 'scheduled');
      await instance.root.accounts.unlabelledAtStart.runAll();
      // The discovery that answered lists the root repository too: it stays.
      expect(await refsOf(r, post.id)).toEqual(['acme/post', 'acme/post:main']);
    } finally {
      await instance.close();
    }
  });
});
