/**
 * Fetch what a run produced (intent let-my-agent-build-and-debug-my-ci, risk model
 * §7.2bis, §7.4) : a run's artifacts listed, one read (its files, the text of one
 * within the limit the tool states, a binary or oversized file named), deleted as a
 * permission of its own ; each on the run's branch, which the mission must hold and
 * the plugin checks against GitHub's run before answering.
 * Every request is answered by `mockFetch` ; no test reaches GitHub.
 */
import { describe, expect, test } from 'vitest';

import { serializeSlice, type Resource } from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';

import { ARTIFACT_LIMITS, ZipFormatError, zipEntries } from '../../src/artifact-zip.ts';
import { classifyGithub } from '../../src/classify.ts';
import { GITHUB_TOKEN_PERMISSIONS } from '../../src/permissions.ts';
import { TOOL, githubPlugin } from '../../src/index.ts';
import { PAT, branchesOf, executeCtx } from './fixtures.ts';
import { zipOf, type FixtureFile } from './zip-fixture.ts';

const repo = { owner: 'acme', repo: 'app' };
const API = 'https://api.github.com/repos/acme/app';
const DOWNLOAD = 'https://pipelines.actions.githubusercontent.com/artifacts/11.zip?sig=secret';
const HELD = branchesOf(['main', 'feature/x']);
const LIMIT = ARTIFACT_LIMITS.fileTextBytes;

const textOf = (r: { content: readonly unknown[] }): string =>
  (r.content[0] as { text: string }).text;
const json = (r: { content: readonly unknown[] }): Record<string, unknown> =>
  JSON.parse(textOf(r)) as Record<string, unknown>;

function slices(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = HELD,
) {
  const outcome = classifyGithub(tool, { ...repo, ...args }, resources);
  if (!('slices' in outcome)) throw new Error(outcome.denied);
  return outcome.slices.map(serializeSlice);
}

function deniedOf(tool: string, args: Record<string, unknown>): string {
  const outcome = classifyGithub(tool, { ...repo, ...args }, HELD);
  if (!('denied' in outcome)) throw new Error('expected a refusal');
  return outcome.denied;
}

/** A run of `acme/app` as GitHub answers it, cut to what the guard reads. */
const run = (overrides: Record<string, unknown> = {}) => ({
  id: 42,
  head_branch: 'feature/x',
  head_repository: { full_name: 'acme/app' },
  ...overrides,
});

/** An artifact as GitHub answers it, its run on `feature/x` of this repository. */
const artifact = (overrides: Record<string, unknown> = {}, runOverrides = {}) => ({
  id: 11,
  name: 'test-report',
  size_in_bytes: 2048,
  expired: false,
  expires_at: '2027-03-08T12:00:00Z',
  created_at: '2026-12-08T12:00:00Z',
  workflow_run: {
    id: 42,
    repository_id: 1,
    head_repository_id: 1,
    head_branch: 'feature/x',
    ...runOverrides,
  },
  ...overrides,
});

const NO_TAG = { method: 'GET', url: `${API}/git/ref/tags%2Ffeature%2Fx`, status: 404, body: {} };

/** GitHub's artifact, its zip redirected to a signed URL, and the zip's bytes there. */
function artifactRoutes(files: readonly FixtureFile[], meta = artifact()): MockFetch {
  const inner = mockFetch([
    { method: 'GET', url: `${API}/actions/artifacts/11`, body: meta },
    NO_TAG,
    {
      method: 'GET',
      url: `${API}/actions/artifacts/11/zip`,
      status: 302,
      headers: { location: DOWNLOAD },
      body: '',
    },
    { method: 'GET', url: DOWNLOAD, body: '' },
  ]);
  const zip = zipOf(files);
  // `mockFetch` answers text or JSON : the download's bytes are answered here, after it records it.
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const answer = await inner(input, init);
    return String(input) === DOWNLOAD ? new Response(zip) : answer;
  };
  return Object.assign(fetch, { calls: inner.calls, pending: () => inner.pending() });
}

async function execute(tool: string, args: Record<string, unknown>, fetch: MockFetch) {
  return githubPlugin.execute(executeCtx(fetch, HELD), tool, { ...repo, ...args });
}

const downloads = (fetch: MockFetch) => fetch.calls.filter((c) => c.url === DOWNLOAD);

