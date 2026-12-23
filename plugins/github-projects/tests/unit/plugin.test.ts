/**
 * Mandatory test suite of the plugin : the SDK kit, the facts of its
 * actions, the split branch by branch, `execute` and discovery
 * against `mockFetch`. No network.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import {
  UpstreamProtocolError,
  catalogPathNextTo,
  toolPrefixFor,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  mockFetch,
  refusalText,
  type ToolSamples,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import underTest, {
  EXAMPLE_OTHER_PROJECT,
  EXAMPLE_PROJECT,
  PROJECT_UNKNOWN,
  DRAFT_ONLY,
  EXCLUDED_LIST_PROJECTS,
  EXCLUDED_TOOL,
  GITHUB_API_BASE,
  MALFORMED_FIELD_ID,
  MALFORMED_ITEM_ID,
  MALFORMED_PROJECT,
  MALFORMED_VIEW_NUMBER,
  ORGANIZATION_FIELD,
  PROJECT_FIELD,
  SERVICE_ID,
  TOKEN_FIELD,
  TOOL,
  cursorOf,
  githubProjectsPlugin,
} from '../../src/index.ts';

const project = EXAMPLE_PROJECT;
const other = EXAMPLE_OTHER_PROJECT;
const TOKEN = `github_pat_${'a'.repeat(40)}`;
const BASE = `${GITHUB_API_BASE}/orgs/acme/projectsV2/12`;

const credential = {
  kind: 'api-key' as const,
  fields: { [TOKEN_FIELD]: TOKEN, [ORGANIZATION_FIELD]: 'acme', [PROJECT_FIELD]: '12' },
  metadata: {},
};

const ctx = (
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = [project],
): ExecuteContext => executeContextOf(underTest, { credential, fetch, resources });

describe('github-projects plugin — structural kit', () => {
  const SAMPLES: ToolSamples = githubProjectsPlugin.examples;

  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(githubProjectsPlugin, SAMPLES, {
      resources: [project],
      context: (fetch, resources) => ({ credential, fetch, resources }),
    });
    expect(report.toolsChecked).toBe(githubProjectsPlugin.tools.length);
    expect(report.pathIdentifiers).toContainEqual({
      tool: TOOL.getProjectItem,
      argument: 'item_id',
    });
    expect(report.pathIdentifiers).toContainEqual({
      tool: TOOL.getProjectField,
      argument: 'field_id',
    });
    expect(report.pathIdentifiers).toContainEqual({
      tool: TOOL.listProjectViewItems,
      argument: 'view_number',
    });
  });

  test('the actions are read next to the plugin module', () => {
    const path = catalogPathNextTo(new URL('../../src/index.ts', import.meta.url), 'actions.yaml');
    expect(path).toBe(fileURLToPath(new URL('../../src/actions.yaml', import.meta.url)));
    expect(existsSync(path)).toBe(true);
    expect(githubProjectsPlugin.actions.every((a) => a.id.startsWith(`${SERVICE_ID}.`))).toBe(true);
  });

  test('the tools are the TOOL table, in order; list_projects is excluded', () => {
    expect(githubProjectsPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
    expect(Object.keys(githubProjectsPlugin.excludedTools ?? {})).toEqual([
      EXCLUDED_TOOL.listProjects,
    ]);
  });

  test('the facts : reading, tracking and shaping are repairable, removing an item is not', () => {
    const facts = (id: string) => githubProjectsPlugin.actions.find((a) => a.id === id)?.facts;
    expect(facts('github-projects.read')).toMatchObject({ reversibility: 'reversible' });
    // Row 4 (irreversible) : asks first, or stays out of the mission.
    expect(facts('github-projects.item-delete')).toMatchObject({ reversibility: 'irreversible' });
    for (const id of ['item-add', 'item-write', 'board-shape']) {
      expect(facts(`${SERVICE_ID}.${id}`)?.reversibility, id).not.toBe('irreversible');
    }
    expect(githubProjectsPlugin.actions.map((a) => a.id)).not.toContain(
      `${SERVICE_ID}.uncategorized-write`,
    );
  });
});

describe('the split, parts()', () => {
  const slices = (
    tool: string,
    args: Record<string, unknown>,
    resources: readonly Resource[] = [project],
  ) => {
    const out = githubProjectsPlugin.parts(tool, args, resources);
    if ('declined' in out) throw new Error(out.declined);
    return out.parts.map((p) => `${p.action} on ${p.resource}`);
  };
  const denied = (tool: string, args: Record<string, unknown>, resources = [project]) => {
    const out = githubProjectsPlugin.parts(tool, args, resources);
    return 'declined' in out ? out.declined : null;
  };
  /** The split's refusal (SDK 6), for the hostile identifiers. */
  const declinedBy = (tool: string, args: Record<string, unknown>, resources = [project]) => {
    const out = githubProjectsPlugin.parts(tool, args, resources);
    return 'declined' in out ? out.declined : null;
  };
  const P = 'on acme/12';

  test('reads', () => {
    for (const [tool, args] of [
      [TOOL.getProject, {}],
      [TOOL.listProjectFields, {}],
      [TOOL.getProjectField, { field_id: 4011 }],
      [TOOL.listProjectItems, { q: 'is:open' }],
      [TOOL.getProjectItem, { item_id: '981' }],
      [TOOL.listProjectViewItems, { view_number: 3 }],
    ] as const) {
      expect(slices(tool, args), tool).toEqual([`github-projects.read ${P}`]);
    }
  });

  test('adding a draft, by either tool, is item-add alone', () => {
    // add_project_item adds a draft only (P924): an existing issue is declined (sdk6.test.ts).
    expect(slices(TOOL.addProjectItem, { title: 'x' })).toEqual([`github-projects.item-add ${P}`]);
    expect(slices(TOOL.addProjectDraft, { title: 'x' })).toEqual([`github-projects.item-add ${P}`]);
  });

  test('an item update is item-write alone, whatever the number of fields written', () => {
    const out = slices(TOOL.updateProjectItem, {
      item_id: 981,
      fields: [
        { id: 4011, value: 'opt' },
        { id: 4012, value: null },
      ],
    });
    expect(out).toEqual([`github-projects.item-write ${P}`]);
  });

  test('a removal is item-delete alone; fields and views are board-shape', () => {
    expect(slices(TOOL.deleteProjectItem, { item_id: 981 })).toEqual([
      `github-projects.item-delete ${P}`,
    ]);
    expect(slices(TOOL.createProjectField, { name: 'Size', data_type: 'number' })).toEqual([
      `github-projects.board-shape ${P}`,
    ]);
    expect(slices(TOOL.createProjectView, { name: 'All', layout: 'table' })).toEqual([
      `github-projects.board-shape ${P}`,
    ]);
  });

  test("the project : the one named, or the account's root; anything else refused", () => {
    expect(slices(TOOL.getProject, { project: 'acme/7' }, [project, other])).toEqual([
      'github-projects.read on acme/7',
    ]);
    expect(denied(TOOL.getProject, { project: 'acme/7' })).toBe("'acme/7' is not a known project");
    expect(slices(TOOL.getProject, {}, [project])).toEqual(['github-projects.read on acme/12']);
    expect(denied(TOOL.getProject, {}, [])).toBe(PROJECT_UNKNOWN);
    // Two projects listed as the root : ambiguous, never the first, and neither is named.
    expect(denied(TOOL.getProject, {}, [project, other])).toBe(PROJECT_UNKNOWN);
    // A project discovery did not list as the root is never taken for the one missing.
    const { type: _untyped, ...bare } = project;
    expect(denied(TOOL.getProject, {}, [bare])).toBe(PROJECT_UNKNOWN);
    const foreign: Resource = { service: 'github', ref: 'acme/7', displayName: 'Foreign' };
    expect(denied(TOOL.getProject, { project: 'acme/7' }, [project, foreign])).toMatch(
      /is not a known project/,
    );
    for (const bad of ['acme', 'acme/0', 'acme/012', '/12', 'ac me/12', '../12', 'acme/12/x', 12]) {
      expect(declinedBy(TOOL.getProject, { project: bad })).toBe(MALFORMED_PROJECT);
    }
  });

  test('ids : positive integers, as numbers or digits; nothing else', () => {
    for (const bad of ['..', '.', '%2e%2e', '0', '-1', '1.5', ' 1', '1e3', '', 0, -3, 1.5, null]) {
      expect(declinedBy(TOOL.getProjectItem, { item_id: bad })).toBe(MALFORMED_ITEM_ID);
      expect(declinedBy(TOOL.deleteProjectItem, { item_id: bad })).toBe(MALFORMED_ITEM_ID);
      expect(declinedBy(TOOL.getProjectField, { field_id: bad })).toBe(MALFORMED_FIELD_ID);
      expect(declinedBy(TOOL.listProjectViewItems, { view_number: bad })).toBe(
        MALFORMED_VIEW_NUMBER,
      );
    }
    expect(
      declinedBy(TOOL.updateProjectItem, { item_id: 1, fields: [{ id: '..', value: 'x' }] }),
    ).toMatch(/^fields:/);
  });

  test('arguments that do not read are refused', () => {
    expect(denied(TOOL.updateProjectItem, { item_id: 1, fields: [] })).toMatch(/^fields:/);
    expect(
      denied(TOOL.updateProjectItem, {
        item_id: 1,
        fields: [
          { id: 2, value: 'a' },
          { id: 2, value: 'b' },
        ],
      }),
    ).toMatch(/each field once/);
    expect(denied(TOOL.updateProjectItem, { item_id: 1, fields: [{ id: 2 }] })).toMatch(/^fields:/);
    expect(denied(TOOL.updateProjectItem, { item_id: 1, fields: [{ id: 2, value: {} }] })).toMatch(
      /^fields:/,
    );
    // add_project_item adds a draft only (P924): any content form gets the one sentence.
    for (const args of [
      { type: 'Discussion', content_id: 1 },
      { type: 'Issue', content_id: 1, owner: 'a' },
      { type: 'Issue', owner: 'a', repo: '..', number: 1 },
    ]) {
      expect(denied(TOOL.addProjectItem, args)).toBe(DRAFT_ONLY);
    }
    expect(denied(TOOL.addProjectItem, { title: '' })).toMatch(/^title:/);
    expect(denied(TOOL.addProjectDraft, { title: '' })).toMatch(/^title:/);
    expect(denied(TOOL.addProjectDraft, { title: 'a\nb' })).toMatch(/^title:/);
    expect(denied(TOOL.listProjectItems, { per_page: 101 })).toMatch(/^per_page:/);
    expect(denied(TOOL.listProjectItems, { after: 'a', before: 'b' })).toMatch(/not both/);
    expect(denied(TOOL.createProjectField, { name: 'x', data_type: 'single_select' })).toMatch(
      /^single_select_options:/,
    );
    expect(
      denied(TOOL.createProjectField, {
        name: 'x',
        data_type: 'iteration',
        iteration_configuration: { start_date: '2026-02-30', duration: 14 },
      }),
    ).toMatch(/^iteration_configuration:/);
    expect(
      denied(TOOL.createProjectField, {
        name: 'x',
        data_type: 'text',
        single_select_options: [{ name: 'a', color: 'RED' }],
      }),
    ).toMatch(/only for a single_select/);
    expect(denied(TOOL.createProjectView, { name: 'x', layout: 'gantt' })).toMatch(/^layout:/);
    expect(
      denied(TOOL.createProjectView, { name: 'x', layout: 'roadmap', visible_fields: [1] }),
    ).toMatch(/not for a roadmap/);
    expect(
      denied(TOOL.createProjectView, { name: 'x', layout: 'board', group_by: [1, 2] }),
    ).toMatch(/exactly one field id/);
  });

  test('an unknown tool and the excluded list_projects are refused', () => {
    const unknown = `${toolPrefixFor(SERVICE_ID)}delete_project`;
    expect(denied(unknown, {})).toBe(`unknown tool '${unknown}'`);
    expect(denied(EXCLUDED_TOOL.listProjects, {})).toBe(EXCLUDED_LIST_PROJECTS);
  });
});

