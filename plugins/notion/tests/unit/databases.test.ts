/**
 * The database tools : `create_database`, `update_data_source`,
 * `create_view`. Their slices and the risks they touch, the refusals of
 * `classify` and of `execute` (outside the root, a data source of another
 * database, a change of type), and the body sent to Notion (options merged,
 * removals).
 */
import { describe, expect, test } from 'vitest';

import { serializeSlice, type Resource } from '@vaubaan/plugin-sdk';
import { refusalText, risksTouchedBy } from '@vaubaan/plugin-sdk/testing';

import { NOTION_API_BASE } from '../../src/api.ts';
import { classifyNotion } from '../../src/classify.ts';
import { TOOL } from '../../src/identity.ts';
import { notionCatalog, notionPlugin } from '../../src/index.ts';
import {
  DB,
  DS,
  ENTRY,
  FOREIGN,
  OTHER_ROOT,
  PAGE,
  ROOT,
  ctx,
  dataSource,
  database,
  dbRoot,
  pageParent,
  pageRoot,
  served,
  worldFetch,
  writes,
} from './fixtures.ts';

const execute = notionPlugin.execute.bind(notionPlugin);

const NEW_DS = '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d';
const NEW_DB = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
const FOREIGN_DS = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f';
const FOREIGN_DB = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a';

/** A database under PAGE, with its data source : a database the agent built under the root. */
const builtUnderRoot = [
  served('databases', { ...database(NEW_DB, pageParent(PAGE)), data_sources: [{ id: NEW_DS }] }),
  served('data_sources', dataSource(NEW_DS, NEW_DB, pageParent(PAGE))),
];
/** A second database under PAGE, and its data source. */
const SIBLING_DB = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b';
const SIBLING_DS = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c';
const sibling = [
  served('databases', database(SIBLING_DB, pageParent(PAGE))),
  served('data_sources', dataSource(SIBLING_DS, SIBLING_DB, pageParent(PAGE))),
];
/** A database under another root of the account. */
const builtElsewhere = [
  served('databases', database(FOREIGN_DB, pageParent(FOREIGN))),
  served('data_sources', dataSource(FOREIGN_DS, FOREIGN_DB, pageParent(FOREIGN))),
];

function outcome(tool: string, args: Record<string, unknown>, resources: Resource[] = [pageRoot]) {
  const out = classifyNotion(tool, args, resources);
  if ('denied' in out) return { denied: out.denied };
  return {
    slices: out.slices.map(serializeSlice),
    risks: out.slices.map((s) => risksTouchedBy(s, notionCatalog.indexed)),
  };
}

const deniedOf = (out: { denied?: string }) => out.denied ?? '';

async function run(tool: string, args: Record<string, unknown>, resources = [pageRoot]) {
  const fetch = worldFetch(...builtUnderRoot, ...sibling, ...builtElsewhere);
  const result = await execute(ctx(fetch, resources), tool, args);
  return { result, sent: writes(fetch) };
}

const relation = (dataSourceId: string, twoWay: boolean) => ({
  relation: twoWay
    ? { data_source_id: dataSourceId, type: 'dual_property', dual_property: {} }
    : { data_source_id: dataSourceId, type: 'single_property', single_property: {} },
});

