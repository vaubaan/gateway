/**
 * The id grammar of the `notion` service, and the proof that what is sent to
 * Notion is what was classified : a hostile id is refused by classify and
 * by execute, and an accepted one reaches Notion in its canonical form.
 */
import { describe, expect, test } from 'vitest';

import { refusalText } from '@vaubaan/plugin-sdk/testing';

import { classifyNotion } from '../../src/classify.ts';
import { executeNotion } from '../../src/execute.ts';
import { notionId } from '../../src/ids.ts';
import { TOOL } from '../../src/identity.ts';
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

describe('what classify refuses, execute does not send', () => {
  test('a hostile page id or space is refused on both sides, with no request', async () => {
    for (const value of HOSTILE) {
      for (const args of [{ page_id: value }, { space: value, page_id: ENG_TOP }]) {
        const classified = classifyNotion(TOOL.duplicatePage, args, [engineering]);
        expect('denied' in classified, JSON.stringify(args)).toBe(true);
        const fetch = worldFetch();
        await refusalText(executeNotion(context(fetch), TOOL.duplicatePage, args));
        expect(fetch.calls, JSON.stringify(args)).toHaveLength(0);
      }
    }
  });

  test('the undashed spelling is named in the canonical form, in the slice and in what is placed', async () => {
    const bare = ENG_TOP.replaceAll('-', '');
    const classified = classifyNotion(TOOL.duplicatePage, { space: ENGINEERING, page_id: bare }, [
      engineering,
    ]);
    if ('denied' in classified) throw new Error(classified.denied);
    expect(classified.slices[0]?.path).toContainEqual({ kind: 'ident', value: ENG_TOP });
    expect(classified.slices[0]?.path).toContainEqual({ kind: 'ident', value: ENGINEERING });
    const fetch = worldFetch();
    await executeNotion(context(fetch), TOOL.duplicatePage, { space: ENGINEERING, page_id: bare });
    expect(calledTools(fetch)).toEqual(['notion-fetch', 'notion-search', 'notion-duplicate-page']);
    expect(lastCall(fetch)?.arguments).toEqual({ page_id: ENG_TOP });
  });
});
