/**
 * A creating call's answer that names a resource the account already lists, without its type,
 * keeps the type the row has (handbook accounts, "A rule field is read where the plugin says"):
 * the type places the resource in its labels, so erasing it would take the mission's reach
 * away until the next discovery. A discovery still takes it away. Through the real execution
 * door and the real GitHub plugin (two resource types), its reading of the answer replaced to
 * give no type; a mocked upstream, never GitHub.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { createGithubAccount } from '../../support/accounts/github';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const BRANCH = 'acme/app:feat/x';

/** The GitHub plugin, its created resources read without their type. */
const answersNoType: typeof githubPlugin = {
  ...githubPlugin,
  createdResources: (tool, args, result) =>
    (githubPlugin.createdResources?.(tool, args, result) ?? []).map(
      ({ type: _type, ...resource }) => resource,
    ),
};

describe('a creating answer naming a listed resource without its type', () => {
  let rig: ExecutionInstance;
  afterEach(async () => {
    await rig.close();
  });

  it('keeps the type the row has', async () => {
    const upstream = mockFetch([
      { method: 'GET', url: /\/repos\/acme\/app$/, body: { default_branch: 'main' } },
      { method: 'GET', url: /\/git\/ref\/heads(\/|%2F)/, body: { object: { sha: 'abc123' } } },
      {
        method: 'POST',
        url: /\/git\/refs$/,
        respond: (call) => ({ ref: (JSON.parse(call.body ?? '{}') as { ref?: string }).ref }),
      },
    ]);
    rig = await executionInstance({ plugins: [answersNoType], deps: { serviceFetch: upstream } });
    const account = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: 'acme-org',
      token: PAT,
      repository: 'acme/app',
      branches: ['main', 'feat/x'],
    });
    const { accounts } = rig.root.store;
    // As a discovery lists it: its type and its parent.
    await accounts.upsertDiscoveredResources(account.id, [
      { ref: BRANCH, displayName: 'feat/x', level: 'branch', parentRef: 'acme/app' },
    ]);
    const rowOf = async () =>
      (await accounts.listResources(account.id)).find((r) => r.ref === BRANCH);
    expect(await rowOf()).toMatchObject({ level: 'branch', parentRef: 'acme/app' });

    const branches = { 'github.read-code': 'auto', 'github.branch-write': 'auto' } as const;
    sortAccount(rig.root.store, account.id, {
      labels: {
        dev: { when: ['name feat/*'], rights: branches },
        // The branch it is copied from, read (risk model §2.1); nothing else on it.
        base: { when: ['name main'], rights: { 'github.read-code': 'auto' } },
      },
      account: { 'github.branch-create': 'auto' },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Build features',
      accounts: [{ account_id: account.id, labels: ['dev', 'base', '*root'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const key = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };

    const body = await rig.call(key, 'github__create_branch', {
      owner: 'acme',
      repo: 'app',
      branch: 'feat/x',
    });
    expect(body.error).toBeUndefined();
    expect(upstream.calls.some((c) => c.method === 'POST')).toBe(true);
    expect(await rowOf()).toMatchObject({ level: 'branch', parentRef: 'acme/app' });
  });
});
