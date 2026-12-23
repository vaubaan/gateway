/**
 * Upstream calls of the github plugin against `mockFetch` : Octokit dispatch
 * with the injected fetch and the account's token as bearer,
 * `UpstreamAuthError`, and resource discovery. No test ever reaches GitHub.
 */
import { describe, expect, test } from 'vitest';

import { UpstreamProtocolError, discoveredList } from '@vaubaan/plugin-sdk';
import { mockFetch, refusalText } from '@vaubaan/plugin-sdk/testing';

import { DISCOVERY_MAX_PAGES, DISCOVERY_PAGE_SIZE } from '../../src/execute.ts';
import { ACTION, TOOL, githubPlugin } from '../../src/index.ts';
import { PAT, accountCtx, branchesOf, executeCtx, repoCredential } from './fixtures.ts';

const text = (r: { content: readonly unknown[] }) => (r.content[0] as { text: string }).text;

describe('execute — Octokit over the injected fetch', () => {
  test('calls the REST API with the account token as bearer', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: 'https://api.github.com/repos/acme/app/branches',
        body: [{ name: 'main' }],
      },
    ]);
    const result = await githubPlugin.execute(executeCtx(fetch), 'github__list_branches', {
      owner: 'acme',
      repo: 'app',
    });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(text(result))).toEqual([{ name: 'main' }]);
    expect(fetch.calls).toHaveLength(1);
    expect(fetch.calls[0]!.headers.authorization).toBe(`token ${PAT}`);
  });

  test('account-shaped tools (search) send the same token', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: /\/search\/code\?q=foo$/, body: { total_count: 0, items: [] } },
    ]);
    await githubPlugin.execute(executeCtx(fetch), 'github__search_code', { q: 'foo' });
    expect(fetch.calls[0]!.headers.authorization).toBe(`token ${PAT}`);
  });

  test('a write carries the JSON body GitHub expects', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: /\/repos\/acme\/app\/pulls$/,
        status: 201,
        respond: (c) => ({ number: 7, got: c.json }),
      },
    ]);
    const result = await githubPlugin.execute(executeCtx(fetch), 'github__create_pull_request', {
      owner: 'acme',
      repo: 'app',
      title: 'T',
      head: 'feature/x',
      base: 'main',
    });
    expect(JSON.parse(text(result))).toMatchObject({
      number: 7,
      got: { title: 'T', head: 'feature/x', base: 'main', draft: false },
    });
  });

  test('401 / 403 from GitHub become UpstreamAuthError', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/branches$/,
        status: 403,
        body: { message: 'Resource not accessible' },
      },
    ]);
    await expect(
      githubPlugin.execute(executeCtx(fetch), 'github__list_branches', {
        owner: 'acme',
        repo: 'app',
      }),
    ).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 403 });
  });

  test('an unknown tool fails as a plain error, before any call', async () => {
    const fetch = mockFetch([]);
    expect(
      await refusalText(
        githubPlugin.execute(executeCtx(fetch), 'github__nonsense', { owner: 'acme', repo: 'app' }),
      ),
    ).toMatch("github__nonsense: unknown github tool 'github__nonsense'");
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('execute — rules and release tools', () => {
  const repo = { owner: 'acme', repo: 'app' };

  test('update_branch_protection PUTs the protection settings of the branch', async () => {
    const fetch = mockFetch([
      {
        method: 'PUT',
        url: 'https://api.github.com/repos/acme/app/branches/main/protection',
        body: { url: 'p' },
      },
    ]);
    const result = await githubPlugin.execute(
      executeCtx(fetch),
      'github__update_branch_protection',
      {
        ...repo,
        branch: 'main',
        required_status_checks: { strict: true, contexts: ['ci'] },
        enforce_admins: true,
        required_pull_request_reviews: { required_approving_review_count: 1 },
        restrictions: null,
      },
    );
    expect(JSON.parse(text(result))).toEqual({ url: 'p' });
    expect(fetch.calls[0]!.json).toMatchObject({
      required_status_checks: { strict: true, contexts: ['ci'] },
      enforce_admins: true,
      required_pull_request_reviews: { required_approving_review_count: 1 },
      restrictions: null,
    });
  });

  test('list_releases / list_tags / create_release / delete_release', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: 'https://api.github.com/repos/acme/app/releases',
        body: [{ tag_name: 'v1' }],
      },
      { method: 'GET', url: 'https://api.github.com/repos/acme/app/tags', body: [{ name: 'v1' }] },
      // No tag is named like the branch the release is cut from (`main`, the default one).
      {
        method: 'GET',
        url: 'https://api.github.com/repos/acme/app/git/ref/tags%2Fmain',
        status: 404,
        body: {},
      },
      {
        method: 'POST',
        url: 'https://api.github.com/repos/acme/app/releases',
        status: 201,
        body: { id: 999, tag_name: 'v2' },
      },
      {
        method: 'DELETE',
        url: 'https://api.github.com/repos/acme/app/releases/999',
        status: 204,
      },
    ]);
    const ctx = executeCtx(fetch);
    const call = async (tool: string, args: Record<string, unknown>) =>
      JSON.parse(text(await githubPlugin.execute(ctx, tool, { ...repo, ...args }))) as unknown;

    expect(await call('github__list_releases', {})).toEqual([{ tag_name: 'v1' }]);
    expect(await call('github__list_tags', {})).toEqual([{ name: 'v1' }]);
    expect(await call('github__create_release', { tag_name: 'v2', name: 'Two' })).toEqual({
      id: 999,
      tag_name: 'v2',
    });
    const created = fetch.calls.find((c) => c.method === 'POST' && c.url.endsWith('/releases'));
    expect(created!.json).toMatchObject({ tag_name: 'v2', name: 'Two' });
    expect(await call('github__delete_release', { release_id: 999 })).toEqual({
      deleted: true,
      release_id: 999,
    });
  });

  test('add_labels POSTs the trimmed names and answers the names the issue now carries', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: 'https://api.github.com/repos/acme/app/issues/7/labels',
        body: [
          { id: 1, name: 'bug', color: 'd73a4a', url: 'https://api.github.com/x/1', default: true },
          {
            id: 2,
            name: 'e2e',
            color: 'ededed',
            url: 'https://api.github.com/x/2',
            default: false,
          },
        ],
      },
    ]);
    const result = await githubPlugin.execute(executeCtx(fetch), 'github__add_labels', {
      owner: 'acme',
      repo: 'app',
      issue_number: 7,
      labels: [' e2e '],
    });
    expect(JSON.parse(text(result))).toEqual({ labels: ['bug', 'e2e'] });
    expect(fetch.calls[0]!.json).toEqual({ labels: ['e2e'] });
  });
});

