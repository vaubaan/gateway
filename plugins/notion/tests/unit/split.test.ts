/**
 * The space of a call and the refusals of the reader, through the split, `parts()` (ported from
 * the 5.x classifier suite, same inputs, same sentences).
 */
import { describe, expect, test } from 'vitest';

import type { Resource } from '@vaubaan/plugin-sdk';

import { readNotionCall } from '../../src/call.ts';
import { PRIVATE_REF, TOOL, WORKSPACE_TYPE } from '../../src/identity.ts';
import { notionPlugin } from '../../src/index.ts';
import {
  COMMENT,
  DB,
  DS,
  ENGINEERING,
  ENG_DEEP,
  ENG_TOP,
  SALES,
  WORKSPACE,
  engineering,
  privatePages,
  sales,
} from './fixtures.ts';

const SOURCE = `collection://${DS}`;

/** The workspace, the root discovery lists first (SDK 6). */
const workspace: Resource = {
  service: 'notion',
  ref: WORKSPACE,
  displayName: 'Acme',
  type: WORKSPACE_TYPE,
};

/**
 * The call as an agent names it : the first resource's space unless the test names one (or
 * list_spaces, which names none).
 */
function named(tool: string, args: Record<string, unknown>, resources: readonly Resource[]) {
  return tool === TOOL.listSpaces || 'space' in args || resources[0] === undefined
    ? args
    : { space: resources[0].ref, ...args };
}

/** Each part as `<action> on <resource>`. */
function slices(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [engineering],
): string[] {
  const out = notionPlugin.parts(tool, named(tool, args, resources), [workspace, ...resources]);
  if ('declined' in out) throw new Error(out.declined);
  return out.parts.map((p) => `${p.action} on ${p.resource}`);
}

function denied(
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = [engineering],
): string {
  const out = notionPlugin.parts(tool, named(tool, args, resources), [workspace, ...resources]);
  if (!('declined' in out)) throw new Error(`expected a refusal, got ${JSON.stringify(out.parts)}`);
  return out.declined;
}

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

  test('named : its part', () => {
    expect(slices(TOOL.search, { space: ENGINEERING, query: 'roadmap' })).toEqual([
      `notion.read-content on ${ENGINEERING}`,
    ]);
  });

  test('a space not among those given, or not a space, is refused', () => {
    expect(denied(TOOL.search, { space: SALES, query: 'x' })).toBe(
      `'${SALES}' is not a known space`,
    );
    expect(denied(TOOL.search, { space: 'Engineering', query: 'x' })).toMatch(
      /teamspace id or "private"/,
    );
  });

  test('a teamspace id without dashes names the same space', () => {
    expect(slices(TOOL.search, { space: ENGINEERING.replaceAll('-', ''), query: 'x' })).toEqual([
      `notion.read-content on ${ENGINEERING}`,
    ]);
  });

  test('list_spaces is a part on the root, naming no space however many the mission holds', () => {
    expect(slices(TOOL.listSpaces, {}, [engineering, privatePages])).toEqual([
      `notion.read-spaces on ${WORKSPACE}`,
    ]);
    expect(slices(TOOL.listSpaces, {})).toEqual([`notion.read-spaces on ${WORKSPACE}`]);
  });

  test('a fetch of Notion’s docs names no space : none needed, one given still checked', () => {
    const docs = { id: 'notion://docs/enhanced-markdown-spec' };
    expect(slices(TOOL.fetch, { ...docs, space: undefined }, [engineering, privatePages])).toEqual([
      `notion.read-docs on ${WORKSPACE}`,
    ]);
    expect(slices(TOOL.fetch, { ...docs, space: ENGINEERING }, [engineering])).toEqual([
      `notion.read-docs on ${WORKSPACE}`,
    ]);
    expect(denied(TOOL.fetch, { ...docs, space: SALES }, [engineering])).toBe(
      `'${SALES}' is not a known space`,
    );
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
    ).toBe(`'${SALES}' is not a known space`);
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
