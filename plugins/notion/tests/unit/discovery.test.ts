/**
 * Discovery : the teamspaces the person joined (not one in the trash, not one
 * they have not joined), then Private ; the ten-teamspace limit is logged.
 */
import { describe, expect, test, vi } from 'vitest';

import { mockFetch } from '@vaubaan/plugin-sdk/testing';

import {
  PRIVATE_RESOURCE,
  discoverNotionResources,
  joinedTeamspaces,
} from '../../src/discovery.ts';
import { NOTION_MCP_URL } from '../../src/identity.ts';
import { ENGINEERING, SALES, TOKEN, context, rpcOf, structured, worldFetch } from './fixtures.ts';

describe('discovery', () => {
  test('one resource per joined teamspace, then Private', async () => {
    const fetch = worldFetch();
    const resources = await discoverNotionResources(context(fetch));
    expect(resources.map((r) => [r.ref, r.displayName])).toEqual([
      [ENGINEERING, 'Engineering'],
      [SALES, 'Sales'],
      ['private', 'Private'],
    ]);
    expect(resources.at(-1)).toEqual(PRIVATE_RESOURCE);
    expect(fetch.calls[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(rpcOf(fetch.calls[0]!).params?.name).toBe('notion-get-teams');
  });

  test('an id outside the grammar, a duplicate or a team in the trash is skipped', () => {
    expect(
      joinedTeamspaces({
        joinedTeams: [
          { id: '../x', name: 'Bad' },
          { id: ENGINEERING.replaceAll('-', '').toUpperCase(), name: '  Eng  ' },
          { id: ENGINEERING, name: 'Again' },
          { id: SALES, name: 'Sales', in_trash: true },
        ],
      }).map((r) => [r.ref, r.displayName]),
    ).toEqual([[ENGINEERING, 'Eng']]);
    expect(joinedTeamspaces(null)).toEqual([]);
  });

  test('more than ten joined teamspaces : a warning, and the ten Notion listed', async () => {
    const warn = vi.fn();
    const fetch = mockFetch([
      {
        method: 'POST',
        url: NOTION_MCP_URL,
        respond: (call) => ({
          jsonrpc: '2.0',
          id: rpcOf(call).id ?? null,
          result: structured({ joinedTeams: [{ id: ENGINEERING, name: 'Eng' }], hasMore: true }),
        }),
      },
    ]);
    const resources = await discoverNotionResources({
      ...context(fetch),
      logger: { warn, info: vi.fn(), debug: vi.fn(), error: vi.fn() },
    });
    expect(resources).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/at most ten/));
  });
});
