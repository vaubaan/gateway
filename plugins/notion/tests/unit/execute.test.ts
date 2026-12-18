/**
 * The executor against a mock of Notion's MCP server : what is placed before
 * a call leaves, what is refused without being sent, the search in Private
 * filtered, Notion's answer passed through.
 */
import { describe, expect, test } from 'vitest';

import { mockFetch } from '@vaubaan/plugin-sdk/testing';

import { executeNotion } from '../../src/execute.ts';
import { PRIVATE_REF, TOOL } from '../../src/identity.ts';
import {
  COMMENT,
  DB,
  DS,
  ENGINEERING,
  ENG_DEEP,
  ENG_TOP,
  LOST,
  PRIVATE_DEEP,
  SALES_TOP,
  calledTools,
  context,
  engineering,
  lastCall,
  notionRoute,
  privatePages,
  structured,
  textResult,
  worldFetch,
} from './fixtures.ts';

/**
 * A call names its space (SDK 6: never deduced from the resources given): the context's first
 * space, unless the test names one or leaves it out with `space: undefined`.
 */
const run = (
  ctx: Parameters<typeof executeNotion>[0],
  tool: string,
  args: Record<string, unknown>,
) =>
  executeNotion(
    ctx,
    tool,
    tool === TOOL.listSpaces || 'space' in args || ctx.resources[0] === undefined
      ? args
      : { space: ctx.resources[0].ref, ...args },
  );

const textOf = (result: { content: readonly { type: string; text?: string }[] }) =>
  result.content.map((b) => b.text ?? '').join('');

describe('list_spaces', () => {
  test('answered from the mission, without a request', async () => {
    const fetch = worldFetch();
    const result = await run(context(fetch, [engineering, privatePages]), TOOL.listSpaces, {});
    expect(fetch.calls).toHaveLength(0);
    expect(JSON.parse(textOf(result))).toEqual({
      spaces: [
        { space: ENGINEERING, name: 'Engineering', kind: 'teamspace' },
        { space: PRIVATE_REF, name: 'Private', kind: 'private' },
      ],
    });
  });
});

