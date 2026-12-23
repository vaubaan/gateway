/**
 * "Reach this resource" cites, and is reused on, the value the agent gave (P852, option B; Lot 7,
 * 2026-12-23): a plugin that finds a resource by its name splits the call on its ref, so a
 * request keyed on that ref would give the same request id to the name and to the ref, and the
 * agent would learn that a name outside its mission is that ref. Here:
 *
 *   1. a name outside the mission and its ref raise distinct requests; the same name twice, one;
 *   2. the person who answers sees what they saw before (the resource, where it is, what a yes
 *      does), the name the agent gave now in `cited`; the agent reads no ref;
 *   3. a yes on the request by name reaches the resource the ref names: both calls then pass;
 *   4. a name two live resources of the account bear stays cited by the ref, as before: no
 *      request is moved onto another resource;
 *   5. `reset_branch` cites the parent project discovery recorded, which the call never gives:
 *      its request is the one `get_project` on that ref raises, and that tells the agent nothing
 *      new, since `list_projects` already names the parent (`branch_of`).
 *
 * Supabase (`get_project`) and Vercel (`get_project`), through the real door and plugins, the
 * services mocked.
 */
import { ACCOUNT_ROOT_REF } from '@vaubaan/plugin-sdk';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import {
  ACCOUNT_TYPE,
  PROJECT_KIND_FIELD,
  PROJECT_TYPE,
  SUPABASE_API_BASE,
  SUPABASE_TOKEN_FIELD,
  supabasePlugin,
} from '@vaubaan/plugin-supabase';
import { vercelPlugin } from '@vaubaan/plugin-vercel';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { citedBy, raisedBy } from '../../support/requests/rig';
import { sortAccount } from '../../support/store/labels';

const TOKEN = `sbp_${'0123456789abcdef'.repeat(2)}`;
const STAGING = 'lumenstagingasdfghjkl';
const OTHER = 'lumenotherqwertyuiopa';
const OTHER_NAME = 'Lumen / app-other';
const PREVIEW = 'lumenpreviewzxcvbnmqw';
const GET_PROJECT = 'supabase__get_project';

let rig: ExecutionInstance | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

const idOf = (body: RpcBody) => raisedBy(body, 'label-not-in-mission');

/**
 * Ada's Supabase account: staging in the mission's label, the other project in another; with
 * `withPreview`, staging's preview branch too, in the label the mission picks instead.
 */
async function supabaseMission(rootName = 'Supabase account', withPreview = false) {
  const supabase = mockFetch([
    { method: 'GET', url: `${SUPABASE_API_BASE}/projects/${OTHER}`, body: { id: OTHER }, times: 9 },
  ]);
  rig = await executionInstance({ plugins: [supabasePlugin], deps: { serviceFetch: supabase } });
  const { store } = rig.root;
  const account = await store.accounts.create({
    service: 'supabase',
    firstUserId: rig.ada.id,
    displayName: 'Supabase Lumen',
    credential: serializeSecret({
      kind: 'api-key',
      fields: { [SUPABASE_TOKEN_FIELD]: TOKEN },
      metadata: {},
    }),
  });
  await store.accounts.syncDiscoveredResources(account.id, [
    { ref: ACCOUNT_ROOT_REF, displayName: rootName, level: ACCOUNT_TYPE, parentRef: null },
    {
      ref: STAGING,
      displayName: 'Lumen / app-staging',
      level: PROJECT_TYPE,
      parentRef: ACCOUNT_ROOT_REF,
      fields: { [PROJECT_KIND_FIELD]: 'main' },
    },
    {
      ref: OTHER,
      displayName: OTHER_NAME,
      level: PROJECT_TYPE,
      parentRef: ACCOUNT_ROOT_REF,
      fields: { [PROJECT_KIND_FIELD]: 'main' },
    },
    ...(withPreview
      ? [
          {
            ref: PREVIEW,
            displayName: 'Lumen / app-staging / feature/billing',
            level: PROJECT_TYPE,
            parentRef: ACCOUNT_ROOT_REF,
            fields: { [PROJECT_KIND_FIELD]: 'preview' },
            metadata: { parent_project_ref: STAGING, git_branch: 'feature/billing' },
          },
        ]
      : []),
  ]);
  const rights = { 'supabase.read-data': 'auto', 'supabase.branch-reset': 'auto' } as const;
  sortAccount(store, account.id, {
    labels: {
      staging: { level: PROJECT_TYPE, when: [`identifier ${STAGING}`], rights },
      other: { level: PROJECT_TYPE, when: [`identifier ${OTHER}`], rights },
      preview: { level: PROJECT_TYPE, when: [`identifier ${PREVIEW}`], rights },
    },
  });
  const issued = await rig.root.missions.service.issue(rig.ada, {
    name: 'Works on staging',
    accounts: [{ account_id: account.id, labels: [withPreview ? 'preview' : 'staging'] }],
  });
  if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
  const mission: IssuedMission = {
    mission: issued.mission,
    token: issued.token.secret,
    prefix: issued.token.prefix,
  };
  return { rig, mission };
}

