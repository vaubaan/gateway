/**
 * The identifier grammars of `outlook`, and the proof that a hostile
 * identifier is refused by the split (`parts`) and by `execute` alike, before any
 * request (ADR plugin-identifiers-one-grammar-for-classify-and-execute).
 */
import { describe, expect, test } from 'vitest';

import { ExecutorRefusal } from '@vaubaan/plugin-sdk';
import { mockFetch, refusalText } from '@vaubaan/plugin-sdk/testing';

import { parseAddress } from '../../src/address.ts';
import { executeOutlook } from '../../src/execute.ts';
import { segment } from '../../src/graph.ts';
import {
  folderRef,
  graphId,
  instantOf,
  localDateTime,
  mailboxRefOf,
  pathSegment,
  timeZoneName,
} from '../../src/identifiers.ts';
import { MAILBOX_TYPE, TOOL } from '../../src/identity.ts';
import outlookPlugin from '../../src/index.ts';
import { ACTION } from '../../src/parts.ts';
import { MESSAGE, context, mailbox, mission } from './fixtures.ts';

/**
 * The plugin's split, as the host calls it, on the mission of the examples: the account's root
 * first, as discovery lists it. Without the root every call is declined ROOT_UNKNOWN and the
 * proof would say nothing about the grammar.
 */
function partsOf(tool: string, args: Record<string, unknown>) {
  return outlookPlugin.parts(tool, args, mission);
}

const HOSTILE = [
  '..',
  '.',
  'a/../b',
  '../x',
  '%2e%2e',
  '..%2f',
  '%2f',
  'a/b',
  'a\nb',
  'r1?x=1#y',
  'a b',
  '*',
  '',
  'A'.repeat(513),
];

/** What breaks a URL path: a dot segment, a separator, an escape, a backslash, a control character. */
const PATH_HOSTILE = ['..', '../x', '%2e%2e', 'a/..', '%2fetc', '', '\u0000', 'a\\b'];

describe('grammars', () => {
  test('a Graph id: URL-safe base64, + and = kept, bounded', () => {
    expect(graphId('AAMkAGI2TG93AAA=')).toBe('AAMkAGI2TG93AAA=');
    expect(graphId('AAMk-A_b+c=')).toBe('AAMk-A_b+c=');
    for (const bad of HOSTILE) expect(graphId(bad), JSON.stringify(bad)).toBeNull();
  });

  test('a folder: a well-known name, read lower-cased, or a Graph id', () => {
    expect(folderRef('Inbox')).toBe('inbox');
    expect(folderRef('SentItems')).toBe('sentitems');
    expect(folderRef('AQMkADYAAAIBDAAAAA==')).toBe('AQMkADYAAAIBDAAAAA==');
    for (const bad of HOSTILE) expect(folderRef(bad), JSON.stringify(bad)).toBeNull();
  });

  test('a path segment is percent-encoded, never repaired', () => {
    expect(pathSegment('AAMk+A=')).toBe('AAMk%2BA%3D');
    for (const bad of ['', '.', '..', 'a/b', 'a?b', 'a#b', '%2e%2e', 'a\\b', 'a\nb']) {
      expect(pathSegment(bad), bad).toBeNull();
    }
  });

  test('a mailbox ref is the address, lower-cased, @ written ~', () => {
    expect(mailboxRefOf('Alice@Contoso.example')).toBe('alice~contoso.example');
  });

  test('times and time zones', () => {
    expect(instantOf('2026-11-05T09:00:00Z')).toBe(Date.parse('2026-11-05T09:00:00Z'));
    expect(instantOf('2026-11-05T09:00:00+01:00')).not.toBeNull();
    for (const bad of ['2026-11-05', '2026-11-05T09:00:00', 'today', 7]) {
      expect(instantOf(bad), String(bad)).toBeNull();
    }
    expect(localDateTime('2026-11-05T09:30')).toBe('2026-11-05T09:30:00');
    for (const bad of ['2026-11-05T24:00', '2026-11-05T09:30Z', '2026-02-30T09:00x']) {
      expect(localDateTime(bad), bad).toBeNull();
    }
    expect(timeZoneName('W. Europe Standard Time')).toBe('W. Europe Standard Time');
    expect(timeZoneName('Europe/Paris')).toBe('Europe/Paris');
    for (const bad of ['', 'Europe/Paris\n', 'a;b', '"UTC"', 'x'.repeat(65)]) {
      expect(timeZoneName(bad), bad).toBeNull();
    }
  });

  test('an address is exactly one address', () => {
    expect(parseAddress(' Bob@Contoso.example ')).toEqual({
      address: 'bob@contoso.example',
      local: 'bob',
      domain: 'contoso.example',
    });
    for (const bad of [
      'bob',
      'a@b',
      'a@@b.example',
      'a@b.example,c@d.example',
      'a..b@c.example',
      'Bob <b@c.example>',
    ]) {
      expect(parseAddress(bad), bad).toBeNull();
    }
  });
});

