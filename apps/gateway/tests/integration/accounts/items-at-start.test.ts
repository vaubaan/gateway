/**
 * The branches migration 0050 cleared, read again at the start (handbook services/github,
 * "After the update to github 6.0.0"; `accounts/items-at-start.ts`). The store opens as
 * the migration leaves a GitHub account that names its repository: no branch listed, the
 * label every branch carries now and later (`*`) that its missions hold. The real
 * composition root with the shipped GitHub plugin; GitHub is a fake behind
 * `serviceFetch`, never the real API.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { afterEach, describe, expect, it } from 'vitest';

import { openMemoryStore } from '../../../src/server/store';
import type { AccountRecord } from '../../../src/server/store/types';
import {
  createGithubAccount,
  createGithubAccountNamingNoRepository,
} from '../../support/accounts/github';
import {
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { rightsOfLines, sortAccount } from '../../support/store/labels';

const TOKEN = 'github_pat_11AAAAAAA0ITEMSATSTART_0123456789abcdefghijklmnop';
const REPOSITORY = 'acme/app';
/** The label migration 0050 gives a holding that named the repository. */
const EVERY_BRANCH = 'app';

/** The account sorted in one label catching every branch, reading code; the draft picks it. */
function everyBranch(instance: Pick<ExecutionInstance, 'root'>, accountId: string) {
  sortAccount(instance.root.store, accountId, {
    labels: {
      [EVERY_BRANCH]: { when: ['name *'], rights: rightsOfLines([line('github.read-code')]) },
    },
  });
  return { account_id: accountId, labels: [EVERY_BRANCH] };
}
/** The start of the plugin's sentence for an account that names no repository (`NOT_ONE_REPOSITORY`). */
const NOT_ONE_REPOSITORY =
  'this GitHub account was connected before an account named its one repository';
const README = { owner: 'acme', repo: 'app', path: 'README.md' };

type Behaviour = 'answers' | 'network' | 'refused' | 'hangs';

/** GitHub's REST API as the discovery and a file read reach it. */
function fakeGithub(behaviour: Behaviour) {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const paths: string[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const fetch: typeof globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    paths.push(`${url.pathname}${url.search}`);
    if (url.pathname === `/repos/${REPOSITORY}/contents/README.md`) {
      return json({
        type: 'file',
        name: 'README.md',
        path: 'README.md',
        sha: 'a'.repeat(40),
        size: 5,
        encoding: 'base64',
        content: Buffer.from('hello').toString('base64'),
      });
    }
    if (behaviour === 'network') throw new TypeError('fetch failed');
    if (behaviour === 'refused') return json({ message: 'Bad credentials' }, 401);
    if (behaviour === 'hangs') await held;
    if (url.pathname === `/repos/${REPOSITORY}`) {
      return json({ full_name: REPOSITORY, default_branch: 'main' });
    }
    if (url.pathname === `/repos/${REPOSITORY}/branches`) {
      // None is protected: the filter discovery reads (`?protected=true`) returns none.
      if (url.searchParams.get('protected') === 'true') return json([]);
      return json([
        { name: 'main', protected: false },
        { name: 'dev', protected: false },
      ]);
    }
    return json({ message: 'Not Found' }, 404);
  };
  return { fetch, paths, release };
}

interface Started extends ExecutionInstance {
  readonly github: AccountRecord;
  readonly upstream: ReturnType<typeof fakeGithub>;
  readonly mission: IssuedMission;
  readonly gateway: { readonly startedInMs: number };
}

/**
 * A gateway started on a store as migration 0050 leaves it; resolves once the start
 * is done, whatever its discovery does.
 */
async function startAfterUpdate(behaviour: Behaviour, timeoutMs?: number): Promise<Started> {
  const upstream = fakeGithub(behaviour);
  let github: AccountRecord | null = null;
  const begun = Date.now();
  const instance = await executionInstance({
    plugins: [githubPlugin],
    deps: {
      serviceFetch: upstream.fetch,
      ...(timeoutMs === undefined ? {} : { itemsAtStartTimeoutMs: timeoutMs }),
      // The store as the update leaves it, before anything of the start reads it.
      openStore: async ({ encryptor, catalog }) => {
        const store = openMemoryStore({ encryptor, catalog });
        const ada = await store.users.upsertFromIdp({
          issuer: 'http://idp.test',
          subject: 'idp|ada',
          email: 'ada@example.com',
          displayName: 'Ada',
        });
        github = await createGithubAccount(store, {
          firstUserId: ada.id,
          displayName: 'acme-app',
          token: TOKEN,
          repository: REPOSITORY,
          branches: [],
        });
        return store;
      },
    },
  });
  const startedInMs = Date.now() - begun;
  if (github === null) throw new Error('the store was not opened');
  const account: AccountRecord = github;
  const issued = await instance.root.missions.service.issue(instance.ada, {
    name: 'Read the app',
    accounts: [everyBranch(instance, account.id)],
  });
  if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
  return {
    ...instance,
    github: account,
    upstream,
    mission: {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    },
    gateway: { startedInMs },
  };
}

const ONE_SECOND = 1_000;

