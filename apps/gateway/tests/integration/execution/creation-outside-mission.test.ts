/**
 * A resource is created where the account's rules place it (risk model §4.7; spec §4.1
 * "Call"): before a creating call is sent, the name it creates goes through the rules of the
 * new resource's type. In a label the mission holds, the call goes ahead; in a label it does
 * not hold, or in Unsorted, it is answered `creation-outside-mission` (the name, the label or
 * Unsorted), counts nothing and raises no request. The same call sent again with
 * `vaubaan_confirm_create: true` creates it. The flag grants nothing: a creation whose action
 * the parent's label lacks, whose limit is spent or that asks first is refused, confirmed or
 * not, and no plugin sees it. Through the real execution door, the real GitHub plugin, a
 * mocked upstream (never GitHub).
 */
import { githubPlugin } from '@vaubaan/plugin-github';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { resourcesByLabel } from '../../../src/server/accounts/label-placement';
import { labelledRootTypeOf } from '../../../src/server/accounts/level-scope';
import { createGithubAccount } from '../../support/accounts/github';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { sortAccount, type RightSpec } from '../../support/store/labels';

const PAT = 'github_pat_11AAAAAAA0TEST_0123456789abcdefghijklmnopqrstuvwxyz';
const REPO = { owner: 'acme', repo: 'app' };
const CREATE = 'github__create_branch';
const CONFIRM = { vaubaan_confirm_create: true };
/**
 * Each branch is copied from `feat/x`, a branch of `dev` the mission reads: the source of a copy
 * is read (risk model §2.1), and these tests are about where the new branch lands.
 */
const FROM_DEV = { ...REPO, from_branch: 'feat/x' };

