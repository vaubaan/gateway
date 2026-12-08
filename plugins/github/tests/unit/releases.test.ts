/**
 * Publish a release with its files (intent let-my-agent-build-and-debug-my-ci, risk model
 * §7.4) : a release read by its tag or the latest one are repository-wide reads ; editing a
 * release, publishing a draft, uploading a file to it and deleting one are acts of Ship, each
 * a permission of its own, on the rule of `create_release` : the release's branch is declared
 * (`target_commitish`), must be held, and is checked against the release before anything is
 * sent. Every request is answered by `mockFetch` ; no test reaches GitHub.
 */
import { describe, expect, test } from 'vitest';

import { serializeSlice } from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';

import { classifyGithub } from '../../src/classify.ts';
import { GITHUB_NEW_TOKEN_URL } from '../../src/credential.ts';
import { GITHUB_TOKEN_PERMISSIONS } from '../../src/permissions.ts';
import { MAX_ASSET_BYTES } from '../../src/release-call.ts';
import { TOOL, githubPlugin } from '../../src/index.ts';
import { PAT, branchesOf, executeCtx } from './fixtures.ts';

const repo = { owner: 'acme', repo: 'app' };
const API = 'https://api.github.com/repos/acme/app';
const UPLOADS = 'https://uploads.github.com/repos/acme/app';
const HELD = branchesOf(['main', 'feature/x']);
const SHA = 'c'.repeat(40);

const json = (r: { content: readonly unknown[] }): unknown =>
  JSON.parse((r.content[0] as { text: string }).text);
const textOf = (r: { content: readonly unknown[] }): string =>
  (r.content[0] as { text: string }).text;

function slices(tool: string, args: Record<string, unknown>): string[] {
  const outcome = classifyGithub(tool, { ...repo, ...args }, HELD);
  if (!('slices' in outcome)) throw new Error(outcome.denied);
  return outcome.slices.map(serializeSlice);
}

function deniedOf(tool: string, args: Record<string, unknown>): string {
  const outcome = classifyGithub(tool, { ...repo, ...args }, HELD);
  if (!('denied' in outcome)) throw new Error('expected a refusal');
  return outcome.denied;
}

async function execute(tool: string, args: Record<string, unknown>, fetch: MockFetch) {
  return githubPlugin.execute(executeCtx(fetch, HELD), tool, { ...repo, ...args });
}

const writes = (fetch: MockFetch) => fetch.calls.filter((c) => c.method !== 'GET');

/** A release as GitHub answers it. */
const release = (overrides: Record<string, unknown> = {}) => ({
  id: 3,
  tag_name: 'v1.2.0',
  name: 'v1.2.0',
  target_commitish: 'main',
  draft: true,
  prerelease: false,
  created_at: '2026-12-08T10:00:00Z',
  published_at: null,
  html_url: 'https://github.com/acme/app/releases/tag/v1.2.0',
  body: 'Notes.',
  author: { login: 'ada', avatar_url: 'https://avatars/ada' },
  reactions: { total_count: 2 },
  assets: [
    {
      id: 9,
      name: 'app.zip',
      label: null,
      content_type: 'application/zip',
      size: 1234,
      download_count: 5,
      state: 'uploaded',
      browser_download_url: 'https://github.com/acme/app/releases/download/v1.2.0/app.zip',
      uploader: { login: 'ada' },
    },
  ],
  ...overrides,
});

const GET_RELEASE = (overrides: Record<string, unknown> = {}) => ({
  method: 'GET',
  url: `${API}/releases/3`,
  body: release(overrides),
});
const NO_TAG_MAIN = { method: 'GET', url: `${API}/git/ref/tags%2Fmain`, status: 404, body: {} };

const at = { release_id: 3, target_commitish: 'main' };