describe('execute — update_issue', () => {
  const route = {
    method: 'PATCH',
    url: 'https://api.github.com/repos/acme/app/issues/69',
    body: {
      number: 69,
      title: 'New title',
      body: 'New body',
      state: 'open',
      html_url: 'https://github.com/acme/app/issues/69',
      updated_at: '2026-11-17T10:00:00Z',
      user: { login: 'someone' },
      labels: [{ name: 'bug' }],
      type: { id: 3, name: 'Task', color: 'blue' },
    },
  };

  test('PATCHes the trimmed title and the body, and answers the issue as it now reads', async () => {
    const fetch = mockFetch([route]);
    const result = await githubPlugin.execute(executeCtx(fetch), 'github__update_issue', {
      owner: 'acme',
      repo: 'app',
      issue_number: 69,
      title: '  New title ',
      body: 'New body',
      type: ' Task',
    });
    expect(fetch.calls[0]!.json).toEqual({ title: 'New title', body: 'New body', type: 'Task' });
    expect(JSON.parse(text(result))).toEqual({
      number: 69,
      title: 'New title',
      body: 'New body',
      type: 'Task',
      state: 'open',
      html_url: 'https://github.com/acme/app/issues/69',
      updated_at: '2026-11-17T10:00:00Z',
    });
  });

  test('sends only the fields given : an empty body clears the description, the title is left', async () => {
    const fetch = mockFetch([route]);
    await githubPlugin.execute(executeCtx(fetch), 'github__update_issue', {
      owner: 'acme',
      repo: 'app',
      issue_number: 69,
      body: '',
    });
    expect(fetch.calls[0]!.json).toEqual({ body: '' });
  });

  test('type null removes the type : it is sent, not taken for absent', async () => {
    const fetch = mockFetch([route]);
    await githubPlugin.execute(executeCtx(fetch), 'github__update_issue', {
      owner: 'acme',
      repo: 'app',
      issue_number: 69,
      type: null,
    });
    expect(fetch.calls[0]!.json).toEqual({ type: null });
  });
});

