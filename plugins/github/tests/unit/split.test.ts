/**
 * `partsOfGithub` — the split's security suite (ported from the 5.x classifier suite, same
 * calls, same refusals).
 *
 * These tests pin the (tool, args) → parts contract. They cover :
 *  - the common reads / writes, each as `<action> on <resource>`
 *  - argument variants (branch / file path / PR base) that change the parts
 *  - the multi-part tools (`create_pull_request`, `merge_pull_request`,
 *    `create_release`, `push_files`)
 *  - a workflow file written: `workflow-write-via-file` beside the write
 *  - structural denials (repo outside the mission, missing args, unknown tool,
 *    non-canonical paths, refs given as branches, malformed `files`)
 *
 * The exact refusal is pinned; which actions the samples reach is checked by
 * `sdk6.test.ts` ('covers every tool and every action with its samples').
 */

import { describe, expect, test } from 'vitest';
import type { PartsOutcome, Resource } from '@vaubaan/plugin-sdk';

import { partsOfGithub } from '../../src/index.ts';

// ─── fixtures ──────────────────────────────────────────────────────────────

const repoRef = 'sbw-vaubaan/gateway';

/** A branch of the account's repository, as discovery lists it (`acme/web:main`). */
function branch(name: string, marks: { default?: boolean; protected?: boolean } = {}): Resource {
  return {
    service: 'github',
    ref: `${repoRef}:${name}`,
    displayName: name,
    type: 'branch',
    parent: repoRef,
    fields: { protection: marks.protected === true ? 'protected' : 'unprotected' },
    metadata: {
      repository: repoRef,
      default: marks.default === true,
    },
  };
}

/** The branches the mission holds: the default one, a protected one, a working one. */
const resources: readonly Resource[] = [
  branch('main', { default: true }),
  branch('release-1', { protected: true }),
  branch('feature/x'),
];

/** The account: its one repository, named on the form. */
const ACCOUNT = { fields: { repository: repoRef } };

const split = (
  tool: string,
  args: Readonly<Record<string, unknown>>,
  shown: readonly Resource[],
): PartsOutcome => partsOfGithub(tool, args, shown, ACCOUNT);

const baseArgs = { owner: 'sbw-vaubaan', repo: 'gateway' };

// ─── helpers ───────────────────────────────────────────────────────────────

/** The parts of a call that splits, each as `<action> on <resource>`. */
function expectParts(result: PartsOutcome): string[] {
  if ('declined' in result) {
    throw new Error(`expected parts, got a decline: ${result.declined}`);
  }
  return result.parts.map((part) => `${part.action} on ${part.resource}`);
}

function expectDenied(result: PartsOutcome): string {
  if (!('declined' in result)) {
    throw new Error(`expected a decline, got parts: ${JSON.stringify(result.parts)}`);
  }
  return result.declined;
}

// ─── reads ─────────────────────────────────────────────────────────────────

