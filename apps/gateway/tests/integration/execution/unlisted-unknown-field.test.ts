/**
 * A resource the account does not list yet is placed by its rules on what the call gives:
 * its type and its name (risk model §6). A rule reading a field only discovery gives (a
 * branch's protection) cannot be told true or false: an undecidable rule before the one that
 * would catch the resource leaves it in Unsorted (`resource-unsorted`, no request, nothing
 * written) until the account lists it; listed, its rules place it with no one acting. In
 * doubt, closed: never the rights of a label the resource may not belong to. Through the real
 * execution door, the real GitHub plugin, a mocked upstream (never GitHub).
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { createGithubAccount } from '../../support/accounts/github';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { sortAccount, type LabelSpec } from '../../support/store/labels';
import { askedLabelName } from '../../support/requests/rig';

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
    expect(before.error?.data?.code).toBe('resource-unsorted');
    expect(before.error?.data?.request ?? null).toBeNull();
    expect(writes(upstream)).toEqual([]);
    expect(await rig!.root.store.requests.listForMission(issued.mission.id)).toEqual([]);
    // Nothing written: the account still does not list it.
    const listed = await rig!.root.store.accounts.listResources(accountId);
    expect(listed.map((r) => r.ref)).not.toContain('acme/app:feat/new');

    // Discovery lists it unprotected: dev catches it, no one acting.
    await list('unprotected');
    expect((await rig!.call(key, WRITE, WRITE_ARGS)).error).toBeUndefined();
    expect(writes(upstream)).toHaveLength(1);
  });

  it('listed protected, the same branch is in prod, which the mission does not pick', async () => {
    const { upstream, key, list } = await mission(
      {
        prod: { when: ['protection protected'], rights: BRANCHES },
        dev: { when: ['name feat/*'], rights: BRANCHES },
      },
      'dev',
    );
    await list('protected');
    const body = await rig!.call(key, WRITE, WRITE_ARGS);
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    // P852: the refusal names no label; the request it raised asks for prod.
    expect(body.error?.data).not.toHaveProperty('label');
    expect(await askedLabelName(rig!.root.store, body)).toBe('prod');
    expect(writes(upstream)).toEqual([]);
  });

  it('a negated condition (!protection protected) does not hold on an unknown protection', async () => {
    const { upstream, key, list } = await mission(
      { open: { when: ['!protection protected'], rights: BRANCHES } },
      'open',
    );
    const before = await rig!.call(key, WRITE, WRITE_ARGS);
    expect(before.error?.data?.code).toBe('resource-unsorted');
    expect(writes(upstream)).toEqual([]);
    await list('unprotected');
    expect((await rig!.call(key, WRITE, WRITE_ARGS)).error).toBeUndefined();
  });
});

/**
 * A listed branch under a rule the gateway cannot read on it (risk model §6, §16): a field its
 * type does not have (written by hand before fields were checked at writing), or its parent
 * repository's name, which the placement does not read yet. That rule cannot decide, so the
 * rule after it does not either: Unsorted, and the refusal names the rule to change.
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
    // The "sort this resource" it raises shows the user the same rule.
    const [request] = await rig.root.store.requests.listForMission(issued.mission.id);
    expect(request?.sort).toBe('sort-resource');
    const facts = await rig.root.accounts.sortingRequests.sortFacts(
      github.id,
      request!.resourceId!,
    );
    return { body, undecided: facts?.undecided };
  }

  const writes = (upstream: MockFetch) => upstream.calls.filter((c) => c.method === 'PUT');

  it('a hand-written rule on a field branches do not have: Unsorted, the rule named', async () => {
    const { body, undecided } = await refusalUnder('visibility public');
    expect(body.error?.data?.code).toBe('resource-unsorted');
    expect(body.error?.data?.hint).toContain('Rule 1, into "prod", tests "visibility"');
    expect(undecided).toEqual({ position: 1, label: 'prod', field: 'visibility' });
  });

  it("a rule on the parent repository's name: Unsorted until the placement reads it (§16)", async () => {
    const { body, undecided } = await refusalUnder('repository acme/app');
    expect(body.error?.data?.code).toBe('resource-unsorted');
    expect(body.error?.data?.hint).toContain('Rule 1, into "prod", tests "repository"');
    expect(undecided).toEqual({ position: 1, label: 'prod', field: 'repository' });
  });
});