describe('placing before the call leaves', () => {
  test('a page of the teamspace : fetched, found by a search in the teamspace, then sent', async () => {
    const fetch = worldFetch();
    const result = await run(context(fetch), TOOL.updatePage, {
      page_id: ENG_DEEP,
      command: 'replace_content',
      new_str: 'x',
    });
    expect(result.isError).toBeUndefined();
    expect(calledTools(fetch)).toEqual(['notion-fetch', 'notion-search', 'notion-update-page']);
    expect(lastCall(fetch)).toEqual({
      name: 'notion-update-page',
      arguments: { page_id: ENG_DEEP, command: 'replace_content', new_str: 'x' },
    });
  });

  test('a page of another teamspace, or one Notion places nowhere, is refused and nothing is sent', async () => {
    for (const page of [SALES_TOP, LOST]) {
      const fetch = worldFetch();
      const result = await run(context(fetch), TOOL.duplicatePage, { page_id: page });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toMatch(/Notion does not place/);
      expect(calledTools(fetch)).not.toContain('notion-duplicate-page');
    }
  });

  test('a private page in Private : placed by its top ancestor', async () => {
    const fetch = worldFetch();
    const result = await run(context(fetch, [privatePages]), TOOL.fetch, {
      id: PRIVATE_DEEP,
    });
    expect(result.isError).toBeUndefined();
    expect(calledTools(fetch)).toEqual([
      'notion-fetch',
      'notion-list-private-pages',
      'notion-fetch',
    ]);
  });

  test('a teamspace page is not private', async () => {
    const fetch = worldFetch();
    const result = await run(context(fetch, [privatePages]), TOOL.fetch, { id: ENG_TOP });
    expect(result.isError).toBe(true);
  });

  test('a move places the pages in space and the new parent in to_space', async () => {
    const fetch = worldFetch();
    const result = await run(context(fetch, [engineering, privatePages]), TOOL.movePages, {
      space: ENGINEERING,
      page_or_database_ids: [ENG_DEEP],
      new_parent: { page_id: PRIVATE_DEEP },
      to_space: PRIVATE_REF,
    });
    expect(result.isError).toBeUndefined();
    expect(lastCall(fetch)?.name).toBe('notion-move-pages');
    const refused = await run(context(worldFetch(), [engineering, privatePages]), TOOL.movePages, {
      space: ENGINEERING,
      page_or_database_ids: [ENG_DEEP],
      new_parent: { page_id: SALES_TOP },
    });
    expect(refused.isError).toBe(true);
  });

  test("a data source must be one of its database's", async () => {
    const ok = worldFetch();
    const data = { mode: 'rows', data_source_url: `collection://${DS}` };
    expect(
      (await run(context(ok), TOOL.queryDataSources, { database: DB, data })).isError,
    ).toBeUndefined();
    expect(lastCall(ok)?.arguments).toEqual({ data });
    const other = worldFetch();
    const result = await run(context(other), TOOL.queryDataSources, {
      database: ENG_TOP,
      data,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/not a data source of the database/);
    expect(calledTools(other)).not.toContain('notion-query-data-sources');
  });

  test('a page goes into a data source of its database, written as Notion writes it', async () => {
    const fetch = worldFetch();
    const result = await run(context(fetch), TOOL.createPages, {
      database: DB,
      parent: { data_source_id: DS },
      pages: [{ properties: { title: 'Kick-off' } }],
    });
    expect(result.isError).toBeUndefined();
    expect(lastCall(fetch)?.name).toBe('notion-create-pages');
  });

  test("a comment must be one of its page's", async () => {
    const listing = (has: boolean) =>
      worldFetch((name) =>
        name === 'notion-get-comments'
          ? textResult(
              has
                ? `<discussion id="discussion://${COMMENT.replaceAll('-', '')}">`
                : '<discussions/>',
            )
          : textResult(`done: ${name}`),
      );
    const ok = listing(true);
    expect(
      (await run(context(ok), TOOL.deleteComment, { page: ENG_TOP, comment_id: COMMENT })).isError,
    ).toBeUndefined();
    expect(lastCall(ok)).toEqual({
      name: 'notion-delete-comment',
      arguments: { comment_id: COMMENT },
    });
    const refused = listing(false);
    const result = await run(context(refused), TOOL.deleteComment, {
      page: ENG_TOP,
      comment_id: COMMENT,
    });
    expect(result.isError).toBe(true);
    expect(calledTools(refused)).not.toContain('notion-delete-comment');
  });
});

describe('search', () => {
  test('in a teamspace : sent with its teamspace_id, the answer as Notion gives it', async () => {
    const fetch = worldFetch();
    const result = await run(context(fetch), TOOL.search, { query: 'Roadmap' });
    expect(calledTools(fetch)).toEqual(['notion-search']);
    expect(lastCall(fetch)?.arguments).toEqual({ query: 'Roadmap', teamspace_id: ENGINEERING });
    expect(textOf(result)).toContain(ENG_TOP);
  });

  test('in Private : only the results Notion places in Private are given back', async () => {
    const hit = (id: string) => ({
      id,
      title: 't',
      url: `https://app.notion.com/p/${id.replaceAll('-', '')}`,
      type: 'page',
    });
    const fetch = worldFetch((name) =>
      name === 'notion-search'
        ? structured({
            results: [hit(PRIVATE_DEEP), hit(ENG_TOP), hit(LOST)],
            type: 'workspace_search',
          })
        : textResult('unexpected'),
    );
    const result = await run(context(fetch, [privatePages]), TOOL.search, {
      space: PRIVATE_REF,
      query: 'notes',
    });
    expect(result.structuredContent).toEqual({
      results: [hit(PRIVATE_DEEP)],
      type: 'workspace_search',
    });
    expect(textOf(result)).not.toContain(ENG_TOP.replaceAll('-', ''));
  });

  test('in Private, an answer the gateway cannot read is refused', async () => {
    const fetch = worldFetch((name) =>
      name === 'notion-search' ? textResult('free text') : textResult('x'),
    );
    const result = await run(context(fetch, [privatePages]), TOOL.search, {
      space: PRIVATE_REF,
      query: 'x',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/cannot filter/);
  });
});

describe('refused before any request, and Notion passed through', () => {
  test('an undeclared argument : no request', async () => {
    const fetch = worldFetch();
    const result = await run(context(fetch), TOOL.fetch, { id: ENG_TOP, skill: 'x' });
    expect(result.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });

  test("Notion's own refusal of the call is the agent's to read", async () => {
    const fetch = worldFetch((name) => ({
      ...textResult(`Notion refused ${name}`),
      isError: true,
    }));
    const result = await run(context(fetch), TOOL.duplicatePage, { page_id: ENG_TOP });
    expect(result).toEqual({
      content: [{ type: 'text', text: 'Notion refused notion-duplicate-page' }],
      isError: true,
    });
  });

  test('a failure of Notion while placing refuses the call', async () => {
    const fetch = mockFetch([notionRoute((name) => textResult(name))]);
    const result = await run(context(fetch), TOOL.fetch, { id: LOST.replace('8', '0') });
    expect(result.isError).toBe(true);
    expect(calledTools(fetch)).toEqual(['notion-fetch']);
  });
});
