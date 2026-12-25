/**
 * GitHub's REST API as the git remote reads it (`git-rest.ts`) : each read
 * through the SDK's transport, an absent object as `null`, a field of
 * another type as "not said", every other failure typed. No test reaches
 * GitHub.
 */
import { describe, expect, test } from 'vitest';

import { UpstreamAuthError, UpstreamHttpError, UpstreamProtocolError } from '@vaubaan/plugin-sdk';
import { mockFetch, type MockRoute } from '@vaubaan/plugin-sdk/testing';

import { GithubRest } from '../../src/git-rest.ts';
import { pushReviewMaxFilesOf } from '../../src/settings.ts';
import { executeCtx } from './fixtures.ts';

const API = 'https://api.github.com/repos/acme/app';
const SHA = 'a'.repeat(40);
const TREE = 'b'.repeat(40);
const target = { owner: 'acme', repo: 'app', ref: 'acme/app' };

const restOver = (...routes: MockRoute[]) => new GithubRest(executeCtx(mockFetch(routes)), target);

describe('GithubRest — absent objects', () => {
  test.each([404, 409])('a ref GitHub answers %i for does not exist', async (status) => {
    const rest = restOver({ method: 'GET', url: `${API}/git/ref/heads/main`, status, body: {} });
    expect(await rest.refValue('refs/heads/main')).toBeNull();
  });

  test('an object GitHub holds neither as a commit nor as a tag is null', async () => {
    const rest = restOver(
      { method: 'GET', url: `${API}/git/commits/${SHA}`, status: 404, body: {} },
      { method: 'GET', url: `${API}/git/tags/${SHA}`, status: 422, body: {} },
    );
    expect(await rest.gitObject(SHA)).toBeNull();
  });

  test('a comparison without common history is a refusal, not a failure', async () => {
    const rest = restOver({ method: 'GET', url: `${API}/compare/main...${SHA}`, status: 404 });
    expect(await rest.compare('main', SHA, 'the push')).toMatchObject({ ok: false });
  });
});

describe('GithubRest — answers read field by field', () => {
  test('a commit, its tree and parents', async () => {
    const rest = restOver({
      method: 'GET',
      url: `${API}/git/commits/${SHA}`,
      body: { sha: SHA, tree: { sha: TREE }, parents: [{ sha: TREE }, { sha: 7 }, 'x'] },
    });
    expect(await rest.gitObject(SHA)).toEqual({ kind: 'commit', tree: TREE, parents: [TREE] });
  });

  test('a ref whose value is not a string is not said', async () => {
    const rest = restOver({
      method: 'GET',
      url: `${API}/git/ref/heads/main`,
      body: { ref: 'refs/heads/main', object: { sha: 42 } },
    });
    expect(await rest.refValue('refs/heads/main')).toBeNull();
  });

  test('a tree with an entry of another shape is not read', async () => {
    const rest = restOver({
      method: 'GET',
      url: `${API}/git/trees/${TREE}`,
      body: { sha: TREE, tree: [{ path: 'a', mode: '100644', sha: SHA }, { path: 'b' }] },
    });
    expect(await rest.gitTree(TREE)).toBeNull();
  });
});

describe('GithubRest — failures', () => {
  test.each([401, 403])('%i on a read is UpstreamAuthError', async (status) => {
    const rest = restOver({ method: 'GET', url: API, status, body: { message: 'no' } });
    await expect(rest.defaultBranch()).rejects.toBeInstanceOf(UpstreamAuthError);
  });

  test('another failed status is UpstreamHttpError with that status', async () => {
    const rest = restOver({ method: 'GET', url: API, status: 503, body: 'down' });
    await expect(rest.defaultBranch()).rejects.toMatchObject({
      name: 'UpstreamHttpError',
      status: 503,
    });
    await expect(
      restOver({ method: 'GET', url: API, status: 500 }).defaultBranch(),
    ).rejects.toBeInstanceOf(UpstreamHttpError);
  });

  test('an answer that is not JSON, or not of the expected kind, is UpstreamProtocolError', async () => {
    await expect(
      restOver({ method: 'GET', url: API, body: '<html>' }).defaultBranch(),
    ).rejects.toBeInstanceOf(UpstreamProtocolError);
    await expect(
      restOver({ method: 'GET', url: /\/commits\?sha=/, body: { sha: SHA } }).ancestors(SHA, 1),
    ).rejects.toBeInstanceOf(UpstreamProtocolError);
  });
});