describe('a creating call whose name lands outside the mission', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  /**
   * An account sorted into `prod` (main, hotfix*; with `protection`, any protected branch too)
   * and `dev` (feat/*), the rest Unsorted; a mission picking `dev` and root, root creating
   * branches with `create`.
   */
  async function mission(
    create: RightSpec | null = 'auto',
    protection = false,
    /** What GitHub lists to the discovery after a call; none: it answers nothing usable. */
    listed: readonly string[] = [],
  ) {
    const upstream: MockFetch = mockFetch([
      ...(listed.length === 0
        ? []
        : [
            // The branches GitHub protects (`?protected=true`, rulesets included): none.
            { method: 'GET', url: /\/repos\/acme\/app\/branches\?protected=true&/, body: [] },
            {
              method: 'GET',
              url: /\/repos\/acme\/app\/branches/,
              body: listed.map((name) => ({ name, protected: false })),
            },
          ]),
      { method: 'GET', url: /\/repos\/acme\/app$/, body: { default_branch: 'main' } },
      { method: 'GET', url: /\/git\/ref\/heads(\/|%2F)/, body: { object: { sha: 'abc123' } } },
      // GitHub answers the ref it made, never its protection.
      {
        method: 'POST',
        url: /\/git\/refs$/,
        respond: (call) => ({ ref: (JSON.parse(call.body ?? '{}') as { ref?: string }).ref }),
      },
    ]);
    rig = await executionInstance({ plugins: [githubPlugin], deps: { serviceFetch: upstream } });
    const github = await createGithubAccount(rig.root.store, {
      firstUserId: rig.ada.id,
      displayName: 'acme-org',
      token: PAT,
      repository: 'acme/app',
      branches: ['main', 'feat/x'],
    });
    const branches = { 'github.read-code': 'auto', 'github.branch-write': 'auto' } as const;
    sortAccount(rig.root.store, github.id, {
      labels: {
        prod: {
          when: ['name main', 'name hotfix*', ...(protection ? ['protection protected'] : [])],
          rights: branches,
        },
        dev: { when: ['name feat/*'], rights: branches },
      },
      account: create === null ? {} : { 'github.branch-create': create },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Build features',
      accounts: [{ account_id: github.id, labels: ['dev', '*root'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return {
      upstream,
      issued,
      accountId: github.id,
      key: { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix },
    };
  }

  const WRITE = 'github__create_or_update_file';
  const writeOn = (branch: string) => ({
    ...REPO,
    branch,
    path: 'notes.md',
    content: 'x',
    message: 'm',
  });
  /** Until the discovery the creation scheduled has run. */
  /** The name of the label the server places a resource of the account in, by its rules. */
  const placedIn = async (accountId: string, ref: string): Promise<string | undefined> => {
    const { store } = rig!.root;
    const sorting = store.accountSorting.sortingOf(accountId);
    const placed = resourcesByLabel(
      sorting,
      await store.accounts.listResources(accountId),
      () => false,
      labelledRootTypeOf(githubPlugin),
    );
    const id = [...placed].find(([, rows]) => rows.some((r) => r.ref === ref))?.[0];
    return sorting.labels.find((label) => label.id === id)?.name;
  };

  const discovered = async (missionId: string, accountId: string, ref: string) => {
    await rig!.root.accounts.discoveryAfterCall.idle();
    expect(rig!.root.accounts.discoveryAfterCall.awaits(missionId, accountId, ref)).toBe(false);
  };

  const created = (upstream: MockFetch) =>
    upstream.calls.filter((c) => c.method === 'POST' && /\/git\/refs$/.test(c.url));

  it('creates at once a name the rules put in a label the mission holds', async () => {
    const { upstream, key } = await mission();
    const body = await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'feat/new' });
    expect(body.error).toBeUndefined();
    expect(created(upstream)).toHaveLength(1);
    // Reached at once in dev, no discovery needed first: the refusal is dev's rights. Until
    // discovery reads it, the branch counts as protected (risk model §7.4), so a write on it
    // is the protected write, which dev does not hold.
    const write = await rig!.call(key, WRITE, writeOn('feat/new'));
    expect(write.error?.data?.code).toBe('action-not-granted');
    expect(write.error?.data?.missing_risks).toEqual(['github.protected-branch-write']);
    expect(write.error?.data?.label).toBe('dev');
  });

  it('a name created into Unsorted is written at once; its next call, once discovered, asks to reach it (P852)', async () => {
    const { issued, key, accountId } = await mission('auto', false, ['main', 'feat/x', 'foo']);
    await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'foo' });
    expect((await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'foo', ...CONFIRM })).error).toBe(
      undefined,
    );
    const rows = await rig!.root.store.accounts.listResources(accountId);
    expect(rows.map((r) => r.ref)).toContain('acme/app:foo');
    await discovered(issued.mission.id, accountId, 'acme/app:foo');
    const body = await rig!.call(key, WRITE, writeOn('foo'));
    expect(body.error?.data?.code).toBe('label-not-in-mission');
    const requests = await rig!.root.store.requests.listForMission(issued.mission.id);
    expect(requests.map((r) => [r.sort, r.cited?.ref])).toEqual([
      ['reach-resource', 'acme/app:foo'],
    ]);
  });

  it('warns on a name that lands in Unsorted: nothing sent, nothing counted, no request', async () => {
    const { upstream, issued, key } = await mission();
    const body = await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'foo' });
    const data = body.error?.data;
    expect(data?.code).toBe('creation-outside-mission');
    expect(data?.created).toEqual({
      type: 'branch',
      type_word: 'branch',
      parent: 'acme/app',
      name: 'foo',
    });
    expect(data?.label).toBeNull();
    expect(data?.request_url).toBeUndefined();
    expect(String(body.error?.message)).toContain("'vaubaan_confirm_create': true");
    expect(created(upstream)).toEqual([]);
    expect(await rig!.root.store.requests.listForMission(issued.mission.id)).toEqual([]);
    const audit = await rig!.root.store.audit.list({ missionId: issued.mission.id, kind: 'call' });
    expect(audit.map((e) => (e.kind === 'call' ? [e.decision, e.refusal_code] : [e.kind]))).toEqual(
      [['refused', 'creation-outside-mission']],
    );
  });

  it('names the label of the account that will hold it when the mission does not pick it', async () => {
    const { upstream, key } = await mission();
    const body = await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'hotfix-1' });
    expect(body.error?.data?.code).toBe('creation-outside-mission');
    expect(body.error?.data?.label).toBe('prod');
    expect(created(upstream)).toEqual([]);
  });

  it('creates it when the same call is sent again with the flag; the plugin never sees the flag', async () => {
    const { upstream, key } = await mission();
    await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'foo' });
    const body = await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'foo', ...CONFIRM });
    expect(body.error).toBeUndefined();
    const [post] = created(upstream);
    expect(post).toBeDefined();
    expect(JSON.stringify(post)).not.toContain('vaubaan_confirm_create');
  });

  it('offers the flag on the creating tool alone, in tools/list', async () => {
    const { key } = await mission();
    const { body } = await rig!.rpc(key.token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const listed = (body.result?.tools ?? []) as {
      name: string;
      inputSchema: { properties?: Record<string, unknown> };
    }[];
    const schema = (name: string) => listed.find((t) => t.name === name)?.inputSchema.properties;
    expect(schema(CREATE)).toHaveProperty('vaubaan_confirm_create');
    expect(schema('github__list_branches')).not.toHaveProperty('vaubaan_confirm_create');
  });

  it('records a new branch as protected until discovery reads it: no right of unprotected branches', async () => {
    // GitHub may protect feat/locked by a pattern from its creation; its answer does not say.
    const { upstream, key, accountId } = await mission('auto', true);
    // `prod` reads the protection before `dev` reads the name: the rules cannot place the new
    // name, so the warning, a hint that grants and blocks nothing, stays silent (§6).
    const made = await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'feat/locked' });
    expect(made.error).toBeUndefined();
    // The next call, decided before the discovery that follows has read GitHub: the branch is
    // in `prod` (protected), which the mission does not pick, never in `dev`; the refusal says
    // it lifts by itself and raises no request.
    const write = await rig!.call(key, 'github__create_or_update_file', {
      ...REPO,
      branch: 'feat/locked',
      path: 'notes.md',
      content: 'x',
      message: 'm',
    });
    expect(write.error?.data?.code).toBe('label-not-in-mission');
    // P852: the refusal names no label; just created, it asks nothing either. The label is
    // where the server places the branch it recorded: its row, under the account's rules.
    expect(write.error?.data).not.toHaveProperty('label');
    expect(await placedIn(accountId, 'acme/app:feat/locked')).toBe('prod');
    expect(write.error?.data?.request_url ?? null).toBeNull();
    expect(String(write.error?.data?.hint)).toContain('just created');
    expect(String(write.error?.data?.hint)).toContain('Retry in a few seconds');
    expect(upstream.calls.filter((c) => c.method === 'PUT')).toEqual([]);
  });

  describe('the flag grants nothing', () => {
    it('a creation the parent label does not allow is refused, confirmed or not', async () => {
      const { upstream, key } = await mission(null);
      for (const args of [{}, CONFIRM]) {
        const body = await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'foo', ...args });
        expect(body.error?.data?.code).toBe('action-not-granted');
      }
      // Inside the mission too: the right is the parent's, never the flag's.
      const inside = await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'feat/y', ...CONFIRM });
      expect(inside.error?.data?.code).toBe('action-not-granted');
      expect(created(upstream)).toEqual([]);
    });

    it('a confirmed creation counts against the limit and is refused once it is spent', async () => {
      const { upstream, key } = await mission({ gate: 'auto', quota: 1 });
      expect(
        (await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'feat/a' })).error,
      ).toBeUndefined();
      const body = await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'foo', ...CONFIRM });
      expect(body.error?.data?.code).toBe('limit-reached');
      expect(created(upstream)).toHaveLength(1);
    });

    it('a confirmed creation that asks first still waits for its approval', async () => {
      const { upstream, key } = await mission('approval');
      const warned = await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'foo' });
      // The warning comes first: the approval is asked of the call that is meant.
      expect(warned.error?.data?.code).toBe('creation-outside-mission');
      const body = await rig!.call(key, CREATE, { ...FROM_DEV, branch: 'foo', ...CONFIRM });
      expect(body.error?.data?.code).toBe('approval-required');
      expect(created(upstream)).toEqual([]);
    });
  });
});