describe('an agent reads a release by its tag and the latest release, as reads of the whole repository', () => {
  test.each([
    [TOOL.getReleaseByTag, { tag: 'v1.2.0' }],
    [TOOL.getLatestRelease, {}],
  ])('%s → release.R', (tool, args) => {
    expect(slices(tool, args)).toEqual(['github.repo[acme/app].release.R']);
  });

  test('a release read by its tag is cut to what an agent acts on, with its files', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/releases/tags/v1.2.0`, body: release() },
    ]);
    const result = await execute(TOOL.getReleaseByTag, { tag: 'v1.2.0' }, fetch);
    expect(json(result)).toEqual({
      id: 3,
      tag_name: 'v1.2.0',
      name: 'v1.2.0',
      target_commitish: 'main',
      draft: true,
      prerelease: false,
      created_at: '2026-12-08T10:00:00Z',
      published_at: null,
      html_url: 'https://github.com/acme/app/releases/tag/v1.2.0',
      body: 'Notes.',
      assets: [
        {
          id: 9,
          name: 'app.zip',
          label: null,
          content_type: 'application/zip',
          size: 1234,
          download_count: 5,
          state: 'uploaded',
          browser_download_url: 'https://github.com/acme/app/releases/download/v1.2.0/app.zip',
        },
      ],
    });
    expect(textOf(result)).not.toContain('avatar');
  });

  test('the latest release is GitHub’s', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/releases/latest`, body: release({ draft: false }) },
    ]);
    expect(json(await execute(TOOL.getLatestRelease, {}, fetch))).toMatchObject({
      id: 3,
      draft: false,
    });
  });

  test('a tag outside the tag grammar is refused', () => {
    expect(deniedOf(TOOL.getReleaseByTag, { tag: 'refs/tags/v1' })).toContain(
      "tag 'refs/tags/v1' is not a tag name",
    );
  });
});

describe('an agent edits a release: its notes, its name, its prerelease flag', () => {
  test('only what is given is sent, after the release is read', async () => {
    const fetch = mockFetch([
      GET_RELEASE({ draft: false }),
      NO_TAG_MAIN,
      { method: 'PATCH', url: `${API}/releases/3`, body: release({ body: 'Fixed.' }) },
    ]);
    const result = await execute(TOOL.updateRelease, { ...at, body: 'Fixed.' }, fetch);
    expect(result.isError ?? false).toBe(false);
    expect(writes(fetch).map((c) => c.json)).toEqual([{ body: 'Fixed.' }]);
    expect(json(result)).toMatchObject({ done: 'edited', release: { body: 'Fixed.' } });
  });

  test('an edit that changes nothing is refused', () => {
    expect(deniedOf(TOOL.updateRelease, at)).toContain(
      "requires at least one of 'name', 'body', 'prerelease', 'draft'",
    );
  });

  test('a published release is not made a draft again', () => {
    expect(deniedOf(TOOL.updateRelease, { ...at, draft: true })).toContain(
      "takes 'draft' only as false",
    );
  });
});

describe('publishing a draft is a permission of its own, apart from editing it', () => {
  test.each([
    [{ body: 'Notes.' }, ['github.repo[acme/app].release[3].edit.W']],
    [{ name: 'v1', prerelease: true }, ['github.repo[acme/app].release[3].edit.W']],
    [{ draft: false }, ['github.repo[acme/app].release[3].publish.W']],
    // No longer a prerelease : the latest release, `release: released`.
    [{ prerelease: false }, ['github.repo[acme/app].release[3].publish.W']],
    [
      { body: 'Notes.', draft: false },
      ['github.repo[acme/app].release[3].edit.W', 'github.repo[acme/app].release[3].publish.W'],
    ],
  ])('%o → %o', (args, expected) => {
    expect(slices(TOOL.updateRelease, { ...at, ...args })).toEqual(expected);
  });

  test('a draft published answers so', async () => {
    const fetch = mockFetch([
      GET_RELEASE(),
      NO_TAG_MAIN,
      { method: 'PATCH', url: `${API}/releases/3`, body: release({ draft: false }) },
    ]);
    const result = await execute(TOOL.updateRelease, { ...at, draft: false }, fetch);
    expect(writes(fetch).map((c) => c.json)).toEqual([{ draft: false }]);
    expect(json(result)).toMatchObject({ done: 'published', release: { draft: false } });
  });
});