describe('create_database', () => {
  test('touches database-create only ; a two-way relation also schema-update on its target', () => {
    const plain = outcome(TOOL.createDatabase, {
      parent_page_id: PAGE,
      title: 'Projects',
      properties: { Name: { title: {} }, Link: relation(NEW_DS, false) },
    });
    expect(plain).toEqual({
      slices: [`notion.root[${ROOT}].page[${PAGE}].new-database.W`],
      risks: [['notion.database-create']],
    });
    const twoWay = outcome(TOOL.createDatabase, {
      parent_page_id: PAGE,
      title: 'Milestones',
      properties: { Project: relation(NEW_DS, true) },
    });
    expect(twoWay).toEqual({
      slices: [
        `notion.root[${ROOT}].page[${PAGE}].new-database.W`,
        `notion.root[${ROOT}].data-source[${NEW_DS}].schema.W`,
      ],
      risks: [['notion.database-create'], ['notion.schema-update']],
    });
  });

  test('a relation by database_id, an unknown type, two titles are refused before Notion', () => {
    const denied = (properties: unknown) =>
      outcome(TOOL.createDatabase, { parent_page_id: PAGE, title: 'X', properties });
    expect(deniedOf(denied({ P: { relation: { database_id: NEW_DB } } }))).toMatch(
      /by its data_source_id/,
    );
    expect(deniedOf(denied({ P: { button: {} } }))).toMatch(
      /not a property type this plugin writes/,
    );
    expect(deniedOf(denied({ P: {} }))).toMatch(/give its type/);
    expect(denied({ A: { title: {} }, B: { title: {} } })).toEqual({
      denied: 'properties: a database has one title property',
    });
    expect(deniedOf(denied({ S: { select: { options: [{ name: 'x', hue: 'red' }] } } }))).toMatch(
      /hue: not part of a 'select' option/,
    );
  });

  test('sends the parent page, the title, the schema as the initial data source', async () => {
    const properties = { Name: { title: {} }, Project: relation(NEW_DS, true) };
    const { result, sent } = await run(TOOL.createDatabase, {
      parent_page_id: PAGE,
      title: 'Milestones',
      description: 'What ships when',
      icon: { type: 'emoji', emoji: '🏁' },
      properties,
    });
    expect(result.isError).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect([sent[0]!.method, sent[0]!.url]).toEqual(['POST', `${NOTION_API_BASE}/databases`]);
    expect(sent[0]!.json).toEqual({
      parent: { type: 'page_id', page_id: PAGE },
      title: [{ type: 'text', text: { content: 'Milestones' } }],
      description: [{ type: 'text', text: { content: 'What ships when' } }],
      icon: { type: 'emoji', emoji: '🏁' },
      initial_data_source: { properties },
    });
  });

  test('a parent page or a relation target outside the root is refused, nothing sent', async () => {
    const outside = await run(TOOL.createDatabase, { parent_page_id: FOREIGN, title: 'X' });
    expect(await refusalText(Promise.resolve(outside.result))).toMatch(
      /is not under the shared root/,
    );
    expect(outside.sent).toEqual([]);
    const related = await run(TOOL.createDatabase, {
      parent_page_id: PAGE,
      title: 'X',
      properties: { Other: relation(FOREIGN_DS, false) },
    });
    expect(await refusalText(Promise.resolve(related.result))).toMatch(
      new RegExp(`data source '${FOREIGN_DS}' is not under the shared root`),
    );
    expect(related.sent).toEqual([]);
  });
});

describe('update_data_source', () => {
  const on = (args: Record<string, unknown>) =>
    outcome(TOOL.updateDataSource, { root: DB, data_source_id: DS, ...args }, [dbRoot]);

  test('a change touches schema-update ; a removal schema-delete as well', () => {
    expect(on({ properties: { Due: { date: {} } } })).toEqual({
      slices: [`notion.root[${DB}].data-source[${DS}].schema.W`],
      risks: [['notion.schema-update']],
    });
    expect(on({ remove_options: { Tag: ['Old'] } })).toEqual({
      slices: [
        `notion.root[${DB}].data-source[${DS}].schema.W`,
        `notion.root[${DB}].data-source[${DS}].schema-delete.W`,
      ],
      risks: [['notion.schema-update'], ['notion.schema-delete']],
    });
  });

  test('a null property, an empty call, a property removed and changed are refused', () => {
    expect(deniedOf(on({ properties: { Notes: null } }))).toMatch(
      /remove a property with remove_properties/,
    );
    expect(deniedOf(on({}))).toMatch(/give a title, an icon/);
    expect(
      deniedOf(on({ properties: { Notes: { name: 'N' } }, remove_properties: ['Notes'] })),
    ).toMatch(/one or the other/);
  });

  test('options given are added to the existing ones, by id ; a rename keeps the type', async () => {
    const { result, sent } = await run(
      TOOL.updateDataSource,
      {
        root: DB,
        data_source_id: DS,
        title: 'Tasks 2027',
        properties: {
          Tag: {
            name: 'Label',
            select: { options: [{ name: 'New', color: 'green' }, { name: 'Hot' }] },
          },
          Due: { date: {} },
        },
      },
      [dbRoot],
    );
    expect(result.isError).toBeUndefined();
    expect([sent[0]!.method, sent[0]!.url]).toEqual([
      'PATCH',
      `${NOTION_API_BASE}/data_sources/${DS}`,
    ]);
    expect(sent[0]!.json).toEqual({
      title: [{ type: 'text', text: { content: 'Tasks 2027' } }],
      properties: {
        tag: {
          name: 'Label',
          select: {
            options: [
              { id: 'o1', name: 'Old', color: 'gray' },
              { id: 'o2', name: 'New', color: 'green' },
              { name: 'Hot' },
            ],
          },
        },
        Due: { date: {} },
      },
    });
  });

  test('removals : a property sent as null, an option left out of the merged list', async () => {
    const { sent } = await run(
      TOOL.updateDataSource,
      {
        root: DB,
        data_source_id: DS,
        remove_properties: ['Notes'],
        remove_options: { tag: ['Old'] },
      },
      [dbRoot],
    );
    expect(sent[0]!.json).toEqual({
      properties: {
        note: null,
        tag: { select: { options: [{ id: 'o2', name: 'New', color: 'blue' }] } },
      },
    });
  });

  test("a change of type, the title's removal, an unknown property or option are refused", async () => {
    const refused = async (args: Record<string, unknown>) => {
      const { result, sent } = await run(
        TOOL.updateDataSource,
        { root: DB, data_source_id: DS, ...args },
        [dbRoot],
      );
      expect(sent).toEqual([]);
      return await refusalText(Promise.resolve(result));
    };
    expect(await refused({ properties: { Tag: { rich_text: {} } } })).toMatch(
      /'Tag' is a 'select' property — a type is not changed here/,
    );
    expect(await refused({ remove_properties: ['Name'] })).toMatch(/title property/);
    expect(await refused({ remove_properties: ['Nope'] })).toMatch(/no property 'Nope'/);
    expect(await refused({ remove_options: { Tag: ['Nope'] } })).toMatch(/no option 'Nope'/);
    expect(await refused({ properties: { Nope: { name: 'N' } } })).toMatch(/give its type/);
  });

  test('a data source of another root is refused, nothing sent', async () => {
    const { result, sent } = await run(TOOL.updateDataSource, {
      data_source_id: FOREIGN_DS,
      properties: { Due: { date: {} } },
    });
    expect(await refusalText(Promise.resolve(result))).toMatch(/is not under the shared root/);
    expect(sent).toEqual([]);
  });
});