describe('partsOfGithub — reads', () => {
  test('list_branches → read-repository on the repository', () => {
    const r = split('github__list_branches', baseArgs, resources);
    expect(expectParts(r)).toEqual([`github.read-repository on ${repoRef}`]);
  });

  test('get_file_contents (with ref) → read-code on that branch', () => {
    const r = split(
      'github__get_file_contents',
      { ...baseArgs, path: 'src/foo.ts', ref: 'main' },
      resources,
    );
    expect(expectParts(r)).toEqual([`github.read-code on ${repoRef}:main`]);
  });

  test('get_file_contents (no ref) → the default branch, which the mission must hold', () => {
    const r = split('github__get_file_contents', { ...baseArgs, path: 'README.md' }, resources);
    expect(expectParts(r)).toEqual([`github.read-code on ${repoRef}:main`]);
    const working = split('github__get_file_contents', { ...baseArgs, path: 'README.md' }, [
      branch('feature/x'),
    ]);
    expect(expectDenied(working)).toContain(`'${repoRef}' is not a known branch`);
  });

  test('a full commit SHA is read on the repository, any other revision but a branch is refused', () => {
    const sha = 'a'.repeat(40);
    expect(
      expectParts(
        split('github__get_file_contents', { ...baseArgs, path: 'a', ref: sha }, resources),
      ),
    ).toEqual([`github.read-repository on ${repoRef}`]);
    expect(expectParts(split('github__list_commits', { ...baseArgs, sha }, resources))).toEqual([
      `github.read-repository on ${repoRef}`,
    ]);
    expect(expectParts(split('github__list_commits', baseArgs, resources))).toEqual([
      `github.read-code on ${repoRef}:main`,
    ]);
    expect(
      expectDenied(split('github__list_commits', { ...baseArgs, sha: 'HEAD~2' }, resources)),
    ).toContain("'sha' must be a branch name or a full commit SHA");
  });

  test('branch protection names its branch ; a release is cut from a branch, never a commit (risk model §2.1)', () => {
    const shown = [branch('feature/x')];
    expect(
      expectParts(split('github__get_branch_protection', { ...baseArgs, branch: 'main' }, shown)),
    ).toEqual([`github.read-code on ${repoRef}:main`]);
    expect(
      expectDenied(split('github__create_release', { ...baseArgs, tag_name: 'v1' }, shown)),
    ).toContain(`'${repoRef}' is not a known branch`);
    expect(
      expectParts(
        split(
          'github__create_release',
          { ...baseArgs, tag_name: 'v1', target_commitish: 'release-1' },
          shown,
        ),
      ),
    ).toEqual([`github.create-release on ${repoRef}`, `github.read-code on ${repoRef}:release-1`]);
    // A commit is declined: a release reads the branch it is cut from (risk model §2.1).
    expect(
      expectDenied(
        split(
          'github__create_release',
          { ...baseArgs, tag_name: 'v1', target_commitish: 'b'.repeat(40) },
          shown,
        ),
      ),
    ).toContain("'target_commitish' must name a branch");
  });

  test('search_code (global) → search-global on the repository', () => {
    const r = split('github__search_code', { q: 'foo' }, resources);
    expect(expectParts(r)).toEqual([`github.search-global on ${repoRef}`]);
  });

  test('search_issues → search-global on the repository', () => {
    const r = split('github__search_issues', { q: 'foo' }, resources);
    expect(expectParts(r)).toEqual([`github.search-global on ${repoRef}`]);
  });

  test('list_workflow_runs (with workflow_id) → read-meta on the repository', () => {
    const r = split(
      'github__list_workflow_runs',
      { ...baseArgs, workflow_id: 'ci.yml' },
      resources,
    );
    expect(expectParts(r)).toEqual([`github.read-meta on ${repoRef}`]);
  });

  test('get_branch_protection → read-code on its branch', () => {
    const r = split('github__get_branch_protection', { ...baseArgs, branch: 'main' }, resources);
    expect(expectParts(r)).toEqual([`github.read-code on ${repoRef}:main`]);
  });
});

// ─── writes — branches / files ─────────────────────────────────────────────

