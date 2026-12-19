/**
 * A folder of the drive as a resource: the Folders setting, discovery, and the
 * proof that every item a call names lies under the folder (ADR
 * drive-folder-is-a-resource-proven-by-its-parents). Each bypass the proof
 * closes has its test. No network.
 */
import { describe, expect, test } from 'vitest';

import type { ExecuteContext, Resource } from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch, type MockRoute } from '@vaubaan/plugin-sdk/testing';

import { DRIVE_API_BASE, FOLDER_MIME_TYPE, SERVICE_ID, TOOL } from '../../src/identity.ts';
import {
  EXAMPLE_FOLDER,
  discoverGoogleDriveResources,
  executeGoogleDrive,
  folderIdOfEntry,
  googleDrivePlugin,
  readFolders,
} from '../../src/index.ts';
import { alice, context, requestOf } from './fixtures.ts';

const FOLDER = '1FoLdEr_x-2';
const folder: Resource = EXAMPLE_FOLDER;

/** A context whose account's Folders setting is `folders`. */
function on(fetch: MockFetch, resources: readonly Resource[], folders = FOLDER): ExecuteContext {
  return { ...context(fetch, resources), settings: { folders } };
}

/** `files.get` answers each id of `items` with its parents; any other id is Drive's 404. */
function tree(items: Readonly<Record<string, readonly string[] | undefined>>): MockRoute[] {
  const idOf = (url: string): string | undefined => /\/drive\/v3\/files\/([^/?]+)\?/.exec(url)?.[1];
  return [
    {
      method: 'GET',
      url: (url) => {
        const id = idOf(url);
        return id !== undefined && id in items;
      },
      respond: (call) => {
        const id = idOf(call.url)!;
        const parents = items[id];
        return {
          id,
          name: 'x',
          mimeType: 'text/plain',
          size: '2',
          ...(parents ? { parents } : {}),
        };
      },
    },
    { method: 'GET', url: (url) => idOf(url) !== undefined, status: 404, body: {} },
  ];
}

const text = (result: { content: readonly unknown[] }): string =>
  (result.content[0] as { text: string }).text;

/** Whether a request other than a parent's metadata was sent: a listing, a download, a write. */
const actedOn = (fetch: MockFetch): boolean =>
  fetch.calls.some((c) => c.method !== 'GET' || !/fields=id%2C/.test(c.url));

describe('the Folders setting', () => {
  test('a folder link or a bare id names the folder; root, other hosts and junk name none', () => {
    expect(folderIdOfEntry('https://drive.google.com/drive/folders/1AbC_d-E?usp=sharing')).toBe(
      '1AbC_d-E',
    );
    expect(folderIdOfEntry('https://drive.google.com/drive/u/1/folders/1AbC')).toBe('1AbC');
    expect(folderIdOfEntry('https://drive.google.com/open?id=1AbC')).toBe('1AbC');
    expect(folderIdOfEntry('1AbC_d-E')).toBe('1AbC_d-E');
    for (const entry of [
      'root',
      'https://drive.google.com/drive/folders/root',
      'https://evil.example/drive/folders/1AbC',
      'http://drive.google.com/drive/folders/1AbC',
      'a%2Fb',
    ]) {
      expect(folderIdOfEntry(entry), entry).toBeNull();
    }
  });

  test('entries are separated by spaces or commas, case kept, duplicates once', () => {
    expect(readFolders('1AbC, 1abc  https://drive.google.com/drive/folders/1AbC ??')).toEqual({
      ids: ['1AbC', '1abc'],
      invalid: ['??'],
    });
  });

  test('the plugin declares the setting with a pattern the host checks on save', () => {
    const [setting] = googleDrivePlugin.accountSettings ?? [];
    expect(setting?.name).toBe('folders');
    expect(new RegExp(setting!.pattern!).test('1AbC, https://drive.google.com/x')).toBe(true);
  });
});

describe('naming a folder resource in a call', () => {
  test('the agent names it by its ref or the address, then the folder id; the slices carry the ref', () => {
    for (const drive of [`alice~acme.example/${FOLDER}`, `alice@acme.example/${FOLDER}`]) {
      const outcome = googleDrivePlugin.classify(TOOL.listFolder, { drive }, [alice, folder]);
      expect(outcome, drive).toEqual({
        slices: [
          {
            service: SERVICE_ID,
            action: 'R',
            path: [
              { kind: 'name', value: 'drive' },
              { kind: 'ident', value: `alice~acme.example/${FOLDER}` },
              { kind: 'name', value: 'folder' },
              { kind: 'ident', value: FOLDER },
            ],
          },
        ],
      });
    }
  });

  test('a folder the mission does not hold, root or a malformed id is refused', () => {
    for (const drive of [
      'alice~acme.example/OTHER_1',
      'alice~acme.example/root',
      'alice~acme.example/a/b',
      'alice~acme.example/',
    ]) {
      expect(
        'denied' in googleDrivePlugin.classify(TOOL.listFolder, { drive }, [folder]),
        drive,
      ).toBe(true);
    }
  });
});