describe('these follow the branch rule of create_release: a release cut from a branch the mission does not hold is refused', () => {
  test.each([
    [TOOL.updateRelease, { body: 'x' }],
    [TOOL.uploadReleaseAsset, { name: 'a.zip', content_base64: 'aGk=' }],
    [TOOL.deleteReleaseAsset, { asset_id: 9 }],
  ])('%s on a release cut from an unheld branch is refused, naming it', (tool, args) => {
    expect(deniedOf(tool, { ...args, release_id: 3, target_commitish: 'release-9' })).toContain(
      "acts on a release cut from 'release-9' of acme/app, a branch this mission does not hold",
    );
  });

  test('the branch the release is cut from must be declared', () => {
    expect(deniedOf(TOOL.updateRelease, { release_id: 3, body: 'x' })).toContain(
      "requires 'target_commitish'",
    );
    expect(
      deniedOf(TOOL.updateRelease, { release_id: 3, target_commitish: 'v1~2', body: 'x' }),
    ).toContain("'target_commitish' must be a branch name or a full commit SHA");
  });

  test('a release cut from a commit is repository-wide, as create_release from a commit', async () => {
    expect(
      slices(TOOL.updateRelease, { release_id: 3, target_commitish: SHA.toUpperCase(), body: 'x' }),
    ).toEqual(['github.repo[acme/app].release[3].edit.W']);
    const fetch = mockFetch([
      GET_RELEASE({ target_commitish: SHA }),
      { method: 'PATCH', url: `${API}/releases/3`, body: release() },
    ]);
    const result = await execute(
      TOOL.updateRelease,
      { release_id: 3, target_commitish: SHA.toUpperCase(), body: 'x' },
      fetch,
    );
    expect(result.isError ?? false).toBe(false);
    // No tag is looked up for a commit.
    expect(fetch.calls.map((c) => c.url)).toEqual([`${API}/releases/3`, `${API}/releases/3`]);
  });

  test('a release cut from another branch than the declared one is declined, naming it; nothing is changed', async () => {
    const fetch = mockFetch([GET_RELEASE({ target_commitish: 'release-9' })]);
    const result = await execute(TOOL.updateRelease, { ...at, draft: false }, fetch);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      "release 3 is cut from 'release-9', not the declared 'main'; nothing done. Call again with target_commitish 'release-9'",
    );
    expect(writes(fetch)).toEqual([]);
  });

  test('a release cut from neither a branch nor a full commit is declined', async () => {
    const fetch = mockFetch([GET_RELEASE({ target_commitish: 'HEAD~1' })]);
    const result = await execute(TOOL.deleteReleaseAsset, { ...at, asset_id: 9 }, fetch);
    expect(textOf(result)).toContain(
      "release 3 is cut from 'HEAD~1', neither a branch nor a full commit SHA",
    );
    expect(writes(fetch)).toEqual([]);
  });

  test('a branch a tag also names is declined: GitHub cuts the release from either', async () => {
    const fetch = mockFetch([
      GET_RELEASE(),
      { method: 'GET', url: `${API}/git/ref/tags%2Fmain`, body: { ref: 'refs/tags/main' } },
    ]);
    const result = await execute(TOOL.updateRelease, { ...at, draft: false }, fetch);
    expect(textOf(result)).toContain("'main' is a tag of acme/app as well as a branch");
    expect(writes(fetch)).toEqual([]);
  });
});

