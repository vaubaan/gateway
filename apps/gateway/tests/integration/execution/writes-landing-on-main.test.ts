/**
 * A write that lands on a branch is decided on that branch's label (risk model §7.4): a mission
 * picking the label of `feat/x` and "account", but not the label of `main`, cannot merge into
 * `main` (the declared base or, left out, the default branch) nor commit to it, whatever rights
 * its own labels carry; nothing reaches GitHub. Moving a pull request's base names no head, so
 * the plugin refuses it before any label is read. Opening a pull request from `feat/x` into
 * `main` writes nothing on `main`, yet names it: it needs `main`'s label too (risk model §7.4;
 * its edges in `pull-request-both-branches.test.ts`). Through the real execution door,
 * the real GitHub plugin, a mocked upstream (never GitHub).
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { createGithubAccount } from '../../support/accounts/github';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { rightsAtTrustLevels, rightsOfType, sortAccount } from '../../support/store/labels';
import { citedBy } from '../../support/requests/rig';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const REPO = { owner: 'acme', repo: 'app' };

describe('a mission picking the label of feat/x, not the label of main', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  /** Every macro-action open at Autonomous on every label: only reach can refuse. */
  async function onFeatureOnly(picked: readonly string[]) {
    const upstream = mockFetch([
      {
        method: 'GET',
        url: /\/repos\/acme\/app\/pulls\/1$/,
        body: {
          number: 1,
          base: { ref: 'main' },
          head: { ref: 'feat/x', repo: { full_name: 'acme/app' } },
          state: 'open',
        },
      },
      { method: 'PUT', url: /\/pulls\/1\/merge/, body: { merged: true, sha: 'abc' } },
      { method: 'PATCH', url: /\/pulls\/1$/, body: { number: 1 } },
      { method: 'POST', url: /\/repos\/acme\/app\/pulls$/, body: { number: 2 } },
      { method: 'PUT', url: /\/contents\//, body: { commit: { sha: 'def' } } },
    ]);
    rig = await executionInstance({ plugins: [githubPlugin], deps: { serviceFetch: upstream } });
    const github = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: 'acme-org',
      token: PAT,
      repository: 'acme/app',
      branches: ['main', 'feat/x'],
    });
    const catalog = catalogOfPlugin(rig.root.registry.get('github')!.plugin);
    const rights = rightsAtTrustLevels(catalog, {
      'github.read-code': 'autonomous',
      'github.search-global': 'autonomous',
      'github.branch-write': 'autonomous',
      'github.git-push': 'autonomous',
      'github.bulk-file-write': 'autonomous',
      'github.create-pr': 'autonomous',
      'github.branch-delete': 'autonomous',
      'github.force-push': 'autonomous',
      'github.workflow-start': 'autonomous',
      'github.workflow-rerun': 'autonomous',
      'github.workflow-cancel': 'autonomous',
      'github.artifact-delete': 'autonomous',
      'github.deployment-review': 'autonomous',
      'github.branch-protection-write': 'autonomous',
      'github.workflow-write-via-file': 'autonomous',
    });
    // Each label the rights of its type (risk model §4.7).
    const branch = rightsOfType(rights, githubPlugin, 'branch');
    sortAccount(rig.root.store, github.id, {
      labels: {
        // main's write is the protected write, which every template asks; here it runs freely,
        // so that a refusal below is the reach alone.
        prod: {
          when: ['name main'],
          rights: { ...branch, 'github.protected-branch-write': branch['github.branch-write']! },
        },
        dev: { when: ['name feat/*'], rights: branch },
      },
      account: rightsOfType(rights, githubPlugin, 'root'),
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Build feat/x',
      accounts: [{ account_id: github.id, labels: [...picked] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return {
      upstream,
      mission: { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix },
    };
  }

  const WRITES_ON_MAIN: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
    [
      'merges a pull request into main',
      'github__merge_pull_request',
      { pull_number: 1, head: 'feat/x', base: 'main' },
    ],
    [
      'merges with the base left out (the default branch)',
      'github__merge_pull_request',
      { pull_number: 1, head: 'feat/x' },
    ],
    [
      'commits a file to main',
      'github__create_or_update_file',
      { branch: 'main', path: 'README.md', content: 'x', message: 'm' },
    ],
  ];

  it.each(WRITES_ON_MAIN)(
    'is refused when it %s, and nothing reaches GitHub',
    async (_what, tool, args) => {
      const { upstream, mission } = await onFeatureOnly(['dev', '*root']);
      const body = await rig!.call(mission, tool, { ...REPO, ...args });
      expect(body.error?.data?.code).toMatch(/^(label-not-in-mission|action-not-granted)$/);
      expect(upstream.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    },
  );

  it("refuses moving a pull request's base to main: a proposal to main, whose label the mission does not hold", async () => {
    const { upstream, mission } = await onFeatureOnly(['dev', '*root']);
    const body = await rig!.call(mission, 'github__update_pull_request', {
      ...REPO,
      pull_number: 1,
      base: 'main',
    });
    // SDK 6: the new base is a part on main (`github.create-pr`), as when it was opened.
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    // P852: the ref stays off the refusal; the request it raised names the resource.
    expect(body.error?.data).not.toHaveProperty('cited_ref');
    expect(body.error?.data?.request_id).toEqual(expect.any(String));
    expect(upstream.calls).toEqual([]);
  });

  it("refuses opening a pull request from feat/x into main: it names main's label too", async () => {
    const { upstream, mission } = await onFeatureOnly(['dev', '*root']);
    const body = await rig!.call(mission, 'github__create_pull_request', {
      ...REPO,
      head: 'feat/x',
      base: 'main',
      title: 'Ship it',
    });
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    // P852, B: the refusal names no label; the request it raised cites main, which the
    // account's rules put in prod.
    expect(body.error?.data).not.toHaveProperty('label');
    expect(String(body.error?.data?.hint)).not.toContain('prod');
    const cited = await citedBy(rig!.root.store, body);
    expect(cited).toEqual({ type: 'branch', ref: 'acme/app:main' });
    const [found] = await rig!.root.accounts.sortingRequests.findOnAccounts(
      mission.mission.accounts.map((a) => a.accountId),
      cited!.ref,
    );
    expect(found?.facts.placed?.name).toBe('prod');
    expect(upstream.calls).toEqual([]);
  });

  it('the same mission with main picked too merges (the refusals above are reach, not rights)', async () => {
    const { upstream, mission } = await onFeatureOnly(['dev', 'prod', '*root']);
    const body = await rig!.call(mission, 'github__merge_pull_request', {
      ...REPO,
      pull_number: 1,
      head: 'feat/x',
      base: 'main',
    });
    expect(body.error).toBeUndefined();
    expect(upstream.calls.some((c) => c.method === 'PUT' && /\/merge/.test(c.url))).toBe(true);
  });
});
