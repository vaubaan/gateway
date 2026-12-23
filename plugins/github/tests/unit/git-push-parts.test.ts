/**
 * The parts of a git push on a branch the account does not list (P934, option d): a branch the
 * push creates — GitHub does not hold the ref, `kind: 'create'` as the host builds it from
 * GitHub's refs, never the client's `old` — carries its name and `unprotected`, so the default
 * rules place it by name; one GitHub holds that the account does not list yet carries nothing
 * (its rules stay undecidable, closed); a listed one keeps its facts.
 */
import { describe, expect, it } from 'vitest';

import { ACTION, partsOfGithub, TOOL } from '../../src/index.ts';
import { branchesOf } from './fixtures.ts';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const listed = branchesOf(['main', 'feat/x']);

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

const created = { name: 'feat/new-x', protection: 'unprotected' };

describe('a git push on a branch the account does not list', () => {
  it('a branch the push creates carries its name and unprotected on each of its parts', () => {
    expect(partsOf(push('refs/heads/feat/new-x', 'create', true))).toEqual([
      { type: 'branch', resource: 'acme/app:feat/new-x', action: ACTION.gitPush, fields: created },
      {
        type: 'branch',
        resource: 'acme/app:feat/new-x',
        action: ACTION.branchWrite,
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

  it('a branch GitHub holds that the account does not list yet carries no field: its rules stay undecidable', () => {
    expect(partsOf(push('refs/heads/feat/y', 'fast-forward'))).toEqual([
      { type: 'branch', resource: 'acme/app:feat/y', action: ACTION.gitPush },
      { type: 'branch', resource: 'acme/app:feat/y', action: ACTION.branchWrite },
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
