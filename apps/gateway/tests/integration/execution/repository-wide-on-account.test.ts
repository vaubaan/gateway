/**
 * A call that covers the whole repository is a root call (risk model §7.4, ADR
 * a-plugin-declares-its-resource-tree-from-root): decided on the rights of the account's
 * built-in label root alone. Through the real execution door, the real GitHub plugin, a mocked
 * upstream (never GitHub): a mission picking only root lists the branches (`branch-list`, under
 * "Read the repository"), and the call is charged to root. The repository is the GitHub
 * account's own top, never a resource a label must reach.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { createGithubAccount } from '../../support/accounts/github';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { rightsAtTrustLevels, rightsOfType, sortAccount } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const BRANCHES = 'https://api.github.com/repos/acme/app/branches';

describe('a repository-wide call on a mission that picks only root', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  async function onAccountOnly(withBranchLabel: boolean, withAccount = true) {
    const upstream = mockFetch([
      // The branches GitHub protects (`?protected=true`, rulesets included): none.
      { method: 'GET', url: /\/repos\/acme\/app\/branches\?protected=true&/, body: [] },
      { method: 'GET', url: /\/repos\/acme\/app\/branches/, body: [{ name: 'main' }] },
    ]);
    rig = await executionInstance({ plugins: [githubPlugin], deps: { serviceFetch: upstream } });
    const github = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: 'acme-org',
      token: PAT,
      repository: 'acme/app',
      branches: ['main', 'feature/x'],
    });
    const rights = rightsAtTrustLevels(catalogOfPlugin(rig.root.registry.get('github')!.plugin), {
      'github.read-code': 'autonomous',
      'github.read-meta': 'autonomous',
      'github.read-repository': 'autonomous',
    });
    const ids = sortAccount(rig.root.store, github.id, {
      // Each label the rights of its type (risk model §4.7): `branch-list` is root's.
      labels: {
        branches: { when: ['name *'], rights: rightsOfType(rights, githubPlugin, 'branch') },
      },
      account: rightsOfType(rights, githubPlugin, 'root'),
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'List the branches',
      accounts: [
        {
          account_id: github.id,
          labels: [...(withBranchLabel ? ['branches'] : []), ...(withAccount ? ['*root'] : [])],
        },
      ],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const accountLabelId = rig.root.store.accountSorting
      .sortingOf(github.id)
      .labels.find((l) => l.builtin === 'root')!.id;
    return { upstream, mission, accountLabelId, branchesLabelId: ids['branches']! };
  }

  it('is allowed and charged to root, the label it is decided on', async () => {
    const { upstream, mission, accountLabelId } = await onAccountOnly(false);
    const body = await rig!.call(mission, 'github__list_branches', { owner: 'acme', repo: 'app' });
    expect(body.error).toBeUndefined();
    expect(upstream.calls.map((c) => c.url)).toEqual([expect.stringContaining(BRANCHES)]);
    const [entry] = (await rig!.root.store.audit.list({ missionId: mission.mission.id })).filter(
      (e) => e.kind === 'call',
    );
    expect(entry).toMatchObject({ decision: 'allowed', holding_ids: [accountLabelId] });
  });

  it('with a branch label picked too, it is still charged to root alone', async () => {
    const { mission, accountLabelId } = await onAccountOnly(true);
    const body = await rig!.call(mission, 'github__list_branches', { owner: 'acme', repo: 'app' });
    expect(body.error).toBeUndefined();
    const [entry] = (await rig!.root.store.audit.list({ missionId: mission.mission.id })).filter(
      (e) => e.kind === 'call',
    );
    expect(entry).toMatchObject({ decision: 'allowed', holding_ids: [accountLabelId] });
  });

  it('is refused on a mission that picks a branch label but not root', async () => {
    const { upstream, mission } = await onAccountOnly(true, false);
    const body = await rig!.call(mission, 'github__list_branches', { owner: 'acme', repo: 'app' });
    // The engine's "root not picked": refused, the hint saying only root allows it.
    expect(body.error?.data).toMatchObject({ code: 'label-not-in-mission' });
    expect(JSON.stringify(body.error?.data)).toContain(
      'which only the root label of the account allows',
    );
    expect(upstream.calls).toEqual([]);
  });
});
