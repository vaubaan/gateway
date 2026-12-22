/**
 * A folder of the OneDrive as a resource: the Folders setting, discovery, and
 * the proof that every item a call names lies under the folder (ADR
 * drive-folder-is-a-resource-proven-by-its-parents). Each bypass the proof
 * closes has its test. No network.
 */
import { describe, expect, test } from 'vitest';

import {
  isSliceIdent,
  levelsOfSlice,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import { mockFetch, type MockFetch, type MockRoute } from '@vaubaan/plugin-sdk/testing';

import { SERVICE_ID, TOOL } from '../../src/identity.ts';
import {
  ADDRESS_OUTSIDE_GRAMMAR,
  ACTION,
  EXAMPLE_FOLDER,
  classifyOneDrive,
  discoverOneDriveResources,
  driveRefOutsideGrammar,
  executeOneDrive,
  folderOfEntry,
  folderRefOf,
  oneDrivePaths,
  oneDrivePlugin,
  partsOfOneDrive,
  splitRef,
} from '../../src/index.ts';
import { EXAMPLE_ACCOUNT } from '../../src/examples.ts';
import { DOWNLOAD, alice, context, requestOf } from './fixtures.ts';

const FOLDER = '01BYE5RZ6QN3ZWBTUFOFD3GSPGOHDJD36K';
const folder: Resource = EXAMPLE_FOLDER;

/** A context whose account's Folders setting is `folders`. */
function on(fetch: MockFetch, resources: readonly Resource[], folders = FOLDER): ExecuteContext {
  return { ...context(fetch, resources), settings: { folders } };
}

const idOf = (url: string): string | undefined =>
  /\/me\/drive\/items\/([^/?:]+)\?%24select=id%2CparentReference/.exec(url)?.[1];

/**
 * The walk's reads: each id of `items` answers its parent (or none: the top of
 * the drive), `remote` ones a `remoteItem`; any other id is Graph's 404.
 */
function tree(
  items: Readonly<Record<string, string | undefined>>,
  remote: readonly string[] = [],
): MockRoute[] {
  return [
    {
      method: 'GET',
      url: (url) => {
        const id = idOf(url);
        return id !== undefined && decodeURIComponent(id) in items;
      },
      respond: (call) => {
        const id = decodeURIComponent(idOf(call.url)!);
        const parent = items[id];
        return {
          id,
          parentReference: parent === undefined ? { driveId: 'd' } : { driveId: 'd', id: parent },
          ...(remote.includes(id) ? { remoteItem: { id: 'x' } } : {}),
        };
      },
    },
    { method: 'GET', url: (url) => idOf(url) !== undefined, status: 404, body: {} },
  ];
}

const text = (result: { content: readonly unknown[] }): string =>
  (result.content[0] as { text: string }).text;

/** Whether a request other than a walk's read was sent: a listing, a download, a write. */
const actedOn = (fetch: MockFetch): boolean =>
  fetch.calls.some((c) => c.method !== 'GET' || idOf(c.url) === undefined);

describe('the Folders setting', () => {
  test('an item id, a personal address and a work address name the folder', () => {
    expect(folderOfEntry(FOLDER)).toEqual({ id: FOLDER });
    expect(
      folderOfEntry('https://onedrive.live.com/?id=D4648F06C91D9D3D%2154927&cid=D4648F06C91D9D3D'),
    ).toEqual({ id: 'D4648F06C91D9D3D!54927' });
    const work =
      'https://contoso-my.sharepoint.com/my?id=%2Fpersonal%2Falice_contoso_com%2FDocuments%2FClients%2FAcme%20Corp';
    expect(folderOfEntry(work)).toEqual({ path: ['Clients', 'Acme Corp'], entry: work });
  });

  test('root, another host, a share link and a path that climbs name none', () => {
    for (const entry of [
      'root',
      'https://onedrive.live.com/?id=root',
      'https://evil.example/?id=01ABC',
      'https://1drv.ms/f/s!AbCdEf',
      'https://contoso-my.sharepoint.com/my?id=%2Fpersonal%2Fa%2FDocuments%2F..%2Fsecret',
      'https://contoso-my.sharepoint.com/my?id=%2Fsites%2Fteam%2FShared',
      'a.b',
    ]) {
      expect(folderOfEntry(entry), entry).toBeNull();
    }
  });

  test("a folder's ref writes the id's ! as . and reads it back", () => {
    const ref = folderRefOf('alice~contoso.example', 'D4648F06C91D9D3D!54927');
    expect(ref).toBe('alice~contoso.example/D4648F06C91D9D3D.54927');
    expect(splitRef(ref)).toEqual({
      drive: 'alice~contoso.example',
      folder: 'D4648F06C91D9D3D!54927',
    });
  });

  test('the agent names a folder by its ref, with or without the !; a folder the mission lacks is refused', () => {
    const personal: Resource = {
      ...folder,
      ref: 'alice~contoso.example/D4648F06C91D9D3D.54927',
    };
    for (const drive of [
      'alice~contoso.example/D4648F06C91D9D3D.54927',
      'alice@contoso.example/D4648F06C91D9D3D!54927',
    ]) {
      const outcome = oneDrivePlugin.classify(TOOL.listFolder, { drive }, [alice, personal]);
      if (!('slices' in outcome)) throw new Error(`${drive}: ${outcome.denied}`);
      expect(outcome.slices[0]!.path.slice(0, 2), drive).toEqual([
        { kind: 'name', value: 'drive' },
        { kind: 'ident', value: 'alice~contoso.example/D4648F06C91D9D3D.54927' },
      ]);
    }
    for (const drive of ['alice~contoso.example/OTHER', 'alice~contoso.example/root']) {
      expect('denied' in oneDrivePlugin.classify(TOOL.listFolder, { drive }, [folder]), drive).toBe(
        true,
      );
    }
  });
});

describe('discovery with folders', () => {
  const me: MockRoute = {
    method: 'GET',
    url: /\/me\?%24select=/,
    body: { displayName: 'Alice', mail: 'alice@contoso.example' },
  };

  test('each folder is a resource named by its path, and the whole drive is none', async () => {
    const work =
      'https://contoso-my.sharepoint.com/my?id=%2Fpersonal%2Falice%2FDocuments%2FClients%2FAcme';
    const fetch = mockFetch([
      me,
      {
        url: (u) => u.includes('/me/drive/root:/Clients/Acme?'),
        body: {
          id: FOLDER,
          name: 'Acme',
          folder: { childCount: 2 },
          parentReference: { id: 'P', path: '/drive/root:/Clients' },
        },
      },
    ]);
    expect(await discoverOneDriveResources(on(fetch, [alice], work))).toEqual([
      // SDK 6: the root, the Microsoft account, comes first.
      {
        service: SERVICE_ID,
        ref: 'alice@contoso.example',
        displayName: 'Alice <alice@contoso.example>',
        type: 'account',
      },
      {
        service: SERVICE_ID,
        ref: `alice~contoso.example/${FOLDER}`,
        displayName: 'OneDrive / Clients / Acme (alice@contoso.example)',
        metadata: { account_email: 'alice@contoso.example', folder_id: FOLDER },
        type: 'drive',
        parent: 'alice@contoso.example',
      },
    ]);
  });

  test('an entry that names no folder of this OneDrive fails the refresh, named', async () => {
    const cases: [MockRoute[], RegExp][] = [
      [[{ url: /\/items\//, status: 404, body: {} }], /is no folder of this OneDrive/],
      [[{ url: /\/items\//, body: { id: FOLDER, name: 'a.txt', file: {} } }], /is not a folder/],
      [
        [
          {
            url: /\/items\//,
            body: { id: FOLDER, name: 'S', folder: {}, remoteItem: { id: 'r' } },
          },
        ],
        /lives in another drive/,
      ],
    ];
    for (const [routes, message] of cases) {
      const fetch = mockFetch([me, ...routes]);
      await expect(discoverOneDriveResources(on(fetch, [alice]))).rejects.toMatchObject({
        name: 'CredentialRefusal',
        message,
      });
    }
    const junk = mockFetch([me]);
    await expect(discoverOneDriveResources(on(junk, [alice], '??'))).rejects.toMatchObject({
      message: /'\?\?' is neither/,
    });
  });
});

describe('a call on a folder resource', () => {
  test('the whole drive is refused while the setting names folders, before any request', async () => {
    const fetch = mockFetch([]);
    expect(
      (await executeOneDrive(on(fetch, [alice]), TOOL.listFolder, { drive: alice.ref })).isError,
    ).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });

  test('a folder removed from the setting is refused from the next call, before any request', async () => {
    const fetch = mockFetch([]);
    const result = await executeOneDrive(on(fetch, [folder], '01OTHER'), TOOL.listFolder, {
      drive: folder.ref,
    });
    expect(result.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });

  test('a folder named by its path is allowed once Graph resolves the path to it, at the call', async () => {
    const work =
      'https://contoso-my.sharepoint.com/my?id=%2Fpersonal%2Falice%2FDocuments%2FClients%2FAcme';
    const fetch = mockFetch([
      { url: (u) => u.includes('/me/drive/root:/Clients/Acme?'), body: { id: FOLDER } },
      { method: 'GET', url: /\/children\?/, body: { value: [] } },
    ]);
    const result = await executeOneDrive(on(fetch, [folder], work), TOOL.listFolder, {
      drive: folder.ref,
    });
    expect(result.isError).toBeUndefined();
    expect(requestOf(fetch.calls[1]!).path).toBe(`/v1.0/me/drive/items/${FOLDER}/children`);
  });

  test('a file under the folder, two levels down, is read', async () => {
    const fetch = mockFetch([
      ...tree({ SUB: FOLDER }),
      {
        method: 'GET',
        url: (u) => u.includes('/me/drive/items/DOC') && !u.includes('%24select'),
        body: {
          id: 'DOC',
          name: 'a.txt',
          size: 2,
          file: { mimeType: 'text/plain' },
          parentReference: { id: 'SUB' },
          '@microsoft.graph.downloadUrl': DOWNLOAD,
        },
      },
      { method: 'GET', url: DOWNLOAD, body: 'hi' },
    ]);
    const result = await executeOneDrive(on(fetch, [folder]), TOOL.readFile, {
      drive: folder.ref,
      fileId: 'DOC',
    });
    expect(JSON.parse(text(result))).toMatchObject({ id: 'DOC', content: 'hi' });
  });

  test('a file id outside the folder is refused, whatever it was learned from; its content never fetched', async () => {
    const fetch = mockFetch([
      ...tree({ OTHER: 'TOP', TOP: undefined }),
      {
        method: 'GET',
        url: (u) => u.includes('/me/drive/items/DOC') && !u.includes('%24select'),
        body: {
          id: 'DOC',
          name: 'a.txt',
          file: { mimeType: 'text/plain' },
          parentReference: { id: 'OTHER' },
          '@microsoft.graph.downloadUrl': DOWNLOAD,
        },
      },
      { method: 'GET', url: DOWNLOAD, body: 'secret' },
    ]);
    const result = await executeOneDrive(on(fetch, [folder]), TOOL.readFile, {
      drive: folder.ref,
      fileId: 'DOC',
    });
    expect(result.isError).toBe(true);
    expect(fetch.calls.some((c) => c.url === DOWNLOAD)).toBe(false);
  });

  test('root, an item of another drive, a missing ancestor and a loop are refused', async () => {
    const cases: [string, Record<string, string | undefined>, string[]][] = [
      ['root', {}, []],
      ['REMOTE', { REMOTE: FOLDER }, ['REMOTE']],
      ['ORPHAN', { ORPHAN: 'GONE' }, []],
      ['LOOP_A', { LOOP_A: 'LOOP_B', LOOP_B: 'LOOP_A' }, []],
    ];
    for (const [id, items, remote] of cases) {
      const fetch = mockFetch([
        // Graph's alias of the top: its real id, and no parent id.
        { url: (u) => u.includes('/me/drive/root?'), body: { id: 'TOP', parentReference: {} } },
        ...tree(items, remote),
      ]);
      const result = await executeOneDrive(on(fetch, [folder]), TOOL.listFolder, {
        drive: folder.ref,
        folderId: id,
      });
      expect(result.isError, id).toBe(true);
      expect(
        fetch.calls.some((c) => c.url.includes('/children')),
        id,
      ).toBe(false);
    }
  });

  test('uploading or creating a folder outside the folder is refused, nothing written', async () => {
    for (const [tool, args] of [
      [TOOL.uploadFile, { name: 'a.txt', content: 'x', folderId: 'OUT' }],
      [TOOL.createFolder, { name: 'A', parentId: 'OUT' }],
    ] as const) {
      const fetch = mockFetch(tree({ OUT: 'TOP', TOP: undefined }));
      const result = await executeOneDrive(on(fetch, [folder]), tool, {
        drive: folder.ref,
        ...args,
      });
      expect(result.isError, tool).toBe(true);
      expect(actedOn(fetch), tool).toBe(false);
    }
  });

  test('a search runs under the folder and answers only what is proven there, the others dropped without a count', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: /\/search\(q=/,
        body: {
          value: [
            { id: 'IN_1', name: 'in', parentReference: { id: FOLDER } },
            { id: 'OUT_1', name: 'out', parentReference: { id: 'ELSEWHERE' } },
            { id: 'IN_2', name: 'deep', parentReference: { id: 'SUB' } },
            {
              id: 'REMOTE_1',
              name: 'shared',
              remoteItem: { id: 'r' },
              parentReference: { id: FOLDER },
            },
          ],
          '@odata.nextLink': `https://graph.microsoft.com/v1.0/me/drive/items/${FOLDER}/search(q='x')?$skiptoken=t`,
        },
      },
      ...tree({ ELSEWHERE: undefined, SUB: FOLDER }),
    ]);
    const result = await executeOneDrive(on(fetch, [folder]), TOOL.searchFiles, {
      drive: folder.ref,
      query: 'x',
    });
    const answer = JSON.parse(text(result)) as { items: { id: string }[]; nextPageToken: string };
    expect(answer.items.map((i) => i.id)).toEqual(['IN_1', 'IN_2']);
    expect(answer.nextPageToken).toContain('$skiptoken=t');
    expect(text(result)).not.toMatch(/OUT_1|REMOTE_1|dropped/);
    expect(requestOf(fetch.calls[0]!).path).toBe(`/v1.0/me/drive/items/${FOLDER}/search(q='x')`);
  });
});

describe('every discovered ref fits a slice (the drive is never `[*]`)', () => {
  const meOf = (address: string): MockRoute => ({
    method: 'GET',
    url: /\/me\?%24select=/,
    body: { displayName: 'Alice', mail: address },
  });
  const folderRoute: MockRoute = {
    method: 'GET',
    url: (u) => u.includes('/me/drive/items/'),
    respond: (call) => ({
      id: decodeURIComponent(/\/items\/([^?]+)\?/.exec(call.url)![1]!),
      name: 'Acme',
      folder: { childCount: 0 },
      parentReference: { id: 'P', path: '/drive/root:' },
    }),
  };

  test('a drive and its folders, personal ids with `!` included, each name their item', async () => {
    const cases: [string, string | undefined][] = [
      ['alice@contoso.example', undefined],
      ['Alice.Smith_2-b@Sub.Contoso.example', undefined],
      ['alice@contoso.example', `${FOLDER} D4648F06C91D9D3D!54927`],
    ];
    for (const [address, folders] of cases) {
      const fetch = mockFetch([meOf(address), folderRoute]);
      const ctx = folders === undefined ? context(fetch, []) : on(fetch, [], folders);
      const resources = await discoverOneDriveResources(ctx);
      expect(resources.length).toBeGreaterThan(0);
      // The root (SDK 6), the Microsoft account, is no drive a call names.
      for (const resource of resources.filter((r) => r.type !== 'account')) {
        expect(isSliceIdent(resource.ref), resource.ref).toBe(true);
        const out = classifyOneDrive(TOOL.listFolder, { drive: resource.ref }, resources);
        if (!('slices' in out)) throw new Error(out.denied);
        expect(levelsOfSlice(oneDrivePaths, out.slices[0]!, resources)).toEqual(['drive']);
      }
    }
  });

  test('an address no slice can carry fails the discovery, named', async () => {
    for (const address of ['alice+work@contoso.example', "o'brien@contoso.example"]) {
      const fetch = mockFetch([meOf(address)]);
      await expect(discoverOneDriveResources(context(fetch, []))).rejects.toMatchObject({
        name: 'CredentialRefusal',
        message: ADDRESS_OUTSIDE_GRAMMAR,
      });
    }
  });

  test('a stored ref no slice can carry is refused, never decided on no drive', () => {
    const stale: Resource = { ...alice, ref: 'alice+work~contoso.example' };
    for (const tool of Object.values(TOOL)) {
      const args =
        tool === TOOL.readFile
          ? { fileId: 'F1' }
          : tool === TOOL.searchFiles
            ? { query: 'x' }
            : tool === TOOL.uploadFile
              ? { name: 'a.txt', content: 'a', folderId: 'root' }
              : tool === TOOL.createFolder
                ? { name: 'A', parentId: 'root' }
                : {};
      expect(classifyOneDrive(tool, { drive: stale.ref, ...args }, [stale]), tool).toEqual({
        denied: driveRefOutsideGrammar(stale.ref),
      });
    }
  });

  // Refs stored before discovery refused their address (a `+`, `'` or `%` before the `@`).
  const STALE_REFS = [
    'alice+work~contoso.example',
    "o'brien~contoso.example",
    'a%b~contoso.example',
    `alice+work~contoso.example/${FOLDER}`,
  ];

  test('parts() declines a stored ref no slice can carry, and splits a valid one', () => {
    for (const ref of STALE_REFS) {
      const stale: Resource = { ...alice, ref };
      expect(
        partsOfOneDrive(TOOL.listFolder, { drive: ref }, [EXAMPLE_ACCOUNT, stale]),
        ref,
      ).toEqual({ declined: driveRefOutsideGrammar(ref) });
    }
    expect(
      partsOfOneDrive(TOOL.listFolder, { drive: alice.ref }, [EXAMPLE_ACCOUNT, alice]),
    ).toEqual({ parts: [{ type: 'drive', resource: alice.ref, action: ACTION.list }] });
  });

  test('execute refuses a stored ref no slice can carry before any request, and sends on a valid one', async () => {
    for (const ref of STALE_REFS) {
      const fetch = mockFetch([]);
      const result = await executeOneDrive(context(fetch, [{ ...alice, ref }]), TOOL.listFolder, {
        drive: ref,
      });
      expect(result.isError, ref).toBe(true);
      expect(JSON.stringify(result.content), ref).toContain('cannot be named in a slice');
      expect(fetch.calls, ref).toHaveLength(0);
    }
    const fetch = mockFetch([
      { method: 'GET', url: /\/me\/drive\/root\/children\?/, body: { value: [] } },
    ]);
    const result = await executeOneDrive(context(fetch, [alice]), TOOL.listFolder, {
      drive: alice.ref,
    });
    expect(result.isError).toBeFalsy();
    expect(fetch.calls).toHaveLength(1);
  });
});