describe('execute — update_pull_request', () => {
  const R = 'https://api.github.com/repos/acme/app/pulls/10';
  const pull = (draft: boolean, title = 'T') => ({
    number: 10,
    node_id: 'PR_kwDO10',
    title,
    body: 'b',
    state: 'open',
    draft,
    base: { ref: 'main', repo: { full_name: 'acme/app' } },
    head: { ref: 'feature/x', repo: { full_name: 'acme/app' } },
    mergeable_state: 'clean',
    html_url: 'https://github.com/acme/app/pull/10',
    updated_at: '2026-12-10T10:00:00Z',
    user: { login: 'someone' },
  });
  const args = { owner: 'acme', repo: 'app', pull_number: 10 };

  test('draft false marks a draft ready for review in GraphQL, then answers it as it reads', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: R, body: pull(true), times: 1 },
      {
        method: 'POST',
        url: 'https://api.github.com/graphql',
        body: { data: { markPullRequestReadyForReview: { clientMutationId: null } } },
      },
      { method: 'GET', url: R, body: pull(false), times: 1 },
    ]);
    const result = await githubPlugin.execute(executeCtx(fetch), 'github__update_pull_request', {
      ...args,
      draft: false,
    });
    const mutation = fetch.calls[1]!.json as { query: string; variables: { id: string } };
    expect(mutation.query).toContain('markPullRequestReadyForReview');
    expect(mutation.variables).toEqual({ id: 'PR_kwDO10' });
    expect(fetch.calls[1]!.headers.authorization).toBe(`token ${PAT}`);
    expect(JSON.parse(text(result))).toEqual({
      number: 10,
      title: 'T',
      body: 'b',
      state: 'open',
      draft: false,
      base: 'main',
      head: 'feature/x',
      mergeable_state: 'clean',
      html_url: 'https://github.com/acme/app/pull/10',
      updated_at: '2026-12-10T10:00:00Z',
    });
  });

  test('draft true turns a ready pull request back into a draft', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: R, body: pull(false), times: 1 },
      {
        method: 'POST',
        url: 'https://api.github.com/graphql',
        body: { data: { convertPullRequestToDraft: { clientMutationId: null } } },
      },
      { method: 'GET', url: R, body: pull(true), times: 1 },
    ]);
    await githubPlugin.execute(executeCtx(fetch), 'github__update_pull_request', {
      ...args,
      draft: true,
    });
    expect((fetch.calls[1]!.json as { query: string }).query).toContain(
      'convertPullRequestToDraft',
    );
  });

  test('sends no mutation when the pull request is already in the asked state', async () => {
    const fetch = mockFetch([{ method: 'GET', url: R, body: pull(false) }]);
    await githubPlugin.execute(executeCtx(fetch), 'github__update_pull_request', {
      ...args,
      draft: false,
    });
    expect(fetch.calls).toHaveLength(1);
  });

  test('PATCHes only the fields given : the trimmed title, an empty body, the base', async () => {
    const fetch = mockFetch([{ method: 'PATCH', url: R, body: pull(false, 'New') }]);
    const result = await githubPlugin.execute(executeCtx(fetch), 'github__update_pull_request', {
      ...args,
      title: '  New ',
      body: '',
      base: 'main',
    });
    expect(fetch.calls).toHaveLength(1);
    expect(fetch.calls[0]!.json).toEqual({ title: 'New', body: '', base: 'main' });
    expect(JSON.parse(text(result))).toMatchObject({ number: 10, title: 'New', draft: false });
  });

  test('a new title and ready for review : the PATCH, then the mutation, then the read', async () => {
    const fetch = mockFetch([
      { method: 'PATCH', url: R, body: pull(true, 'New') },
      { method: 'POST', url: 'https://api.github.com/graphql', body: { data: {} } },
      { method: 'GET', url: R, body: pull(false, 'New') },
    ]);
    await githubPlugin.execute(executeCtx(fetch), 'github__update_pull_request', {
      ...args,
      title: 'New',
      draft: false,
    });
    expect(fetch.calls.map((c) => c.method)).toEqual(['PATCH', 'POST', 'GET']);
  });
});

