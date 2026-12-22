/**
 * The identifier grammars of `onedrive`, and the proof that a hostile
 * identifier is refused by the split (`parts()`) and by `execute` alike, before any
 * request (ADR plugin-identifiers-one-grammar-for-classify-and-execute).
 */
import { ExecutorRefusal } from '@vaubaan/plugin-sdk';
import { describe, expect, test } from 'vitest';

import { mockFetch, refusalText, type MockFetch } from '@vaubaan/plugin-sdk/testing';

import { executeOneDrive, segment } from '../../src/execute.ts';
import {
  downloadUrl,
  driveRefFromArgument,
  itemId,
  itemName,
  odataString,
  pathSegment,
} from '../../src/identifiers.ts';
import { EXAMPLE_ACCOUNT } from '../../src/examples.ts';
import { DRIVE_TYPE, TOOL } from '../../src/identity.ts';
import { oneDrivePlugin, splitRef } from '../../src/index.ts';
import { ACTION } from '../../src/parts.ts';
import { ANY_GRAPH, FILE_ID, alice, context, requestOf } from './fixtures.ts';

const HOSTILE = ['..', '../x', '%2e%2e', 'a/..', '%2fetc', 'a b', '*', ''];

/** What breaks a URL path: a dot segment, a separator, an escape, a backslash, a control character. */
const PATH_HOSTILE = ['..', '../x', '%2e%2e', 'a/..', '%2fetc', '', '\u0000', 'a\\b'];

describe('grammars', () => {
  test('an item id is letters, digits, !, _ and -; root is one', () => {
    expect(itemId('D4648F06C91D9D3D!54927')).toBe('D4648F06C91D9D3D!54927');
    expect(itemId('01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K')).toBe('01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K');
    expect(itemId('root')).toBe('root');
    for (const bad of HOSTILE) expect(itemId(bad), bad).toBeNull();
  });

  test('a path segment is percent-encoded, never repaired', () => {
    expect(pathSegment('D4648F06C91D9D3D!54927')).toBe('D4648F06C91D9D3D!54927');
    expect(pathSegment('Rapport Q3.md')).toBe('Rapport%20Q3.md');
    for (const bad of ['', '.', '..', 'a/b', 'a?b', 'a#b', '%2e%2e', 'a\\b', 'a\nb']) {
      expect(pathSegment(bad), bad).toBeNull();
    }
  });

  test('a name OneDrive accepts, never a separator', () => {
    expect(itemName('Rapport Q3.md')).toBe('Rapport Q3.md');
    for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'a:b', 'a*b', 'a%2fb', 'a#b', ' a', 'a ']) {
      expect(itemName(bad), bad).toBeNull();
    }
  });

  test('a drive is named by its ref or by its address', () => {
    expect(driveRefFromArgument('alice~contoso.example')).toBe('alice~contoso.example');
    expect(driveRefFromArgument('Alice@Contoso.example')).toBe('alice~contoso.example');
    for (const bad of ['alice', '../x', '']) expect(driveRefFromArgument(bad), bad).toBeNull();
  });

  // readDriveCall matches a resource by the ref this answers: its folder needs no check of its own.
  test('a folder ref names a folder item id, never root', () => {
    expect(driveRefFromArgument(`alice~contoso.example/${FILE_ID}`)).toBe(
      'alice~contoso.example/D4648F06C91D9D3D.54927',
    );
    const values = [
      'alice~contoso.example/root',
      'Alice@Contoso.example/root',
      'alice~contoso.example/',
      'alice~contoso.example//D46',
      'alice~contoso.example/D46/D47',
      'alice~contoso.example/D46.54927.1',
      'alice~contoso.example/%2F',
      ...HOSTILE.map((bad) => `alice~contoso.example/${bad}`),
    ];
    for (const value of values) {
      const ref = driveRefFromArgument(value);
      if (ref === null) continue;
      const { folder } = splitRef(ref);
      expect(folder !== null && itemId(folder) === folder && folder !== 'root', value).toBe(true);
    }
    for (const value of ['alice~contoso.example/root', 'Alice@Contoso.example/root']) {
      expect(driveRefFromArgument(value), value).toBeNull();
    }
  });

  test('a download address is https on a OneDrive or SharePoint host', () => {
    expect(
      downloadUrl('https://contoso.sharepoint.com/_layouts/15/download.aspx?x=1'),
    ).not.toBeNull();
    expect(downloadUrl('https://public.ch.files.1drv.com/y4m/x')).not.toBeNull();
    for (const bad of [
      'http://contoso.sharepoint.com/x',
      'https://evil.example/x',
      'https://sharepoint.com.evil.example/x',
      'https://user:pw@contoso.sharepoint.com/x',
      'not a url',
    ]) {
      expect(downloadUrl(bad), bad).toBeNull();
    }
  });

  test('a search is an OData literal, each quote doubled', () => {
    expect(odataString("l'été")).toBe("'l''été'");
  });
});

