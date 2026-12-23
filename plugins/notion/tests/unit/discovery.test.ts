/**
 * Discovery : the workspace (the root), the teamspaces the person joined (not one in the
 * trash, not one they have not joined), then Private ; the ten-teamspace limit is logged and
 * flags the list as cut.
 */
import { describe, expect, test, vi } from 'vitest';

import { discoveredList } from '@vaubaan/plugin-sdk';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';

import {
  discoverNotionResources,
  joinedTeamspaces,
  privateResource,
  workspaceOf,
} from '../../src/discovery.ts';
import { NOTION_MCP_URL } from '../../src/identity.ts';
import {
  ENGINEERING,
  SALES,
  TOKEN,
  WORKSPACE,
  context,
  rpcOf,
  structured,
  worldFetch,
} from './fixtures.ts';

describe('discovery', () => {
  test('the workspace first, one resource per joined teamspace under it, then Private', async () => {
    const fetch = worldFetch();
    const listed = await discoverNotionResources(context(fetch));
    // Notion said it had no more: a whole list.
    expect(Array.isArray(listed)).toBe(true);
    const { resources } = discoveredList(listed);
    expect(resources.map((r) => [r.ref, r.type, r.parent, r.displayName])).toEqual([
      [WORKSPACE, 'workspace', undefined, 'Acme'],
      [ENGINEERING, 'space', WORKSPACE, 'Engineering'],
      [SALES, 'space', WORKSPACE, 'Sales'],
      ['private', 'space', WORKSPACE, 'Private'],
    ]);
    expect(resources.at(-1)).toEqual(privateResource(WORKSPACE));
    expect(fetch.calls[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(rpcOf(fetch.calls[0]!).params?.name).toBe('notion-get-self');
    expect(rpcOf(fetch.calls[1]!).params?.name).toBe('notion-get-teams');
  });

  test('the workspace of notion-get-self, in any of the shapes read; no id, no workspace', () => {
    const bare = WORKSPACE.replaceAll('-', '');
    expect(workspaceOf({ workspace_id: bare, workspace_name: ' Acme ' })).toEqual({
      id: WORKSPACE,
      name: 'Acme',
    });
    expect(workspaceOf({ workspaceId: WORKSPACE })).toEqual({ id: WORKSPACE, name: null });
    expect(workspaceOf({ workspace: { id: '../x', name: 'Acme' } })).toBeNull();
    expect(workspaceOf('Acme')).toBeNull();
  });

  test('no workspace id in notion-get-self: discovery stops, it never invents a root', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: NOTION_MCP_URL,
        respond: (call) => ({
          jsonrpc: '2.0',
          id: rpcOf(call).id ?? null,
          result: structured({ user: { id: ENGINEERING } }),
        }),
      },
    ]);
    await expect(discoverNotionResources(context(fetch))).rejects.toThrow(
      'Notion MCP server, tool notion-get-self: no workspace id in the answer',
    );
  });

  test('an id outside the grammar, a duplicate or a team in the trash is skipped', () => {
    expect(
      joinedTeamspaces(
        {
          joinedTeams: [
            { id: '../x', name: 'Bad' },
            { id: ENGINEERING.replaceAll('-', '').toUpperCase(), name: '  Eng  ' },
            { id: ENGINEERING, name: 'Again' },
            { id: SALES, name: 'Sales', in_trash: true },
          ],
        },
        WORKSPACE,
      ).map((r) => [r.ref, r.displayName]),
    ).toEqual([[ENGINEERING, 'Eng']]);
    expect(joinedTeamspaces(null, WORKSPACE)).toEqual([]);
  });

  test('more than ten joined teamspaces : a warning, and the ten Notion listed, flagged as cut', async () => {
    const warn = vi.fn();
    const fetch = mockFetch([
      {
        method: 'POST',
        url: NOTION_MCP_URL,
        respond: (call) => ({
          jsonrpc: '2.0',
          id: rpcOf(call).id ?? null,
          result:
            rpcOf(call).params?.name === 'notion-get-self'
              ? structured({ workspace_id: WORKSPACE })
              : structured({ joinedTeams: [{ id: ENGINEERING, name: 'Eng' }], hasMore: true }),
        }),
      },
    ]);
    const resources = await discoverNotionResources({
      ...context(fetch),
      logger: { warn, info: vi.fn(), debug: vi.fn(), error: vi.fn() },
    });
    expect(resources).toMatchObject({ truncated: true });
    expect(discoveredList(resources).resources).toHaveLength(3);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/at most ten/));
  });
});
