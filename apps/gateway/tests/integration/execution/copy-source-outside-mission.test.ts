/**
 * The source of a copy is read (risk model §2.1, Lot 7, 2026-12-23; intent "Copy into a new
 * resource only what the mission reads"). A GitHub `create_branch` copies a branch (`from_branch`,
 * or the default branch discovery marks), `merge_pull_request` its `head` into `base`,
 * `create_release` the branch of `target_commitish` (or the default one). The mission must read
 * that branch, not only hold the creation, the write or the release.
 *
 * Through the real execution door and the real GitHub plugin. The mission holds the creation on
 * the repository and reads `feature/x`; `main`, the default branch, is outside it.
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { branchRef, createGithubAccount } from '../../support/accounts/github';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { heldBy } from '../../support/store/labels';

const REPOSITORY = 'acme/app';
const API = `https://api.github.com/repos/${REPOSITORY}`;
const PAT = 'github_pat_0123456789abcdefghijklmnopqrstuvwxyz';
const SHA = 'b'.repeat(40);

interface Rig extends ExecutionInstance {
  readonly upstream: MockFetch;
  readonly mission: IssuedMission;
}

async function openRig(): Promise<Rig> {
  const upstream = mockFetch([
    {
      method: 'GET',
      url: (url) => url.startsWith(`${API}/git/ref/heads`),
      body: { ref: 'refs/heads/feature/x', object: { sha: SHA } },
    },
    { method: 'GET', url: `${API}/git/ref/tags%2Ffeature%2Fx`, status: 404, body: {} },
    {
      method: 'POST',
      url: `${API}/releases`,
      status: 201,
      body: { id: 1, tag_name: 'v1' },
    },
    {
      method: 'POST',
      url: `${API}/git/refs`,
      status: 201,
      body: { ref: 'refs/heads/feature/y', object: { sha: SHA } },
    },
  ]);
  const instance = await executionInstance({
    plugins: [githubPlugin],
    deps: { serviceFetch: upstream },
  });
  const account = await createGithubAccount(instance.root.store, {
    firstUserId: instance.ada.id,
    displayName: 'acme-org',
    token: PAT,
    repository: REPOSITORY,
    branches: ['main', 'feature/x'],
  });
  const issued = await instance.root.missions.service.issue(instance.ada, {
    name: 'Branches off feature/x',
    accounts: [
      heldBy(instance.root.store, account.id, [branchRef(REPOSITORY, 'feature/x')], {
        'github.branch-create': 'auto',
        'github.read-code': 'auto',
        'github.branch-write': 'auto',
        'github.create-release': 'auto',
      }),
    ],
  });
  if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
  return {
    ...instance,
    upstream,
    mission: { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix },
  };
}

const codeOf = (body: RpcBody): unknown => body.error?.data?.code;

describe('a branch is copied only from a branch the mission reads', () => {
  let rig: Rig | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('refuses a copy of a branch outside the mission, named or the default one, and creates nothing', async () => {
    rig = await openRig();
    const call = { owner: 'acme', repo: 'app', branch: 'feature/y' };
    const named = await rig.call(rig.mission, 'github__create_branch', {
      ...call,
      from_branch: 'main',
    });
    const byDefault = await rig.call(rig.mission, 'github__create_branch', call);
    for (const body of [named, byDefault]) {
      expect(codeOf(body), JSON.stringify(body)).toBe('label-not-in-mission');
    }
    expect(rig.upstream.calls).toEqual([]);
  });

  it('copies a branch the mission reads, from the base its parts read', async () => {
    rig = await openRig();
    const body = await rig.call(rig.mission, 'github__create_branch', {
      owner: 'acme',
      repo: 'app',
      branch: 'feature/y',
      from_branch: 'feature/x',
      // The new branch lands in Unsorted (no rule places it): confirmed, as the warning asks.
      vaubaan_confirm_create: true,
    });
    expect(body.error, JSON.stringify(body)).toBeUndefined();
    expect(rig.upstream.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${API}/git/ref/heads%2Ffeature%2Fx`,
      `POST ${API}/git/refs`,
    ]);
  });

  it('refuses a merge whose head is a branch outside the mission, though the mission writes its base', async () => {
    rig = await openRig();
    const body = await rig.call(rig.mission, 'github__merge_pull_request', {
      owner: 'acme',
      repo: 'app',
      pull_number: 7,
      head: 'main',
      base: 'feature/x',
    });
    expect(codeOf(body), JSON.stringify(body)).toBe('label-not-in-mission');
    expect(rig.upstream.calls).toEqual([]);
  });

  it('refuses a release cut from a branch outside the mission, named or the default one', async () => {
    rig = await openRig();
    const call = { owner: 'acme', repo: 'app', tag_name: 'v1' };
    const named = await rig.call(rig.mission, 'github__create_release', {
      ...call,
      target_commitish: 'main',
    });
    const byDefault = await rig.call(rig.mission, 'github__create_release', call);
    for (const body of [named, byDefault]) {
      expect(codeOf(body), JSON.stringify(body)).toBe('label-not-in-mission');
    }
    expect(rig.upstream.calls).toEqual([]);
  });

  it('cuts a release from a branch the mission reads', async () => {
    rig = await openRig();
    const body = await rig.call(rig.mission, 'github__create_release', {
      owner: 'acme',
      repo: 'app',
      tag_name: 'v1',
      target_commitish: 'feature/x',
    });
    expect(body.error, JSON.stringify(body)).toBeUndefined();
    expect(rig.upstream.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${API}/git/ref/tags%2Ffeature%2Fx`,
      `POST ${API}/releases`,
    ]);
  });
});