describe('an agent uploads a file to a release', () => {
  const upload = (overrides: Record<string, unknown> = {}) => ({
    ...at,
    name: 'app-linux.tar.gz',
    content_base64: Buffer.from('hello release').toString('base64'),
    ...overrides,
  });

  test("the file's bytes go to GitHub's upload host with the account's token, octet-stream by default", async () => {
    const fetch = mockFetch([
      GET_RELEASE(),
      NO_TAG_MAIN,
      {
        method: 'POST',
        url: (u) => u.startsWith(`${UPLOADS}/releases/3/assets?`),
        status: 201,
        body: { id: 10, name: 'app-linux.tar.gz', size: 13, state: 'uploaded', uploader: {} },
      },
    ]);
    const result = await execute(TOOL.uploadReleaseAsset, upload({ label: 'Linux' }), fetch);
    const [post] = writes(fetch);
    const url = new URL(post!.url);
    expect(url.host).toBe('uploads.github.com');
    expect(url.searchParams.get('name')).toBe('app-linux.tar.gz');
    expect(url.searchParams.get('label')).toBe('Linux');
    expect(post!.headers['content-type']).toBe('application/octet-stream');
    expect(post!.headers.authorization).toBe(`token ${PAT}`);
    expect(post!.body).toBe('hello release');
    expect(json(result)).toMatchObject({ done: 'uploaded', asset: { id: 10, size: 13 } });
    expect(textOf(result)).not.toContain('uploader');
  });

  test('a media type given is sent', async () => {
    const fetch = mockFetch([
      GET_RELEASE(),
      NO_TAG_MAIN,
      { method: 'POST', url: /^https:\/\/uploads\.github\.com\//, status: 201, body: { id: 10 } },
    ]);
    await execute(TOOL.uploadReleaseAsset, upload({ content_type: 'application/gzip' }), fetch);
    expect(writes(fetch)[0]!.headers['content-type']).toBe('application/gzip');
  });

  test("a name the release already holds is refused with GitHub's words", async () => {
    const fetch = mockFetch([
      GET_RELEASE(),
      NO_TAG_MAIN,
      {
        method: 'POST',
        url: /^https:\/\/uploads\.github\.com\//,
        status: 422,
        body: {
          message: 'Validation Failed',
          errors: [{ resource: 'ReleaseAsset', code: 'already_exists', field: 'name' }],
        },
      },
    ]);
    const result = await execute(TOOL.uploadReleaseAsset, upload(), fetch);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("GitHub refused the file 'app-linux.tar.gz'");
    expect(textOf(result)).toContain('already_exists');
    expect(textOf(result)).toContain('delete the old one first with github__delete_release_asset');
  });

  test.each([
    ['not base64', 'hello!'],
    ['unpadded', 'aGk'],
    ['empty', ''],
    ['over the limit', Buffer.alloc(MAX_ASSET_BYTES + 1).toString('base64')],
  ])('a file %s is refused before anything is sent', (_label, content) => {
    expect(deniedOf(TOOL.uploadReleaseAsset, upload({ content_base64: content }))).toContain(
      "requires 'content_base64', the file in standard base64",
    );
  });

  test('a file of exactly the limit is taken', () => {
    expect(
      slices(
        TOOL.uploadReleaseAsset,
        upload({ content_base64: Buffer.alloc(MAX_ASSET_BYTES).toString('base64') }),
      ),
    ).toEqual(['github.repo[acme/app].release[3].asset-upload[app-linux.tar.gz].W']);
  });

  test.each(['../app.zip', 'dir/app.zip', '.', 'a\nb'])('the file name %j is refused', (name) => {
    expect(deniedOf(TOOL.uploadReleaseAsset, upload({ name }))).toContain(
      "'name' must be a file name",
    );
  });

  test('a media type with parameters or blanks is refused', () => {
    expect(
      deniedOf(TOOL.uploadReleaseAsset, upload({ content_type: 'text/plain; charset=utf-8' })),
    ).toContain("'content_type' must be a media type");
  });
});

describe('an agent deletes a file of a release', () => {
  test('the file is found among the release’s before it is deleted', async () => {
    const fetch = mockFetch([
      GET_RELEASE(),
      NO_TAG_MAIN,
      {
        method: 'GET',
        url: `${API}/releases/3/assets?per_page=100&page=1`,
        body: [
          { id: 8, name: 'a' },
          { id: 9, name: 'app.zip', size: 1234 },
        ],
      },
      { method: 'DELETE', url: `${API}/releases/assets/9`, status: 204 },
    ]);
    const result = await execute(TOOL.deleteReleaseAsset, { ...at, asset_id: 9 }, fetch);
    expect(writes(fetch).map((c) => `${c.method} ${c.url}`)).toEqual([
      `DELETE ${API}/releases/assets/9`,
    ]);
    expect(json(result)).toMatchObject({
      done: 'deleted',
      release_id: 3,
      asset: { id: 9, name: 'app.zip' },
    });
  });

  test('a file of another release is declined; nothing is deleted', async () => {
    const fetch = mockFetch([
      GET_RELEASE(),
      NO_TAG_MAIN,
      { method: 'GET', url: `${API}/releases/3/assets?per_page=100&page=1`, body: [{ id: 8 }] },
    ]);
    const result = await execute(TOOL.deleteReleaseAsset, { ...at, asset_id: 9 }, fetch);
    expect(textOf(result)).toContain('file 9 is not a file of release 3; nothing done.');
    expect(writes(fetch)).toEqual([]);
  });

  test('the slice names the file by its id, its own verb leaf beside the release', () => {
    expect(slices(TOOL.deleteReleaseAsset, { ...at, asset_id: 9 })).toEqual([
      'github.repo[acme/app].release[3].asset-delete[9].W',
    ]);
  });
});

describe('the token needs nothing new: Contents in read and write serves every release tool', () => {
  test('Contents lists the five release tools', () => {
    const contents = GITHUB_TOKEN_PERMISSIONS.find((p) => p.name === 'Contents');
    expect(contents?.access).toBe('read-write');
    expect(contents?.tools).toEqual(
      expect.arrayContaining([
        TOOL.getReleaseByTag,
        TOOL.getLatestRelease,
        TOOL.updateRelease,
        TOOL.uploadReleaseAsset,
        TOOL.deleteReleaseAsset,
      ]),
    );
    expect(new URL(GITHUB_NEW_TOKEN_URL).searchParams.get('contents')).toBe('write');
  });

  test('an upload refused by GitHub for the missing permission names Contents', async () => {
    const fetch = mockFetch([
      GET_RELEASE(),
      NO_TAG_MAIN,
      {
        method: 'POST',
        url: /^https:\/\/uploads\.github\.com\//,
        status: 403,
        body: { message: 'Resource not accessible by personal access token' },
      },
    ]);
    await expect(
      execute(TOOL.uploadReleaseAsset, { ...at, name: 'a.zip', content_base64: 'aGk=' }, fetch),
    ).rejects.toThrow(/Add Contents: Read and write to the token at GitHub/);
  });
});