describe('partsOfGithub — branch / file writes', () => {
  test('create_branch on feature/* → branch-create, reading the default branch it copies', () => {
    const r = split(
      'github__create_branch',
      { ...baseArgs, branch: 'feature/auth-bug' },
      resources,
    );
    expect(expectParts(r)).toEqual([
      `github.branch-create on ${repoRef}`,
      `github.read-code on ${repoRef}:main`,
    ]);
  });

  test('create_or_update_file on feature/* → branch-write on it (no workflow action)', () => {
    const r = split(
      'github__create_or_update_file',
      {
        ...baseArgs,
        branch: 'feature/x',
        path: 'src/foo.ts',
        content: 'export const x = 1;',
        message: 'add x',
      },
      resources,
    );
    expect(expectParts(r)).toEqual([`github.branch-write on ${repoRef}:feature/x`]);
  });

  test('create_or_update_file on .github/workflows/*.yml → also workflow-write-via-file', () => {
    const r = split(
      'github__create_or_update_file',
      {
        ...baseArgs,
        branch: 'feature/x',
        path: '.github/workflows/ci.yml',
        content: 'name: ci\n…',
        message: 'tweak CI',
      },
      resources,
    );
    expect(expectParts(r)).toEqual([
      `github.branch-write on ${repoRef}:feature/x`,
      `github.workflow-write-via-file on ${repoRef}:feature/x`,
    ]);
  });

  test('create_or_update_file on main, the default branch → protected-branch-write on main', () => {
    const r = split(
      'github__create_or_update_file',
      {
        ...baseArgs,
        branch: 'main',
        path: 'README.md',
        content: '...',
        message: 'fix readme',
      },
      resources,
    );
    expect(expectParts(r)).toEqual([`github.protected-branch-write on ${repoRef}:main`]);
  });

  test('a write on a branch GitHub protects → protected-branch-write, whatever its name', () => {
    const shown = [...resources, branch('feature/locked', { protected: true })];
    const r = split(
      'github__create_or_update_file',
      { ...baseArgs, branch: 'feature/locked', path: 'a.ts', content: '1', message: 'm' },
      shown,
    );
    expect(expectParts(r)).toEqual([`github.protected-branch-write on ${repoRef}:feature/locked`]);
  });

  test('a write on a branch the account does not list → protected-branch-write', () => {
    const r = split(
      'github__create_or_update_file',
      { ...baseArgs, branch: 'feature/unlisted', path: 'a.ts', content: '1', message: 'm' },
      resources,
    );
    expect(expectParts(r)).toEqual([
      `github.protected-branch-write on ${repoRef}:feature/unlisted`,
    ]);
  });

  test('push_files (3 files on feature/*) → branch-write + bulk-file-write', () => {
    const r = split(
      'github__push_files',
      {
        ...baseArgs,
        branch: 'feature/x',
        message: 'add things',
        files: [
          { path: 'a.ts', content: '1' },
          { path: 'b.ts', content: '2' },
          { path: 'c.ts', content: '3' },
        ],
      },
      resources,
    );
    expect(expectParts(r)).toEqual([
      `github.branch-write on ${repoRef}:feature/x`,
      `github.bulk-file-write on ${repoRef}:feature/x`,
    ]);
  });

  test('push_files (1 file) → no bulk-file-write', () => {
    const r = split(
      'github__push_files',
      {
        ...baseArgs,
        branch: 'feature/x',
        message: 'one file',
        files: [{ path: 'a.ts', content: '1' }],
      },
      resources,
    );
    expect(expectParts(r)).toEqual([`github.branch-write on ${repoRef}:feature/x`]);
  });

  test('delete_file on main → protected-branch-write on main', () => {
    const r = split(
      'github__delete_file',
      {
        ...baseArgs,
        branch: 'main',
        path: 'src/old.ts',
        message: 'rm old',
        sha: 'deadbeef',
      },
      resources,
    );
    expect(expectParts(r)).toEqual([`github.protected-branch-write on ${repoRef}:main`]);
  });
});

// ─── non-canonical paths, branches and file lists ──────────────────────────