describe('hostile identifiers are refused by the split and by execute', () => {
  // The account's root comes first, as discovery lists it: without it every call is
  // declined ROOT_UNKNOWN and the proof would say nothing about the grammar.
  const resources = [EXAMPLE_ACCOUNT, alice];
  // Execute runs on the same resources.
  const run = (fetch: MockFetch, tool: string, args: Record<string, unknown>) =>
    executeOneDrive(context(fetch, resources), tool, args);
  const NAME_REFUSED =
    'name: 1 to 255 characters, none of " * : < > ? / \\ | % # nor a control character, no space at either end.';

  test('a valid item id on the drive is one part, the root being there', () => {
    const args = { drive: alice.ref, fileId: '01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K' };
    expect(oneDrivePlugin.parts(TOOL.readFile, args, resources)).toEqual({
      parts: [{ type: DRIVE_TYPE, resource: alice.ref, action: ACTION.read }],
    });
  });

  test('a valid item id reaches Graph with the same resources, the id as its path segment', async () => {
    const fetch = mockFetch([ANY_GRAPH]);
    const result = await run(fetch, TOOL.readFile, { drive: alice.ref, fileId: FILE_ID });
    expect(result.isError).toBeUndefined();
    expect(requestOf(fetch.calls[0]!)).toMatchObject({
      method: 'GET',
      path: `/v1.0/me/drive/items/${FILE_ID}`,
    });
  });

  test.each(HOSTILE)('fileId %j', async (value) => {
    const args = { drive: alice.ref, fileId: value };
    expect(oneDrivePlugin.parts(TOOL.readFile, args, resources)).toEqual({
      declined: 'fileId: expected a drive item id.',
    });
    const fetch = mockFetch([]);
    expect(await refusalText(run(fetch, TOOL.readFile, args))).toBe(
      'fileId: expected a drive item id.',
    );
    expect(fetch.calls).toHaveLength(0);
  });

  test.each(['..', '%2e%2e', '%2f', '../'])('folderId and name %j', async (value) => {
    for (const [tool, args, declined] of [
      [TOOL.listFolder, { folderId: value }, "folderId: expected a folder item id or 'root'."],
      [
        TOOL.uploadFile,
        { folderId: value, name: 'n.txt', content: 'c' },
        "folderId: expected a folder item id or 'root'.",
      ],
      [TOOL.uploadFile, { name: value, content: 'c' }, NAME_REFUSED],
      [
        TOOL.createFolder,
        { parentId: value, name: 'n' },
        "parentId: expected a folder item id or 'root'.",
      ],
      [TOOL.createFolder, { name: value }, NAME_REFUSED],
    ] as const) {
      expect(oneDrivePlugin.parts(tool, { drive: alice.ref, ...args }, resources), tool).toEqual({
        declined,
      });
      const fetch = mockFetch([]);
      expect(await refusalText(run(fetch, tool, { drive: alice.ref, ...args })), tool).toBe(
        declined,
      );
      expect(fetch.calls).toHaveLength(0);
    }
  });

  test('a page token that is not a next page of the same listing is refused before any request', async () => {
    for (const [pageToken, reason] of [
      [
        'https://evil.example/v1.0/me/drive/root/children?$skiptoken=x',
        'pageToken: not a next page of this listing.',
      ],
      [
        'https://graph.microsoft.com/v1.0/users/bob/drive/root/children?$skiptoken=x',
        'pageToken: not a next page of this listing.',
      ],
      ['not a url', 'pageToken: the nextPageToken of the previous page, as it is.'],
    ] as const) {
      const fetch = mockFetch([]);
      expect(
        await refusalText(run(fetch, TOOL.listFolder, { drive: alice.ref, pageToken })),
        pageToken,
      ).toBe(reason);
      expect(fetch.calls).toHaveLength(0);
    }
  });
});

// The grammar refuses every PATH_HOSTILE value before execute builds a URL, and no route of
// src reaches the segment check past it (a module mock is not allowed in the shared project):
// pathSegment and the wrapper execute calls are proved alone here (handbook: the split of roles).
describe('pathSegment alone holds the URL path', () => {
  test.each(PATH_HOSTILE)('pathSegment(%j) is null', (value) => {
    expect(pathSegment(value)).toBeNull();
  });

  test("a well-formed-but-wrong 'a b' goes through, percent-encoded: the grammar is the shape barrier", () => {
    expect(pathSegment('a b')).toBe('a%20b');
  });

  test.each(PATH_HOSTILE)('the wrapper execute calls refuses %j as not a path segment', (value) => {
    // The wrapper throws before the request URL exists, hence before any fetch.
    expect(() => segment(value, 'item id')).toThrow(
      new ExecutorRefusal('item id: not a path segment.'),
    );
  });
});
