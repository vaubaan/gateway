/**
 * The classifier and its reader : the space of every call, the slices of
 * every tool, and the refusals of `readNotionCall` (closed surface, ids,
 * withheld keys, parents outside the space).
 */
import { describe, expect, test } from 'vitest';

import { serializeSlice, type Resource } from '@vaubaan/plugin-sdk';

import { readNotionCall } from '../../src/call.ts';
import { classifyNotion } from '../../src/classify.ts';
import { PRIVATE_REF, TOOL } from '../../src/identity.ts';
import {
  COMMENT,
  DB,
  DISCUSSION,
  DS,
  ENGINEERING,
  ENG_DEEP,
  ENG_TOP,
  SALES,
  engineering,
  privatePages,
  sales,
} from './fixtures.ts';

const SOURCE = `collection://${DS}`;

/**
 * A call names its space (SDK 6: never deduced from the resources given): the first space
 * given, unless the test names one or leaves it out with `space: undefined`.
 */
function named(tool: string, args: Record<string, unknown>, resources: readonly Resource[]) {
  return tool === TOOL.listSpaces || 'space' in args || resources[0] === undefined
    ? args
    : { space: resources[0].ref, ...args };
}

function slices(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [engineering],
): string[] {
  const out = classifyNotion(tool, named(tool, args, resources), resources);
  if ('denied' in out) throw new Error(out.denied);
  return out.slices.map(serializeSlice);
}

function denied(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [engineering],
): string {
  const out = classifyNotion(tool, named(tool, args, resources), resources);
  if (!('denied' in out))
    throw new Error(`expected a refusal, got ${out.slices.map(serializeSlice).join(', ')}`);
  return out.denied;
}

const E = `notion.space[${ENGINEERING}]`;

const PICK = 'notion__list_spaces lists the ones you can name.';

describe('the space of a call', () => {
  test('omitted : refused, even with one space given, naming no space and counting none', () => {
    const missing = `space: argument missing; name one with space. ${PICK}`;
    expect(denied(TOOL.search, { space: undefined, query: 'roadmap' })).toBe(missing);
    expect(denied(TOOL.search, { space: undefined, query: 'x' }, [engineering, sales])).toBe(
      missing,
    );
    expect(denied(TOOL.search, { space: undefined, query: 'x' }, [])).toBe(missing);
  });

  test('named : its slice', () => {
    expect(slices(TOOL.search, { space: ENGINEERING, query: 'roadmap' })).toEqual([`${E}.R`]);
  });

  test('a space not among those given, or not a space, is refused', () => {
    expect(denied(TOOL.search, { space: SALES, query: 'x' })).toBe(
      `space: '${SALES}' is not a known Notion space; name one with space. ${PICK}`,
    );
    expect(denied(TOOL.search, { space: 'Engineering', query: 'x' })).toMatch(
      /teamspace id or "private"/,
    );
  });

  test('a teamspace id without dashes names the same space', () => {
    expect(slices(TOOL.search, { space: ENGINEERING.replaceAll('-', ''), query: 'x' })).toEqual([
      `${E}.R`,
    ]);
  });

  test('list_spaces emits the root leaf, naming no space however many the mission holds', () => {
    expect(slices(TOOL.listSpaces, {}, [engineering, privatePages])).toEqual([
      'notion.spaces-list.R',
    ]);
    expect(slices(TOOL.listSpaces, {})).toEqual(['notion.spaces-list.R']);
  });

  test('a fetch of Notion’s docs names no space : none needed, one given still checked', () => {
    const docs = { id: 'notion://docs/enhanced-markdown-spec' };
    expect(slices(TOOL.fetch, { ...docs, space: undefined }, [engineering, privatePages])).toEqual([
      'notion.docs.R',
    ]);
    expect(slices(TOOL.fetch, { ...docs, space: ENGINEERING }, [engineering])).toEqual([
      'notion.docs.R',
    ]);
    expect(denied(TOOL.fetch, { ...docs, space: SALES }, [engineering])).toMatch(
      /is not a known Notion space/,
    );
  });
});