describe('partsOfGithub — refuses what it cannot place exactly', () => {
  const NON_CANONICAL_PATHS = [
    '/.github/workflows/ci.yml',
    './.github/workflows/ci.yml',
    '.github//workflows/ci.yml',
    '.github/./workflows/ci.yml',
    'src/../.github/workflows/ci.yml',
    '.github\\workflows\\ci.yml',
    '.github/workflows/ci.yml/',
  ];

  test.each(NON_CANONICAL_PATHS)('create_or_update_file refuses the path %j', (path) => {
    const r = split(
      'github__create_or_update_file',
      { ...baseArgs, branch: 'feature/x', path, content: 'x', message: 'm' },
      resources,
    );
    expect(expectDenied(r)).toBe(
      `tool 'github__create_or_update_file' path '${path}' must be relative, with no empty, '.' or '..' segment and no backslash`,
    );
  });

  test.each(NON_CANONICAL_PATHS)('delete_file refuses the path %j', (path) => {
    const r = split(
      'github__delete_file',
      { ...baseArgs, branch: 'feature/x', path, message: 'm', sha: 'd' },
      resources,
    );
    expect(expectDenied(r)).toContain(`path '${path}' must be relative`);
  });

  test.each(NON_CANONICAL_PATHS)('push_files refuses an entry with the path %j', (path) => {
    const r = split(
      'github__push_files',
      {
        ...baseArgs,
        branch: 'feature/x',
        message: 'm',
        files: [
          { path: 'a.ts', content: '1' },
          { path, content: 'x' },
        ],
      },
      resources,
    );
    expect(expectDenied(r)).toContain(`path '${path}' must be relative`);
  });

  test('a workflow file in a canonical path keeps its action whatever the case', () => {
    const r = split(
      'github__delete_file',
      { ...baseArgs, branch: 'feature/x', path: '.GitHub/Workflows/CI.YAML', message: 'm' },
      resources,
    );
    expect(expectParts(r)).toContain(`github.workflow-write-via-file on ${repoRef}:feature/x`);
  });

  test.each([
    ['not an array', { path: 'a.ts', content: '1' }],
    ['an entry without path', [{ path: 'a.ts', content: '1' }, { content: '2' }]],
    [
      'an entry with a non-string path',
      [
        { path: 'a.ts', content: '1' },
        { path: 5, content: '2' },
      ],
    ],
    ['an entry without content', [{ path: 'a.ts', content: '1' }, { path: 'b.ts' }]],
    ['an entry that is not an object', [{ path: 'a.ts', content: '1' }, 'b.ts']],
    ['an empty array', []],
  ])('push_files refuses files that are %s', (_label, files) => {
    const r = split(
      'github__push_files',
      { ...baseArgs, branch: 'feature/x', message: 'm', files },
      resources,
    );
    expect(expectDenied(r)).toBe(
      "tool 'github__push_files' requires 'files' to be a non-empty array of { path, content } strings",
    );
  });

  test.each([
    ['github__create_branch', { branch: 'refs/heads/main' }],
    [
      'github__create_or_update_file',
      { branch: 'refs/heads/main', path: 'a.ts', content: 'x', message: 'm' },
    ],
    ['github__delete_file', { branch: 'refs/heads/main', path: 'a.ts', message: 'm', sha: 'd' }],
    [
      'github__push_files',
      { branch: 'refs/heads/main', message: 'm', files: [{ path: 'a.ts', content: '1' }] },
    ],
    ['github__update_branch_protection', { branch: 'heads/main' }],
  ])('%s refuses a ref where a branch name is expected', (tool, args) => {
    const r = split(tool, { ...baseArgs, ...args }, resources);
    expect(expectDenied(r)).toContain("must be a branch name such as 'main', not a ref");
  });

  test('wildcard characters never name a branch ; in a file path they are ordinary', () => {
    // No branch holds a `*` (git refuses it) : the call is refused, not rewritten.
    for (const branch of ['*', 'feature/**']) {
      const r = split('github__create_branch', { ...baseArgs, branch }, resources);
      expect(expectDenied(r)).toBe(
        `tool 'github__create_branch' branch '${branch}' is not a branch name`,
      );
    }
    // In a file path `*` is an ordinary character, which the slice grammar cannot
    // carry : the file is "any", never a glob and never a repaired name.
    const file = split(
      'github__create_or_update_file',
      { ...baseArgs, branch: 'feature/x', path: 'src/*.ts', content: 'x', message: 'm' },
      resources,
    );
    expect(expectParts(file)).toEqual([`github.branch-write on ${repoRef}:feature/x`]);
  });
});

// ─── writes — PRs / comments / releases ───────────────────────────────────