describe('execute — reading and answering a review', () => {
  const repo = { owner: 'acme', repo: 'app' };
  const R = 'https://api.github.com/repos/acme/app';
  const user = { login: 'xavier', id: 1, avatar_url: 'https://avatars/x', type: 'User' };

  test('get_issue_comments reads the conversation of a pull request, page by page, cut down', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${R}/issues/75/comments?per_page=100&page=2`,
        body: [
          {
            id: 11,
            user,
            author_association: 'MEMBER',
            body: 'Looks good overall.',
            created_at: '2026-11-24T10:00:00Z',
            updated_at: '2026-11-24T10:00:00Z',
            html_url: 'https://github.com/acme/app/pull/75#issuecomment-11',
            reactions: { total_count: 0 },
            node_id: 'IC_x',
          },
        ],
      },
    ]);
    const result = await githubPlugin.execute(executeCtx(fetch), TOOL.getIssueComments, {
      ...repo,
      issue_number: 75,
      per_page: 100,
      page: 2,
    });
    expect(JSON.parse(text(result))).toEqual([
      {
        id: 11,
        author: 'xavier',
        author_association: 'MEMBER',
        created_at: '2026-11-24T10:00:00Z',
        updated_at: '2026-11-24T10:00:00Z',
        body: 'Looks good overall.',
        html_url: 'https://github.com/acme/app/pull/75#issuecomment-11',
      },
    ]);
  });

  test('get_pull_request_reviews answers each verdict and its summary', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${R}/pulls/75/reviews`,
        body: [
          {
            id: 5,
            user,
            state: 'CHANGES_REQUESTED',
            body: 'Two points below.',
            commit_id: 'c'.repeat(40),
            submitted_at: '2026-11-24T10:05:00Z',
            html_url: 'https://github.com/acme/app/pull/75#pullrequestreview-5',
            _links: {},
          },
        ],
      },
    ]);
    const result = await githubPlugin.execute(executeCtx(fetch), TOOL.getPullRequestReviews, {
      ...repo,
      pull_number: 75,
    });
    expect(JSON.parse(text(result))).toEqual([
      {
        id: 5,
        author: 'xavier',
        state: 'CHANGES_REQUESTED',
        body: 'Two points below.',
        commit_id: 'c'.repeat(40),
        submitted_at: '2026-11-24T10:05:00Z',
        html_url: 'https://github.com/acme/app/pull/75#pullrequestreview-5',
      },
    ]);
  });

  test('get_pull_request_comments answers each code comment where it sits and which thread it is in', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${R}/pulls/75/comments`,
        body: [
          {
            id: 21,
            pull_request_review_id: 5,
            user,
            author_association: 'MEMBER',
            path: 'src/a.ts',
            line: 12,
            side: 'RIGHT',
            original_line: 12,
            commit_id: 'c'.repeat(40),
            diff_hunk: '@@ -10,3 +10,4 @@',
            body: 'Name this constant.',
            created_at: '2026-11-24T10:05:00Z',
            updated_at: '2026-11-24T10:05:00Z',
            html_url: 'https://github.com/acme/app/pull/75#discussion_r21',
          },
          // A reply, on a line no longer in the diff (outdated).
          { id: 22, in_reply_to_id: 21, user: null, path: 'src/a.ts', line: null, body: 'Done.' },
        ],
      },
    ]);
    const result = await githubPlugin.execute(executeCtx(fetch), TOOL.getPullRequestComments, {
      ...repo,
      pull_number: 75,
    });
    const comments = JSON.parse(text(result)) as Record<string, unknown>[];
    expect(comments[0]).toEqual({
      id: 21,
      in_reply_to_id: null,
      pull_request_review_id: 5,
      author: 'xavier',
      author_association: 'MEMBER',
      path: 'src/a.ts',
      line: 12,
      start_line: null,
      side: 'RIGHT',
      original_line: 12,
      commit_id: 'c'.repeat(40),
      diff_hunk: '@@ -10,3 +10,4 @@',
      body: 'Name this constant.',
      created_at: '2026-11-24T10:05:00Z',
      updated_at: '2026-11-24T10:05:00Z',
      html_url: 'https://github.com/acme/app/pull/75#discussion_r21',
    });
    expect(comments[1]).toMatchObject({ id: 22, in_reply_to_id: 21, author: null, line: null });
  });

  test('get_pull_request_files lists the changed files with their patch', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${R}/pulls/75/files`,
        body: [
          {
            sha: 'f'.repeat(40),
            filename: 'src/b.ts',
            previous_filename: 'src/a.ts',
            status: 'renamed',
            additions: 1,
            deletions: 0,
            changes: 1,
            patch: '@@ -1 +1,2 @@\n+x',
            blob_url: 'https://github.com/…',
          },
        ],
      },
    ]);
    const result = await githubPlugin.execute(executeCtx(fetch), TOOL.getPullRequestFiles, {
      ...repo,
      pull_number: 75,
    });
    expect(JSON.parse(text(result))).toEqual([
      {
        filename: 'src/b.ts',
        status: 'renamed',
        previous_filename: 'src/a.ts',
        additions: 1,
        deletions: 0,
        changes: 1,
        patch: '@@ -1 +1,2 @@\n+x',
      },
    ]);
  });

  test('reply_to_pull_request_comment posts the reply in the thread of the comment named', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: `${R}/pulls/75/comments/21/replies`,
        status: 201,
        respond: (c) => ({
          id: 23,
          in_reply_to_id: 21,
          user,
          path: 'src/a.ts',
          line: 12,
          body: (c.json as { body: string }).body,
        }),
      },
    ]);
    const result = await githubPlugin.execute(executeCtx(fetch), TOOL.replyToPullRequestComment, {
      ...repo,
      pull_number: 75,
      comment_id: 21,
      body: 'Renamed in abc123.',
    });
    expect(fetch.calls[0]!.json).toEqual({ body: 'Renamed in abc123.' });
    expect(JSON.parse(text(result))).toMatchObject({
      id: 23,
      in_reply_to_id: 21,
      author: 'xavier',
      body: 'Renamed in abc123.',
    });
  });
});

