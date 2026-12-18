/**
 * Identity of the `notion` service — the one place its ids and Notion's own
 * names are written.
 *
 * Handbook : docs/handbook/services/notion.md.
 * ADR      : docs/decisions/notion-resource-is-a-teamspace-filtered-not-proven.md.
 *
 * `SERVICE_ID` is also written as `service:` and as the prefix of every id
 * in `risk-catalog.yaml`, and in the package name. Everything else — the
 * plugin id, the data-model service, the tool names, the resources
 * discovery returns — is derived from this module.
 */

import { toolPrefixFor, type UpstreamMcpServer } from '@vaubaan/plugin-sdk';

/** The service id. */
export const SERVICE_ID = 'notion';

/** `notion__` : prepended to the gateway's tool names. */
export const TOOL_PREFIX = toolPrefixFor(SERVICE_ID);

/**
 * Notion's hosted MCP server (Streamable HTTP). Its protected-resource
 * metadata (RFC 9728) names it as its own authorization server and calls it
 * "Notion MCP (Beta)" ; read unauthenticated on 2026-12-03.
 */
export const NOTION_MCP_URL = 'https://mcp.notion.com/mcp';

/** Notion's MCP server for the SDK's client (`callUpstreamTool`, `mcpRequest`). */
export const NOTION_MCP_SERVER: UpstreamMcpServer = {
  url: NOTION_MCP_URL,
  name: 'Notion MCP server',
};

/**
 * The endpoints of `https://mcp.notion.com/.well-known/oauth-authorization-server`
 * (RFC 8414), read on 2026-12-03. The revocation endpoint is the token
 * endpoint : a form `token=…` revokes the grant (checked on 2026-12-03 : the
 * access token then introspects `active: false`).
 */
export const NOTION_OAUTH = {
  authorizationUrl: 'https://mcp.notion.com/authorize',
  tokenUrl: 'https://mcp.notion.com/token',
  registrationUrl: 'https://mcp.notion.com/register',
  revocationUrl: 'https://mcp.notion.com/token',
  /** The `resource` of the protected-resource metadata : the audience of the tokens (RFC 8707). */
  resource: NOTION_MCP_URL,
} as const;

/** The ref of the one resource that is not a teamspace : the person's private pages. */
export const PRIVATE_REF = 'private';

/** SDK 6 resource types: the workspace chosen at consent, and its teamspaces and private space. */
export const WORKSPACE_TYPE = 'workspace';
export const SPACE_TYPE = 'space';

/** The gateway's argument naming the resource a call works in : a teamspace id, or `private`. */
export const SPACE_ARGUMENT = 'space';

/** Where Notion shows a page : the id is the last 32 hexadecimal characters of its path. */
export const NOTION_PAGE_URL_BASE = 'https://app.notion.com/p/';

/** Notion's names of the upstream tools the plugin calls or models. */
export const UPSTREAM_TOOL = {
  search: 'notion-search',
  fetch: 'notion-fetch',
  queryDataSources: 'notion-query-data-sources',
  createPages: 'notion-create-pages',
  updatePage: 'notion-update-page',
  deletePages: 'notion-delete-pages',
  restorePages: 'notion-restore-pages',
  duplicatePage: 'notion-duplicate-page',
  movePages: 'notion-move-pages',
  createDatabase: 'notion-create-database',
  updateDataSource: 'notion-update-data-source',
  getComments: 'notion-get-comments',
  createComment: 'notion-create-comment',
  updateComment: 'notion-update-comment',
  deleteComment: 'notion-delete-comment',
  setDiscussionResolved: 'notion-set-discussion-resolved',
  // Called by the plugin itself, never offered to agents.
  getTeams: 'notion-get-teams',
  listPrivatePages: 'notion-list-private-pages',
  getSelf: 'notion-get-self',
} as const;

/** The gateway's name of an upstream tool : `notion-create-pages` → `notion__create_pages`. */
export function toolNameOf(upstream: string): string {
  return `${TOOL_PREFIX}${upstream.replace(/^notion-/, '').replaceAll('-', '_')}`;
}

/** The MCP tool names of the plugin, in the order `tools/list` gives them. */
export const TOOL = {
  listSpaces: `${TOOL_PREFIX}list_spaces`,
  search: toolNameOf(UPSTREAM_TOOL.search),
  fetch: toolNameOf(UPSTREAM_TOOL.fetch),
  queryDataSources: toolNameOf(UPSTREAM_TOOL.queryDataSources),
  createPages: toolNameOf(UPSTREAM_TOOL.createPages),
  updatePage: toolNameOf(UPSTREAM_TOOL.updatePage),
  duplicatePage: toolNameOf(UPSTREAM_TOOL.duplicatePage),
  movePages: toolNameOf(UPSTREAM_TOOL.movePages),
  deletePages: toolNameOf(UPSTREAM_TOOL.deletePages),
  restorePages: toolNameOf(UPSTREAM_TOOL.restorePages),
  createDatabase: toolNameOf(UPSTREAM_TOOL.createDatabase),
  updateDataSource: toolNameOf(UPSTREAM_TOOL.updateDataSource),
  getComments: toolNameOf(UPSTREAM_TOOL.getComments),
  createComment: toolNameOf(UPSTREAM_TOOL.createComment),
  updateComment: toolNameOf(UPSTREAM_TOOL.updateComment),
  deleteComment: toolNameOf(UPSTREAM_TOOL.deleteComment),
  setDiscussionResolved: toolNameOf(UPSTREAM_TOOL.setDiscussionResolved),
} as const;