describe('partsOfGithub — PRs, comments, releases', () => {
  test('create_pull_request → pr-write + create-pr on its head and its base', () => {
    const r = split(
      'github__create_pull_request',
      { ...baseArgs, title: 't', head: 'feature/x', base: 'main' },
      resources,
    );
    expect(expectParts(r)).toEqual([
      `github.pr-write on ${repoRef}`,
      `github.create-pr on ${repoRef}:feature/x`,
      `github.create-pr on ${repoRef}:main`,
    ]);
  });

  test('merge_pull_request into main → protected-branch-write on its base, reading its head (P714, P934)', () => {
    const r = split(
      'github__merge_pull_request',
      { ...baseArgs, pull_number: 42, head: 'feature/x', base: 'main' },
      resources,
    );
    expect(expectParts(r)).toEqual([
      `github.protected-branch-write on ${repoRef}:main`,
      `github.read-code on ${repoRef}:feature/x`,
    ]);
  });

  test('merge_pull_request into a working branch → branch-write on its base', () => {
    const r = split(
      'github__merge_pull_request',
      { ...baseArgs, pull_number: 43, head: 'release-1', base: 'feature/x' },
      resources,
    );
    expect(expectParts(r)).toEqual([
      `github.branch-write on ${repoRef}:feature/x`,
      `github.read-code on ${repoRef}:release-1`,
    ]);
  });

  test('merge_pull_request without base → defaults to main', () => {
    const r = split(
      'github__merge_pull_request',
      { ...baseArgs, pull_number: 7, head: 'feature/x' },
      resources,
    );
    expect(expectParts(r)).toEqual([
      `github.protected-branch-write on ${repoRef}:main`,
      `github.read-code on ${repoRef}:feature/x`,
    ]);
  });

  test('add_issue_comment → comment-write on the repository', () => {
    const r = split(
      'github__add_issue_comment',
      { ...baseArgs, issue_number: 142, body: 'lgtm' },
      resources,
    );
    expect(expectParts(r)).toEqual([`github.comment-write on ${repoRef}`]);
  });

  test('add_labels → one label-write on the repository, however many names', () => {
    const r = split(
      'github__add_labels',
      { ...baseArgs, issue_number: 142, labels: [' e2e ', 'bug', 'e2e'] },
      resources,
    );
    expect(expectParts(r)).toEqual([`github.label-write on ${repoRef}`]);
  });

  test.each([
    ['github__get_issue_comments', { issue_number: 75 }, 'github.read-meta'],
    ['github__get_pull_request_reviews', { pull_number: 75 }, 'github.read-meta'],
    [
      'github__get_pull_request_comments',
      { pull_number: 75, per_page: 100, page: 2 },
      'github.read-meta',
    ],
    ['github__get_pull_request_files', { pull_number: 75 }, 'github.read-meta'],
    [
      'github__reply_to_pull_request_comment',
      { pull_number: 75, comment_id: 9001, body: 'Fixed in abc123.' },
      'github.comment-write',
    ],
  ])('%s %o → %s on the repository', (tool, args, action) => {
    const r = split(tool, { ...baseArgs, ...args }, resources);
    expect(expectParts(r)).toEqual([`${action} on ${repoRef}`]);
  });

  test.each([
    ['get_pull_request_comments without a number', 'github__get_pull_request_comments', {}],
    ['a page size over 100', 'github__get_issue_comments', { issue_number: 1, per_page: 101 }],
    ['page 0', 'github__get_pull_request_reviews', { pull_number: 1, page: 0 }],
    [
      'a page that is not a number',
      'github__get_pull_request_files',
      { pull_number: 1, page: '2' },
    ],
    [
      'a reply without comment_id',
      'github__reply_to_pull_request_comment',
      { pull_number: 1, body: 'b' },
    ],
    [
      'a blank reply',
      'github__reply_to_pull_request_comment',
      { pull_number: 1, comment_id: 2, body: '  ' },
    ],
    [
      'a reply over 65536 characters',
      'github__reply_to_pull_request_comment',
      { pull_number: 1, comment_id: 2, body: 'x'.repeat(65537) },
    ],
  ])('refuses %s', (_label, tool, args) => {
    expect(split(tool, { ...baseArgs, ...args }, resources)).toHaveProperty('declined');
  });

  test('update_issue → issue-write, for a title, a body, a type or several', () => {
    for (const fields of [
      { title: 'New' },
      { body: '' },
      { type: 'Bug' },
      { type: null },
      { title: 'New', body: 'b' },
    ]) {
      const r = split(
        'github__update_issue',
        { ...baseArgs, issue_number: 69, ...fields },
        resources,
      );
      expect(expectParts(r)).toEqual([`github.issue-write on ${repoRef}`]);
    }
  });

  test.each([
    ['neither title nor body', {}],
    ['a blank title', { title: '  ' }],
    ['a title over 256 characters', { title: 'x'.repeat(257) }],
    ['a multi-line title', { title: 'a\nb' }],
    ['a body that is not text', { body: 7 }],
    ['a body over 65536 characters', { body: 'x'.repeat(65537) }],
    ['a blank type', { type: ' ' }],
    ['a type that is not a name', { type: { value: 'Bug' } }],
  ])('update_issue refuses %s', (_label, fields) => {
    const r = split('github__update_issue', { ...baseArgs, issue_number: 1, ...fields }, resources);
    expect(r).toHaveProperty('declined');
  });

  test('update_pull_request → pr-write, for a title, a body or the draft state', () => {
    for (const fields of [{ title: 'New' }, { body: '' }, { draft: false }, { draft: true }]) {
      const r = split(
        'github__update_pull_request',
        { ...baseArgs, pull_number: 10, ...fields },
        resources,
      );
      expect(expectParts(r)).toEqual([`github.pr-write on ${repoRef}`]);
    }
  });

  test('update_pull_request with a new base is a proposal to that base', () => {
    const r = split(
      'github__update_pull_request',
      { ...baseArgs, pull_number: 10, base: 'release-1' },
      resources,
    );
    expect(expectParts(r)).toEqual([
      `github.pr-write on ${repoRef}`,
      `github.create-pr on ${repoRef}:release-1`,
    ]);
  });

  test.each([
    ['no field to change', {}],
    ['a blank title', { title: '  ' }],
    ['a body over 65536 characters', { body: 'x'.repeat(65537) }],
    ['a draft that is not a boolean', { draft: 'false' }],
    ['a base that is not a branch name', { base: 'a..b' }],
  ])('update_pull_request refuses %s', (_label, fields) => {
    const r = split(
      'github__update_pull_request',
      { ...baseArgs, pull_number: 1, ...fields },
      resources,
    );
    expect(r).toHaveProperty('declined');
  });

  test('add_labels : a name with any character GitHub takes splits like another', () => {
    const r = split(
      'github__add_labels',
      { ...baseArgs, issue_number: 3, labels: ['good first issue'] },
      resources,
    );
    expect(expectParts(r)).toEqual([`github.label-write on ${repoRef}`]);
  });

  test.each([
    ['no labels', undefined],
    ['an empty list (GitHub would remove every label)', []],
    ['a string, not a list', 'e2e'],
    ['a blank name', ['e2e', '  ']],
    ['a name over 50 characters', ['x'.repeat(51)]],
    ['a multi-line name', ['a\nb']],
    ['a name that is not a string', [7]],
    ['21 names', Array.from({ length: 21 }, (_, i) => `l${i}`)],
  ])('add_labels refuses %s', (_label, labels) => {
    const r = split('github__add_labels', { ...baseArgs, issue_number: 1, labels }, resources);
    expect(r).toHaveProperty('declined');
  });

  test('create_release → create-release, reading the branch it is cut from', () => {
    const r = split(
      'github__create_release',
      { ...baseArgs, tag_name: 'v1.2.3', name: 'v1.2.3' },
      resources,
    );
    expect(expectParts(r)).toEqual([
      `github.create-release on ${repoRef}`,
      `github.read-code on ${repoRef}:main`,
    ]);
  });

  test('delete_release → delete-release on the repository', () => {
    const r = split('github__delete_release', { ...baseArgs, release_id: 9001 }, resources);
    expect(expectParts(r)).toEqual([`github.delete-release on ${repoRef}`]);
  });
});

