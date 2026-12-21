/**
 * A pull request opened from `feat/x` into `main` names both branches (risk model §7.4, §4.7;
 * intent decide-once-what-an-agent-may-risk-on-my-account, "Sort what my account holds into
 * labels", #13): it needs the rights of root (`github.pr-write`, the pull request itself) and of
 * the labels of its head and of its base (`github.create-pr`). The plugin declares that `propose-to[<base>]` names
 * a branch (`paths.levels` `alsoNamedBy`), so the slice `branch[feat/x].propose-to[main]` is
 * placed in both labels. A mission missing one is refused with a sentence naming the label it
 * lacks, and nothing reaches GitHub. Through the real execution door, the real GitHub plugin,
 * a mocked upstream (never GitHub). Edges:
 *
 *   1. all three held: passes, one request reaches GitHub;
 *   2. main's label missing: refused naming "prod", with the reference to ask for it; held
 *      without the right to propose: refused on its rights;
 *   3. feat/x's label missing: refused naming "dev", with the reference to ask for it;
 *   4. root missing: refused naming the root label;
 *   5. a head made since the last discovery is placed by the rules at call time: in a held
 *      label it passes, in Unsorted it is refused `resource-unsorted` naming the branch;
 *   6. a fork head (`owner:branch`) names no branch of the repository: refused before any
 *      label is read; a head equal to its base names one branch, decided on its label;
 *   7. two labels missing: refused on the first branch the call names (the head), one ask;
 *   8. each level decides what happens at its level (root `pr-write`, the branches
 *      `create-pr`, never both in each): root lacking its right refuses; the strictest gate
 *      of the levels asks; each label's quota counts the call for its own right only.
 */
import { NOT_REACHED } from '@vaubaan/gateway-core';
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { createGithubAccount } from '../../support/accounts/github';
import {
  executionInstance,
  type ExecutionInstance,
  type RpcBody,
} from '../../support/execution/testing';
import { rightsAtTrustLevels, sortAccount, type RightSpec } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const REPO = { owner: 'acme', repo: 'app' };
const OPEN = 'github__create_pull_request';

