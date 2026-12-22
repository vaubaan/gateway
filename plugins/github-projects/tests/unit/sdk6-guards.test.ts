/**
 * The argument guards of the github-projects reader, proved on the SDK 6 path (lot 7, step
 * 17b): each refusal a 5.x classifier test proved, now checked on `parts()` and on `execute`,
 * which reads the call with the same reader (`readProjectCall`). A call the reader refuses is
 * declined by `parts()` and refused by `execute` with the same sentence, before any request.
 */
import { describe, expect, test } from 'vitest';

import type { ExecuteContext, Resource } from '@vaubaan/plugin-sdk';
import { executeContextOf, mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';

import underTest, {
  EXAMPLE_PROJECT,
  ORGANIZATION_FIELD,
  PROJECT_FIELD,
  TOKEN_FIELD,
  TOOL,
  githubProjectsPlugin,
} from '../../src/index.ts';

const RESOURCES: readonly Resource[] = [EXAMPLE_PROJECT];

const ctx = (fetch: MockFetch): ExecuteContext =>
  executeContextOf(underTest, {
    credential: {
      kind: 'api-key',
      fields: {
        [TOKEN_FIELD]: `github_pat_${'a'.repeat(40)}`,
        [ORGANIZATION_FIELD]: 'acme',
        [PROJECT_FIELD]: '12',
      },
      metadata: {},
    },
    fetch,
    resources: RESOURCES,
  });

/** Each call the reader cannot read, and the start of its reason. */
const CASES: [string, string, Record<string, unknown>, RegExp][] = [
  ['an empty field list', TOOL.updateProjectItem, { item_id: 1, fields: [] }, /^fields:/],
  [
    'a field given twice',
    TOOL.updateProjectItem,
    {
      item_id: 1,
      fields: [
        { id: 2, value: 'a' },
        { id: 2, value: 'b' },
      ],
    },
    /each field once/,
  ],
  [
    'a field without value',
    TOOL.updateProjectItem,
    { item_id: 1, fields: [{ id: 2 }] },
    /^fields:/,
  ],
  [
    'a field whose value is an object',
    TOOL.updateProjectItem,
    { item_id: 1, fields: [{ id: 2, value: {} }] },
    /^fields:/,
  ],
  // add_project_item adds a draft only (P924): every content form, the one sentence.
  [
    'a content type the board does not take',
    TOOL.addProjectItem,
    { type: 'Discussion', content_id: 1 },
    /^add_project_item adds a draft only:/,
  ],
  [
    'a content id and an owner/repo/number at once',
    TOOL.addProjectItem,
    { type: 'Issue', content_id: 1, owner: 'a' },
    /^add_project_item adds a draft only:/,
  ],
  [
    'a repository that is not a name',
    TOOL.addProjectItem,
    { type: 'Issue', owner: 'a', repo: '..', number: 1 },
    /^add_project_item adds a draft only:/,
  ],
  ['an empty draft title on add_project_item', TOOL.addProjectItem, { title: '' }, /^title:/],
  ['an empty draft title', TOOL.addProjectDraft, { title: '' }, /^title:/],
  ['a multi-line draft title', TOOL.addProjectDraft, { title: 'a\nb' }, /^title:/],
  ['a page of 101', TOOL.listProjectItems, { per_page: 101 }, /^per_page:/],
  ['after and before at once', TOOL.listProjectItems, { after: 'a', before: 'b' }, /not both/],
  [
    'a single select without options',
    TOOL.createProjectField,
    { name: 'x', data_type: 'single_select' },
    /^single_select_options:/,
  ],
  [
    'an iteration starting on a day that does not exist',
    TOOL.createProjectField,
    {
      name: 'x',
      data_type: 'iteration',
      iteration_configuration: { start_date: '2026-02-30', duration: 14 },
    },
    /^iteration_configuration:/,
  ],
  [
    'options on a field that is not a single select',
    TOOL.createProjectField,
    { name: 'x', data_type: 'text', single_select_options: [{ name: 'a', color: 'RED' }] },
    /only for a single_select/,
  ],
  [
    'a layout GitHub does not have',
    TOOL.createProjectView,
    { name: 'x', layout: 'gantt' },
    /^layout:/,
  ],
  [
    'visible fields on a roadmap',
    TOOL.createProjectView,
    { name: 'x', layout: 'roadmap', visible_fields: [1] },
    /not for a roadmap/,
  ],
  [
    'a board grouped by two fields',
    TOOL.createProjectView,
    { name: 'x', layout: 'board', group_by: [1, 2] },
    /exactly one field id/,
  ],
];

describe('an argument the reader cannot read is declined by parts() and refused by execute', () => {
  test.each(CASES)('%s is declined by parts()', (_label, tool, args, reason) => {
    const outcome = githubProjectsPlugin.parts(tool, args, RESOURCES);
    expect('declined' in outcome && outcome.declined).toMatch(reason);
  });

  test.each(CASES)(
    '%s is refused by execute with the same sentence, nothing sent',
    async (_label, tool, args) => {
      const outcome = githubProjectsPlugin.parts(tool, args, RESOURCES);
      const fetch = mockFetch([]);
      const result = await githubProjectsPlugin.execute(ctx(fetch), tool, args);
      expect(result.isError).toBe(true);
      expect((result.content[0] as { text: string }).text).toBe(
        'declined' in outcome ? outcome.declined : 'parts() split the call',
      );
      expect(fetch.calls).toEqual([]);
    },
  );

  test('a page of 100 splits on the project: the control of the per_page bound', () => {
    expect(githubProjectsPlugin.parts(TOOL.listProjectItems, { per_page: 100 }, RESOURCES)).toEqual(
      {
        parts: [{ type: 'project', resource: EXAMPLE_PROJECT.ref, action: 'github-projects.read' }],
      },
    );
  });
});