describe('discovery with folders', () => {
  const about: MockRoute = {
    method: 'GET',
    url: /\/about\?fields=/,
    body: { user: { displayName: 'Alice', emailAddress: 'alice@acme.example' } },
  };

  test('each folder is a resource named by its path, and the whole drive is none, under the root', async () => {
    const fetch = mockFetch([
      about,
      {
        url: (u) => u.includes(`/files/${FOLDER}?`),
        body: { id: FOLDER, name: 'Acme', mimeType: FOLDER_MIME_TYPE, parents: ['P1'] },
      },
      {
        url: (u) => u.includes('/files/P1?'),
        body: { id: 'P1', name: 'Clients', mimeType: FOLDER_MIME_TYPE, parents: ['ROOT_ID'] },
      },
      {
        url: (u) => u.includes('/files/ROOT_ID?'),
        body: { id: 'ROOT_ID', name: 'My Drive', mimeType: FOLDER_MIME_TYPE },
      },
    ]);
    expect(await discoverGoogleDriveResources(on(fetch, [alice]))).toEqual([
      // SDK 6: the root, the Google account, comes first.
      {
        service: SERVICE_ID,
        ref: 'alice@acme.example',
        displayName: 'Alice <alice@acme.example>',
        type: 'account',
      },
      {
        service: SERVICE_ID,
        ref: `alice~acme.example/${FOLDER}`,
        displayName: 'My Drive / Clients / Acme (alice@acme.example)',
        metadata: { account_email: 'alice@acme.example', folder_id: FOLDER },
        // SDK 6: a drive or folder under the Google account, named by its address.
        type: 'drive',
        parent: 'alice@acme.example',
      },
    ]);
  });

  test('the top of a shared drive is named by the shared drive', async () => {
    const fetch = mockFetch([
      about,
      {
        url: (u) => u.includes(`/files/${FOLDER}?`),
        body: { id: FOLDER, name: 'Acme', mimeType: FOLDER_MIME_TYPE, parents: ['0ASD'] },
      },
      {
        url: (u) => u.includes('/files/0ASD?'),
        body: { id: '0ASD', name: 'Drive', mimeType: FOLDER_MIME_TYPE, driveId: '0ASD' },
      },
      { url: `${DRIVE_API_BASE}/drives/0ASD?fields=name`, body: { name: 'Sales' } },
    ]);
    const [, resource] = await discoverGoogleDriveResources(on(fetch, [alice]));
    expect(resource?.displayName).toBe('Sales / Acme (alice@acme.example)');
  });

  test('an entry that names no folder the account opens fails the refresh, named', async () => {
    const cases: [string, MockRoute[], RegExp][] = [
      ['??', [], /'\?\?' is neither a Drive folder link nor a folder id/],
      [FOLDER, [{ url: /\/files\//, status: 404, body: {} }], /no folder this account can open/],
      [
        FOLDER,
        [{ url: /\/files\//, body: { id: FOLDER, name: 'a', mimeType: 'text/plain' } }],
        /is not a folder/,
      ],
    ];
    for (const [entry, routes, message] of cases) {
      const fetch = mockFetch([about, ...routes]);
      await expect(discoverGoogleDriveResources(on(fetch, [alice], entry))).rejects.toMatchObject({
        name: 'CredentialRefusal',
        message,
      });
    }
  });
});

describe('a call on a folder resource', () => {
  test('the whole drive is refused while the setting names folders, before any request', async () => {
    const fetch = mockFetch([]);
    const result = await executeGoogleDrive(on(fetch, [alice]), TOOL.listFolder, {
      drive: alice.ref,
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(`alice~acme.example/${FOLDER}`);
    expect(fetch.calls).toHaveLength(0);
  });

  test('a folder removed from the setting is refused from the next call, before any request', async () => {
    const fetch = mockFetch([]);
    const result = await executeGoogleDrive(on(fetch, [folder], 'OTHER_1'), TOOL.listFolder, {
      drive: folder.ref,
    });
    expect(result.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });

  test('listing without folderId lists the folder itself, with no proof request', async () => {
    const fetch = mockFetch([{ method: 'GET', url: /\/files\?/, body: { files: [] } }]);
    await executeGoogleDrive(on(fetch, [folder]), TOOL.listFolder, { drive: folder.ref });
    expect(fetch.calls).toHaveLength(1);
    expect(requestOf(fetch.calls[0]!).query.q).toBe(`'${FOLDER}' in parents and trashed = false`);
  });

  test('a file under the folder, two levels down, is read', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: /alt=media/, body: 'hi' },
      ...tree({ DOC: ['SUB'], SUB: [FOLDER] }),
    ]);
    const result = await executeGoogleDrive(on(fetch, [folder]), TOOL.readFile, {
      drive: folder.ref,
      fileId: 'DOC',
    });
    expect(JSON.parse(text(result))).toMatchObject({ id: 'DOC', content: 'hi' });
    expect(JSON.parse(text(result))).not.toHaveProperty('parents');
  });

  test('a file id outside the folder is refused, whatever it was learned from; its content never fetched', async () => {
    // Its chain ends at the top of My Drive without meeting the folder.
    const fetch = mockFetch([
      { method: 'GET', url: /alt=media/, body: 'secret' },
      ...tree({ DOC: ['OTHER'], OTHER: ['ROOT_ID'], ROOT_ID: undefined }),
    ]);
    const result = await executeGoogleDrive(on(fetch, [folder]), TOOL.readFile, {
      drive: folder.ref,
      fileId: 'DOC',
    });
    expect(result.isError).toBe(true);
    expect(text(result)).not.toContain('secret');
    expect(actedOn(fetch)).toBe(false);
  });

  test("a shortcut's target outside the folder is refused like any id: shortcuts are never followed", async () => {
    // The shortcut SC lies in the folder; its target T lives elsewhere.
    const fetch = mockFetch(tree({ SC: [FOLDER], T: ['ELSEWHERE'], ELSEWHERE: undefined }));
    const result = await executeGoogleDrive(on(fetch, [folder]), TOOL.readFile, {
      drive: folder.ref,
      fileId: 'T',
    });
    expect(result.isError).toBe(true);
    expect(actedOn(fetch)).toBe(false);
  });

  test('root, an item with several parents, an item shared with me, a missing ancestor and a loop are refused', async () => {
    const cases: [string, Record<string, readonly string[] | undefined>][] = [
      ['root', { root: undefined }],
      ['MULTI', { MULTI: [FOLDER, 'ELSEWHERE'] }],
      ['SHARED', { SHARED: undefined }],
      ['ORPHAN', { ORPHAN: ['GONE'] }],
      ['LOOP_A', { LOOP_A: ['LOOP_B'], LOOP_B: ['LOOP_A'] }],
    ];
    for (const [id, items] of cases) {
      const fetch = mockFetch(tree(items));
      const result = await executeGoogleDrive(on(fetch, [folder]), TOOL.listFolder, {
        drive: folder.ref,
        folderId: id,
      });
      expect(result.isError, id).toBe(true);
      expect(actedOn(fetch), id).toBe(false);
    }
  });

  test('uploading or creating a folder outside the folder is refused, nothing written', async () => {
    for (const [tool, args] of [
      [TOOL.uploadFile, { name: 'a.txt', content: 'x', folderId: 'OUT' }],
      [TOOL.createFolder, { name: 'A', parentId: 'OUT' }],
    ] as const) {
      const fetch = mockFetch(tree({ OUT: ['ROOT_ID'], ROOT_ID: undefined }));
      const result = await executeGoogleDrive(on(fetch, [folder]), tool, {
        drive: folder.ref,
        ...args,
      });
      expect(result.isError, tool).toBe(true);
      expect(actedOn(fetch), tool).toBe(false);
    }
  });

  test('uploading under the folder is sent once its parent is proven', async () => {
    const fetch = mockFetch([
      ...tree({ SUB: [FOLDER] }),
      { method: 'POST', url: /\/upload\/drive\/v3\/files\?/, body: { id: 'new' } },
    ]);
    const result = await executeGoogleDrive(on(fetch, [folder]), TOOL.uploadFile, {
      drive: folder.ref,
      name: 'a.txt',
      content: 'x',
      folderId: 'SUB',
    });
    expect(JSON.parse(text(result))).toEqual({ id: 'new' });
  });

  test('a search answers only what lies under the folder, the others dropped without a count', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/files\?/,
        body: {
          nextPageToken: 'next',
          files: [
            { id: 'IN_1', name: 'in', parents: [FOLDER] },
            { id: 'OUT_1', name: 'out', parents: ['ELSEWHERE'] },
            { id: 'IN_2', name: 'deep', parents: ['SUB'] },
            { id: 'SHARED_1', name: 'shared' },
          ],
        },
      },
      ...tree({ ELSEWHERE: undefined, SUB: [FOLDER] }),
    ]);
    const result = await executeGoogleDrive(on(fetch, [folder]), TOOL.searchFiles, {
      drive: folder.ref,
      query: 'report',
    });
    const answer = JSON.parse(text(result)) as { files: { id: string }[]; nextPageToken: string };
    expect(answer.files.map((f) => f.id)).toEqual(['IN_1', 'IN_2']);
    expect(answer.nextPageToken).toBe('next');
    expect(text(result)).not.toMatch(/OUT_1|SHARED_1|dropped/);
    // SUB is asked once for its parent, ELSEWHERE once: nothing else.
    expect(fetch.calls).toHaveLength(3);
  });
});
