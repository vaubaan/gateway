/**
 * The id grammar of the `notion` service, and the proof that what is sent to
 * Notion is what was split : a hostile id is refused by the split (`parts()`)
 * and by execute, and an accepted one reaches Notion in its canonical form.
 */
import { describe, expect, test } from 'vitest';

import { refusalText } from '@vaubaan/plugin-sdk/testing';

import { readNotionCall } from '../../src/call.ts';
import { executeNotion } from '../../src/execute.ts';
import { notionId } from '../../src/ids.ts';
import { TOOL } from '../../src/identity.ts';
import { notionPlugin } from '../../src/index.ts';
import { dataSourceId, idOfUrl, idOrUrl } from '../../src/place.ts';
import {
  ENGINEERING,
  ENG_TOP,
  calledTools,
  context,
  engineering,
  lastCall,
  worldFetch,
} from './fixtures.ts';

const HOSTILE = [
  '..',
  '../../v1/users',
  '%2e%2e%2fpages',
  `${ENG_TOP}/..`,
  `${ENG_TOP}?x=1`,
  '',
  'g'.repeat(32),
];

describe('grammar', () => {
  test('a Notion id : 32 hex digits, dashed or not, in canonical form', () => {
    expect(notionId(ENG_TOP.replaceAll('-', ''))).toBe(ENG_TOP);
    expect(notionId(ENG_TOP.toUpperCase())).toBe(ENG_TOP);
    for (const value of HOSTILE) expect(notionId(value), value).toBeNull();
  });

  test('a page URL of app.notion.com or notion.so, with a title slug or not', () => {
    const bare = ENG_TOP.replaceAll('-', '');
    expect(idOfUrl(`https://app.notion.com/p/${bare}`)).toBe(ENG_TOP);
    expect(idOfUrl(`https://www.notion.so/Roadmap-${bare}?pvs=4`)).toBe(ENG_TOP);
    expect(idOfUrl(`https://evil.example/p/${bare}`)).toBeNull();
    expect(idOrUrl('../..')).toBeNull();
    expect(dataSourceId(`collection://${ENG_TOP}`)).toBe(ENG_TOP);
    expect(dataSourceId('collection://../x')).toBeNull();
  });
});

describe('what the split declines, execute does not send', () => {
  test('a hostile page id or space is refused on both sides, with no request', async () => {
    for (const value of HOSTILE) {
      for (const args of [{ page_id: value }, { space: value, page_id: ENG_TOP }]) {
        const split = notionPlugin.parts(TOOL.duplicatePage, args, [engineering]);
        expect('declined' in split, JSON.stringify(args)).toBe(true);
        const fetch = worldFetch();
        await refusalText(executeNotion(context(fetch), TOOL.duplicatePage, args));
        expect(fetch.calls, JSON.stringify(args)).toHaveLength(0);
      }
    }
  });

  test('every spelling of a page id is placed and sent in the canonical form, and splits like it', async () => {
    // A page is no resource on SDK 6: the part names its space, and the page is placed in that
    // space (`notion-fetch`) under its canonical id before anything is sent.
    const bare = ENG_TOP.replaceAll('-', '');
    const spellings = [
      ENG_TOP,
      bare,
      ENG_TOP.toUpperCase(),
      `https://app.notion.com/p/${bare}`,
      `https://www.notion.so/Roadmap-${bare}?pvs=4`,
    ];
    for (const page_id of spellings) {
      const args = { space: ENGINEERING, page_id };
      expect(notionPlugin.parts(TOOL.duplicatePage, args, [engineering]), page_id).toEqual({
        parts: [{ type: 'space', resource: ENGINEERING, action: 'notion.page-create' }],
      });
      const read = readNotionCall(TOOL.duplicatePage, args, [engineering]);
      if ('denied' in read) throw new Error(read.denied);
      if (read.call.kind !== 'forward') throw new Error(read.call.kind);
      expect(read.call.placements, page_id).toEqual([{ id: ENG_TOP, space: ENGINEERING }]);
      expect(read.call.arguments.page_id, page_id).toBe(ENG_TOP);
      const fetch = worldFetch();
      await executeNotion(context(fetch), TOOL.duplicatePage, args);
      expect(calledTools(fetch), page_id).toEqual([
        'notion-fetch',
        'notion-search',
        'notion-duplicate-page',
      ]);
      expect(lastCall(fetch)?.arguments, page_id).toEqual({ page_id: ENG_TOP });
    }
  });
});
