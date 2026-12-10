/**
 * The upgrade to alpha.41: the items no longer found cleaned at the start, the holdings
 * they leave empty moved to the account's unlabelled items, now and later (intent
 * scope-a-mission-with-my-own-labels, "Reach every unlabelled item, now and later";
 * `accounts/unlabelled-at-start.ts`). Four shapes of GitHub account as the update finds
 * them. The real composition root with the shipped GitHub plugin; GitHub is a fake behind
 * `serviceFetch`, never the real API.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { afterEach, describe, expect, it } from 'vitest';

import { UNLABELLED } from '../../../src/lib/labels/labels';
import { openMemoryStore } from '../../../src/server/store';
import type { AccountRecord } from '../../../src/server/store/types';
import {
  branchRef,
  createGithubAccount,
  createGithubAccountNamingNoRepository,
} from '../../support/accounts/github';
import { executionInstance, line, type ExecutionInstance } from '../../support/execution/testing';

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
  const owner = { kind: 'user' as const, id: instance.ada.id };
  // Connected before 2026-11-16: names no repository, kept the repositories of its key.
  const before = await createGithubAccountNamingNoRepository(store, {
    owner,
    displayName: 'before',
    token: TOKEN,
  });
  await store.accounts.syncDiscoveredResources(
    before.id,
    ['acme/a', 'acme/b'].map((ref) => ({ ref, displayName: ref, serviceLabel: null })),
  );
  // Reconnected naming acme/app: the repository rows of its old key are still there.
  const multi = await createGithubAccount(store, {
    owner,
    displayName: 'multi',
    token: TOKEN,
    repository: 'acme/app',
    branches: ['main'],
  });
  await store.accounts.syncDiscoveredResources(multi.id, [
    { ref: branchRef('acme/app', 'main'), displayName: 'main', serviceLabel: null },
    ...['acme/app', 'acme/old'].map((ref) => ({ ref, displayName: ref, serviceLabel: null })),
  ]);
  // Connected after 2026-11-16: its branches only, one label of the owner by pattern.
  const post = await createGithubAccount(store, {
    owner,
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
  return { ...instance, before, multi, post, upstream };
}

/** Issues a mission on one account; throws when refused. */
async function issue(
  r: Pick<ExecutionInstance, 'root' | 'ada'>,
  accountId: string,
  holds: { label: string } | { refs: readonly string[] },
) {
  const result = await r.root.missions.service.issue(r.ada, {
    name: `On ${accountId}`,
    accounts: [
      {
        account_id: accountId,
        ...('label' in holds
          ? { label: holds.label }
          : { resources: { scope: 'selected' as const, resource_refs: [...holds.refs] } }),
        policy: [line('github.read-code')],
      },
    ],
    period: { kind: 'recurring', length_seconds: 86_400 },
    expires_at: null,
  });
  if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
  return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
}

const refsOf = async (r: Pick<ExecutionInstance, 'root'>, accountId: string) =>
  (await r.root.store.accounts.listResources(accountId)).map((x) => x.ref).sort();

const holdingsOf = (r: Pick<ExecutionInstance, 'root'>, missionId: string) =>
  r.root.store.db
    .prepare(
      `SELECT h.unlabelled, l.name AS label,
         (SELECT count(*) FROM mission_resources m WHERE m.holding_id = h.id) AS named
       FROM mission_holdings h LEFT JOIN account_labels l ON l.id = h.label_id
       WHERE h.mission_id = ?`,
    )
    .all(missionId);

/** Per holding, how many named items the service no longer lists (the card's "holds only … no longer found"). */
const goneOf = async (r: Pick<ExecutionInstance, 'root' | 'ada'>, missionId: string) =>
  ((await r.root.missions.service.get(r.ada, missionId))?.accounts ?? []).flatMap((a) =>
    a.holdings.map((h) => h.gone ?? 0),
  );