describe("an agent lists a run's artifacts (name, size, expiry)", () => {
  test('list_run_artifacts reads the run, then its artifacts, cut to name, size and expiry', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/runs/42`, body: run() },
      NO_TAG,
      {
        method: 'GET',
        url: `${API}/actions/runs/42/artifacts`,
        body: {
          total_count: 1,
          artifacts: [{ ...artifact(), url: 'x', archive_download_url: 'y' }],
        },
      },
    ]);
    const result = await execute(TOOL.listRunArtifacts, { run_id: 42, branch: 'feature/x' }, fetch);
    expect(result.isError ?? false).toBe(false);
    expect(json(result)).toMatchObject({
      run_id: 42,
      branch: 'feature/x',
      total_count: 1,
      artifacts: [
        {
          id: 11,
          name: 'test-report',
          size_in_bytes: 2048,
          expired: false,
          expires_at: '2027-03-08T12:00:00Z',
        },
      ],
    });
    expect(JSON.stringify(json(result))).not.toContain('archive_download_url');
  });
});

describe('an agent reads one : the list of its files, and the text of a file up to the stated limit', () => {
  test("the tool's description states the limit of a file's text", () => {
    const read = githubPlugin.tools.find((t) => t.name === TOOL.readArtifact);
    expect(read?.description).toContain(`up to ${LIMIT} bytes once uncompressed`);
    expect(read?.description).toContain(
      'A binary file (not UTF-8, or holding a NUL) or a larger one is named, not returned',
    );
  });

  const files: FixtureFile[] = [
    { path: 'report/summary.txt', content: ' 3 failed, 120 passed\n' },
    { path: 'report/details.json', content: '{"failed":["a","b","c"]}', stored: true },
  ];

  test('without path : the files and their sizes ; the zip is downloaded without the token', async () => {
    const fetch = artifactRoutes(files);
    const result = await execute(
      TOOL.readArtifact,
      { artifact_id: 11, branch: 'feature/x' },
      fetch,
    );
    expect(json(result)).toMatchObject({
      artifact_id: 11,
      name: 'test-report',
      branch: 'feature/x',
      files: [
        { path: 'report/summary.txt', size: 22 },
        { path: 'report/details.json', size: 24 },
      ],
    });
    const asked = fetch.calls.find((c) => c.url === `${API}/actions/artifacts/11/zip`);
    expect(asked?.headers.authorization).toBe(`Bearer ${PAT}`);
    expect(downloads(fetch)[0]?.headers.authorization).toBeUndefined();
  });

  test.each([
    ['deflated', 'report/summary.txt', ' 3 failed, 120 passed\n'],
    ['stored', 'report/details.json', '{"failed":["a","b","c"]}'],
  ])('with path : the text of a %s file', async (_how, path, text) => {
    const fetch = artifactRoutes(files);
    const result = await execute(
      TOOL.readArtifact,
      { artifact_id: 11, branch: 'feature/x', path },
      fetch,
    );
    expect(json(result).file).toEqual({ path, size: text.length, text });
  });

  test('a path the artifact does not hold is declined, pointing at the list', async () => {
    const result = await execute(
      TOOL.readArtifact,
      { artifact_id: 11, branch: 'feature/x', path: 'nope.txt' },
      artifactRoutes(files),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("artifact 11 has no file 'nope.txt'; call it without 'path'");
  });
});

describe('a binary or oversized file is named, not returned', () => {
  const read = async (file: FixtureFile) =>
    json(
      await execute(
        TOOL.readArtifact,
        { artifact_id: 11, branch: 'feature/x', path: file.path },
        artifactRoutes([file]),
      ),
    ).file as Record<string, unknown>;

  test('a file holding a NUL, or not UTF-8, is binary', async () => {
    for (const content of [
      new Uint8Array([0x50, 0x4b, 0, 1]),
      new Uint8Array([0xff, 0xfe, 0x41]),
    ]) {
      const file = await read({ path: 'build/app.bin', content });
      expect(file).toEqual({
        path: 'build/app.bin',
        size: content.length,
        not_returned: 'binary: not UTF-8 text, or holds a NUL',
      });
    }
  });

  test(`a text file over ${LIMIT} bytes is named with its size, never inflated`, async () => {
    const file = await read({ path: 'coverage/lcov.info', content: 'a'.repeat(LIMIT + 1) });
    expect(file).toEqual({
      path: 'coverage/lcov.info',
      size: LIMIT + 1,
      not_returned: `larger than ${LIMIT} bytes once uncompressed`,
    });
    expect(file).not.toHaveProperty('text');
  });

  test('a file that lies about its size (a zip bomb) is cut at the limit and named oversized', async () => {
    const file = await read({ path: 'bomb.txt', content: 'a'.repeat(4 * LIMIT), declaredSize: 10 });
    expect(file).toMatchObject({
      path: 'bomb.txt',
      not_returned: `larger than ${LIMIT} bytes once uncompressed`,
    });
  });

  test('an encrypted file, or one compressed by another method, is named', async () => {
    expect(await read({ path: 'secret.txt', content: 'x', flags: 1 })).toMatchObject({
      not_returned: 'encrypted in the archive',
    });
    expect(await read({ path: 'b.txt', content: 'x', stored: true, method: 12 })).toMatchObject({
      not_returned: 'compressed by a method other than deflate',
    });
  });

  test(`an archive of more than ${ARTIFACT_LIMITS.files} files is refused before any is read`, async () => {
    const many = Array.from({ length: ARTIFACT_LIMITS.files + 1 }, (_, i) => ({
      path: `f${i}.txt`,
      content: 'x',
      stored: true,
    }));
    expect(() => zipEntries(zipOf(many), ARTIFACT_LIMITS.files)).toThrow(ZipFormatError);
    const result = await execute(
      TOOL.readArtifact,
      { artifact_id: 11, branch: 'feature/x' },
      artifactRoutes(many),
    );
    expect(textOf(result)).toContain(
      `cannot be read here: the archive holds ${ARTIFACT_LIMITS.files + 1} entries, more than the ${ARTIFACT_LIMITS.files} read here`,
    );
  });

  test('an artifact GitHub sizes over the bound is refused before it is downloaded', async () => {
    const fetch = artifactRoutes([], artifact({ size_in_bytes: ARTIFACT_LIMITS.zipBytes + 1 }));
    const result = await execute(
      TOOL.readArtifact,
      { artifact_id: 11, branch: 'feature/x' },
      fetch,
    );
    expect(textOf(result)).toContain(`over the ${ARTIFACT_LIMITS.zipBytes} bytes read here`);
    expect(downloads(fetch)).toEqual([]);
  });

  test('an expired artifact is declined : GitHub keeps none of its files', async () => {
    const fetch = artifactRoutes([], artifact({ expired: true }));
    const result = await execute(
      TOOL.readArtifact,
      { artifact_id: 11, branch: 'feature/x' },
      fetch,
    );
    expect(textOf(result)).toContain('artifact 11 expired on 2027-03-08T12:00:00Z');
    expect(downloads(fetch)).toEqual([]);
  });

  test('a download that is not a zip is declined with the reason', async () => {
    const inner = artifactRoutes([]);
    const notZip = Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        const answer = await inner(input, init);
        return String(input) === DOWNLOAD ? new Response('<html>') : answer;
      },
      { calls: inner.calls, pending: () => inner.pending() },
    );
    const result = await execute(
      TOOL.readArtifact,
      { artifact_id: 11, branch: 'feature/x' },
      notZip,
    );
    expect(textOf(result)).toContain('the archive is not a zip');
  });
});

describe('deleting an artifact is a permission of its own, outside Read', () => {
  test('its slice is a write of its own leaf, on the run’s branch', () => {
    expect(slices(TOOL.deleteArtifact, { artifact_id: 11, branch: 'feature/x' })).toEqual([
      'github.repo[acme/app].branch[feature/x].artifact-delete[11].W',
    ]);
  });

  test('delete_artifact reads the artifact, then deletes it', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/artifacts/11`, body: artifact() },
      NO_TAG,
      { method: 'DELETE', url: `${API}/actions/artifacts/11`, status: 204 },
    ]);
    const result = await execute(
      TOOL.deleteArtifact,
      { artifact_id: 11, branch: 'feature/x' },
      fetch,
    );
    expect(json(result)).toEqual({
      done: 'deleted',
      branch: 'feature/x',
      artifact_id: 11,
      name: 'test-report',
    });
    expect(fetch.calls.map((c) => c.method)).toEqual(['GET', 'GET', 'DELETE']);
  });

  test('the token asks Actions in read and write, which serves the three tools', () => {
    const actions = GITHUB_TOKEN_PERMISSIONS.find((p) => p.name === 'Actions');
    expect(actions?.access).toBe('read-write');
    expect(actions?.tools).toEqual(
      expect.arrayContaining([TOOL.listRunArtifacts, TOOL.readArtifact, TOOL.deleteArtifact]),
    );
  });
});

