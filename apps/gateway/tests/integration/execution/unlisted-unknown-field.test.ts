/**
 * A resource the account does not list yet is placed by its rules on what the call gives:
 * its type and its name (risk model §6). A rule reading a field only discovery gives (a
 * branch's protection) cannot be told true or false: an undecidable rule before the one that
 * would catch the resource leaves it in Unsorted (`label-not-in-mission`, as any resource the
 * mission does not reach, one "reach this resource" citing it, nothing written on the account)
 * until the account lists it; listed, its rules place it with no one acting. In
 * doubt, closed: never the rights of a label the resource may not belong to. Through the real
 * execution door, the real GitHub plugin, a mocked upstream (never GitHub).
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { createGithubAccount } from '../../support/accounts/github';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { sortAccount, type LabelSpec } from '../../support/store/labels';
import { citedBy } from '../../support/requests/rig';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const REPO = { owner: 'acme', repo: 'app' };
const WRITE = 'github__create_or_update_file';
const WRITE_ARGS = { ...REPO, branch: 'feat/new', path: 'notes.md', content: 'x', message: 'm' };
const BRANCHES = { 'github.read-code': 'auto', 'github.branch-write': 'auto' } as const;

describe('a branch the account does not list yet, under a rule on its protection', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  /** The account sorted by `labels` (in order); the mission picks `picked` and root. */
  async function mission(labels: Readonly<Record<string, LabelSpec>>, picked: string) {
    const upstream: MockFetch = mockFetch([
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
    sortAccount(rig.root.store, github.id, { labels });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Build features',
      accounts: [{ account_id: github.id, labels: [picked, '*root'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const key = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    /** Discovery lists feat/new with the protection GitHub gives it. */
    const list = (protection: 'protected' | 'unprotected') =>
      rig!.root.store.accounts.upsertDiscoveredResources(github.id, [
        {
          ref: 'acme/app:feat/new',
          displayName: 'feat/new',
          level: 'branch',
          parentRef: 'acme/app',
          fields: { protection },
        },
      ]);
    return { upstream, issued, key, list, accountId: github.id };
  }

  const writes = (upstream: MockFetch) => upstream.calls.filter((c) => c.method === 'PUT');

  it('a rule on protection before a rule by name: Unsorted until listed, then placed by itself', async () => {
    const { upstream, issued, key, list, accountId } = await mission(
      {
        prod: { when: ['protection protected'], rights: BRANCHES },
        dev: { when: ['name feat/*'], rights: BRANCHES },
      },
      'dev',
    );
    const before = await rig!.call(key, WRITE, WRITE_ARGS);
    expect(before.error?.data?.code).toBe('label-not-in-mission');
    expect(before.error?.data?.request ?? null).toBeNull();
    expect(writes(upstream)).toEqual([]);
    // P852, B: one "reach this resource", citing the branch the call gave.
    const requests = await rig!.root.store.requests.listForMission(issued.mission.id);
    expect(requests.map((r) => [r.sort, r.cited])).toEqual([
      ['reach-resource', { type: 'branch', ref: 'acme/app:feat/new' }],
    ]);
    // Nothing written: the account still does not list it.
    const listed = await rig!.root.store.accounts.listResources(accountId);
    expect(listed.map((r) => r.ref)).not.toContain('acme/app:feat/new');

    // Discovery lists it unprotected: dev catches it, no one acting.
    await list('unprotected');
    expect((await rig!.call(key, WRITE, WRITE_ARGS)).error).toBeUndefined();
    expect(writes(upstream)).toHaveLength(1);
  });

  it('listed protected, the same branch is in prod, which the mission does not pick', async () => {
    const { upstream, key, list, accountId } = await mission(
      {
        prod: { when: ['protection protected'], rights: BRANCHES },
        dev: { when: ['name feat/*'], rights: BRANCHES },
      },
      'dev',
    );
    await list('protected');
    const body = await rig!.call(key, WRITE, WRITE_ARGS);
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    // P852, B: the refusal names no label; the request it raised cites the branch, which the
    // account's rules put in prod.
    expect(body.error?.data).not.toHaveProperty('label');
    expect(String(body.error?.data?.hint)).not.toContain('prod');
    const cited = await citedBy(rig!.root.store, body);
    expect(cited).toEqual({ type: 'branch', ref: 'acme/app:feat/new' });
    const [found] = await rig!.root.accounts.sortingRequests.findOnAccounts(
      [accountId],
      cited!.ref,
    );
    expect(found?.facts.placed?.name).toBe('prod');
    expect(writes(upstream)).toEqual([]);
  });

  it('a negated condition (!protection protected) does not hold on an unknown protection', async () => {
    const { upstream, key, list } = await mission(
      { open: { when: ['!protection protected'], rights: BRANCHES } },
      'open',
    );
    const before = await rig!.call(key, WRITE, WRITE_ARGS);
    expect(before.error?.data?.code).toBe('label-not-in-mission');
    expect(writes(upstream)).toEqual([]);
    await list('unprotected');
    expect((await rig!.call(key, WRITE, WRITE_ARGS)).error).toBeUndefined();
  });
});

/**
 * A listed branch under a rule the gateway cannot read on it (risk model §6, §16): a field its
 * type does not have (written by hand before fields were checked at writing), or its parent
 * repository's name, which the placement does not read yet. That rule cannot decide, so the
 * rule after it does not either: Unsorted, refused as any resource outside the mission, and the
 * "reach this resource" it raises names the rule to change (P852, option B).
 */
describe('a listed branch under a rule that cannot decide', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  async function refusalUnder(first: string) {
    const upstream: MockFetch = mockFetch([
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
    sortAccount(rig.root.store, github.id, {
      labels: {
        prod: { when: [first], rights: BRANCHES },
        dev: { when: ['name feat/*'], rights: BRANCHES },
      },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Build features',
      accounts: [{ account_id: github.id, labels: ['dev', '*root'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const key = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const body = await rig.call(key, WRITE, { ...WRITE_ARGS, branch: 'feat/x' });
    expect(writes(upstream)).toEqual([]);
    // The "reach this resource" it raises (P852, B) cites the branch; opened, it finds it on
    // the account and shows the user the same rule.
    const [request] = await rig.root.store.requests.listForMission(issued.mission.id);
    expect(request).toMatchObject({
      sort: 'reach-resource',
      cited: { type: 'branch', ref: 'acme/app:feat/x' },
    });
    const [found] = await rig.root.accounts.sortingRequests.findOnAccounts(
      [github.id],
      request!.cited!.ref,
    );
    return { body, undecided: found?.facts.undecided };
  }

  const writes = (upstream: MockFetch) => upstream.calls.filter((c) => c.method === 'PUT');

  it('a hand-written rule on a field branches do not have: Unsorted, the request names the rule', async () => {
    const { body, undecided } = await refusalUnder('visibility public');
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    // The refusal tells nothing of where the branch is: the request names the rule.
    expect(body.error?.data?.hint).not.toContain('Rule 1');
    expect(body.error?.data?.hint).not.toContain('prod');
    expect(undecided).toEqual({ position: 1, label: 'prod', field: 'visibility' });
  });

  it("a rule on the parent repository's name: Unsorted until the placement reads it (§16)", async () => {
    const { body, undecided } = await refusalUnder('repository acme/app');
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    expect(body.error?.data?.hint).not.toContain('Rule 1');
    expect(body.error?.data?.hint).not.toContain('prod');
    expect(undecided).toEqual({ position: 1, label: 'prod', field: 'repository' });
  });
});