describe('the update to alpha.41: items no longer found and the unlabelled items', () => {
  let r: Rig | null = null;
  afterEach(async () => {
    await r?.close();
    r = null;
  });

  it('cleans the old repository row of a reconnected account: a holding left with it holds the unlabelled branches of that repository; one left with another repository only is never widened, its card says so', async () => {
    r = await rig();
    const onlyTop = await issue(r, r.multi.id, { refs: ['acme/app'] });
    const onlyOld = await issue(r, r.multi.id, { refs: ['acme/old'] });
    // Both repositories named: it named the one the account holds, so it gains nothing new.
    const topAndOld = await issue(r, r.multi.id, { refs: ['acme/app', 'acme/old'] });
    const oldAndMain = await issue(r, r.multi.id, {
      refs: ['acme/old', branchRef('acme/app', 'main')],
    });
    r.root.store.db
      .prepare(`UPDATE account_resources SET stale_since = ? WHERE account_id = ? AND ref = ?`)
      .run(STALE, r.multi.id, 'acme/old');

    await r.root.accounts.unlabelledAtStart.runAll();

    // The repository's own row goes; acme/old stays, listed as no longer found.
    expect(await refsOf(r, r.multi.id)).toEqual(['acme/app:main', 'acme/old']);
    expect(holdingsOf(r, onlyTop.mission.id)).toEqual([{ unlabelled: 1, label: null, named: 0 }]);
    expect(holdingsOf(r, topAndOld.mission.id)).toEqual([{ unlabelled: 1, label: null, named: 0 }]);
    // Never given a repository it did not name: left as it was, holding nothing live.
    expect(holdingsOf(r, onlyOld.mission.id)).toEqual([{ unlabelled: 0, label: null, named: 1 }]);
    expect(await goneOf(r, onlyOld.mission.id)).toEqual([1]);
    expect(holdingsOf(r, oldAndMain.mission.id)).toEqual([
      { unlabelled: 0, label: null, named: 2 },
    ]);
    // Idempotent: a second start changes nothing.
    await r.root.accounts.unlabelledAtStart.runAll();
    expect(holdingsOf(r, onlyTop.mission.id)).toEqual([{ unlabelled: 1, label: null, named: 0 }]);
    expect(holdingsOf(r, onlyOld.mission.id)).toEqual([{ unlabelled: 0, label: null, named: 1 }]);
    // The mission that held the repository reads its branches; the other reads nothing there.
    const read = (mission: typeof onlyTop) =>
      r!.call(mission, 'github__get_file_contents', {
        owner: 'acme',
        repo: 'app',
        path: 'README.md',
        ref: 'main',
      });
    expect((await read(onlyTop)).error).toBeUndefined();
    expect((await read(onlyOld)).error).toBeDefined();
  });

  it('leaves an account connected before 2026-11-16 alone: its repository is not known', async () => {
    r = await rig();
    const named = await issue(r, r.before.id, { refs: ['acme/a'] });
    r.root.store.db
      .prepare(`UPDATE account_resources SET stale_since = ? WHERE account_id = ?`)
      .run(STALE, r.before.id);

    await r.root.accounts.unlabelledAtStart.runAll();

    expect(await refsOf(r, r.before.id)).toEqual(['acme/a', 'acme/b']);
    expect(holdingsOf(r, named.mission.id)).toEqual([{ unlabelled: 0, label: null, named: 1 }]);
  });

  it('an account connected before 2026-11-16, reconnected naming one of its repositories, its token left blank: a mission that named it holds its unlabelled branches with no edit; one that named another repository is left empty and its card says so', async () => {
    r = await rig();
    const namedA = await issue(r, r.before.id, { refs: ['acme/a'] });
    const namedB = await issue(r, r.before.id, { refs: ['acme/b'] });
    // Rows listed long ago: the reconnect's discovery finds them gone, past the grace.
    r.root.store.db
      .prepare(`UPDATE account_resources SET first_seen_at = ? WHERE account_id = ?`)
      .run(STALE, r.before.id);

    // Accounts › the account › Reconnect: Repository filled in once, the token left blank (the
    // stored one is checked again).
    await r.root.accounts.service.start({ user: r.ada, groups: [] }, 'github', {
      reconnectId: r.before.id,
      fields: { token: '', repository: 'acme/a' },
    });

    expect(await refsOf(r, r.before.id)).toEqual(['acme/a:main', 'acme/b']);
    expect(holdingsOf(r, namedA.mission.id)).toEqual([{ unlabelled: 1, label: null, named: 0 }]);
    // Another repository of the old key: never widened to acme/a. Its row stays, no longer
    // found, for the card to read "holds only branches no longer found".
    expect(holdingsOf(r, namedB.mission.id)).toEqual([{ unlabelled: 0, label: null, named: 1 }]);
    expect(await goneOf(r, namedB.mission.id)).toEqual([1]);
    const body = await r.call(namedA, 'github__get_file_contents', {
      owner: 'acme',
      repo: 'a',
      path: 'README.md',
      ref: 'main',
    });
    expect(body.error).toBeUndefined();
  });

  it('leaves an account connected after 2026-11-16, its holdings and a hand-made "*" label as they are', async () => {
    r = await rig();
    await r.root.store.labels.createUserLabel({
      accountId: r.post.id,
      level: 'branch',
      name: 'all-branches',
      pattern: { glob: '*', on: 'name' },
      itemIds: [],
    });
    const named = await issue(r, r.post.id, { refs: [branchRef('acme/post', 'main')] });
    const star = await issue(r, r.post.id, { label: 'all-branches' });

    await r.root.accounts.unlabelledAtStart.runAll();

    expect(await refsOf(r, r.post.id)).toEqual([
      'acme/post:dev',
      'acme/post:main',
      'acme/post:release-1',
    ]);
    expect(holdingsOf(r, named.mission.id)).toEqual([{ unlabelled: 0, label: null, named: 1 }]);
    expect(holdingsOf(r, star.mission.id)).toEqual([
      { unlabelled: 0, label: 'all-branches', named: 0 },
    ]);
  });

  it("a mission holding the unlabelled items reaches a branch made since, and not one a label of the owner's pattern names", async () => {
    r = await rig();
    const unlabelled = await issue(r, r.post.id, { label: UNLABELLED });
    const read = (ref: string) =>
      r!.call(unlabelled, 'github__get_file_contents', {
        owner: 'acme',
        repo: 'post',
        path: 'README.md',
        ref,
      });

    expect((await read('main')).error).toBeUndefined();
    expect((await read('feat/new')).error).toBeUndefined();
    expect(JSON.stringify((await read('release-1')).error)).toContain('resource-not-in-mission');
    expect(JSON.stringify((await read('release-2')).error)).toContain('resource-not-in-mission');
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
            owner: { kind: 'user', id: ada.id },
            displayName: 'multi',
            token: TOKEN,
            repository: 'acme/app',
            branches: ['main'],
          });
          const clean = store.missions.cleanGoneItems.bind(store.missions);
          store.missions.cleanGoneItems = async (accountId, top) => {
            if (broken) throw new Error('database is locked');
            return clean(accountId, top);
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
        return json(branches().map((name) => ({ name, protected: false })));
      }
      return json({ message: 'Not Found' }, 404);
    };
    return { fetch, set: (next: Mode) => (mode = next) };
  }

  for (const mode of ['unreachable', 'http-500', 'http-401', 'http-403', 'timeout'] as const) {
    it(`GitHub ${mode}: no item goes stale, none is deleted, no holding changes`, async () => {
      const github = switchableGithub(() => ['main']);
      const instance = await executionInstance({
        plugins: [githubPlugin],
        deps: { serviceFetch: github.fetch },
      });
      try {
        const { store } = instance.root;
        const post = await createGithubAccount(store, {
          owner: { kind: 'user', id: instance.ada.id },
          displayName: 'post',
          token: TOKEN,
          repository: 'acme/post',
          branches: ['main', 'dev'],
        });
        // Past the grace a new item has: a discovery that answered would mark dev stale.
        store.db
          .prepare(`UPDATE account_resources SET first_seen_at = ? WHERE account_id = ?`)
          .run(STALE, post.id);
        const r = instance;
        const named = await issue(instance, post.id, {
          refs: [branchRef('acme/post', 'dev')],
        });
        const before = holdingsOf(r, named.mission.id);

        github.set(mode);
        const outcome = await instance.root.accounts.service.refreshOnItsOwn(post.id, 'scheduled');
        await instance.root.accounts.unlabelledAtStart.runAll();

        expect(outcome?.record.ok ?? false).toBe(false);
        const rows = await store.accounts.listResources(post.id);
        expect(rows.map((x) => [x.ref, x.staleSince])).toEqual([
          ['acme/post:dev', null],
          ['acme/post:main', null],
        ]);
        expect(holdingsOf(r, named.mission.id)).toEqual(before);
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
        owner: { kind: 'user', id: instance.ada.id },
        displayName: 'post',
        token: TOKEN,
        repository: 'acme/post',
        branches: ['main', 'dev'],
      });
      store.db
        .prepare(`UPDATE account_resources SET first_seen_at = ? WHERE account_id = ?`)
        .run(STALE, post.id);
      const r = instance;
      const named = await issue(instance, post.id, {
        refs: [branchRef('acme/post', 'dev')],
      });

      github.set('http-500');
      await instance.root.accounts.service.refreshOnItsOwn(post.id, 'scheduled');
      await instance.root.accounts.unlabelledAtStart.runAll();
      expect(await refsOf(r, post.id)).toEqual(['acme/post:dev', 'acme/post:main']);
      expect(holdingsOf(r, named.mission.id)).toEqual([{ unlabelled: 0, label: null, named: 1 }]);

      // Up again: dev was deleted on GitHub, the discovery says so, the next repair cleans it.
      github.set('answers');
      listed = ['main'];
      await instance.root.accounts.service.refreshOnItsOwn(post.id, 'scheduled');
      await instance.root.accounts.unlabelledAtStart.runAll();
      expect(await refsOf(r, post.id)).toEqual(['acme/post:main']);
      expect(holdingsOf(r, named.mission.id)).toEqual([{ unlabelled: 1, label: null, named: 0 }]);
    } finally {
      await instance.close();
    }
  });
});
