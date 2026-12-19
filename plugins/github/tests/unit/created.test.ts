/**
 * The branch `create_branch` made, read from GitHub's untrusted answer (SDK 6
 * `creatingTools`): recorded `protected` unless the answer says otherwise, since a rule by
 * pattern may protect it from its creation and the discovery that reads the fact runs later.
 */
import { describe, expect, it } from 'vitest';

import { createdGithubResources } from '../../src/created.ts';
import { TOOL } from '../../src/identity.ts';

const ARGS = { owner: 'acme', repo: 'app', branch: 'feat/x' };
const answer = (body: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(body) }],
});

describe('createdGithubResources', () => {
  it('reads the branch GitHub answered, protected until the discovery says otherwise', () => {
    const [branch] = createdGithubResources(
      TOOL.createBranch,
      ARGS,
      answer({ ref: 'refs/heads/feat/x', object: { sha: 'abc' } }),
    );
    expect(branch).toMatchObject({
      ref: 'acme/app:feat/x',
      type: 'branch',
      parent: 'acme/app',
      fields: { protection: 'protected' },
    });
  });

  it('takes the protection from an answer that carries it', () => {
    const [branch] = createdGithubResources(
      TOOL.createBranch,
      ARGS,
      answer({ ref: 'refs/heads/feat/x', protected: false }),
    );
    expect(branch?.fields).toEqual({ protection: 'unprotected' });
  });

  it('reads nothing from another ref, another tool or an unreadable answer', () => {
    expect(
      createdGithubResources(TOOL.createBranch, ARGS, answer({ ref: 'refs/heads/main' })),
    ).toEqual([]);
    expect(
      createdGithubResources(TOOL.createOrUpdateFile, ARGS, answer({ ref: 'refs/heads/feat/x' })),
    ).toEqual([]);
    expect(createdGithubResources(TOOL.createBranch, ARGS, { content: [] })).toEqual([]);
  });
});