describe('executeGithubProjects with mockFetch', () => {
  test('a read sends the token and the API version to the project path', async () => {
    const fetch = mockFetch([{ method: 'GET', url: BASE, body: { number: 12, title: 'Roadmap' } }]);
    const result = await githubProjectsPlugin.execute(ctx(fetch), TOOL.getProject, {});
    expect(result.isError).toBeUndefined();
    expect(fetch.calls[0]!.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(fetch.calls[0]!.headers['x-github-api-version']).toBe('2026-03-10');
  });

  test('a list carries q, fields and the cursor, and answers the cursors of the Link header', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: (u) => u.startsWith(`${BASE}/items?`),
        body: [{ id: 981 }],
        headers: {
          link: `<${BASE}/items?after=TkVYVA&per_page=2>; rel="next", <${BASE}/items?before=UFJFVg&per_page=2>; rel="prev"`,
        },
      },
    ]);
    const result = await githubProjectsPlugin.execute(ctx(fetch), TOOL.listProjectItems, {
      q: 'status:Todo',
      fields: [4011, '4012'],
      per_page: 2,
      after: 'Y3Vy',
    });
    const url = new URL(fetch.calls[0]!.url);
    expect(url.pathname).toBe('/orgs/acme/projectsV2/12/items');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: 'status:Todo',
      fields: '4011,4012',
      per_page: '2',
      after: 'Y3Vy',
    });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
      items: [{ id: 981 }],
      next: 'TkVYVA',
      previous: 'UFJFVg',
    });
  });

  test('writes : the bodies are built field by field from the checked call', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${BASE}/drafts`, status: 201, body: { id: 1 } },
      { method: 'POST', url: `${BASE}/drafts`, status: 201, body: { id: 2 } },
      { method: 'PATCH', url: `${BASE}/items/981`, body: { id: 981 } },
      { method: 'POST', url: `${BASE}/fields`, status: 201, body: { id: 5 } },
      { method: 'POST', url: `${BASE}/views`, status: 201, body: { id: 6 } },
    ]);
    const run = (tool: string, args: Record<string, unknown>) =>
      githubProjectsPlugin.execute(ctx(fetch), tool, args);
    await run(TOOL.addProjectItem, { title: 'Follow up', undeclared: 'never sent' });
    await run(TOOL.addProjectDraft, { title: 'Spike', body: 'Line 1\nLine 2' });
    await run(TOOL.updateProjectItem, {
      item_id: '981',
      fields: [{ id: 4011, value: 'opt', x: 1 }],
    });
    await run(TOOL.createProjectField, {
      name: 'Sprint',
      data_type: 'iteration',
      iteration_configuration: { start_date: '2026-11-16', duration: 14 },
    });
    await run(TOOL.createProjectView, {
      name: 'Board',
      layout: 'board',
      sort_by: [[4011, 'asc']],
      vertical_group_by: ['4011'],
    });
    expect(fetch.calls.map((c) => c.json)).toEqual([
      { title: 'Follow up' },
      { title: 'Spike', body: 'Line 1\nLine 2' },
      { fields: [{ id: 4011, value: 'opt' }] },
      {
        name: 'Sprint',
        data_type: 'iteration',
        iteration_configuration: { start_date: '2026-11-16', duration: 14, iterations: [] },
      },
      { name: 'Board', layout: 'board', sort_by: [[4011, 'asc']], vertical_group_by: [4011] },
    ]);
  });

  test('DELETE : a 204 becomes a confirmation', async () => {
    const fetch = mockFetch([{ method: 'DELETE', url: `${BASE}/items/981`, status: 204 }]);
    const result = await githubProjectsPlugin.execute(ctx(fetch), TOOL.deleteProjectItem, {
      item_id: 981,
    });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
      removed: 981,
      project: 'acme/12',
    });
  });

  test('service failures are thrown, typed', async () => {
    const denied = mockFetch([{ url: BASE, status: 403, body: { message: 'Forbidden' } }]);
    await expect(
      githubProjectsPlugin.execute(ctx(denied), TOOL.getProject, {}),
    ).rejects.toMatchObject({ name: 'UpstreamAuthError' });
    const broken = mockFetch([{ url: BASE, status: 503, body: {} }]);
    await expect(
      githubProjectsPlugin.execute(ctx(broken), TOOL.getProject, {}),
    ).rejects.toMatchObject({ name: 'UpstreamHttpError', status: 503 });
  });

  test('execute reads the call like the split : declined calls send nothing', async () => {
    const fetch = mockFetch([]);
    const run = (tool: string, args: Record<string, unknown>, resources = [project]) =>
      refusalText(githubProjectsPlugin.execute(ctx(fetch, resources), tool, args));
    expect(await run(TOOL.getProject, { project: 'acme/7' })).toBe(
      "'acme/7' is not a known project",
    );
    expect(await run(TOOL.getProject, {}, [])).toBe(PROJECT_UNKNOWN);
    for (const hostile of ['..', '%2e%2e', '%2f', 'a/../b', '1?x=1#y']) {
      expect(await run(TOOL.getProjectItem, { item_id: hostile })).toBe(MALFORMED_ITEM_ID);
      expect(await run(TOOL.deleteProjectItem, { item_id: hostile })).toBe(MALFORMED_ITEM_ID);
      expect(await run(TOOL.getProjectField, { field_id: hostile })).toBe(MALFORMED_FIELD_ID);
      expect(await run(TOOL.getProject, { project: hostile })).toBe(MALFORMED_PROJECT);
    }
    expect(await run(EXCLUDED_TOOL.listProjects, {})).toBe(EXCLUDED_LIST_PROJECTS);
    expect(fetch.calls).toHaveLength(0);
  });

  test('cursorOf reads the cursor of one relation, or nothing', () => {
    expect(cursorOf(null, 'next', 'after')).toBeNull();
    expect(cursorOf('<https://x/y?after=A>; rel="prev"', 'next', 'after')).toBeNull();
    expect(cursorOf('<not a url>; rel="next"', 'next', 'after')).toBeNull();
  });
});

describe('discoverResources', () => {
  test("the account's one project, in GitHub's spelling", async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: BASE,
        body: { number: 12, title: 'Roadmap', owner: { login: 'Acme' } },
      },
    ]);
    expect(await githubProjectsPlugin.discoverResources(ctx(fetch))).toEqual([
      { service: SERVICE_ID, ref: 'Acme/12', displayName: 'Roadmap', type: 'project' },
    ]);
  });

  test('an answer without owner, number or title is the service failure', async () => {
    const fetch = mockFetch([{ method: 'GET', url: BASE, body: { title: 'Roadmap' } }]);
    await expect(githubProjectsPlugin.discoverResources(ctx(fetch))).rejects.toBeInstanceOf(
      UpstreamProtocolError,
    );
  });
});
