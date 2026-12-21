/**
 * Shared fixtures of the `notion` tests : two teamspaces and Private, an
 * execution context with an OAuth credential, and a mock of Notion's MCP
 * server that answers the placing tools (`notion-fetch`,
 * `notion-list-private-pages`, `notion-search` by teamspace,
 * `notion-get-teams`) from a small world of pages, in the shapes observed on
 * 2026-12-03, and records every other `tools/call`.
 */
import type { ExecuteContext, Resource } from '@vaubaan/plugin-sdk';
import type { MockFetch, MockRoute, RecordedCall } from '@vaubaan/plugin-sdk/testing';
import { mockFetch, executeContextOf } from '@vaubaan/plugin-sdk/testing';

import { NOTION_MCP_URL, PRIVATE_REF, SERVICE_ID } from '../../src/identity.ts';
import underTest from '../../src/index.ts';

export const TOKEN = 'notion-access-token-1234567890';

const id = (digit: string) =>
  `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const url = (page: string) => `https://app.notion.com/p/${page.replaceAll('-', '')}`;

/** Two teamspaces of the workspace ; the mission holds ENGINEERING. */
export const ENGINEERING = id('1');
export const SALES = id('2');
/** Pages : a top page of ENGINEERING and one under it, a top page of SALES, a private page and one under it. */
export const ENG_TOP = id('3');
export const ENG_DEEP = id('4');
export const SALES_TOP = id('5');
export const PRIVATE_TOP = id('6');
export const PRIVATE_DEEP = id('7');
/** A page Notion places nowhere : an empty ancestor path and absent from every search. */
export const LOST = id('8');
/** A database of ENGINEERING and its data source. */
export const DB = id('9');
export const DS = id('a');
export const DISCUSSION = id('b');
export const COMMENT = id('c');
/** The workspace, the root (SDK 6). */
export const WORKSPACE = id('d');

export const engineering: Resource = {
  service: SERVICE_ID,
  ref: ENGINEERING,
  type: 'space',
  parent: WORKSPACE,
  displayName: 'Engineering',
  metadata: { kind: 'teamspace', role: 'member' },
};
export const sales: Resource = {
  service: SERVICE_ID,
  ref: SALES,
  type: 'space',
  parent: WORKSPACE,
  displayName: 'Sales',
  metadata: { kind: 'teamspace', role: 'member' },
};
export const privatePages: Resource = {
  service: SERVICE_ID,
  ref: PRIVATE_REF,
  type: 'space',
  parent: WORKSPACE,
  displayName: 'Private',
  metadata: { kind: 'private' },
};

interface Page {
  readonly id: string;
  readonly title: string;
  /** Nearest first ; the last is the top page. */
  readonly ancestors: readonly string[];
  /** Where Notion's search places it ; `null` : nowhere. */
  readonly teamspace: string | null;
  readonly dataSources?: readonly string[];
}

export const PAGES: readonly Page[] = [
  { id: ENG_TOP, title: 'Roadmap', ancestors: [], teamspace: ENGINEERING },
  { id: ENG_DEEP, title: 'Q3 plan', ancestors: [ENG_TOP], teamspace: ENGINEERING },
  { id: DB, title: 'Tasks', ancestors: [ENG_TOP], teamspace: ENGINEERING, dataSources: [DS] },
  { id: SALES_TOP, title: 'Pipeline', ancestors: [], teamspace: SALES },
  { id: PRIVATE_TOP, title: 'Todo', ancestors: [], teamspace: null },
  { id: PRIVATE_DEEP, title: 'Ideas', ancestors: [PRIVATE_TOP], teamspace: null },
  { id: LOST, title: 'v1.1', ancestors: [], teamspace: null },
];
const PRIVATE_TOPS = [PRIVATE_TOP];

/**
 * The text `notion-fetch` answers for a page, in the shape observed on 2026-12-03 ;
 * a database's data sources as Notion wrote them on 2026-12-03 (`{{collection://…}}`).
 */
export function fetchText(page: Page): string {
  const path = page.ancestors
    .map((a, i) => `<ancestor-${i + 2}-page url="${url(a)}" title=""/>`)
    .join('\n');
  const sources = (page.dataSources ?? [])
    .map((d) => `<data-source url="{{collection://${d}}}">\n</data-source>`)
    .join('\n');
  return `Here is the result of "fetch" for the Page with URL ${url(page.id)}:\n<page url="${url(page.id)}">\n<ancestor-path>${path}</ancestor-path>\n<data-sources>\n${sources}\n</data-sources>\n<content>…</content>\n</page>`;
}