describe("reading an artifact follows the branch rule of reads : the run's branch must be held", () => {
  test.each([
    [TOOL.listRunArtifacts, { run_id: 42 }, 'run-artifacts[42].R'],
    [TOOL.readArtifact, { artifact_id: 11 }, 'artifact[11].R'],
    [TOOL.readArtifact, { artifact_id: 11, path: 'a b/ü.txt' }, 'artifact[11].R'],
  ])('%s %o is a read on the declared branch, a segment the host checks', (tool, args, leaf) => {
    expect(slices(tool, { ...args, branch: 'feature/x' })).toEqual([
      `github.repo[acme/app].branch[feature/x].${leaf}`,
    ]);
  });

  test("each requires the run's branch, as get_workflow_run answers it", () => {
    for (const [tool, args] of [
      [TOOL.listRunArtifacts, { run_id: 42 }],
      [TOOL.readArtifact, { artifact_id: 11 }],
      [TOOL.deleteArtifact, { artifact_id: 11 }],
    ] as const) {
      expect(deniedOf(tool, args)).toContain("requires 'branch', the branch of the run");
      expect(deniedOf(tool, { ...args, branch: 'refs/heads/main' })).toContain('not a ref');
    }
    expect(deniedOf(TOOL.readArtifact, { branch: 'main' })).toContain("requires 'artifact_id'");
    expect(deniedOf(TOOL.listRunArtifacts, { branch: 'main' })).toContain("requires 'run_id'");
    expect(
      deniedOf(TOOL.readArtifact, { artifact_id: 11, branch: 'main', path: 'dir/' }),
    ).toContain("'path' must be the name of a file of the artifact");
  });

  test('an artifact whose run is on another branch is declined naming it ; nothing is downloaded', async () => {
    const fetch = artifactRoutes([{ path: 'a.txt', content: 'x' }]);
    const result = await execute(TOOL.readArtifact, { artifact_id: 11, branch: 'main' }, fetch);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      "github__read_artifact: artifact 11 is on the branch 'feature/x', not the declared branch 'main'; nothing done. Call again with branch 'feature/x'.",
    );
    expect(fetch.calls.map((c) => c.url)).toEqual([`${API}/actions/artifacts/11`]);
  });

  test('a run on another branch is declined before its artifacts are listed', async () => {
    const fetch = mockFetch([{ method: 'GET', url: `${API}/actions/runs/42`, body: run() }]);
    const result = await execute(TOOL.listRunArtifacts, { run_id: 42, branch: 'main' }, fetch);
    expect(textOf(result)).toContain(
      "run 42 is on the branch 'feature/x', not the declared branch 'main'",
    );
    expect(fetch.calls).toHaveLength(1);
  });

  test("an artifact of a fork's run names no branch of the repository : declined, not deleted", async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${API}/actions/artifacts/11`,
        body: artifact({}, { head_repository_id: 2 }),
      },
    ]);
    const result = await execute(
      TOOL.deleteArtifact,
      { artifact_id: 11, branch: 'feature/x' },
      fetch,
    );
    expect(textOf(result)).toContain(
      "made by a run of another repository than acme/app (a fork's branch)",
    );
    expect(fetch.calls.filter((c) => c.method === 'DELETE')).toEqual([]);
  });

  test("a tag of the branch's name makes the run's branch unknowable : declined", async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${API}/actions/artifacts/11`, body: artifact() },
      {
        method: 'GET',
        url: `${API}/git/ref/tags%2Ffeature%2Fx`,
        body: { ref: 'refs/tags/feature/x' },
      },
    ]);
    const result = await execute(
      TOOL.readArtifact,
      { artifact_id: 11, branch: 'feature/x' },
      fetch,
    );
    expect(textOf(result)).toContain("'feature/x' is a tag of acme/app as well as a branch");
    expect(downloads(fetch)).toEqual([]);
  });
});
