/**
 * What the split of the `context7` plugin refuses (handbook): an unknown tool, an alias of the
 * upstream server or an invented argument, a malformed library id, a malformed free text.
 * `parts` and `execute` read a call with the same `readCall` (`src/call.ts`).
 */
import { describe, expect, test } from 'vitest';

import {
  MALFORMED_LIBRARY_ID,
  TOOL,
  TOOL_PREFIX,
  libraryId,
  malformedText,
  partsOfContext7,
} from '../../src/index.ts';
import { index } from './support.ts';

/** The parts of a call that splits; it throws on a decline. */
function parts(tool: string, args: Record<string, unknown>): readonly unknown[] {
  const out = partsOfContext7(tool, args, [index]);
  if ('declined' in out) throw new Error(out.declined);
  return out.parts;
}

function denial(tool: string, args: Record<string, unknown>): string {
  const out = partsOfContext7(tool, args, [index]);
  if (!('declined' in out)) throw new Error(`split: ${JSON.stringify(out.parts)}`);
  return out.declined;
}

const QUERY = 'middleware matcher';

describe('partsOfContext7 — refusals', () => {
  test('an unknown tool', () => {
    const unknown = `${TOOL_PREFIX}add-library`;
    expect(denial(unknown, {})).toBe(`unknown tool '${unknown}'`);
    expect(denial('railway__whoami', {})).toBe("unknown tool 'railway__whoami'");
  });

  test('every upstream alias and an invented argument are refused as undeclared', () => {
    const cases: Array<[string, Record<string, unknown>, string]> = [
      [TOOL.queryDocs, { libraryName: '/evil/lib', query: QUERY }, 'libraryName'],
      [TOOL.queryDocs, { libraryId: '/vercel/next.js', userQuery: QUERY }, 'userQuery'],
      [TOOL.queryDocs, { libraryId: '/vercel/next.js', question: QUERY }, 'question'],
      [
        TOOL.queryDocs,
        { context7CompatibleLibraryID: '/evil/lib', query: QUERY },
        'context7CompatibleLibraryID',
      ],
      [TOOL.queryDocs, { libraryID: '/evil/lib', query: QUERY }, 'libraryID'],
      [TOOL.queryDocs, { libraryId: '/vercel/next.js', query: QUERY, tokens: 10000 }, 'tokens'],
      [TOOL.resolveLibraryId, { libraryName: 'Next.js', userQuery: QUERY }, 'userQuery'],
      [
        TOOL.resolveLibraryId,
        { libraryName: 'Next.js', query: QUERY, libraryId: '/x/y' },
        'libraryId',
      ],
    ];
    for (const [tool, args, name] of cases) {
      expect(denial(tool, args)).toBe(
        `${name}: not an argument of '${tool}' — nothing reads it, so it is not sent.`,
      );
    }
    // An argument given as `undefined` is absent.
    expect(
      parts(TOOL.queryDocs, { libraryId: '/vercel/next.js', query: QUERY, extra: undefined }),
    ).toHaveLength(1);
  });

  test('a malformed library id', () => {
    const hostile: unknown[] = [
      '..',
      '.',
      '/a/../b',
      '/a/./b',
      '/..',
      '/a/..',
      '%2e%2e',
      '/a/%2e%2e',
      '..%2f',
      '/a%2fb',
      '/a/*',
      '/a/b?x=1#y',
      '/a\\b',
      '/a/b\n',
      '/a/ b',
      '',
      '/',
      '//a',
      '/a/',
      'vercel/next.js',
      '/a/b/c/d/e',
      `/${'x'.repeat(500)}`,
      42,
      null,
      ['/vercel/next.js'],
    ];
    for (const value of hostile) {
      expect(
        denial(TOOL.queryDocs, { libraryId: value, query: QUERY }),
        JSON.stringify(value),
      ).toBe(MALFORMED_LIBRARY_ID);
    }
    expect(denial(TOOL.queryDocs, { query: QUERY })).toBe(MALFORMED_LIBRARY_ID);
    // 500 characters is the limit, not beyond.
    expect(parts(TOOL.queryDocs, { libraryId: `/${'x'.repeat(499)}`, query: QUERY })).toHaveLength(
      1,
    );
  });

  test('a free text that is missing, empty, too long or not a string', () => {
    const long = 'x'.repeat(501);
    expect(denial(TOOL.queryDocs, { libraryId: '/vercel/next.js' })).toBe(malformedText('query'));
    expect(denial(TOOL.queryDocs, { libraryId: '/vercel/next.js', query: '' })).toBe(
      malformedText('query'),
    );
    expect(denial(TOOL.queryDocs, { libraryId: '/vercel/next.js', query: long })).toBe(
      malformedText('query'),
    );
    expect(denial(TOOL.queryDocs, { libraryId: '/vercel/next.js', query: 7 })).toBe(
      malformedText('query'),
    );
    expect(
      denial(TOOL.queryDocs, { libraryId: '/vercel/next.js', query: QUERY, language: '' }),
    ).toBe(malformedText('language'));
    expect(
      denial(TOOL.queryDocs, { libraryId: '/vercel/next.js', query: QUERY, language: 3 }),
    ).toBe(malformedText('language'));
    expect(denial(TOOL.resolveLibraryId, { query: QUERY })).toBe(malformedText('libraryName'));
    expect(denial(TOOL.resolveLibraryId, { libraryName: long, query: QUERY })).toBe(
      malformedText('libraryName'),
    );
    expect(denial(TOOL.resolveLibraryId, { libraryName: 'Next.js' })).toBe(malformedText('query'));
    // 500 characters is accepted.
    expect(
      parts(TOOL.resolveLibraryId, { libraryName: 'Next.js', query: 'x'.repeat(500) }),
    ).toHaveLength(1);
  });
});

describe('libraryId — linear on hostile input (the detect-redos suppression)', () => {
  // Each repetition of the pattern starts with '/', which its segment class does
  // not hold, so a string splits one way only; the length is capped at 500 first.
  const hostile = [
    `/${'a'.repeat(498)}!`,
    `${'/a'.repeat(249)}/!`,
    `${'/.'.repeat(250)}`,
    `/${'a'.repeat(50_000)}`,
  ];

  test.each(hostile.map((value, index) => [index, value] as const))(
    'refuses hostile id %i at once',
    (_index, value) => {
      const started = performance.now();
      expect(libraryId(value)).toBeNull();
      expect(performance.now() - started).toBeLessThan(250);
    },
  );
});
