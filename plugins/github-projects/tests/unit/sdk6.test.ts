/**
 * The `github-projects` plugin in SDK 6 (ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): the project is the root, every
 * call one part on it; the use cases replayed on the demo data under the default limits.
 */
import { describe, expect, it } from 'vitest';

import {
  assertFieldsDescribeResources,
  assertDeclinesTellNothing,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import githubProjectsDemo from '../../src/demo.ts';
import githubProjectsPlugin, {
  ACTION,
  DRAFT_ONLY,
  EXCLUDED_LIST_PROJECTS,
  EXCLUDED_TOOL,
  MALFORMED_ITEM_ID,
  ORGANIZATION_FIELD,
  PROJECT_FIELD,
  partsOfGithubProjects,
  TOKEN_FIELD,
  TOOL,
} from '../../src/index.ts';

const resources = demoResources(githubProjectsPlugin, githubProjectsDemo);
const project = 'nordwind/3';

describe('github-projects in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(githubProjectsPlugin)).not.toThrow();
    expect(() =>
      assertDeclinesTellNothing(githubProjectsPlugin, {
        noFacts:
          'its one resource, the project, is the account itself and discovery writes no fact on it',
      }),
    ).not.toThrow();
    expect(() => assertNamesStayInMission(githubProjectsPlugin)).not.toThrow();
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(githubProjectsPlugin, githubProjectsDemo);
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(githubProjectsPlugin, githubProjectsDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times its row's headroom, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('writes two fields of a card as one part on the project', () => {
    expect(
      partsOfGithubProjects(
        TOOL.updateProjectItem,
        {
          project,
          item_id: '5521',
          fields: [
            { id: 4101, value: 'a' },
            { id: 4102, value: null },
          ],
        },
        resources,
      ),
    ).toEqual({ parts: [{ type: 'project', resource: project, action: ACTION.itemWrite }] });
  });

  it('keeps a removal apart from a change', () => {
    expect(
      partsOfGithubProjects(TOOL.deleteProjectItem, { project, item_id: '5310' }, resources),
    ).toEqual({ parts: [{ type: 'project', resource: project, action: ACTION.itemDelete }] });
  });

  it('declines what its reader refuses: another project, a bad id, the excluded list', () => {
    expect(partsOfGithubProjects(TOOL.getProject, { project: 'nordwind/4' }, resources)).toEqual({
      declined: "'nordwind/4' is not a known project",
      unknown: { type: 'project', ref: 'nordwind/4' },
    });
    expect(
      partsOfGithubProjects(TOOL.deleteProjectItem, { project, item_id: '01' }, resources),
    ).toEqual({ declined: MALFORMED_ITEM_ID });
    expect(partsOfGithubProjects(EXCLUDED_TOOL.listProjects, {}, resources)).toEqual({
      declined: EXCLUDED_LIST_PROJECTS,
    });
  });
});

/**
 * `add_project_item` adds a draft only (risk model §2.1, "the source of a copy is read"; P924,
 * drafts only by default): an existing issue or pull request is a copy of a resource of a
 * repository, a type this plugin does not have, so its source cannot be judged.
 */
describe('github-projects in SDK 6: add_project_item adds a draft only', () => {
  const ctx = (fetch: ReturnType<typeof mockFetch>) =>
    executeContextOf(githubProjectsPlugin, {
      credential: {
        kind: 'api-key',
        fields: {
          [TOKEN_FIELD]: `github_pat_${'a'.repeat(40)}`,
          [ORGANIZATION_FIELD]: 'nordwind',
          [PROJECT_FIELD]: '3',
        },
        metadata: {},
      },
      fetch,
      resources,
    });

  /** Every form naming existing content, well formed or not, a title beside it or not. */
  const CONTENT: [string, Record<string, unknown>][] = [
    [
      'an issue by owner + repo + number',
      { type: 'Issue', owner: 'acme', repo: 'api', number: 42 },
    ],
    ['a pull request by its content_id', { type: 'PullRequest', content_id: '1347' }],
    ['a content_id alone', { content_id: 1347 }],
    ['an owner + repo + number without type', { owner: 'acme', repo: 'api', number: '42' }],
    ['a type alone', { type: 'Issue' }],
    ['a content type the board does not take', { type: 'Discussion', content_id: 1 }],
    ['an issue beside a draft title', { title: 'Spike', type: 'Issue', content_id: 1347 }],
    ['a repo beside a draft title', { title: 'Spike', repo: 'api' }],
  ];

  it.each(CONTENT)('declines %s, naming no resource', (_label, args) => {
    expect(partsOfGithubProjects(TOOL.addProjectItem, { project, ...args }, resources)).toEqual({
      declined: DRAFT_ONLY,
    });
    for (const word of ['acme', 'api', '1347', '42', project]) {
      expect(DRAFT_ONLY).not.toContain(word);
    }
  });

  it.each(CONTENT)('execute refuses %s before any request', async (_label, args) => {
    const fetch = mockFetch([]);
    const result = await githubProjectsPlugin.execute(ctx(fetch), TOOL.addProjectItem, {
      project,
      ...args,
    });
    expect(fetch.calls).toHaveLength(0);
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toBe(DRAFT_ONLY);
  });

  it('adds a draft, one item-add part on the project, sent to the drafts endpoint', async () => {
    const args = { project, title: 'Radar tiles lag', body: 'Seen on #214.' };
    expect(partsOfGithubProjects(TOOL.addProjectItem, args, resources)).toEqual({
      parts: [{ type: 'project', resource: project, action: ACTION.itemAdd }],
    });
    const fetch = mockFetch([
      {
        method: 'POST',
        url: 'https://api.github.com/orgs/nordwind/projectsV2/3/drafts',
        status: 201,
        body: { id: 7 },
      },
    ]);
    const result = await githubProjectsPlugin.execute(ctx(fetch), TOOL.addProjectItem, args);
    expect(result.isError).toBeFalsy();
    expect(fetch.calls.map((c) => [c.method, c.url, c.json])).toEqual([
      [
        'POST',
        'https://api.github.com/orgs/nordwind/projectsV2/3/drafts',
        { title: 'Radar tiles lag', body: 'Seen on #214.' },
      ],
    ]);
  });

  it('tells the agent so: its schema takes a title and a body, no content', () => {
    const tool = githubProjectsPlugin.tools.find((t) => t.name === TOOL.addProjectItem);
    expect(Object.keys(tool?.inputSchema.properties ?? {}).sort()).toEqual([
      'body',
      'project',
      'title',
    ]);
    expect(tool?.description).toContain('adds a draft only');
  });
});