describe('execute — merge_pull_request is bound to the declared base and head', () => {
  const repo = { owner: 'acme', repo: 'app' };
  const pullUrl = 'https://api.github.com/repos/acme/app/pulls/7';
  const pullRoute = (
    baseRef: unknown,
    head: unknown = { ref: 'fix/a', repo: { full_name: 'acme/app' } },
  ) => ({
    method: 'GET',
    url: pullUrl,
    body: { number: 7, base: { ref: baseRef }, head },
  });
  const mergeRoute = {
    method: 'PUT',
    url: `${pullUrl}/merge`,
    body: { merged: true, sha: 'abc' },
  };
  const merges = (fetch: { calls: readonly { method: string; json: unknown }[] }) =>
    fetch.calls.filter((c) => c.method === 'PUT');

  test('reads the pull request, then merges when its base is the declared one', async () => {
    const fetch = mockFetch([pullRoute('feature/x'), mergeRoute]);
    const result = await githubPlugin.execute(executeCtx(fetch), 'github__merge_pull_request', {
      ...repo,
      pull_number: 7,
      head: 'fix/a',
      base: 'feature/x',
      merge_method: 'squash',
    });
    expect(JSON.parse(text(result))).toEqual({ merged: true, sha: 'abc' });
    expect(fetch.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${pullUrl}`,
      `PUT ${pullUrl}/merge`,
    ]);
    expect(merges(fetch)[0]!.json).toMatchObject({ merge_method: 'squash' });
  });

  test('refuses, without merging, a pull request whose real base is not the declared one', async () => {
    // Classified on `feature/x` (no `merge-protected`), while GitHub would merge into `main`.
    const fetch = mockFetch([pullRoute('main'), mergeRoute]);
    expect(
      await refusalText(
        githubPlugin.execute(executeCtx(fetch), 'github__merge_pull_request', {
          ...repo,
          pull_number: 7,
          head: 'fix/a',
          base: 'feature/x',
        }),
      ),
    ).toMatch(
      "github__merge_pull_request: pull request #7 targets 'main', not the declared base 'feature/x'. Call again with base 'main'.",
    );
    expect(merges(fetch)).toEqual([]);
  });

  test('without a declared base the pull request must target main, the branch the call was split on', async () => {
    const refused = mockFetch([pullRoute('develop'), mergeRoute]);
    expect(
      await refusalText(
        githubPlugin.execute(executeCtx(refused), 'github__merge_pull_request', {
          ...repo,
          pull_number: 7,
          head: 'fix/a',
        }),
      ),
    ).toMatch(/targets 'develop', not the declared base 'main'/);
    expect(merges(refused)).toEqual([]);

    const merged = mockFetch([pullRoute('main'), mergeRoute]);
    await githubPlugin.execute(executeCtx(merged), 'github__merge_pull_request', {
      ...repo,
      pull_number: 7,
      head: 'fix/a',
    });
    expect(merges(merged)).toHaveLength(1);
  });

  test('refuses when GitHub returns no base branch for the pull request', async () => {
    const fetch = mockFetch([pullRoute(undefined), mergeRoute]);
    await expect(
      githubPlugin.execute(executeCtx(fetch), 'github__merge_pull_request', {
        ...repo,
        pull_number: 7,
        head: 'fix/a',
        base: 'main',
      }),
    ).rejects.toThrow(/could not read the base branch of pull request #7/);
    // GitHub's answer is not what its API says : its failure, not the executor's.
    await expect(
      githubPlugin.execute(executeCtx(mockFetch([pullRoute(undefined)])), TOOL.mergePullRequest, {
        ...repo,
        pull_number: 7,
        head: 'fix/a',
        base: 'main',
      }),
    ).rejects.toBeInstanceOf(UpstreamProtocolError);
    expect(merges(fetch)).toEqual([]);
  });

  test('refuses, without merging, a pull request whose real head is not the declared one', async () => {
    const fetch = mockFetch([
      pullRoute('main', { ref: 'secret', repo: { full_name: 'acme/app' } }),
      mergeRoute,
    ]);
    expect(
      await refusalText(
        githubPlugin.execute(executeCtx(fetch), TOOL.mergePullRequest, {
          ...repo,
          pull_number: 7,
          head: 'fix/a',
          base: 'main',
        }),
      ),
    ).toMatch(
      "pull request #7 merges 'secret', not the declared head 'fix/a'. Call again with head 'secret'.",
    );
    expect(merges(fetch)).toEqual([]);
  });

  test.each([
    ['a fork', { ref: 'fix/a', repo: { full_name: 'someone/app' } }],
    ['a fork deleted since', { ref: 'fix/a', repo: null }],
  ])('refuses, without merging, a head in another repository: %s', async (_name, head) => {
    const fetch = mockFetch([pullRoute('main', head), mergeRoute]);
    expect(
      await refusalText(
        githubPlugin.execute(executeCtx(fetch), TOOL.mergePullRequest, {
          ...repo,
          pull_number: 7,
          head: 'fix/a',
          base: 'main',
        }),
      ),
    ).toMatch('merges a branch of another repository (a fork)');
    expect(merges(fetch)).toEqual([]);
  });

  test('a merge that names no head is declined, saying to add it, before any request', async () => {
    const fetch = mockFetch([]);
    expect(
      await refusalText(
        githubPlugin.execute(executeCtx(fetch), TOOL.mergePullRequest, {
          ...repo,
          pull_number: 7,
          base: 'main',
        }),
      ),
    ).toMatch("requires 'head'");
    expect(fetch.calls).toEqual([]);
  });
});

describe('execute — create_release from a branch', () => {
  test('a branch that is also a tag is refused, nothing created: GitHub could cut from the tag', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: 'https://api.github.com/repos/acme/app/git/ref/tags%2Fmain',
        body: { ref: 'refs/tags/main', object: { sha: 'c'.repeat(40) } },
      },
    ]);
    expect(
      await refusalText(
        githubPlugin.execute(executeCtx(fetch), TOOL.createRelease, {
          owner: 'acme',
          repo: 'app',
          tag_name: 'v2',
        }),
      ),
    ).toContain("'main' is a tag of acme/app as well as a branch");
    expect(fetch.calls.map((c) => c.method)).toEqual(['GET']);
  });
});

describe('execute — create_branch from the default branch', () => {
  // Risk model §2.1, the source of a copy is read: the parts read the default branch discovery
  // marks, and the dispatcher copies that one, never the one GitHub would answer now.
  test('copies the default branch discovery marks, never asking GitHub for its own', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: 'https://api.github.com/repos/acme/app/git/ref/heads%2Fmain',
        body: { ref: 'refs/heads/main', object: { sha: 'a'.repeat(40) } },
      },
      {
        method: 'POST',
        url: 'https://api.github.com/repos/acme/app/git/refs',
        status: 201,
        body: { ref: 'refs/heads/feature/y' },
      },
    ]);
    const shown = branchesOf(['main', 'develop']);
    expect(
      githubPlugin.parts(
        TOOL.createBranch,
        { owner: 'acme', repo: 'app', branch: 'feature/y' },
        shown,
      ),
    ).toEqual({
      parts: [
        { type: 'repository', resource: 'acme/app', action: ACTION.branchCreate },
        { type: 'branch', resource: 'acme/app:main', action: ACTION.readCode },
      ],
      creates: { type: 'branch', parent: 'acme/app', name: 'feature/y' },
    });
    await githubPlugin.execute(executeCtx(fetch, shown), TOOL.createBranch, {
      owner: 'acme',
      repo: 'app',
      branch: 'feature/y',
    });
    expect(fetch.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.github.com/repos/acme/app/git/ref/heads%2Fmain',
      'POST https://api.github.com/repos/acme/app/git/refs',
    ]);
    expect(JSON.parse(String(fetch.calls[1]!.body))).toEqual({
      ref: 'refs/heads/feature/y',
      sha: 'a'.repeat(40),
    });
  });

  test('without a branch discovery marks default, nothing is asked of GitHub and nothing created', async () => {
    const fetch = mockFetch([]);
    const shown = branchesOf(['feature/x']);
    await refusalText(
      githubPlugin.execute(executeCtx(fetch, shown), TOOL.createBranch, {
        owner: 'acme',
        repo: 'app',
        branch: 'feature/y',
      }),
    );
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('execute — push_files reads `files` like the split', () => {
  test('refuses a malformed entry before any call', async () => {
    const fetch = mockFetch([]);
    expect(
      await refusalText(
        githubPlugin.execute(executeCtx(fetch), 'github__push_files', {
          owner: 'acme',
          repo: 'app',
          branch: 'feature/x',
          message: 'm',
          files: [{ path: 'a.ts', content: '1' }, { path: 5 }],
        }),
      ),
    ).toMatch(
      "github__push_files requires 'files' to be a non-empty array of { path, content } strings",
    );
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('discoverResources — the branches of the one repository, paged', () => {
  const repoUrl = 'https://api.github.com/repos/acme/app';
  const pageUrl = (page: number) =>
    `${repoUrl}/branches?per_page=${DISCOVERY_PAGE_SIZE}&page=${page}`;
  /** The branches GitHub protects, by branch protection or ruleset (`?protected=true`). */
  const guardedUrl = (page: number) =>
    `${repoUrl}/branches?protected=true&per_page=${DISCOVERY_PAGE_SIZE}&page=${page}`;
  const noneGuarded = { method: 'GET' as const, url: guardedUrl(1), body: [] };
  const repository = { full_name: 'acme/app', default_branch: 'main' };
  const ctx = (fetch: Parameters<typeof accountCtx>[0]) =>
    accountCtx(fetch, { credential: repoCredential });

  test('each branch is `owner/repo:branch`, named by its branch, marking the default one and its protection', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: repoUrl, body: repository },
      {
        method: 'GET',
        url: pageUrl(1),
        body: [
          { name: 'main', protected: true },
          { name: 'feature/x', protected: false },
        ],
      },
      noneGuarded,
    ]);
    expect(await githubPlugin.discoverResources(ctx(fetch))).toEqual([
      // The root first: the repository, the parent of every branch.
      { service: 'github', ref: 'acme/app', displayName: 'acme/app', type: 'repository' },
      {
        service: 'github',
        ref: 'acme/app:main',
        displayName: 'main',
        type: 'branch',
        parent: 'acme/app',
        fields: { protection: 'protected' },
        metadata: { repository: 'acme/app', default: true },
      },
      {
        service: 'github',
        ref: 'acme/app:feature/x',
        displayName: 'feature/x',
        type: 'branch',
        parent: 'acme/app',
        fields: { protection: 'unprotected' },
        metadata: { repository: 'acme/app', default: false },
      },
    ]);
    expect(fetch.calls[1]!.headers.authorization).toBe(`Bearer ${PAT}`);
  });

  test('follows pages until a short one', async () => {
    const first = Array.from({ length: DISCOVERY_PAGE_SIZE }, (_, i) => ({ name: `b-${i}` }));
    const fetch = mockFetch([
      { method: 'GET', url: repoUrl, body: repository },
      { method: 'GET', url: pageUrl(1), body: first, times: 1 },
      { method: 'GET', url: pageUrl(2), body: [{ name: 'last' }], times: 1 },
      noneGuarded,
    ]);
    const resources = await githubPlugin.discoverResources(ctx(fetch));
    // The whole list: a plain array, never flagged as cut.
    expect(Array.isArray(resources)).toBe(true);
    expect(resources).toHaveLength(DISCOVERY_PAGE_SIZE + 2);
    expect(discoveredList(resources).resources.at(-1)!.ref).toBe('acme/app:last');
    expect(fetch.pending()).toEqual([]);
  });

  test('stopped at the page limit on a full page, the list is cut: no branch it did not see is gone', async () => {
    const full = (page: number) =>
      Array.from({ length: DISCOVERY_PAGE_SIZE }, (_, i) => ({ name: `b-${page}-${i}` }));
    const fetch = mockFetch([
      { method: 'GET', url: repoUrl, body: repository },
      ...Array.from({ length: DISCOVERY_MAX_PAGES }, (_, i) => ({
        method: 'GET' as const,
        url: pageUrl(i + 1),
        body: full(i + 1),
        times: 1,
      })),
      noneGuarded,
    ]);
    const resources = await githubPlugin.discoverResources(ctx(fetch));
    expect(resources).toMatchObject({ truncated: true });
    expect(discoveredList(resources).resources).toHaveLength(
      1 + DISCOVERY_MAX_PAGES * DISCOVERY_PAGE_SIZE,
    );
    // No page past the limit is asked for; then the branches GitHub protects, one page.
    expect(fetch.calls).toHaveLength(2 + DISCOVERY_MAX_PAGES);
  });

  test('a branch whose name no call could name is left out', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: repoUrl, body: repository },
      { method: 'GET', url: pageUrl(1), body: [{ name: 'refs/heads/x' }, { name: 7 }, 'main'] },
      noneGuarded,
    ]);
    expect(
      discoveredList(await githubPlugin.discoverResources(ctx(fetch))).resources.map((r) => r.ref),
    ).toEqual(['acme/app']);
  });

  test('an answer that is not a list is GitHub failing, not a repository without branches', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: repoUrl, body: repository },
      { method: 'GET', url: pageUrl(1), body: { message: 'moved' } },
    ]);
    await expect(githubPlugin.discoverResources(ctx(fetch))).rejects.toBeInstanceOf(
      UpstreamProtocolError,
    );
  });

  test('401 on the listing becomes UpstreamAuthError', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: repoUrl, body: repository },
      { method: 'GET', url: pageUrl(1), status: 401, body: {} },
    ]);
    await expect(githubPlugin.discoverResources(ctx(fetch))).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 401,
    });
  });

  test('a branch the protected filter returns is protected, even when its own field says false; one it does not return keeps its field', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: repoUrl, body: repository },
      {
        method: 'GET',
        url: pageUrl(1),
        body: [
          { name: 'main', protected: true },
          // A ruleset protects it: the branch list says false, the filter returns it.
          { name: 'release/1', protected: false },
          { name: 'feat/x', protected: false },
        ],
      },
      { method: 'GET', url: guardedUrl(1), body: [{ name: 'release/1', protected: true }] },
    ]);
    const resources = discoveredList(await githubPlugin.discoverResources(ctx(fetch))).resources;
    expect(resources.map((r) => [r.ref, r.fields?.protection])).toEqual([
      ['acme/app', undefined],
      ['acme/app:main', 'protected'],
      ['acme/app:release/1', 'protected'],
      ['acme/app:feat/x', 'unprotected'],
    ]);
    // The same headers as the branch list.
    expect(fetch.calls[2]!.url).toBe(guardedUrl(1));
    expect(fetch.calls[2]!.headers).toEqual(fetch.calls[1]!.headers);
  });

  test('the protected filter is read to its last page: a branch on page 2 is protected', async () => {
    const guardedFirst = Array.from({ length: DISCOVERY_PAGE_SIZE }, (_, i) => ({
      name: `locked-${i}`,
    }));
    const fetch = mockFetch([
      { method: 'GET', url: repoUrl, body: repository },
      {
        method: 'GET',
        url: pageUrl(1),
        body: [
          { name: 'locked-0', protected: false },
          { name: 'late', protected: false },
          { name: 'free', protected: false },
        ],
      },
      { method: 'GET', url: guardedUrl(1), body: guardedFirst, times: 1 },
      { method: 'GET', url: guardedUrl(2), body: [{ name: 'late' }], times: 1 },
    ]);
    const resources = discoveredList(await githubPlugin.discoverResources(ctx(fetch))).resources;
    expect(resources.slice(1).map((r) => [r.displayName, r.fields?.protection])).toEqual([
      ['locked-0', 'protected'],
      ['late', 'protected'],
      ['free', 'unprotected'],
    ]);
    expect(fetch.pending()).toEqual([]);
  });

  test('the protected filter cut at the page limit protects every branch: one it did not show may be protected', async () => {
    const full = (page: number) =>
      Array.from({ length: DISCOVERY_PAGE_SIZE }, (_, i) => ({ name: `locked-${page}-${i}` }));
    const fetch = mockFetch([
      { method: 'GET', url: repoUrl, body: repository },
      { method: 'GET', url: pageUrl(1), body: [{ name: 'free', protected: false }] },
      ...Array.from({ length: DISCOVERY_MAX_PAGES }, (_, i) => ({
        method: 'GET' as const,
        url: guardedUrl(i + 1),
        body: full(i + 1),
        times: 1,
      })),
    ]);
    const resources = discoveredList(await githubPlugin.discoverResources(ctx(fetch))).resources;
    expect(resources.slice(1).map((r) => [r.displayName, r.fields?.protection])).toEqual([
      ['free', 'protected'],
    ]);
  });

  test('a protected filter read that fails fails the discovery, as the branch list does: nothing is listed unprotected', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: repoUrl, body: repository },
      { method: 'GET', url: pageUrl(1), body: [{ name: 'feat/x', protected: false }] },
      { method: 'GET', url: guardedUrl(1), status: 500, body: { message: 'boom' } },
    ]);
    await expect(githubPlugin.discoverResources(ctx(fetch))).rejects.toThrow();
  });

  test('an account that names no repository is refused: its owner reconnects it', async () => {
    const fetch = mockFetch([]);
    await expect(githubPlugin.discoverResources(accountCtx(fetch))).rejects.toMatchObject({
      name: 'CredentialRefusal',
    });
    expect(fetch.calls).toHaveLength(0);
  });
});
