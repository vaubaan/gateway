/**
 * The `notion` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the workspace as the root, its teamspaces and private space under it; the use cases
 * replayed on the demo data under the default limits. A wrong split is a security hole
 * (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';
import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import notionDemo from '../../src/demo.ts';
import { executeNotion } from '../../src/execute.ts';
import notionPlugin, { ACTION, partsOfNotion, TOOL } from '../../src/index.ts';
import { context } from './fixtures.ts';

const resources = demoResources(notionPlugin, notionDemo);
const id = (digit: string) =>
  `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const WORKSPACE = id('a');
const PRODUCT = id('b');
const OPERATIONS = id('c');
const PAGE = id('1');
const OTHER = id('2');
const actions = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfNotion(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts.map((part) => `${part.type}:${part.resource}:${part.action}`);
};

describe('notion in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(notionPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(notionPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(notionPlugin)).not.toThrow();
  });

  it('gives each resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(notionPlugin, notionDemo)).not.toThrow();
  });

  it('replays its use cases on its demo data, reaching every action, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(notionPlugin, notionDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('lists the spaces and reads the docs on the workspace, the root discovery listed', () => {
    expect(actions(TOOL.listSpaces, {})).toEqual([`workspace:${WORKSPACE}:${ACTION.readSpaces}`]);
    expect(actions(TOOL.fetch, { id: 'notion://docs/enhanced-markdown-spec' })).toEqual([
      `workspace:${WORKSPACE}:${ACTION.readDocs}`,
    ]);
    const withoutRoot = resources.filter((r) => r.type !== 'workspace');
    expect(partsOfNotion(TOOL.listSpaces, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });

  it('never takes the workspace for a space', () => {
    expect(partsOfNotion(TOOL.search, { space: WORKSPACE, query: 'x' }, resources)).toHaveProperty(
      'declined',
    );
  });

  it('a move is on the space it leaves and on the space it enters', () => {
    expect(
      actions(TOOL.movePages, {
        space: PRODUCT,
        page_or_database_ids: [PAGE],
        new_parent: { page_id: OTHER },
        to_space: OPERATIONS,
      }),
    ).toEqual([`space:${PRODUCT}:${ACTION.pageMove}`, `space:${OPERATIONS}:${ACTION.pageMove}`]);
  });

  it('several pages of one call on one space are one part', () => {
    expect(
      actions(TOOL.deletePages, { space: PRODUCT, page_ids: [PAGE, OTHER], user_confirmed: true }),
    ).toEqual([`space:${PRODUCT}:${ACTION.pageTrash}`]);
  });

  it('a reply is a new comment; editing, deleting or resolving one is an edit', () => {
    const page = { space: PRODUCT, page_id: PAGE, rich_text: [{ text: { content: 'ok' } }] };
    expect(actions(TOOL.createComment, page)).toEqual([`space:${PRODUCT}:${ACTION.commentCreate}`]);
    expect(actions(TOOL.createComment, { ...page, discussion_id: OTHER })).toEqual([
      `space:${PRODUCT}:${ACTION.commentCreate}`,
    ]);
    expect(actions(TOOL.deleteComment, { space: PRODUCT, page: PAGE, comment_id: OTHER })).toEqual([
      `space:${PRODUCT}:${ACTION.commentEdit}`,
    ]);
  });

  it('an entry of a database is not a page: entry-create, query-databases', () => {
    expect(
      actions(TOOL.createPages, {
        space: PRODUCT,
        parent: { database_id: OTHER },
        pages: [{ properties: { Name: 'x' } }],
      }),
    ).toEqual([`space:${PRODUCT}:${ACTION.entryCreate}`]);
  });
});

describe('notion in SDK 6: what the shared reader refuses, in parts and in execute', () => {
  const DATABASE = id('9');
  const SOURCE = `collection://${id('d')}`;
  const ELSEWHERE = id('e');
  /** parts declines the call; execute refuses it with the same reason, before any request. */
  const refusedBoth = async (tool: string, args: Record<string, unknown>) => {
    const outcome = partsOfNotion(tool, args, resources);
    if (!('declined' in outcome)) throw new Error(`${tool}: expected a decline`);
    const fetch = mockFetch([]);
    const result = await executeNotion(context(fetch, resources), tool, args);
    expect(result.isError, tool).toBe(true);
    expect(result.content.map((b) => ('text' in b ? b.text : '')).join(''), tool).toBe(
      outcome.declined,
    );
    expect(fetch.calls, tool).toHaveLength(0);
    return outcome;
  };
  const reason = async (tool: string, args: Record<string, unknown>) =>
    (await refusedBoth(tool, args)).declined;

  it('a query names its database, never a view, and only the data sources it lists', async () => {
    const rows = { mode: 'rows', data_source_url: SOURCE };
    expect(
      actions(TOOL.queryDataSources, { space: PRODUCT, database: DATABASE, data: rows }),
    ).toEqual([`space:${PRODUCT}:${ACTION.queryDatabases}`]);
    expect(await reason(TOOL.queryDataSources, { space: PRODUCT, data: rows })).toMatch(
      /^database: required/,
    );
    expect(
      await reason(TOOL.queryDataSources, {
        space: PRODUCT,
        database: DATABASE,
        data: { mode: 'view', view_url: `view://${id('d')}` },
      }),
    ).toBe('data: view mode is not offered; query the data source.');
    const other = `collection://${'f'.repeat(32)}`;
    expect(
      await reason(TOOL.queryDataSources, {
        space: PRODUCT,
        database: DATABASE,
        data: { mode: 'sql', data_source_urls: [SOURCE], query: `SELECT * FROM "${other}"` },
      }),
    ).toBe(`data.query: names ${other}, which data_source_urls does not list.`);
  });

  it('a new page has no memory parent, no other teamspace for parent, no private page from a teamspace, no template', async () => {
    const pages = [{ properties: { title: 'x' } }];
    expect(await reason(TOOL.createPages, { space: PRODUCT, parent: 'memory', pages })).toMatch(
      /^parent: expected an object/,
    );
    expect(
      await reason(TOOL.createPages, {
        space: PRODUCT,
        parent: { teamspace_id: OPERATIONS },
        pages,
      }),
    ).toBe('parent.teamspace_id: must be the teamspace of space.');
    expect(await reason(TOOL.createPages, { space: PRODUCT, pages })).toMatch(
      /^parent: without a parent Notion makes a private page/,
    );
    expect(
      await reason(TOOL.createPages, {
        space: PRODUCT,
        parent: { page_id: PAGE },
        pages: [{ template_id: OTHER }],
      }),
    ).toMatch(/^pages\[0\]\.template_id: not offered/);
    expect(
      await reason(TOOL.updatePage, { space: PRODUCT, page_id: PAGE, command: 'apply_template' }),
    ).toBe("command: 'apply_template' is not offered.");
    expect(
      actions(TOOL.createPages, { space: PRODUCT, parent: { teamspace_id: PRODUCT }, pages }),
    ).toEqual([`space:${PRODUCT}:${ACTION.pageCreate}`]);
  });

  it('a comment is changed only on the page it names', async () => {
    expect(await reason(TOOL.deleteComment, { space: PRODUCT, comment_id: OTHER })).toMatch(
      /^page: required/,
    );
  });

  it('a space given with a fetch of the docs is still a known space', async () => {
    const docs = { id: 'notion://docs/enhanced-markdown-spec' };
    expect(await refusedBoth(TOOL.fetch, { ...docs, space: ELSEWHERE })).toEqual({
      declined: `'${ELSEWHERE}' is not a known space`,
      unknown: { type: 'space', ref: ELSEWHERE },
    });
    expect(actions(TOOL.fetch, { ...docs, space: PRODUCT })).toEqual([
      `workspace:${WORKSPACE}:${ACTION.readDocs}`,
    ]);
  });

  it('a move goes to a known space only, never under a data source, and moves at most 20 pages', async () => {
    const base = { space: PRODUCT, page_or_database_ids: [PAGE] };
    expect(
      await refusedBoth(TOOL.movePages, {
        ...base,
        new_parent: { page_id: OTHER },
        to_space: ELSEWHERE,
      }),
    ).toEqual({
      declined: `'${ELSEWHERE}' is not a known space`,
      unknown: { type: 'space', ref: ELSEWHERE },
    });
    expect(
      await reason(TOOL.movePages, { ...base, new_parent: { data_source_id: SOURCE } }),
    ).toMatch(/a data source parent is not offered/);
    const many = (count: number) =>
      Array.from({ length: count }, (_, i) => id(String(i % 10)).slice(0, -2) + String(10 + i));
    expect(
      await reason(TOOL.movePages, {
        space: PRODUCT,
        page_or_database_ids: many(21),
        new_parent: { page_id: OTHER },
      }),
    ).toBe('page_or_database_ids: at most 20 pages per call through this gateway.');
    expect(
      actions(TOOL.movePages, {
        space: PRODUCT,
        page_or_database_ids: many(20),
        new_parent: { page_id: OTHER },
      }),
    ).toEqual([`space:${PRODUCT}:${ACTION.pageMove}`]);
  });
});