describe('slices of each tool', () => {
  test('reads', () => {
    expect(slices(TOOL.fetch, { id: ENG_DEEP })).toEqual([`${E}.page[${ENG_DEEP}].R`]);
    expect(slices(TOOL.fetch, { id: 'notion://docs/enhanced-markdown-spec' })).toEqual([
      'notion.docs.R',
    ]);
    expect(
      slices(TOOL.queryDataSources, {
        database: DB,
        data: { mode: 'rows', data_source_url: SOURCE },
      }),
    ).toEqual([`${E}.database[${DB}].entry[*].R`]);
    expect(slices(TOOL.getComments, { page_id: ENG_TOP })).toEqual([
      `${E}.page[${ENG_TOP}].comment[*].R`,
    ]);
    expect(
      slices(TOOL.getComments, { page_id: ENG_TOP, discussion_id: `discussion://${DISCUSSION}` }),
    ).toEqual([`${E}.page[${ENG_TOP}].comment[${DISCUSSION}].R`]);
  });

  test('creating pages : under a page, in a database, at the top of the teamspace or of Private', () => {
    const pages = [{ properties: { title: 'Notes' } }];
    expect(slices(TOOL.createPages, { parent: { page_id: ENG_TOP }, pages })).toEqual([
      `${E}.page[${ENG_TOP}].subpage.W`,
    ]);
    expect(slices(TOOL.createPages, { parent: { database_id: DB }, pages })).toEqual([
      `${E}.database[${DB}].entry.W`,
    ]);
    expect(
      slices(TOOL.createPages, { parent: { data_source_id: DS }, database: DB, pages }),
    ).toEqual([`${E}.database[${DB}].entry.W`]);
    expect(slices(TOOL.createPages, { parent: { teamspace_id: ENGINEERING }, pages })).toEqual([
      `${E}.page.W`,
    ]);
    expect(slices(TOOL.createPages, { space: PRIVATE_REF, pages }, [privatePages])).toEqual([
      'notion.space[private].page.W',
    ]);
  });

  test('editing, duplicating, trashing and restoring pages', () => {
    expect(
      slices(TOOL.updatePage, { page_id: ENG_TOP, command: 'replace_content', new_str: 'x' }),
    ).toEqual([`${E}.page[${ENG_TOP}].W`]);
    expect(slices(TOOL.duplicatePage, { page_id: ENG_TOP })).toEqual([
      `${E}.page[${ENG_TOP}].duplicate.W`,
    ]);
    expect(slices(TOOL.deletePages, { page_ids: [ENG_TOP, ENG_DEEP] })).toEqual([
      `${E}.page[${ENG_TOP}].trash.W`,
      `${E}.page[${ENG_DEEP}].trash.W`,
    ]);
    expect(slices(TOOL.restorePages, { page_ids: [ENG_TOP] })).toEqual([
      `${E}.page[${ENG_TOP}].restore.W`,
    ]);
  });

  test('a move touches each page moved and the new parent, each in its space', () => {
    expect(
      slices(
        TOOL.movePages,
        {
          space: ENGINEERING,
          page_or_database_ids: [ENG_DEEP],
          new_parent: { page_id: ENG_TOP },
          to_space: SALES,
        },
        [engineering, sales],
      ),
    ).toEqual([`${E}.page[${ENG_DEEP}].move.W`, `notion.space[${SALES}].page[${ENG_TOP}].move.W`]);
    expect(
      slices(
        TOOL.movePages,
        {
          space: ENGINEERING,
          page_or_database_ids: [ENG_DEEP],
          new_parent: { type: 'workspace' },
          to_space: PRIVATE_REF,
        },
        [engineering, privatePages],
      ),
    ).toEqual([`${E}.page[${ENG_DEEP}].move.W`, 'notion.space[private].page[*].move.W']);
  });

  test('databases', () => {
    expect(slices(TOOL.createDatabase, { parent: { page_id: ENG_TOP }, title: 'Tasks' })).toEqual([
      `${E}.database.W`,
    ]);
    expect(
      slices(TOOL.createDatabase, { space: PRIVATE_REF, title: 'Tasks' }, [privatePages]),
    ).toEqual(['notion.space[private].database.W']);
    expect(
      slices(TOOL.updateDataSource, { database: DB, data_source_id: SOURCE, title: 'x' }),
    ).toEqual([`${E}.database[${DB}].W`]);
  });

  test('comments', () => {
    const rich_text = [{ text: { content: 'ok' } }];
    expect(slices(TOOL.createComment, { page_id: ENG_TOP, rich_text })).toEqual([
      `${E}.page[${ENG_TOP}].comment.W`,
    ]);
    expect(
      slices(TOOL.createComment, { page_id: ENG_TOP, discussion_id: DISCUSSION, rich_text }),
    ).toEqual([`${E}.page[${ENG_TOP}].comment[${DISCUSSION}].reply.W`]);
    expect(
      slices(TOOL.updateComment, { page: ENG_TOP, comment_id: COMMENT, markdown: 'x' }),
    ).toEqual([`${E}.page[${ENG_TOP}].comment[${COMMENT}].W`]);
    expect(
      slices(TOOL.setDiscussionResolved, {
        page: ENG_TOP,
        discussion_id: DISCUSSION,
        resolved: true,
      }),
    ).toEqual([`${E}.page[${ENG_TOP}].comment[${DISCUSSION}].W`]);
  });
});