describe('items at start: the branches migration 0050 cleared', () => {
  let started: Started | null = null;
  afterEach(async () => {
    started?.upstream.release();
    await started?.close();
    started = null;
  });

  const errorOf = (body: Awaited<ReturnType<ExecutionInstance['call']>>): string =>
    JSON.stringify(body.error ?? null);

  it('after migration 0050 on an account naming its repository, the start lists its branches and a read with no ref is served with no manual refresh', async () => {
    started = await startAfterUpdate('answers');
    await started.root.accounts.itemsAtStart.idle();

    // The repository, the account's root (SDK 6), comes first, then its branches.
    const resources = await started.root.store.accounts.listResources(started.github.id);
    expect(resources.map((r) => r.ref).sort()).toEqual([
      'acme/app',
      'acme/app:dev',
      'acme/app:main',
    ]);

    const body = await started.call(started.mission, 'github__get_file_contents', README);
    expect(body.error).toBeUndefined();
    expect(started.upstream.paths).toContain(`/repos/${REPOSITORY}/contents/README.md?ref=main`);
  });

  it('a discovery the network fails leaves the gateway started; the call says the branches could not be read and to refresh from the account page', async () => {
    started = await startAfterUpdate('network');
    await started.root.accounts.itemsAtStart.idle();

    const body = await started.call(started.mission, 'github__get_file_contents', README);
    expect(errorOf(body)).toContain(
      "The branches of acme/app could not be read after the gateway's update: the network could not reach GitHub. Refresh from the account page, then call again.",
    );
    expect(started.upstream.paths.some((p) => p.includes('/contents/'))).toBe(false);
  });

  it('a discovery whose key GitHub refuses leaves the gateway started; the call says the key was refused and to reconnect', async () => {
    started = await startAfterUpdate('refused');
    await started.root.accounts.itemsAtStart.idle();

    const body = await started.call(started.mission, 'github__get_file_contents', README);
    expect(errorOf(body)).toContain(
      "The branches of acme/app could not be read after the gateway's update: GitHub refused the account's key. A user reconnects the account from Accounts, then refreshes from the account page.",
    );
    expect(started.upstream.paths.some((p) => p.includes('/contents/'))).toBe(false);
  });

  it('a call that arrives while the discovery still runs is refused at once, saying the branches are still being read', async () => {
    started = await startAfterUpdate('hangs');
    expect(started.root.accounts.itemsAtStart.stateOf(started.github.id)).toEqual({
      kind: 'reading',
    });

    const asked = Date.now();
    const body = await started.call(started.mission, 'github__get_file_contents', README);
    expect(Date.now() - asked).toBeLessThan(ONE_SECOND);
    expect(errorOf(body)).toContain(
      "The branches of acme/app are still being read after the gateway's update, and this call needs them: call again in a moment, or refresh from the account page.",
    );

    // Once the branches are read, the same call is served.
    started.upstream.release();
    await started.root.accounts.itemsAtStart.idle();
    const after = await started.call(started.mission, 'github__get_file_contents', README);
    expect(after.error).toBeUndefined();
  });

  it('a discovery that times out leaves the gateway started within bounds; a later call says the network did not answer in time', async () => {
    started = await startAfterUpdate('hangs', 50);
    expect(started.gateway.startedInMs).toBeLessThan(30 * ONE_SECOND);
    await started.root.accounts.itemsAtStart.idle();
    expect(started.root.accounts.itemsAtStart.stateOf(started.github.id)).toMatchObject({
      kind: 'failed',
      cause: 'timeout',
    });

    const body = await started.call(started.mission, 'github__get_file_contents', README);
    expect(errorOf(body)).toContain(
      "The branches of acme/app could not be read after the gateway's update: the network did not answer in time. Refresh from the account page, then call again.",
    );
  });

  it('a branch the mission reaches by its label is served while the discovery still runs', async () => {
    started = await startAfterUpdate('hangs');

    const body = await started.call(started.mission, 'github__get_file_contents', {
      ...README,
      ref: 'main',
    });
    expect(body.error).toBeUndefined();
  });
});

describe('items at start: a GitHub account connected before 2026-11-16, which names no repository', () => {
  let instance: ExecutionInstance | null = null;
  afterEach(async () => {
    await instance?.close();
    instance = null;
  });

  it("the start's discovery keeps the account active, records the plugin's sentence and never asks GitHub; a call reads that sentence, not account-unavailable", async () => {
    const upstream = fakeGithub('answers');
    let github: AccountRecord | null = null;
    instance = await executionInstance({
      plugins: [githubPlugin],
      deps: {
        serviceFetch: upstream.fetch,
        openStore: async ({ encryptor, catalog }) => {
          const store = openMemoryStore({ encryptor, catalog });
          const ada = await store.users.upsertFromIdp({
            issuer: 'http://idp.test',
            subject: 'idp|ada',
            email: 'ada@example.com',
            displayName: 'Ada',
          });
          github = await createGithubAccountNamingNoRepository(store, {
            firstUserId: ada.id,
            displayName: 'acme',
            token: TOKEN,
          });
          return store;
        },
      },
    });
    if (github === null) throw new Error('the store was not opened');
    const account: AccountRecord = github;
    await instance.root.accounts.itemsAtStart.idle();

    const after = await instance.root.store.accounts.getById(account.id);
    expect(after?.status).toBe('active');
    const discovery = after?.metadata?.['discovery'] as { ok: boolean; error: string } | undefined;
    expect(discovery?.ok).toBe(false);
    expect(discovery?.error).toContain(NOT_ONE_REPOSITORY);
    expect(upstream.paths).toEqual([]);

    const issued = await instance.root.missions.service.issue(instance.ada, {
      name: 'Read the app',
      accounts: [everyBranch(instance, account.id)],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const body = await instance.call(
      { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix },
      'github__get_file_contents',
      README,
    );
    const error = JSON.stringify(body.error ?? null);
    expect(error).toContain(NOT_ONE_REPOSITORY);
    expect(error).not.toContain('account-unavailable');
    expect((await instance.root.store.accounts.getById(account.id))?.status).toBe('active');
  });
});
