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
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';
import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import notionDemo from '../../src/demo.ts';
import notionPlugin, { ACTION, partsOfNotion, TOOL } from '../../src/index.ts';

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
  it('keeps its porting table: only the catch-all falls', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), notionPlugin),
    ).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(notionPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(notionPlugin)).not.toThrow();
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
