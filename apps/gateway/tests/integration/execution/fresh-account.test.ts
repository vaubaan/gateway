/**
 * A freshly connected account allows no call until an owner writes a rule and opens a label
 * (intent "Sort what my account holds into labels"): every branch is in Unsorted and the
 * built-in label root starts closed, so a mission picking what there is (root) reads nothing,
 * lists nothing and writes nothing. Through the real execution door, the real GitHub plugin, a
 * mocked upstream (never GitHub): nothing reaches it.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { createGithubAccount } from '../../support/accounts/github';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const REPO = { owner: 'acme', repo: 'app' };

describe('a freshly connected account', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('has every branch in Unsorted, its built-in root closed, and allows no call', async () => {
    const upstream = mockFetch([
      // The branches GitHub protects (`?protected=true`, rulesets included): none.
      { method: 'GET', url: /\/repos\/acme\/app\/branches\?protected=true&/, body: [] },
      { method: 'GET', url: /\/repos\/acme\/app\/branches/, body: [{ name: 'main' }] },
      { method: 'GET', url: /\/contents\//, body: { content: '' } },
    ]);
    rig = await executionInstance({ plugins: [githubPlugin], deps: { serviceFetch: upstream } });
    const github = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: 'acme-org',
      token: PAT,
      repository: 'acme/app',
      branches: ['main', 'feat/x'],
    });
    const sorting = rig.root.store.accountSorting.sortingOf(github.id);
    expect(sorting.rules).toEqual([]);
    expect(sorting.labels.map((l) => l.builtin).sort()).toEqual(['root']);
    expect(sorting.rights).toEqual([]);

    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Too early',
      accounts: [{ account_id: github.id, labels: ['*root'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };

    const list = await rig.call(mission, 'github__list_branches', REPO);
    expect(list.error?.data?.code).toBe('action-not-granted');
    for (const ref of ['main', 'feat/x']) {
      const read = await rig.call(mission, 'github__get_file_contents', {
        ...REPO,
        path: 'README.md',
        ref,
      });
      expect(read.error?.data?.code).toBe('label-not-in-mission');
    }
    expect(upstream.calls).toEqual([]);
  });
});