// ─── writes — rules ────────────────────────────────────────────────────────

describe('partsOfGithub — rules', () => {
  test('update_branch_protection → branch-protection-write on its branch', () => {
    const r = split(
      'github__update_branch_protection',
      { ...baseArgs, branch: 'main', required_status_checks: { strict: true, contexts: [] } },
      resources,
    );
    expect(expectParts(r)).toEqual([`github.branch-protection-write on ${repoRef}:main`]);
  });
});

// ─── structural denials ────────────────────────────────────────────────────

describe('partsOfGithub — structural denials', () => {
  test('unknown tool', () => {
    const r = split('github__moonshot', baseArgs, resources);
    expect(expectDenied(r)).toContain('unknown github tool');
  });

  test("a repository other than the account's", () => {
    const r = split('github__list_branches', { owner: 'someone-else', repo: 'private' }, resources);
    expect(expectDenied(r)).toBe("'someone-else/private' is not a known repository");
  });

  test("the account's repository, case aside, in the account's spelling", () => {
    const r = split('github__list_branches', { owner: 'SBW-Vaubaan', repo: 'Gateway' }, []);
    expect(expectParts(r)).toEqual([`github.read-repository on ${repoRef}`]);
  });

  test('an account that names no repository is not served', () => {
    const accounts: { fields: Readonly<Record<string, string>> }[] = [
      { fields: {} },
      { fields: { repository: '' } },
    ];
    for (const account of accounts) {
      const r = partsOfGithub('github__list_branches', baseArgs, resources, account);
      expect(expectDenied(r)).toContain(
        'this GitHub account was connected before an account named its one repository',
      );
    }
  });

  test('missing owner/repo', () => {
    const r = split('github__list_branches', {}, resources);
    expect(expectDenied(r)).toContain("'owner' and 'repo'");
  });

  test('create_or_update_file missing branch', () => {
    const r = split(
      'github__create_or_update_file',
      { ...baseArgs, path: 'a.ts', content: '', message: 'm' },
      resources,
    );
    expect(expectDenied(r)).toContain("'branch' and 'path'");
  });
});
