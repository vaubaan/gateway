/**
 * The filter that keeps a call inside the mission's spaces (`place.ts`,
 * ADR notion-resource-is-a-teamspace-filtered-not-proven) : a page is placed
 * in Private by its top ancestor, in a teamspace by a search there ; a page
 * Notion does not place is refused, never inferred.
 */
import { describe, expect, test } from 'vitest';

import { ExecutorRefusal } from '@vaubaan/plugin-sdk';

import { PRIVATE_REF } from '../../src/identity.ts';
import { idOfUrl, placeIn, readFetched } from '../../src/place.ts';
import {
  DB,
  DS,
  ENGINEERING,
  ENG_DEEP,
  ENG_TOP,
  LOST,
  PAGES,
  PRIVATE_DEEP,
  PRIVATE_TOP,
  SALES,
  SALES_TOP,
  TOKEN,
  calledTools,
  context,
  fetchText,
  textResult,
  worldFetch,
} from './fixtures.ts';

describe('reading an answer of notion-fetch', () => {
  test('the ancestors nearest first, the data sources of a database, the title', () => {
    const tasks = PAGES.find((p) => p.id === DB)!;
    const fetched = readFetched(DB, {
      content: [{ type: 'text', text: fetchText(tasks) }],
      structuredContent: { title: ' Tasks ', text: fetchText(tasks) },
    });
    expect(fetched).toEqual({ id: DB, title: 'Tasks', ancestors: [ENG_TOP], dataSources: [DS] });
  });

  test('the shape of 2026-12-03 : a data source parent is skipped, its database and page kept', () => {
    const text = `<ancestor-path>
<parent-data-source url="collection://b7e2d243-92f8-8238-aff3-07749219a6b5" name="Projects"/>
<ancestor-2-database url="https://app.notion.com/p/e142d24392f882de884881ff4d33bef2" title=""/>
<ancestor-3-page url="https://app.notion.com/p/2772d24392f88237bd3501db78e5b6b7" title="Dev Projects"/>
</ancestor-path>`;
    expect(readFetched(ENG_DEEP, textResult(text)).ancestors).toEqual([
      'e142d243-92f8-82de-8848-81ff4d33bef2',
      '2772d243-92f8-8237-bd35-01db78e5b6b7',
    ]);
  });

  test("the shape of 2026-12-03 : a database's own data source in {{…}}, not its relations' targets", () => {
    // From a notion-fetch of a database, as Fiabilis FWD's agent logged it on 2026-12-03.
    const text = `<ancestor-path></ancestor-path>
<data-sources>
<data-source url="{{collection://42b2d243-92f8-81c1-982e-000b2b792fd7}}">
<data-source-state>{"url":"collection://42b2d243-92f8-81c1-982e-000b2b792fd7","schema":{"Client":{"type":"relation","dataSourceUrl":"collection://42b2d243-92f8-8134-b9a9-000b45282933"},"Tâches":{"type":"relation","dataSourceUrl":"collection://42b2d243-92f8-8180-ba0b-000b58bc268a"}}}</data-source-state>
<sqlite-table>CREATE TABLE IF NOT EXISTS "collection://42b2d243-92f8-81c1-982e-000b2b792fd7" (</sqlite-table>
</data-source>
</data-sources>
<view url="{{view://42b2d243-92f8-8154-a0c0-000c4ff49886}}">{"dataSourceUrl":"{{collection://42b2d243-92f8-81c1-982e-000b2b792fd7}}"}</view>`;
    expect(readFetched(ENG_TOP, textResult(text)).dataSources).toEqual([
      '42b2d243-92f8-81c1-982e-000b2b792fd7',
    ]);
  });

  test('an answer without an ancestor path is Notion failing, not a page at the top', () => {
    expect(() => readFetched(ENG_TOP, textResult('<page url="x"></page>'))).toThrow(
      /ancestor path/,
    );
  });

  test('a page URL gives its id, with or without a title slug or a query', () => {
    expect(idOfUrl('https://app.notion.com/p/2772d24392f88237bd3501db78e5b6b7?pvs=204')).toBe(
      '2772d243-92f8-8237-bd35-01db78e5b6b7',
    );
    expect(idOfUrl('https://www.notion.so/Dev-Projects-2772d24392f88237bd3501db78e5b6b7')).toBe(
      '2772d243-92f8-8237-bd35-01db78e5b6b7',
    );
    expect(idOfUrl('https://evil.example/p/2772d24392f88237bd3501db78e5b6b7')).toBeNull();
  });
});

describe('placing a page in a space', () => {
  test('a page of a teamspace is placed there by a search in it for its title', async () => {
    const fetch = worldFetch();
    await expect(placeIn(context(fetch), TOKEN, ENG_DEEP, ENGINEERING)).resolves.toMatchObject({
      id: ENG_DEEP,
    });
    expect(calledTools(fetch)).toEqual(['notion-fetch', 'notion-search']);
  });

  test('a page of another teamspace is refused', async () => {
    await expect(placeIn(context(worldFetch()), TOKEN, SALES_TOP, ENGINEERING)).rejects.toThrow(
      ExecutorRefusal,
    );
    await expect(placeIn(context(worldFetch()), TOKEN, ENG_TOP, SALES)).rejects.toThrow(
      /does not place/,
    );
  });

  test('a private page, at the top or under it, is placed in Private by its top ancestor', async () => {
    const fetch = worldFetch();
    await placeIn(context(fetch), TOKEN, PRIVATE_DEEP, PRIVATE_REF);
    await placeIn(context(fetch), TOKEN, PRIVATE_TOP, PRIVATE_REF);
    expect(calledTools(fetch)).toEqual([
      'notion-fetch',
      'notion-list-private-pages',
      'notion-fetch',
      'notion-list-private-pages',
    ]);
  });

  test('a teamspace page is not private, and a private page is in no teamspace', async () => {
    await expect(placeIn(context(worldFetch()), TOKEN, ENG_DEEP, PRIVATE_REF)).rejects.toThrow(
      ExecutorRefusal,
    );
    await expect(placeIn(context(worldFetch()), TOKEN, PRIVATE_DEEP, ENGINEERING)).rejects.toThrow(
      ExecutorRefusal,
    );
  });

  test('a page Notion places nowhere is refused in every space', async () => {
    for (const space of [ENGINEERING, SALES, PRIVATE_REF]) {
      await expect(placeIn(context(worldFetch()), TOKEN, LOST, space)).rejects.toThrow(
        /does not place/,
      );
    }
  });

  test('a page Notion cannot fetch is refused, with nothing else asked', async () => {
    const fetch = worldFetch();
    await expect(
      placeIn(context(fetch), TOKEN, 'ffffffff-ffff-4fff-8fff-ffffffffffff', ENGINEERING),
    ).rejects.toThrow(ExecutorRefusal);
    expect(calledTools(fetch)).toEqual(['notion-fetch']);
  });
});