describe('hostile identifiers are refused by the split and by execute', () => {
  const cases: readonly [string, string, Record<string, unknown>, string][] = [
    [
      TOOL.getMessage,
      'message_id',
      {},
      'message_id: expected a Graph id (letters, digits, + = _ -).',
    ],
    [
      TOOL.getAttachment,
      'attachment_id',
      { message_id: MESSAGE },
      'attachment_id: expected a Graph id (letters, digits, + = _ -).',
    ],
    [
      TOOL.sendDraft,
      'draft_id',
      { to: ['bob@contoso.example'] },
      'draft_id: expected a Graph id (letters, digits, + = _ -).',
    ],
    [
      TOOL.moveMessage,
      'folder',
      { message_id: MESSAGE },
      'folder: expected a well-known folder name (inbox, archive…) or a folder id.',
    ],
    [
      TOOL.createFolder,
      'parent',
      { name: 'x' },
      'parent: expected a well-known folder name (inbox, archive…) or a folder id.',
    ],
    [
      TOOL.searchMessages,
      'folder',
      { query: 'from:bob@contoso.example' },
      'folder: expected a well-known folder name (inbox, archive…) or a folder id.',
    ],
    [
      TOOL.getEvent,
      'event_id',
      { calendar: 'default' },
      'event_id: expected a Graph id (letters, digits, + = _ -).',
    ],
    [
      TOOL.listEvents,
      'calendar',
      { start: '2026-11-05T00:00:00Z', end: '2026-11-06T00:00:00Z' },
      'calendar: expected "default" or a calendar id from outlook__list_calendars.',
    ],
  ];

  test('a valid message id is the mailbox read, the root being there', () => {
    expect(partsOf(TOOL.getMessage, { message_id: MESSAGE })).toEqual({
      parts: [
        { type: MAILBOX_TYPE, resource: mailbox.ref, action: ACTION.readMailbox },
        { type: MAILBOX_TYPE, resource: mailbox.ref, action: ACTION.readAnySender },
      ],
    });
  });

  for (const [tool, argument, rest, declined] of cases) {
    test.each(HOSTILE)(`${tool} ${argument} %j`, async (value) => {
      const args = { ...rest, [argument]: value };
      expect(partsOf(tool, args)).toEqual({ declined });
      const fetch = mockFetch([]);
      expect(await refusalText(executeOutlook(context(fetch, mission), tool, args))).toBe(declined);
      expect(fetch.calls).toHaveLength(0);
    });
  }

  // A mailbox is not read by a grammar: a value without '@' is looked up among the mission's
  // mailboxes, and refused as an unknown one.
  test.each(HOSTILE.filter((v) => v !== ''))('mailbox %j', async (value) => {
    const declined = `'${value.slice(0, 120)}' is not a known mailbox`;
    expect(partsOf(TOOL.listFolders, { mailbox: value })).toEqual({
      declined,
      unknown: { type: MAILBOX_TYPE, ref: value },
    });
    const fetch = mockFetch([]);
    expect(
      await refusalText(
        executeOutlook(context(fetch, mission), TOOL.listFolders, { mailbox: value }),
      ),
    ).toBe(declined);
    expect(fetch.calls).toHaveLength(0);
  });

  test('an accepted id names exactly the split message, percent-encoded', async () => {
    const id = 'AAMk+A=';
    const fetch = mockFetch([{ method: 'GET', url: () => true, body: { id } }]);
    await executeOutlook(context(fetch, mission), TOOL.getMessage, { message_id: id });
    expect(fetch.calls).toHaveLength(1);
    expect(new URL(fetch.calls[0]!.url).pathname).toBe('/v1.0/me/messages/AAMk%2BA%3D');
  });
});

// The grammar refuses every PATH_HOSTILE value before execute builds a URL, and no route of
// src reaches the segment check past it (a module mock is not allowed in the shared project):
// pathSegment is proved alone here, on its own (handbook: the split of roles).
describe('pathSegment alone holds the URL path', () => {
  test.each(PATH_HOSTILE)('pathSegment(%j) is null', (value) => {
    expect(pathSegment(value)).toBeNull();
  });

  test("a well-formed-but-wrong 'a b' goes through, percent-encoded: the grammar is the shape barrier", () => {
    expect(pathSegment('a b')).toBe('a%20b');
  });

  test.each(PATH_HOSTILE)('the wrapper execute calls refuses %j as not a path segment', (value) => {
    // The wrapper throws before the request URL exists, hence before any fetch.
    expect(() => segment(value, 'message_id')).toThrow(
      new ExecutorRefusal('message_id: not a path segment.'),
    );
  });
});
