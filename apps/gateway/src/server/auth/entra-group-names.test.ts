/**
 * The Graph read of an Entra ID member's group names (intent "See my directory's teams by
 * their names"), against an in-process Graph: the request Graph's OData cast needs, the
 * pages, a group without a name, and every failure a warning, never a refusal of the
 * sign-in. No network.
 */
import { describe, expect, it } from 'vitest';

import {
  GRAPH_GROUPS_URL,
  GRAPH_MAX_PAGES,
  GRAPH_TIMEOUT_MS,
  readEntraGroupNames,
} from './entra-group-names';
import type { CustomFetch } from './relying-party';

const TOKEN = 'graph-access-token-for-tests';
const G1 = '11111111-1111-1111-1111-111111111111';
const G2 = '22222222-2222-2222-2222-222222222222';

interface Asked {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly signal: AbortSignal | undefined;
}

function graph(answer: (url: string, index: number) => Response | Promise<Response>): {
  fetch: CustomFetch;
  asked: Asked[];
} {
  const asked: Asked[] = [];
  const fetch: CustomFetch = (url, init) => {
    asked.push({ url, headers: { ...init.headers }, signal: init.signal });
    return Promise.resolve(answer(url, asked.length - 1));
  };
  return { fetch, asked };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('readEntraGroupNames — the names of a member’s Entra ID groups, read at sign-in', () => {
  it('asks Graph for the groups with the sign-in’s token, ConsistencyLevel eventual and $count', async () => {
    const { fetch, asked } = graph(() => json({ value: [{ id: G1, displayName: 'Platform' }] }));
    const read = await readEntraGroupNames(TOKEN, fetch);
    expect(read).toEqual({
      read: { kind: 'answered', names: new Map([[G1, 'Platform']]) },
      warnings: [],
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]?.url).toBe(GRAPH_GROUPS_URL);
    expect(GRAPH_GROUPS_URL).toBe(
      'https://graph.microsoft.com/v1.0/me/transitiveMemberOf/microsoft.graph.group?$select=id,displayName&$top=999&$count=true',
    );
    expect(asked[0]?.headers).toMatchObject({
      authorization: `Bearer ${TOKEN}`,
      consistencylevel: 'eventual',
    });
    expect(asked[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(GRAPH_TIMEOUT_MS).toBeLessThanOrEqual(5_000);
  });

  it('follows @odata.nextLink across pages', async () => {
    const next =
      'https://graph.microsoft.com/v1.0/me/transitiveMemberOf/microsoft.graph.group?$skiptoken=abc';
    const { fetch, asked } = graph((_url, index) =>
      index === 0
        ? json({ value: [{ id: G1, displayName: 'Platform' }], '@odata.nextLink': next })
        : json({ value: [{ id: G2, displayName: 'Security' }] }),
    );
    const read = await readEntraGroupNames(TOKEN, fetch);
    expect(asked.map((a) => a.url)).toEqual([GRAPH_GROUPS_URL, new URL(next).href]);
    expect(read.read).toEqual({
      kind: 'answered',
      names: new Map([
        [G1, 'Platform'],
        [G2, 'Security'],
      ]),
    });
  });

  it('never sends the token to a nextLink outside Graph', async () => {
    const { fetch, asked } = graph(() =>
      json({
        value: [{ id: G1, displayName: 'Platform' }],
        '@odata.nextLink': 'https://evil.example/x',
      }),
    );
    await readEntraGroupNames(TOKEN, fetch);
    expect(asked).toHaveLength(1);
  });

  it(`stops after ${GRAPH_MAX_PAGES} pages, with the groups read so far and a warning`, async () => {
    let n = 0;
    const { fetch, asked } = graph(() =>
      json({
        value: [{ id: `group-${n++}`, displayName: 'G' }],
        '@odata.nextLink': `https://graph.microsoft.com/v1.0/next?page=${n}`,
      }),
    );
    const read = await readEntraGroupNames(TOKEN, fetch);
    expect(asked).toHaveLength(GRAPH_MAX_PAGES);
    expect(read.read?.kind).toBe('answered');
    expect(read.warnings).toEqual([
      `Entra ID group names: more than ${GRAPH_MAX_PAGES} pages, the rest not read`,
    ]);
  });

  it('reads a group Graph returns with a null displayName as a group without a name (User.Read only)', async () => {
    const { fetch } = graph(() =>
      json({
        value: [
          { id: G1, displayName: null },
          { id: G2, displayName: '  ' },
        ],
      }),
    );
    const read = await readEntraGroupNames(TOKEN, fetch);
    expect(read.read).toEqual({
      kind: 'answered',
      names: new Map([
        [G1, null],
        [G2, null],
      ]),
    });
  });

  it('a 401 or a 403 is a refusal and a warning: the groups whose name is unknown become not readable', async () => {
    for (const status of [401, 403]) {
      const { fetch } = graph(() =>
        json({ error: { code: 'Authorization_RequestDenied' } }, status),
      );
      const read = await readEntraGroupNames(TOKEN, fetch);
      expect(read.read).toEqual({ kind: 'refused' });
      expect(read.warnings).toEqual([
        `Entra ID group names not readable: Microsoft Graph answered ${status} (the app registration lacks User.Read, or the tenant has not consented to it)`,
      ]);
    }
  });

  it('a 5xx, a timeout or a network error is a warning and writes nothing: the last name read stays', async () => {
    const down = await readEntraGroupNames(TOKEN, graph(() => json({}, 503)).fetch);
    expect(down).toEqual({
      warnings: ['Entra ID group names not read: Microsoft Graph answered 503'],
    });
    const timeout = await readEntraGroupNames(
      TOKEN,
      graph(() => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }).fetch,
    );
    expect(timeout.read).toBeUndefined();
    expect(timeout.warnings[0]).toMatch(/^Entra ID group names not read: .*timeout/);
    const garbled = await readEntraGroupNames(
      TOKEN,
      graph(() => new Response('<html>', { status: 200 })).fetch,
    );
    expect(garbled).toEqual({
      warnings: ['Entra ID group names not read: Microsoft Graph answered no list'],
    });
  });

  it('without an access token, asks nothing and warns', async () => {
    const { fetch, asked } = graph(() => json({ value: [] }));
    expect(await readEntraGroupNames(undefined, fetch)).toEqual({
      warnings: ['Entra ID group names not read: the sign-in gave no access token'],
    });
    expect(asked).toEqual([]);
  });

  it('never puts the token in a warning', async () => {
    const answers = [
      () => json({}, 500),
      () => json({}, 403),
      () => {
        throw new Error('socket hang up');
      },
    ];
    for (const answer of answers) {
      const read = await readEntraGroupNames(TOKEN, graph(answer).fetch);
      expect(read.warnings.join('\n')).not.toContain(TOKEN);
    }
  });
});
