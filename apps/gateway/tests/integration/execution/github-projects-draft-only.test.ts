/**
 * A GitHub Projects `add_project_item` adds a draft only (risk model §2.1, "the source of a copy
 * is read", decided 2026-12-23; P924, the owner's choice pending, drafts only by default): an
 * existing issue or pull request is a copy of a resource of a repository, a type this plugin
 * does not have, so its source cannot be judged and the plugin declines the call. Its decline
 * names no resource the call gave.
 *
 * Through the real execution door, the real GitHub Projects plugin and a mocked GitHub (never
 * GitHub itself). The account's one project is its root; the mission holds it with
 * `github-projects.item-add`:
 *
 *   1. an existing issue (owner + repo + number) or pull request (content_id), a title beside
 *      it or not: refused `call-declined`, and no request at all reaches GitHub;
 *   2. a draft: passes, one POST to the project's drafts.
 */
import {
  GITHUB_API_BASE,
  githubProjectsPlugin,
  ORGANIZATION_FIELD,
  PROJECT_FIELD,
  PROJECT_TYPE,
  TOKEN_FIELD,
} from '@vaubaan/plugin-github-projects';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { heldBy } from '../../support/store/labels';

const PROJECT = 'acme/12';
const TOKEN = `github_pat_${'a'.repeat(40)}`;
const ADD = 'github_projects__add_project_item';
const DRAFTS = `${GITHUB_API_BASE}/orgs/acme/projectsV2/12/drafts`;

describe('a GitHub Projects add_project_item adds a draft only', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  /** The account, its project held with item-add, and a call through the door. */
  async function boardMission(): Promise<{
    readonly github: MockFetch;
    readonly add: (args: Record<string, unknown>) => Promise<RpcBody>;
  }> {
    const github = mockFetch([{ method: 'POST', url: DRAFTS, status: 201, body: { id: 7 } }]);
    rig = await executionInstance({
      plugins: [githubProjectsPlugin],
      deps: { serviceFetch: github },
    });
    const { store } = rig.root;
    const account = await store.accounts.create({
      service: 'github-projects',
      firstUserId: rig.ada.id,
      displayName: 'acme Support board',
      credential: serializeSecret({
        kind: 'api-key',
        fields: { [TOKEN_FIELD]: TOKEN, [ORGANIZATION_FIELD]: 'acme', [PROJECT_FIELD]: '12' },
        metadata: {},
      }),
    });
    await store.accounts.syncDiscoveredResources(account.id, [
      { ref: PROJECT, displayName: 'Support', level: PROJECT_TYPE, parentRef: null },
    ]);
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Adds to the board',
      accounts: [heldBy(store, account.id, 'all', { 'github-projects.item-add': 'auto' })],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission: IssuedMission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const add = (args: Record<string, unknown>): Promise<RpcBody> =>
      rig!.call(mission, ADD, { project: PROJECT, ...args });
    return { github, add };
  }

  it('refuses an existing issue or pull request, in every form, and nothing reaches GitHub', async () => {
    const { github, add } = await boardMission();
    for (const content of [
      { type: 'Issue', owner: 'octo', repo: 'secret-repo', number: 42 },
      { type: 'PullRequest', content_id: '1347' },
      { title: 'Follow up', type: 'Issue', owner: 'octo', repo: 'secret-repo', number: 42 },
    ]) {
      const body = await add(content);
      const data = body.error?.data;
      expect(data, JSON.stringify(body)).toBeDefined();
      expect(data?.code).toBe('call-declined');
      expect(String(data?.reason)).toMatch(/^add_project_item adds a draft only:/);
      // The refusal names none of the content the call gave.
      expect(JSON.stringify(body.error)).not.toMatch(/octo|secret-repo|1347|\b42\b/);
    }
    expect(github.calls).toEqual([]);
  });

  it('adds a draft: one POST to the drafts of the project', async () => {
    const { github, add } = await boardMission();
    const body = await add({ title: 'Radar tiles lag', body: 'Seen on #214.' });
    expect(body.error, JSON.stringify(body)).toBeUndefined();
    expect(github.calls.map((c) => [c.method, c.url, c.json])).toEqual([
      ['POST', DRAFTS, { title: 'Radar tiles lag', body: 'Seen on #214.' }],
    ]);
  });
});