describe('refusals of the reader', () => {
  test('an undeclared argument, a withheld one or the teamspace filter', () => {
    expect(denied(TOOL.search, { query: 'x', teamspace_id: SALES })).toMatch(/teamspace_id/);
    expect(denied(TOOL.search, { query: 'x', query_type: 'user' })).toMatch(/query_type/);
    expect(denied(TOOL.search, { query: 'x', filters: { teamspace_ids: [SALES] } })).toMatch(
      /filters\.teamspace_ids/,
    );
    expect(denied(TOOL.fetch, { id: ENG_TOP, include_transcript: true })).toMatch(
      /include_transcript/,
    );
  });

  test('an id outside the grammar, a data source or a view fetched directly', () => {
    expect(denied(TOOL.fetch, { id: '../../v1/users' })).toMatch(/page or database id/);
    expect(denied(TOOL.fetch, { id: SOURCE })).toMatch(/fetch the database/);
    expect(denied(TOOL.fetch, { id: `view://${DS}` })).toMatch(/fetch the database/);
    expect(denied(TOOL.fetch, { id: 'notion://docs/../secrets' })).toMatch(/notion:\/\/docs/);
  });

  test('a query names its database, never a view, and only the data sources it lists', () => {
    expect(
      denied(TOOL.queryDataSources, { data: { mode: 'rows', data_source_url: SOURCE } }),
    ).toMatch(/database/);
    expect(
      denied(TOOL.queryDataSources, {
        database: DB,
        data: { mode: 'view', view_url: `view://${DS}` },
      }),
    ).toMatch(/view mode/);
    const other = `collection://${'d'.repeat(32)}`;
    expect(
      denied(TOOL.queryDataSources, {
        database: DB,
        data: { mode: 'sql', data_source_urls: [SOURCE], query: `SELECT * FROM "${other}"` },
      }),
    ).toMatch(/does not list/);
  });

  test('creating : no memory parent, no other teamspace, no private page from a teamspace, no template', () => {
    const pages = [{ properties: { title: 'x' } }];
    expect(denied(TOOL.createPages, { parent: 'memory', pages })).toMatch(
      /parent: expected an object/,
    );
    expect(denied(TOOL.createPages, { parent: { teamspace_id: SALES }, pages })).toMatch(
      /teamspace of space/,
    );
    expect(denied(TOOL.createPages, { pages })).toMatch(/private page/);
    expect(denied(TOOL.createPages, { parent: { data_source_id: DS }, pages })).toMatch(
      /database: required/,
    );
    expect(
      denied(TOOL.createPages, {
        parent: { page_id: ENG_TOP },
        pages: [{ template_id: ENG_DEEP }],
      }),
    ).toMatch(/template_id/);
    expect(denied(TOOL.updatePage, { page_id: ENG_TOP, command: 'apply_template' })).toMatch(
      /apply_template/,
    );
  });

  test('moving : to a space outside the mission, to the workspace from a teamspace, under a data source', () => {
    const base = { page_or_database_ids: [ENG_DEEP] };
    expect(
      denied(TOOL.movePages, { ...base, new_parent: { page_id: ENG_TOP }, to_space: SALES }),
    ).toMatch(/is not a known Notion space/);
    expect(denied(TOOL.movePages, { ...base, new_parent: { type: 'workspace' } })).toMatch(
      /to_space must be "private"/,
    );
    expect(denied(TOOL.movePages, { ...base, new_parent: { data_source_id: DS } })).toMatch(
      /data source parent/,
    );
    expect(
      denied(TOOL.movePages, {
        page_or_database_ids: Array.from({ length: 21 }, () => ENG_TOP),
        new_parent: { page_id: ENG_TOP },
      }),
    ).toMatch(/at most 20/);
  });

  test('a comment names its page', () => {
    expect(denied(TOOL.deleteComment, { comment_id: COMMENT })).toMatch(/page: required/);
  });

  test('what leaves for Notion : the teamspace written by the gateway, the gateway arguments kept back', () => {
    const search = readNotionCall(TOOL.search, { space: ENGINEERING, query: 'x' }, [engineering]);
    if (!('call' in search) || search.call.kind !== 'forward') throw new Error('expected a call');
    expect(search.call.arguments).toEqual({ query: 'x', teamspace_id: ENGINEERING });
    const privately = readNotionCall(TOOL.search, { space: PRIVATE_REF, query: 'x' }, [
      privatePages,
    ]);
    if (!('call' in privately) || privately.call.kind !== 'forward')
      throw new Error('expected a call');
    expect(privately.call.arguments).toEqual({ query: 'x' });
    expect(privately.call.filterResults).toBe(true);
    const query = readNotionCall(
      TOOL.queryDataSources,
      { space: ENGINEERING, database: DB, data: { mode: 'rows', data_source_url: SOURCE } },
      [engineering],
    );
    if (!('call' in query) || query.call.kind !== 'forward') throw new Error('expected a call');
    expect(query.call.arguments).toEqual({ data: { mode: 'rows', data_source_url: SOURCE } });
    expect(query.call.placements).toEqual([{ id: DB, space: ENGINEERING, dataSources: [DS] }]);
  });
});
