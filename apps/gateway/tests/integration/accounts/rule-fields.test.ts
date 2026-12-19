/**
 * A rule tests only a field its resources have (risk model §6): on an SDK 6 plugin, a field of
 * a type below the root, or a type's parent. Any other is refused where the rule is written,
 * the field named, so no rule that can never decide is stored. The page offers the parent
 * marked as not read yet (§16), which it flags on a stored rule. The real GitHub plugin.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { afterEach, describe, expect, it } from 'vitest';

import { createGithubAccount } from '../../support/accounts/github';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';

describe('the fields a rule may test', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it("refuses a field branches do not have, and takes their protection and repository's name", async () => {
    rig = await executionInstance({ plugins: [githubPlugin] });
    const github = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: 'acme-org',
      token: 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz',
      repository: 'acme/app',
      branches: ['main', 'feat/x'],
    });
    const ada = { user: rig.ada, groups: await rig.root.store.groups.groupsOf(rig.ada.id) };
    const sorting = rig.root.accounts.sorting;
    const view = await sorting.view(ada, github.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    expect(view.value.fields).toEqual(
      expect.arrayContaining([
        { name: 'protection', word: 'protection', values: ['protected', 'unprotected'] },
        { name: 'repository', word: 'whole repository', values: null, unread: true },
      ]),
    );
    expect(view.value.fields.map((f) => f.name)).not.toContain('visibility');

    const draft = (field: string, glob: string) => ({
      revision: view.value.revision,
      labels: [{ name: 'prod' }],
      rules: [
        {
          label: 'prod',
          operator: 'and' as const,
          conditions: [{ field, glob, negated: false }],
        },
      ],
    });
    const refused = await sorting.save(ada, github.id, draft('visibility', 'public'));
    expect(refused).toEqual({
      ok: false,
      reason: 'invalid',
      message: 'a condition cannot test "visibility" here',
    });
    expect(await sorting.preview(ada, github.id, draft('protection', 'protected'))).toMatchObject({
      ok: true,
    });
    expect(await sorting.preview(ada, github.id, draft('repository', 'acme/*'))).toMatchObject({
      ok: true,
    });
  });
});