/** What the person who answers sees of a reach request, its own id, call and cited value aside. */
async function answererView(r: ExecutionInstance, requestId: string) {
  const seen = await r.root.requests.service.view(r.ada, requestId);
  if (seen.outcome !== 'ok' || seen.view.sort !== 'reach-resource') {
    throw new Error(`no reach view: ${JSON.stringify(seen)}`);
  }
  const { request: _request, call: _call, cited, ...rest } = seen.view;
  return { cited, rest };
}

describe('reach this resource: cited and reused on the value the agent gave', () => {
  it('Supabase: a name outside the mission and its ref raise distinct requests; the same name twice, one', async () => {
    const { rig: r, mission } = await supabaseMission();
    const byRef = await r.call(mission, GET_PROJECT, { project_ref: OTHER });
    const byName = await r.call(mission, GET_PROJECT, { project_ref: OTHER_NAME });
    const again = await r.call(mission, GET_PROJECT, { project_ref: OTHER_NAME });
    expect(idOf(byName)).not.toBe(idOf(byRef));
    expect(idOf(again)).toBe(idOf(byName));
    expect(await citedBy(r.root.store, byRef)).toEqual({ type: PROJECT_TYPE, ref: OTHER });
    expect(await citedBy(r.root.store, byName)).toEqual({ type: PROJECT_TYPE, ref: OTHER_NAME });
    // The agent reads no ref of the project outside its mission, by name or through the request.
    const followed = await r.call(mission, 'vaubaan__request', { request: idOf(byName) });
    expect(JSON.stringify([byName, again, followed])).not.toContain(OTHER);
  });

  it('Supabase: the person who answers sees the same resource by name as by ref, the name given in cited', async () => {
    const { rig: r, mission } = await supabaseMission();
    const byRef = await answererView(
      r,
      idOf(await r.call(mission, GET_PROJECT, { project_ref: OTHER })),
    );
    const byName = await answererView(
      r,
      idOf(await r.call(mission, GET_PROJECT, { project_ref: OTHER_NAME })),
    );
    expect(byName.rest).toEqual(byRef.rest);
    expect(byName.rest.finding).toMatchObject({
      kind: 'label',
      facts: { resource: { ref: OTHER } },
    });
    expect(byName.cited).toEqual({ type: PROJECT_TYPE, ref: OTHER_NAME });
    expect(byRef.cited).toEqual({ type: PROJECT_TYPE, ref: OTHER });
  });

  it('Supabase: a yes on the request by name reaches the project its ref names: by name and by ref, the call then passes', async () => {
    const { rig: r, mission } = await supabaseMission();
    const requestId = idOf(await r.call(mission, GET_PROJECT, { project_ref: OTHER_NAME }));
    const decided = await r.root.requests.service.decide(r.ada, requestId, { resolution: 'grant' });
    expect(decided).toMatchObject({ ok: true, request: { state: 'granted' } });
    for (const project_ref of [OTHER_NAME, OTHER]) {
      const body = await r.call(mission, GET_PROJECT, { project_ref });
      expect(body.error, `${project_ref}: ${JSON.stringify(body)}`).toBeUndefined();
      expect(body.result?.isError, project_ref).not.toBe(true);
    }
  });

  it('Supabase: a name two live resources of the account bear stays cited by its ref, on that resource', async () => {
    // The root bears the other project's name: the plugin still finds the project (it looks among
    // projects), the request does not take the name, so it stays the one the ref raises.
    const { rig: r, mission } = await supabaseMission(OTHER_NAME);
    const byRef = await r.call(mission, GET_PROJECT, { project_ref: OTHER });
    const byName = await r.call(mission, GET_PROJECT, { project_ref: OTHER_NAME });
    expect(await citedBy(r.root.store, byName)).toEqual({ type: PROJECT_TYPE, ref: OTHER });
    expect(idOf(byName)).toBe(idOf(byRef));
    const seen = await answererView(r, idOf(byName));
    expect(seen.rest.finding).toMatchObject({ facts: { resource: { ref: OTHER } } });
  });

  it('Vercel: a project named by its name and by its id raise distinct requests; the same name twice, one', async () => {
    rig = await executionInstance({
      plugins: [vercelPlugin],
      deps: { serviceFetch: mockFetch([]) },
    });
    const { store } = rig.root;
    const account = await store.accounts.create({
      service: 'vercel',
      firstUserId: rig.ada.id,
      displayName: 'Vercel Acme',
      credential: serializeSecret({
        kind: 'api-key',
        fields: { token: 'vcp_secret', team_id: 'team_acme' },
        metadata: {},
      }),
    });
    await store.accounts.syncDiscoveredResources(account.id, [
      { ref: 'team_acme', displayName: 'acme', level: 'team', parentRef: null },
      { ref: 'prj_K3v8Rt1Zb6', displayName: 'web', level: 'project', parentRef: 'team_acme' },
      { ref: 'prj_Q7c2Lm9Xa4', displayName: 'docs', level: 'project', parentRef: 'team_acme' },
    ]);
    sortAccount(store, account.id, {
      labels: {
        web: { level: 'project', when: ['identifier prj_K3v8Rt1Zb6'] },
        docs: { level: 'project', when: ['identifier prj_Q7c2Lm9Xa4'] },
      },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Works on web',
      accounts: [{ account_id: account.id, labels: ['web'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission: IssuedMission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const byRef = await rig.call(mission, 'vercel__get_project', { projectId: 'prj_Q7c2Lm9Xa4' });
    const byName = await rig.call(mission, 'vercel__get_project', { projectId: 'docs' });
    const again = await rig.call(mission, 'vercel__get_project', { projectId: 'docs' });
    expect(idOf(byName)).not.toBe(idOf(byRef));
    expect(idOf(again)).toBe(idOf(byName));
    expect(await citedBy(store, byName)).toEqual({ type: 'project', ref: 'docs' });
    expect(await citedBy(store, byRef)).toEqual({ type: 'project', ref: 'prj_Q7c2Lm9Xa4' });
    expect(JSON.stringify([byName, again])).not.toContain('prj_Q7c2Lm9Xa4');
  });

  it('Supabase: reset_branch cites its parent as get_project on that ref does, a parent list_projects already names', async () => {
    const { rig: r, mission } = await supabaseMission('Supabase account', true);
    const reset = await r.call(mission, 'supabase__reset_branch', { project_ref: PREVIEW });
    expect(await citedBy(r.root.store, reset)).toEqual({ type: PROJECT_TYPE, ref: STAGING });
    expect(JSON.stringify(reset.error)).not.toContain(STAGING);
    const byRef = await r.call(mission, GET_PROJECT, { project_ref: STAGING });
    expect(idOf(byRef)).toBe(idOf(reset));
    // `list_projects` names the parent of each preview branch of the mission (`branch_of`,
    // plugins/supabase/tests/unit/execute.test.ts): the request id confirms nothing new.
  });
});