describe('create_view', () => {
  const board = {
    database_id: NEW_DB,
    data_source_id: NEW_DS,
    name: 'Board',
    type: 'board',
    configuration: { type: 'board', group_by: { type: 'select', property_id: 'tag' } },
  };

  test('touches view-create ; a configuration of another type is refused', () => {
    expect(outcome(TOOL.createView, board)).toEqual({
      slices: [`notion.root[${ROOT}].database[${NEW_DB}].view.W`],
      risks: [['notion.view-create']],
    });
    expect(outcome(TOOL.createView, { ...board, configuration: { type: 'timeline' } })).toEqual({
      denied: "configuration.type: must be 'board', the type of the view",
    });
    expect(deniedOf(outcome(TOOL.createView, { ...board, type: 'form' }))).toMatch(
      /^type: one of 'table'/,
    );
  });

  test('sends the database, its data source and the layout', async () => {
    const { result, sent } = await run(TOOL.createView, board);
    expect(result.isError).toBeUndefined();
    expect([sent[0]!.method, sent[0]!.url]).toEqual(['POST', `${NOTION_API_BASE}/views`]);
    expect(sent[0]!.json).toEqual({
      database_id: NEW_DB,
      data_source_id: NEW_DS,
      name: 'Board',
      type: 'board',
      configuration: board.configuration,
    });
  });

  test('a data source of another database of the root is refused, nothing sent', async () => {
    const { result, sent } = await run(TOOL.createView, { ...board, data_source_id: SIBLING_DS });
    expect(await refusalText(Promise.resolve(result))).toBe(
      `notion: data source '${SIBLING_DS}' is not a data source of the database '${NEW_DB}'`,
    );
    expect(sent).toEqual([]);
  });

  test('a database outside the root is refused', async () => {
    const { result, sent } = await run(
      TOOL.createView,
      {
        ...board,
        root: OTHER_ROOT,
        database_id: FOREIGN_DB,
        data_source_id: FOREIGN_DS,
      },
      [pageRoot],
    );
    expect(await refusalText(Promise.resolve(result))).toMatch(/not selected in this mission/);
    expect(sent).toEqual([]);
  });
});

// An entry is a page too : a database may be created inside it.
test('a database under an entry of a root database is under that root', () => {
  expect(
    outcome(TOOL.createDatabase, { root: DB, parent_page_id: ENTRY, title: 'Notes' }, [dbRoot]),
  ).toEqual({
    slices: [`notion.root[${DB}].page[${ENTRY}].new-database.W`],
    risks: [['notion.database-create']],
  });
});