const OUTSIDE = "reaches beyond the mission's teamspaces";
const DIRECTORY = "reads the workspace's people or groups : no resource of the mission bounds it";
const AGENTS = "drives Notion's own agents, which act with the person's whole access";
const CALENDAR = "acts on the person's calendar, outside Notion's pages";
const SKILLS = "acts on the person's Notion skills, not on pages of the mission";
const FILES = 'hands out or takes in files through signed URLs : the plugin moves no file';
const SETUP = "changes or reads the MCP connection's own set-up, not a page";
const VERSIONS = 'reads or restores page versions : left out to keep the plugin small';
const SUGGESTIONS = 'works with suggested edits : left out to keep the plugin small';

/**
 * Upstream tools the gateway does not offer to agents, each with the reason
 * (the list of 2026-12-03, 77 tools). `notion-get-teams` and
 * `notion-list-private-pages` serve discovery and the placing of a page only.
 */
export const LEFT_OUT_UPSTREAM_TOOLS: Readonly<Record<string, string>> = {
  [UPSTREAM_TOOL.getTeams]:
    'lists every teamspace of the workspace ; discovery uses it, agents get list_spaces',
  [UPSTREAM_TOOL.listPrivatePages]:
    'lists the private pages ; the gateway uses it to place a page, agents get list_spaces',
  'notion-memory-search': "searches the person's Notion AI memory, outside the mission's pages",
  'notion-connector-search': 'searches connected apps (Slack, Google Drive…), outside Notion',
  'notion-get-tool-access': SETUP,
  'notion-complete-mcp-setup': SETUP,
  'notion-get-setup-guide': SETUP,
  'notion-get-async-task': 'follows a task of a tool the plugin does not offer',
  'notion-create-attachment': FILES,
  'notion-create-file-upload': FILES,
  'notion-download-attachment': FILES,
  'notion-get-file-download-urls': FILES,
  'notion-delete-databases':
    'deletes whole databases with their entries : left out, a page delete covers a database page',
  'notion-convert-page-to-skill': SKILLS,
  'notion-upload-skill': SKILLS,
  'notion-download-skill': SKILLS,
  'notion-get-enabled-skills': SKILLS,
  'notion-update-skill-settings': SKILLS,
  'notion-create-folder': 'creates sidebar folders, outside the resource model',
  'notion-update-folder': 'changes sidebar folders, outside the resource model',
  'notion-create-suggested-edit': SUGGESTIONS,
  'notion-get-suggested-edit': SUGGESTIONS,
  'notion-resolve-suggested-edit': SUGGESTIONS,
  'notion-set-comment-reaction': 'adds emoji reactions : left out to keep the plugin small',
  'notion-get-groups': DIRECTORY,
  'notion-get-users': DIRECTORY,
  [UPSTREAM_TOOL.getSelf]:
    "reads the connection's workspace and person ; discovery takes the workspace id there, the root's ref",
  'notion-query-multiple-data-sources':
    'queries several data sources at once : the gateway places one data source per call',
  'notion-query-meeting-notes': CALENDAR,
  'notion-list-shared-pages': `lists the pages shared directly with the person : ${OUTSIDE}`,
  'notion-list-favorite-pages': `lists the person's favourites : ${OUTSIDE}`,
  'notion-list-recent-pages': `lists the pages the person viewed : ${OUTSIDE}`,
  'notion-list-page-backlinks': `lists the pages that link to a page : ${OUTSIDE}`,
  'notion-search-agents': AGENTS,
  'notion-search-sessions': AGENTS,
  'notion-query-sessions': AGENTS,
  'notion-spawn-session': AGENTS,
  'notion-get-session-status': AGENTS,
  'notion-wait-session': AGENTS,
  'notion-stop-session': AGENTS,
  'notion-send-message-to-session': AGENTS,
  'notion-list-session-events': AGENTS,
  'notion-read-session-event': AGENTS,
  'notion-create-view': 'creates database views : left out to keep the plugin small',
  'notion-update-view': 'changes database views : left out to keep the plugin small',
  'notion-get-version-changes': VERSIONS,
  'notion-view-version': VERSIONS,
  'notion-restore-version': VERSIONS,
  'notion-get-sidebar-tabs': "reads the person's sidebar, outside the resource model",
  'notion-update-sidebar-tabs': "changes the person's sidebar, outside the resource model",
  'notion-update-page-favorites': "changes the person's favourites, outside the resource model",
  'notion-calendar-list-calendars': CALENDAR,
  'notion-calendar-list-events': CALENDAR,
  'notion-calendar-list-coworkers-events': CALENDAR,
  'notion-calendar-list-calendar-resources': CALENDAR,
  'notion-calendar-list-contacts': CALENDAR,
  'notion-calendar-create-events': CALENDAR,
  'notion-calendar-update-events': CALENDAR,
  'notion-calendar-cancel-events': CALENDAR,
  'notion-link-meeting-note-to-calendar-event': CALENDAR,
  'notion-convert-to-meetings-database': CALENDAR,
  'notion-create-meeting-note': CALENDAR,
};

/** One reason of `LEFT_OUT_UPSTREAM_TOOLS` as the sentence a public page shows. */
function asSentence(reason: string): string {
  const text = reason.replaceAll(' ; ', '; ').replaceAll(' : ', ': ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/**
 * The left-out upstream tools under the gateway's names, one sentence each :
 * the plugin's `excludedTools`. None is declared, so `classify` refuses each
 * as an unknown tool.
 */
export const EXCLUDED_TOOLS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(LEFT_OUT_UPSTREAM_TOOLS).map(([upstream, reason]) => [
    toolNameOf(upstream),
    asSentence(reason),
  ]),
);
