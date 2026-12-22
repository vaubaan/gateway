/**
 * The identifier grammars of `google-drive`, and the proof that a hostile
 * identifier is refused by the split (`parts()`) and by `execute` alike, before any
 * request (ADR plugin-identifiers-one-grammar-for-classify-and-execute).
 */
import { ExecutorRefusal } from '@vaubaan/plugin-sdk';
import { describe, expect, test } from 'vitest';

import { mockFetch, refusalText, type MockFetch } from '@vaubaan/plugin-sdk/testing';

import { executeGoogleDrive, fileUrl } from '../../src/execute.ts';
import {
  accountAddress,
  driveRefFromArgument,
  fileId,
  itemName,
  pathSegment,
  textMimeType,
} from '../../src/identifiers.ts';
import { EXAMPLE_ACCOUNT } from '../../src/examples.ts';
import { DRIVE_TYPE, TOOL } from '../../src/identity.ts';
import { googleDrivePlugin, splitRef } from '../../src/index.ts';
import { ACTION } from '../../src/parts.ts';
import { ANY_DRIVE, DOC_ID, alice, context, requestOf } from './fixtures.ts';

const HOSTILE = ['..', '../x', '%2e%2e', 'a/..', '%2fetc', 'a b', '*', ''];

/** What breaks a URL path: a dot segment, a separator, an escape, a backslash, a control character. */
const PATH_HOSTILE = ['..', '../x', '%2e%2e', 'a/..', '%2fetc', '', '\u0000', 'a\\b'];

describe('grammars', () => {
  test('a Drive id is letters, digits, _ and -; root is one', () => {
    expect(fileId('1AbCdEfGh_ijk-LmN')).toBe('1AbCdEfGh_ijk-LmN');
    expect(fileId('root')).toBe('root');
    for (const bad of HOSTILE) expect(fileId(bad), bad).toBeNull();
  });

  test('a path segment is percent-encoded, never repaired', () => {
    expect(pathSegment('1AbC_d-E')).toBe('1AbC_d-E');
    for (const bad of ['', '.', '..', 'a/b', 'a?b', 'a#b', '%2e%2e', 'a\\b', 'a\nb']) {
      expect(pathSegment(bad), bad).toBeNull();
    }
  });

  test('a drive is named by its ref or by its address', () => {
    expect(driveRefFromArgument('alice~acme.example')).toBe('alice~acme.example');
    expect(driveRefFromArgument('Alice@Acme.example')).toBe('alice~acme.example');
    for (const bad of ['alice', 'a~b', 'a..b~c.example', '../x', '']) {
      expect(driveRefFromArgument(bad), bad).toBeNull();
    }
    expect(accountAddress(' Bob@Acme.Example ')).toBe('bob@acme.example');
  });

  // readDriveCall matches a resource by the ref this answers: its folder needs no check of its own.
  test('a folder ref names a folder id, never root', () => {
    expect(driveRefFromArgument('alice~acme.example/1AbC_d-E')).toBe('alice~acme.example/1AbC_d-E');
    const values = [
      'alice~acme.example/root',
      'Alice@Acme.example/root',
      'alice~acme.example/',
      'alice~acme.example//1AbC',
      'alice~acme.example/1AbC/2DeF',
      'alice~acme.example/..',
      'alice~acme.example/%2F',
      'alice@acme.example/a b',
      ...HOSTILE.map((bad) => `alice~acme.example/${bad}`),
    ];
    for (const value of values) {
      const ref = driveRefFromArgument(value);
      if (ref === null) continue;
      const { folder } = splitRef(ref);
      expect(folder !== null && fileId(folder) === folder && folder !== 'root', value).toBe(true);
    }
    for (const value of [
      'alice~acme.example/root',
      'Alice@Acme.example/root',
      'alice~acme.example/',
    ]) {
      expect(driveRefFromArgument(value), value).toBeNull();
    }
  });

  test('names and types', () => {
    expect(itemName('Rapport Q3.md')).toBe('Rapport Q3.md');
    for (const bad of ['', '.', '..', 'a\nb', 'x'.repeat(256)]) expect(itemName(bad)).toBeNull();
    expect(textMimeType('text/markdown')).toBe('text/markdown');
    expect(textMimeType('application/json')).toBe('application/json');
    for (const bad of ['application/pdf', 'image/png', 'text', 'text/x;evil']) {
      expect(textMimeType(bad), bad).toBeNull();
    }
  });
});

