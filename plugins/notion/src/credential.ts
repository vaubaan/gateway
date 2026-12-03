/**
 * The credential of the `notion` service : the API token of an
 * internal connection, pasted by hand (`api-key`). Internal connection is
 * Notion's own name (formerly an integration), kept as Notion's interface
 * says it; our own word for what the token connects is "account".
 *
 * Handbook : docs/handbook/services/notion.md ; ADRs
 *            one-place-to-authorize-services-token-first (token first),
 *            plugin-contract-and-credential-spec (label, guide, verify).
 *
 * Notion has three kinds of token. Only an internal connection's matches
 * the resource model ("what was shared with the internal connection") : a personal
 * access token acts as the person who created it, with everything that
 * person can open, and a public connection (Notion's word) is OAuth. `verify` asks Notion who
 * the token is (`GET /v1/users/me`) and refuses anything but a bot owned by
 * the workspace.
 */

import {
  CredentialRefusal,
  anyJson,
  isRecord,
  type ApiKeyCredentialSpec,
  type AccountContext,
  type CredentialCheck,
} from '@vaubaan/plugin-sdk';

import { request } from './api.ts';
import { API_TOKEN_FIELD, TOOL } from './identity.ts';

/** Where a Workspace Owner creates an internal connection. */
export const NOTION_CONNECTIONS_PAGE = 'https://app.notion.com/developers/connections';

/** Who a pasted token is : the workspace of an internal connection, or a refusal. */
export async function verifyNotionToken(ctx: AccountContext): Promise<CredentialCheck> {
  // Read leniently: an answer that is not a workspace's bot is a refused token.
  const me = await request(ctx, 'GET', '/users/me', anyJson);
  const bot = isRecord(me) && me.type === 'bot' && isRecord(me.bot) ? me.bot : null;
  const owner = bot && isRecord(bot.owner) ? bot.owner : null;
  if (!bot || !owner || owner.type !== 'workspace') {
    throw new CredentialRefusal(
      'Notion: this is not the API token of an internal connection. Paste the API token of a connection created under Developer connections, not a personal access token.',
      401,
    );
  }
  const name =
    typeof bot.workspace_name === 'string' && bot.workspace_name.length > 0
      ? bot.workspace_name
      : typeof bot.workspace_id === 'string'
        ? bot.workspace_id
        : null;
  // No expiry is documented for an internal connection's token.
  return { account: name, expiresAt: null };
}

export const notionCredential: ApiKeyCredentialSpec = {
  kind: 'api-key',
  label: 'internal connection API token',
  createUrl: NOTION_CONNECTIONS_PAGE,
  fields: [
    {
      name: API_TOKEN_FIELD,
      label: 'Internal connection API token',
      secret: true,
      required: true,
      placeholder: 'ntn_…',
      // Notion advises against validating its tokens with a pattern: bounded, no whitespace, nothing more.
      pattern: '^\\S{20,512}$',
      help: 'The API token of an internal connection with every capability above, shared with every top-level page the agents may work in; never a personal access token.',
    },
  ],
  guide: {
    // The pages are shared before the paste, so the first discovery finds them.
    steps: [
      {
        do: 'Open the developer tools from the settings of the Notion workspace you want to connect (you must be a Workspace Owner); do not use New token there, a personal access token is refused.',
        path: ['Settings', 'Developer', 'Open developer tools'],
      },
      {
        do: 'Check in the sidebar that you are in that workspace, then start a New connection: an internal connection belongs to its workspace and never moves.',
        path: ['Developer connections', 'New connection'],
        url: NOTION_CONNECTIONS_PAGE,
      },
      {
        do: 'Name it, choose API token as the authentication method, and create it; there is no app to install.',
        path: ['Authentication method', 'API token', 'Create connection'],
      },
      {
        do: 'Tick every capability listed below, and choose No user information.',
        path: ['Configuration'],
      },
      {
        do: 'Share every top-level page and database the agents may ever work in; sharing a page includes everything under it.',
        path: ['Content access', 'Edit access'],
      },
      {
        do: 'Share a page from Notion itself instead, if you prefer: open the page and add the internal connection there.',
        path: ['•••', 'Connections', 'Add connection'],
      },
      { do: 'Copy the API token and paste it here.', path: ['Configuration', 'API token'] },
    ],
    permissions: [
      {
        name: 'Read content',
        access: 'read',
        tools: [
          TOOL.listRoots,
          TOOL.searchContent,
          TOOL.getPage,
          TOOL.listBlockChildren,
          TOOL.getDatabase,
          TOOL.getDataSource,
          TOOL.queryDataSource,
        ],
      },
      {
        name: 'Insert content',
        access: 'read-write',
        tools: [
          TOOL.createPage,
          TOOL.appendBlocks,
          TOOL.createEntry,
          TOOL.createDatabase,
          TOOL.createView,
        ],
      },
      {
        name: 'Update content',
        access: 'read-write',
        tools: [
          TOOL.updatePage,
          TOOL.updateBlock,
          TOOL.deleteBlock,
          TOOL.trashPage,
          TOOL.restorePage,
          TOOL.updateEntry,
          TOOL.updateDataSource,
        ],
      },
      { name: 'Read comments', access: 'read', tools: [TOOL.listComments] },
      { name: 'Insert comments', access: 'read-write', tools: [TOOL.createComment] },
    ],
    reach: {
      what: 'Capabilities and shared pages',
      grant: 'Every capability below, and every top-level page the agents may ever work in',
      why: 'This gateway gives an agent only the pages and capabilities its mission names; a page not shared with the internal connection is out of reach of every mission until you share it and refresh the account.',
    },
    expiry: {
      kind: 'none',
      reason:
        'Notion gives the API token of an internal connection no expiry: delete the connection under Developer connections to end this account.',
    },
    docsUrl: 'https://developers.notion.com/guides/get-started/internal-connections',
  },
  verify: verifyNotionToken,
};