/** The JSON-RPC request a recorded call carried. */
export function rpcOf(call: RecordedCall): {
  readonly id?: number;
  readonly method: string;
  readonly params?: { readonly name?: string; readonly arguments?: Record<string, unknown> };
} {
  return call.json as ReturnType<typeof rpcOf>;
}

/** A tool result whose structured content is `value`, with the same JSON as text. */
export function structured(value: Record<string, unknown>): Record<string, unknown> {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
}

/** A tool result of one text block. */
export function textResult(text: string): { content: { type: 'text'; text: string }[] } {
  return { content: [{ type: 'text', text }] };
}

/** How the mock answers a `tools/call` it does not model : the forwarded call's echo. */
export type Answer = (name: string, args: Record<string, unknown>) => unknown;

const echo: Answer = (name) => textResult(`done: ${name}`);

/** What Notion's MCP server answers to one `tools/call`. */
export function answerOf(name: string, args: Record<string, unknown>, other: Answer): unknown {
  const byId = (value: unknown) =>
    PAGES.find(
      (p) => typeof value === 'string' && value.replaceAll('-', '') === p.id.replaceAll('-', ''),
    );
  switch (name) {
    case 'notion-fetch': {
      const page = byId(args.id);
      if (!page) return { ...textResult('Could not find page'), isError: true };
      return structured({
        title: page.title,
        url: url(page.id),
        text: fetchText(page),
        metadata: { type: 'page' },
      });
    }
    case 'notion-list-private-pages':
      return structured({
        results: PRIVATE_TOPS.map((p) => ({
          type: 'page',
          url: `${url(p)}?pvs=204`,
          title: 'Todo',
        })),
      });
    case 'notion-search': {
      if (typeof args.teamspace_id !== 'string') return other(name, args);
      const hits = PAGES.filter(
        (p) => p.teamspace === args.teamspace_id && p.title === args.query,
      ).map((p) => ({ id: p.id, title: p.title, url: url(p.id), type: 'page' }));
      return structured({ results: hits, type: 'workspace_search' });
    }
    case 'notion-get-self':
      return structured({ workspace: { id: WORKSPACE, name: 'Acme' }, user: { id: id('0') } });
    case 'notion-get-teams':
      return structured({
        joinedTeams: [
          { type: 'team', id: ENGINEERING, name: 'Engineering', in_trash: false, role: 'member' },
          { type: 'team', id: SALES, name: 'Sales', in_trash: false, role: 'owner' },
          { type: 'team', id: id('f'), name: 'Old', in_trash: true, role: 'owner' },
        ],
        otherTeams: [{ type: 'team', id: id('e'), name: 'Legal', in_trash: false }],
        hasMore: false,
      });
    default:
      return other(name, args);
  }
}

/** A route of Notion's MCP server answering `tools/call` from the world, `tools/list` with `tools`. */
export function notionRoute(other: Answer = echo, tools: readonly unknown[] = []): MockRoute {
  return {
    method: 'POST',
    url: NOTION_MCP_URL,
    respond: (call) => {
      const rpc = rpcOf(call);
      const result =
        rpc.method === 'tools/call'
          ? answerOf(rpc.params?.name ?? '', rpc.params?.arguments ?? {}, other)
          : { tools };
      return { jsonrpc: '2.0', id: rpc.id ?? null, result };
    },
  };
}

/** A mock of Notion's MCP server over the world. */
export function worldFetch(other: Answer = echo): MockFetch {
  return mockFetch([notionRoute(other)]);
}

/** The `tools/call` names a mock received, in order. */
export function calledTools(fetch: MockFetch): string[] {
  return fetch.calls.map((c) => rpcOf(c).params?.name ?? rpcOf(c).method);
}

/** The last `tools/call` a mock received : the forwarded call, once every placing request is done. */
export function lastCall(
  fetch: MockFetch,
): { name?: string; arguments?: Record<string, unknown> } | undefined {
  const last = fetch.calls.at(-1);
  return last === undefined ? undefined : rpcOf(last).params;
}

export function context(
  fetch: MockFetch | typeof globalThis.fetch,
  resources: readonly Resource[] = [engineering],
): ExecuteContext {
  return executeContextOf(underTest, {
    credential: {
      kind: 'oauth2',
      accessToken: TOKEN,
      refreshToken: 'notion-refresh-token',
      expiresAt: null,
      scopes: ['default'],
      metadata: {},
    },
    fetch,
    resources,
  });
}