describe('hostile identifiers are refused by the split and by execute', () => {
  // The account's root comes first, as discovery lists it: without it every call is
  // declined ROOT_UNKNOWN and the proof would say nothing about the grammar. Execute runs on
  // the same resources.
  const resources = [EXAMPLE_ACCOUNT, alice];
  const run = (fetch: MockFetch, tool: string, args: Record<string, unknown>) =>
    executeGoogleDrive(context(fetch, resources), tool, args);

  test('a valid file id on the drive is one part, the root being there', () => {
    expect(
      googleDrivePlugin.parts(TOOL.readFile, { drive: alice.ref, fileId: DOC_ID }, resources),
    ).toEqual({ parts: [{ type: DRIVE_TYPE, resource: alice.ref, action: ACTION.read }] });
  });

  test('a valid file id reaches Drive with the same resources, the id as its path segment', async () => {
    const fetch = mockFetch([ANY_DRIVE]);
    const result = await run(fetch, TOOL.readFile, { drive: alice.ref, fileId: DOC_ID });
    expect(result.isError).toBeUndefined();
    expect(requestOf(fetch.calls[0]!)).toMatchObject({
      method: 'GET',
      path: `/drive/v3/files/${DOC_ID}`,
    });
  });

  test.each(HOSTILE)('fileId %j', async (value) => {
    const args = { drive: alice.ref, fileId: value };
    expect(googleDrivePlugin.parts(TOOL.readFile, args, resources)).toEqual({
      declined: 'fileId: expected a Drive file id.',
    });
    const fetch = mockFetch([]);
    expect(await refusalText(run(fetch, TOOL.readFile, args))).toBe(
      'fileId: expected a Drive file id.',
    );
    expect(fetch.calls).toHaveLength(0);
  });

  test.each(['..', '%2e%2e', '%2f', '../'])('folderId %j', async (value) => {
    for (const [tool, arg] of [
      [TOOL.listFolder, 'folderId'],
      [TOOL.uploadFile, 'folderId'],
      [TOOL.createFolder, 'parentId'],
    ] as const) {
      const args = { drive: alice.ref, [arg]: value, name: 'n', content: 'c' };
      const own =
        tool === TOOL.listFolder
          ? { drive: alice.ref, [arg]: value }
          : tool === TOOL.createFolder
            ? { drive: alice.ref, [arg]: value, name: 'n' }
            : args;
      expect(googleDrivePlugin.parts(tool, own, resources), tool).toEqual({
        declined: `${arg}: expected a folder id or 'root'.`,
      });
      const fetch = mockFetch([]);
      expect(await refusalText(run(fetch, tool, own)), tool).toBe(
        `${arg}: expected a folder id or 'root'.`,
      );
      expect(fetch.calls).toHaveLength(0);
    }
  });

  test('a drive outside the mission and an undeclared argument are refused', async () => {
    for (const [args, outcome] of [
      [
        { drive: 'carol~acme.example' },
        {
          declined: "'carol~acme.example' is not a known drive",
          unknown: { type: DRIVE_TYPE, ref: 'carol~acme.example' },
        },
      ],
      [
        { recursive: true },
        { declined: "recursive: not an argument of 'google_drive__list_folder'." },
      ],
    ] as const) {
      expect(googleDrivePlugin.parts(TOOL.listFolder, args, resources)).toEqual(outcome);
      const fetch = mockFetch([]);
      expect(await refusalText(run(fetch, TOOL.listFolder, args))).toBe(outcome.declined);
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
    expect(() => fileUrl(value)).toThrow(new ExecutorRefusal('fileId: not a path segment.'));
  });
});
