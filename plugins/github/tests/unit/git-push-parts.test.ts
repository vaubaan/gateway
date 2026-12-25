/**
 * The parts of a git push (P934): a write on a protected branch is `protected-branch-write`,
 * read from the branch's facts (its `protection`, the default branch), never its name. A branch
 * the push creates — GitHub does not hold the ref, `kind: 'create'` as the host builds it from
 * GitHub's refs, never the client's `old` — carries its name and `protected`, and its write is
 * `protected-branch-write`, until the discovery the push schedules reads GitHub's fact; one
 * GitHub holds that the account does not list yet carries nothing (its rules stay undecidable,
 * closed) and is never taken for a new one; a listed one keeps its facts.
 */
import { describe, expect, it } from 'vitest';

import { ACTION, partsOfGithub, TOOL } from '../../src/index.ts';
import { branchesOf } from './fixtures.ts';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const listed = [
  ...branchesOf(['main', 'feat/x']),
  // Protected at GitHub by a ruleset, though named as a working branch.
  { ...branchesOf(['hotfix/a'])[0]!, fields: { protection: 'protected' } },
  // The default branch, which GitHub does not protect.
  {
    ...branchesOf(['develop'])[0]!,
    metadata: { repository: 'acme/app', default: true },
  },
];

function push(ref: string, kind: 'create' | 'fast-forward' | 'delete', workflow = false) {
  return {
    repository: 'acme/app',
    updates: [
      {
        ref,
        old: kind === 'create' ? null : OLD,
        new: kind === 'delete' ? null : NEW,
        kind,
        commits: kind === 'delete' ? 0 : 1,
        files: workflow ? ['.github/workflows/ci.yml'] : ['a.ts'],
        workflow_files: workflow ? ['.github/workflows/ci.yml'] : [],
        reads: [],
      },
    ],
  };
}

function partsOf(args: Record<string, unknown>) {
  const outcome = partsOfGithub(TOOL.gitPush, args, listed);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
}

const created = { name: 'feat/new-x', protection: 'protected' };

describe('a git push on a listed branch', () => {
  it('a write on a working branch is branch-write', () => {
    expect(partsOf(push('refs/heads/feat/x', 'fast-forward'))).toEqual([
      { type: 'branch', resource: 'acme/app:feat/x', action: ACTION.gitPush },
      { type: 'branch', resource: 'acme/app:feat/x', action: ACTION.branchWrite },
    ]);
  });

  it.each([
    ['main', 'protected at GitHub and the default branch'],
    ['hotfix/a', 'protected at GitHub by another pattern than its name'],
    ['develop', 'the default branch, unprotected at GitHub'],
  ])('a write on %s (%s) is protected-branch-write, never branch-write', (name) => {
    const actions = partsOf(push(`refs/heads/${name}`, 'fast-forward')).map((p) => p.action);
    expect(actions).toContain(ACTION.protectedBranchWrite);
    expect(actions).not.toContain(ACTION.branchWrite);
  });

  it('deleting the default branch is a write on it: protected-branch-write', () => {
    const actions = partsOf(push('refs/heads/main', 'delete')).map((p) => p.action);
    expect(actions).toEqual([ACTION.gitPush, ACTION.protectedBranchWrite, ACTION.branchDelete]);
  });
});

describe('a git push on a branch the account does not list', () => {
  it('a branch the push creates carries its name and protected, and its write is protected-branch-write', () => {
    expect(partsOf(push('refs/heads/feat/new-x', 'create', true))).toEqual([
      { type: 'branch', resource: 'acme/app:feat/new-x', action: ACTION.gitPush, fields: created },
      {
        type: 'branch',
        resource: 'acme/app:feat/new-x',
        action: ACTION.protectedBranchWrite,
        fields: created,
      },
      { type: 'repository', resource: 'acme/app', action: ACTION.branchCreate },
      {
        type: 'branch',
        resource: 'acme/app:feat/new-x',
        action: ACTION.workflowWriteViaFile,
        fields: created,
      },
    ]);
  });

  it('the first branch of an empty repository counts as protected', () => {
    const outcome = partsOfGithub(TOOL.gitPush, push('refs/heads/main', 'create'), [], {
      fields: { repository: 'acme/app' },
    });
    if ('declined' in outcome) throw new Error(outcome.declined);
    expect(outcome.parts).toContainEqual({
      type: 'branch',
      resource: 'acme/app:main',
      action: ACTION.protectedBranchWrite,
      fields: { name: 'main', protection: 'protected' },
    });
  });

  it('a branch GitHub holds that the account does not list yet carries no field and counts as protected, never as new', () => {
    expect(partsOf(push('refs/heads/feat/y', 'fast-forward'))).toEqual([
      { type: 'branch', resource: 'acme/app:feat/y', action: ACTION.gitPush },
      { type: 'branch', resource: 'acme/app:feat/y', action: ACTION.protectedBranchWrite },
    ]);
  });

  it('a listed branch the push creates again keeps its facts: no field of the call overrides them', () => {
    expect(partsOf(push('refs/heads/feat/x', 'create'))).toEqual([
      { type: 'branch', resource: 'acme/app:feat/x', action: ACTION.gitPush },
      { type: 'branch', resource: 'acme/app:feat/x', action: ACTION.branchWrite },
      { type: 'repository', resource: 'acme/app', action: ACTION.branchCreate },
    ]);
  });

  it('a tag the push creates is a root act: no branch field', () => {
    expect(partsOf(push('refs/tags/v1', 'create')).every((p) => p.fields === undefined)).toBe(true);
  });
});