describe('opening a pull request from feat/x into main', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  /**
   * Every macro-action open at Autonomous, each label holding those of its level (root its
   * groups, `discuss` included; a branch label the branch groups), unless `prodReadsOnly`:
   * only reach can refuse.
   */
  async function missionPicking(
    picked: readonly string[],
    prodReadsOnly = false,
    adjust: {
      readonly root?: Readonly<Record<string, RightSpec | null>>;
      readonly prod?: Readonly<Record<string, RightSpec | null>>;
    } = {},
  ) {
    const upstream = mockFetch([
      { method: 'POST', url: /\/repos\/acme\/app\/pulls$/, body: { number: 2 } },
    ]);
    rig = await executionInstance({ plugins: [githubPlugin], deps: { serviceFetch: upstream } });
    const github = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: 'acme-org',
      token: PAT,
      repository: 'acme/app',
      branches: ['main', 'feat/x', 'docs/a'],
    });
    const catalog = rig.root.registry.get('github')!.plugin.catalog;
    const root = adjusted(
      rightsAtTrustLevels(catalog, {
        'read-repository': 'autonomous',
        search: 'autonomous',
        discuss: 'autonomous',
      }),
      adjust.root,
    );
    const rights = rightsAtTrustLevels(catalog, {
      read: 'autonomous',
      propose: 'autonomous',
      ship: 'autonomous',
      'run-ci': 'autonomous',
      administer: 'autonomous',
    });
    const reads = rightsAtTrustLevels(catalog, { read: 'autonomous' });
    sortAccount(rig.root.store, github.id, {
      labels: {
        prod: {
          when: ['name main'],
          rights: adjusted(prodReadsOnly ? reads : rights, adjust.prod),
        },
        dev: { when: ['name feat/*'], rights },
        docs: { when: ['name docs/*'], rights },
      },
      account: root,
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Ship feat/x',
      accounts: [{ account_id: github.id, labels: [...picked] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const open = (head: string, base = 'main'): Promise<RpcBody> =>
      rig!.call(mission, OPEN, { ...REPO, head, base, title: 'Ship it' });
    return { upstream, open };
  }

  /** `rights` with some changed (`null`: removed). */
  function adjusted(
    rights: Record<string, RightSpec>,
    changes: Readonly<Record<string, RightSpec | null>> = {},
  ): Record<string, RightSpec> {
    const out = { ...rights };
    for (const [risk, right] of Object.entries(changes)) {
      if (right === null) delete out[risk];
      else out[risk] = right;
    }
    return out;
  }

  /**
   * The refusal names neither the ref nor `label` (P852, option B); the request it raised adds
   * `label`, for the resource on `branch`.
   */
  async function expectLacking(body: RpcBody, label: string, branch: string): Promise<void> {
    const data = body.error?.data;
    expect(data?.code).toBe('label-not-in-mission');
    expect(data).not.toHaveProperty('cited_ref');
    expect(data).not.toHaveProperty('label');
    expect(String(data?.hint).startsWith(NOT_REACHED)).toBe(true);
    expect(String(data?.hint)).not.toContain(`label "${label}"`);
    expect(data?.request_id).toEqual(expect.any(String));
    const { store } = rig!.root;
    const request = await store.requests.getById(String(data?.request_id));
    expect(request?.sort).toBe('add-label');
    const accountId = request?.accountId;
    if (accountId == null) throw new Error('the request names no account');
    const sorting = store.accountSorting.sortingOf(accountId);
    expect(sorting.labels.find((l) => l.id === request!.labelId)?.name).toBe(label);
    const resources = await store.accounts.listResources(accountId);
    expect(resources.find((r) => r.id === request!.resourceId)?.ref).toBe(`acme/app:${branch}`);
  }

  it("edge 1: with root, main's label and feat/x's label, it passes and reaches GitHub once", async () => {
    const { upstream, open } = await missionPicking(['dev', 'prod', '*root']);
    const body = await open('feat/x');
    expect(body.error).toBeUndefined();
    expect(upstream.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST https://api.github.com/repos/acme/app/pulls',
    ]);
  });

  it('edge 2: without main\'s label it is refused naming "prod", and nothing reaches GitHub', async () => {
    const { upstream, open } = await missionPicking(['dev', '*root']);
    await expectLacking(await open('feat/x'), 'prod', 'main');
    expect(upstream.calls).toEqual([]);
  });

  it("edge 2: main's label held without the right to propose: refused on its rights, nothing sent", async () => {
    const { upstream, open } = await missionPicking(['dev', 'prod', '*root'], true);
    const body = await open('feat/x');
    expect(body.error?.data?.code).toBe('action-not-granted');
    expect(body.error?.data?.missing_risks).toEqual(['github.create-pr']);
    expect(upstream.calls).toEqual([]);
  });

  it('edge 3: without feat/x\'s label it is refused naming "dev", and nothing reaches GitHub', async () => {
    const { upstream, open } = await missionPicking(['prod', '*root']);
    await expectLacking(await open('feat/x'), 'dev', 'feat/x');
    expect(upstream.calls).toEqual([]);
  });

  it('edge 4: without root it is refused naming the root label, and nothing reaches GitHub', async () => {
    const { upstream, open } = await missionPicking(['dev', 'prod']);
    const body = await open('feat/x');
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    expect(String(body.error?.data?.hint)).toContain(
      'which only the root label of the account allows',
    );
    expect(upstream.calls).toEqual([]);
  });

  it('edge 5: a head made since the last discovery is placed by the rules: in "dev" it passes', async () => {
    const { upstream, open } = await missionPicking(['dev', 'prod', '*root']);
    const body = await open('feat/new');
    expect(body.error).toBeUndefined();
    expect(upstream.calls).toHaveLength(1);
  });

  it('edge 5: a head made since the last discovery that no rule places (Unsorted) is refused naming it', async () => {
    const { upstream, open } = await missionPicking(['dev', 'prod', '*root']);
    const body = await open('wip/y');
    expect(body.error?.data?.code).toBe('resource-unsorted');
    expect(body.error?.data?.cited_ref).toBe('acme/app:wip/y');
    // SDK 6: the first call that meets it lists it (its type and parent known from the part),
    // and raises the request to sort it.
    expect(body.error?.data?.request_id).toEqual(expect.any(String));
    expect(upstream.calls).toEqual([]);
  });

  it('edge 6: a fork head (owner:branch) names no branch of the repository: refused, nothing sent', async () => {
    const { upstream, open } = await missionPicking(['dev', 'prod', 'docs', '*root']);
    const body = await open('octo:feat/x');
    expect(body.error?.message).toContain('Vaubaan rejected the call');
    expect(String(body.error?.message)).toContain('by no single name');
    expect(upstream.calls).toEqual([]);
  });

  it('edge 6: a head equal to its base names one branch, decided on its label', async () => {
    const refused = await missionPicking(['dev', '*root']);
    await expectLacking(await refused.open('main', 'main'), 'prod', 'main');
    expect(refused.upstream.calls).toEqual([]);
    await rig?.close();
    const held = await missionPicking(['prod', '*root']);
    expect((await held.open('main', 'main')).error).toBeUndefined();
    expect(held.upstream.calls).toHaveLength(1);
  });

  it('edge 7: with both branch labels missing, it is refused on the head first, one label to ask for', async () => {
    const { upstream, open } = await missionPicking(['docs', '*root']);
    await expectLacking(await open('feat/x'), 'dev', 'feat/x');
    expect(upstream.calls).toEqual([]);
  });

  it('edge 8: root without its own right (pr-write) refuses, though both branches propose', async () => {
    const { upstream, open } = await missionPicking(['dev', 'prod', '*root'], false, {
      root: { 'github.pr-write': null },
    });
    const body = await open('feat/x');
    expect(body.error?.data?.code).toBe('action-not-granted');
    expect(body.error?.data?.missing_risks).toEqual(['github.pr-write']);
    expect(upstream.calls).toEqual([]);
  });

  it('edge 8: the strictest gate of the levels applies: root asks first, the branches run freely', async () => {
    const { upstream, open } = await missionPicking(['dev', 'prod', '*root'], false, {
      root: { 'github.pr-write': 'approval' },
    });
    const body = await open('feat/x');
    expect(body.error?.data?.code).toBe('approval-required');
    expect(upstream.calls).toEqual([]);
  });

  it("edge 8: each label's quota counts the call for its own right: main's runs out, dev's does not", async () => {
    const { upstream, open } = await missionPicking(['dev', 'prod', 'docs', '*root'], false, {
      prod: { 'github.create-pr': { gate: 'auto', quota: 1 } },
    });
    expect((await open('feat/x')).error).toBeUndefined();
    const again = await open('feat/x');
    expect(again.error?.data?.code).toBe('limit-reached');
    // dev and root were charged once each, far from their quotas: a pull request into docs/a passes.
    expect((await open('feat/x', 'docs/a')).error).toBeUndefined();
    expect(upstream.calls).toHaveLength(2);
  });
});