describe('GithubRest — a comparison of 300 files or more', () => {
  const BASE = 'c'.repeat(40);
  const BASE_TREE = 'd'.repeat(40);
  const blob = (n: number) => String(n).padStart(40, '0');
  const listed = Array.from({ length: 300 }, (_, i) => ({ filename: `f${i}` }));
  const compared: MockRoute = {
    method: 'GET',
    url: `${API}/compare/main...${SHA}`,
    body: {
      status: 'ahead',
      ahead_by: 1,
      total_commits: 1,
      commits: [{ sha: SHA }],
      merge_base_commit: { sha: BASE },
      files: listed,
    },
  };
  /** The two commits and their trees: `changed` paths differ, `kept` are the same. */
  const trees = (changed: number, kept = 5, truncated = false): MockRoute[] => {
    const same = Array.from({ length: kept }, (_, i) => ({
      path: `same/${i}`,
      type: 'blob',
      mode: '100644',
      sha: blob(i),
    }));
    const before = [
      ...same,
      { path: 'gone', type: 'blob', mode: '100644', sha: blob(9000) },
      { path: 'src', type: 'tree', mode: '040000', sha: blob(9001) },
    ];
    const after = [
      ...same,
      ...Array.from({ length: changed - 1 }, (_, i) => ({
        path: `new/${i}`,
        type: 'blob',
        mode: '100644',
        sha: blob(i),
      })),
    ];
    return [
      {
        method: 'GET',
        url: `${API}/git/commits/${BASE}`,
        body: { sha: BASE, tree: { sha: BASE_TREE }, parents: [] },
      },
      {
        method: 'GET',
        url: `${API}/git/commits/${SHA}`,
        body: { sha: SHA, tree: { sha: TREE }, parents: [{ sha: BASE }] },
      },
      {
        method: 'GET',
        url: `${API}/git/trees/${BASE_TREE}?recursive=1`,
        body: { sha: BASE_TREE, tree: before },
      },
      {
        method: 'GET',
        url: `${API}/git/trees/${TREE}?recursive=1`,
        body: { sha: TREE, tree: after, truncated },
      },
    ];
  };
  const restWith = (setting: string | undefined, ...routes: MockRoute[]) =>
    new GithubRest(
      executeCtx(
        mockFetch(routes),
        undefined,
        setting === undefined ? {} : { settings: { push_review_max_files: setting } },
      ),
      target,
    );

  test("is refused at the account's default, saying where to raise it, and reads no tree", async () => {
    const fetch = mockFetch([compared]);
    const rest = new GithubRest(executeCtx(fetch), target);
    expect(await rest.compare('main', SHA, 'refs/heads/big')).toEqual({
      ok: false,
      reason:
        'refs/heads/big is too large to review (300 or more files); push it in smaller parts, or raise the GitHub account\'s setting "Files a push may change" (now 300, at most 5000) on its page',
      status: 'ahead',
      commits: 1,
    });
    expect(fetch.calls.some((c) => c.url.includes('/git/'))).toBe(false);
  });

  test('lists every changed path from the two trees when the account allows more', async () => {
    const rest = restWith('1000', compared, ...trees(450));
    const answer = await rest.compare('main', SHA, 'refs/heads/big');
    expect(answer.ok).toBe(true);
    const files = answer.ok ? answer.files : [];
    expect(files).toHaveLength(450);
    expect(files).toContain('gone');
    expect(files).not.toContain('same/0');
    expect(files).not.toContain('src');
  });

  test("is refused past the account's limit, with the number it changes", async () => {
    const rest = restWith('400', compared, ...trees(450));
    expect(await rest.compare('main', SHA, 'refs/heads/big')).toMatchObject({
      ok: false,
      reason:
        'refs/heads/big is too large to review (450 files, more than 400); push it in smaller parts, or raise the GitHub account\'s setting "Files a push may change" (now 400, at most 5000) on its page',
    });
  });

  test('is refused when GitHub truncates a tree', async () => {
    const rest = restWith('5000', compared, ...trees(450, 5, true));
    const answer = await rest.compare('main', SHA, 'refs/heads/big');
    expect(answer.ok).toBe(false);
    expect(answer.ok ? '' : answer.reason).toContain(
      'cannot be reviewed: GitHub did not list every file',
    );
  });
});

describe('pushReviewMaxFilesOf', () => {
  test.each([
    [undefined, 300],
    ['', 300],
    ['abc', 300],
    ['100', 300],
    ['1200', 1200],
    ['9999', 5000],
  ])('reads %j as %i', (value, expected) => {
    const settings = value === undefined ? undefined : { push_review_max_files: value };
    expect(pushReviewMaxFilesOf(settings === undefined ? {} : { settings })).toBe(expected);
  });
});
