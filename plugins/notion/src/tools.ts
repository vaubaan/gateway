/**
 * MCP tools of the `notion` service — a rewrap of Notion's MCP server
 * (https://mcp.notion.com/mcp), plus `list_spaces`, which the gateway answers
 * itself from the mission's spaces.
 *
 * Handbook : docs/handbook/services/notion.md, Procedures.
 * ADR      : docs/decisions/rewrap-official-mcps.md.
 *
 * `upstream-tools.json` is Notion's `tools/list`, captured verbatim on
 * 2026-12-03 (77 tools) ; `npm run capture-upstream-tools --workspace
 * @vaubaan/plugin-notion` captures it again.
 *
 * The gateway's declaration of a tool is Notion's, with these changes :
 *   - `space` : the teamspace or `private` the call works in, one of the
 *     mission's (optional when the mission has one Notion space) ; and, where
 *     a call names something the gateway places through another object, the
 *     gateway's own locating arguments (`EXTRA`) ;
 *   - Notion's telemetry of the agent (`instructions_version`, `skill`) and
 *     the arguments the gateway withholds (`WITHHELD_ARGUMENTS`) are not
 *     declared, so never sent ;
 *   - a note appended to Notion's description where the gateway differs.
 * Every other argument is Notion's own, forwarded as declared ; one the
 * schema does not declare is refused.
 *
 * The module refuses to load when the upstream file
 *   - lists a tool that is neither offered (`LOCATING`) nor left out
 *     (`LEFT_OUT_UPSTREAM_TOOLS`) — a new Notion tool waits for its model ;
 *   - gives an offered tool an argument whose name looks like a locator
 *     (`…id`, `…ids`, `…url`, `parent`) the model does not know : it could aim
 *     the call outside the mission's spaces.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import {
  LEFT_OUT_UPSTREAM_TOOLS,
  SERVICE_ID,
  SPACE_ARGUMENT,
  TOOL,
  UPSTREAM_TOOL,
  toolNameOf,
} from './identity.ts';
import upstream from './upstream-tools.json' with { type: 'json' };

/** One tool as `tools/list` declares it, reduced to what the gateway reads. */
export interface UpstreamTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: {
    readonly type: 'object';
    readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    readonly required?: readonly string[];
  };
}

/** Where the upstream list comes from, and when it was captured. */
export interface UpstreamToolList {
  readonly source: string;
  readonly capturedAt: string | null;
  readonly tools: readonly UpstreamTool[];
}

/**
 * What an upstream argument names, for the gateway to place it (`call.ts`) :
 *   page        one page or database, by id or URL
 *   pages       a list of them
 *   parent      where a new page or database goes (`{ page_id | database_id | data_source_id | teamspace_id }`)
 *   new-parent  where moved pages go (`{ page_id | database_id | data_source_id | type: workspace }`)
 *   data-source a `collection://` data source, placed through the `database` argument
 *   query       the `data` of a query : its data sources, placed through `database`
 *   comment     a comment, placed through the `page` argument
 *   discussion  a discussion, placed through the page of the call
 *   teamspace   written by the gateway from `space`, never the agent's
 */
export type Role =
  | 'page'
  | 'pages'
  | 'parent'
  | 'new-parent'
  | 'data-source'
  | 'query'
  | 'comment'
  | 'discussion'
  | 'teamspace';

/** The locating arguments of each offered tool : the model of what a call names. */
export const LOCATING: Readonly<Record<string, Readonly<Record<string, Role>>>> = {
  [UPSTREAM_TOOL.search]: { page_url: 'page', teamspace_id: 'teamspace' },
  [UPSTREAM_TOOL.fetch]: { id: 'page' },
  [UPSTREAM_TOOL.queryDataSources]: { data: 'query' },
  [UPSTREAM_TOOL.createPages]: { parent: 'parent' },
  [UPSTREAM_TOOL.updatePage]: { page_id: 'page' },
  [UPSTREAM_TOOL.duplicatePage]: { page_id: 'page' },
  [UPSTREAM_TOOL.movePages]: { page_or_database_ids: 'pages', new_parent: 'new-parent' },
  [UPSTREAM_TOOL.deletePages]: { page_ids: 'pages' },
  [UPSTREAM_TOOL.restorePages]: { page_ids: 'pages' },
  [UPSTREAM_TOOL.createDatabase]: { parent: 'parent' },
  [UPSTREAM_TOOL.updateDataSource]: { data_source_id: 'data-source' },
  [UPSTREAM_TOOL.getComments]: { page_id: 'page', discussion_id: 'discussion' },
  [UPSTREAM_TOOL.createComment]: {
    page_id: 'page',
    discussion_id: 'discussion',
    reply_to_comment_id: 'discussion',
  },
  [UPSTREAM_TOOL.updateComment]: { comment_id: 'comment' },
  [UPSTREAM_TOOL.deleteComment]: { comment_id: 'comment' },
  [UPSTREAM_TOOL.setDiscussionResolved]: { discussion_id: 'comment' },
};

/** Notion's telemetry of the agent : never offered, never sent. */
export const TELEMETRY_ARGUMENTS: ReadonlySet<string> = new Set(['instructions_version', 'skill']);

const ASYNC = 'would answer with a task to follow through a tool the plugin does not offer';
const TEMPLATE = 'names a template anywhere in the workspace, outside the mission';

/** Arguments of an offered tool the gateway does not offer, each with the reason. */
export const WITHHELD_ARGUMENTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  [UPSTREAM_TOOL.search]: {
    query_type: 'a user lookup reads the directory of the workspace',
    data_source_url: 'searches a data source the gateway does not place ; search its page instead',
  },
  [UPSTREAM_TOOL.fetch]: {
    include_transcript: 'meeting transcripts are left out',
    include_file_urls: 'hands out signed file URLs : the plugin moves no file',
  },
  [UPSTREAM_TOOL.createPages]: { allow_async: ASYNC, creation_mode: 'drafts are left out' },
  [UPSTREAM_TOOL.updatePage]: {
    allow_async: ASYNC,
    template_id: TEMPLATE,
    is_skill: 'turns the page into a Notion skill',
  },
  [UPSTREAM_TOOL.updateDataSource]: {
    in_trash: 'trashes the data source ; trashing is the page delete tool',
  },
};

/** Keys refused inside each item of `create_pages`'s `pages`. */
export const WITHHELD_PAGE_KEYS: Readonly<Record<string, string>> = {
  template_id: TEMPLATE,
  as_template: 'makes the page a template of its database',
  is_skill: 'makes the page a Notion skill',
};

/** Values of `update_page`'s `command` the gateway refuses. */
export const WITHHELD_COMMANDS: ReadonlySet<string> = new Set(['apply_template']);

/** Keys refused inside `search`'s `filters` : the gateway writes the teamspace itself. */
export const WITHHELD_FILTER_KEYS: ReadonlySet<string> = new Set(['teamspace_ids']);

const DATABASE_PROPERTY = {
  type: 'string',
  description:
    'The database (id or URL) whose data source the call names: the gateway places the database in the space and checks that the data source is one of its own.',
} as const;
const PAGE_PROPERTY = {
  type: 'string',
  description:
    'The page (id or URL) the comment or discussion is on: the gateway places the page in the space and checks that the comment is one of its own.',
} as const;
const TO_SPACE_PROPERTY = {
  type: 'string',
  description:
    'The space the new parent is in: a teamspace id of the mission, or "private". Defaults to space.',
} as const;

/** The gateway's extra locating arguments of each tool, and whether each is required. */
export const EXTRA: Readonly<
  Record<string, Readonly<Record<string, { schema: Record<string, unknown>; required: boolean }>>>
> = {
  [UPSTREAM_TOOL.queryDataSources]: { database: { schema: DATABASE_PROPERTY, required: true } },
  [UPSTREAM_TOOL.updateDataSource]: { database: { schema: DATABASE_PROPERTY, required: true } },
  [UPSTREAM_TOOL.createPages]: { database: { schema: DATABASE_PROPERTY, required: false } },
  [UPSTREAM_TOOL.movePages]: { to_space: { schema: TO_SPACE_PROPERTY, required: false } },
  [UPSTREAM_TOOL.updateComment]: { page: { schema: PAGE_PROPERTY, required: true } },
  [UPSTREAM_TOOL.deleteComment]: { page: { schema: PAGE_PROPERTY, required: true } },
  [UPSTREAM_TOOL.setDiscussionResolved]: { page: { schema: PAGE_PROPERTY, required: true } },
};

/** What the gateway adds to Notion's description of a tool. */
export const DESCRIPTION_NOTES: Readonly<Record<string, string>> = {
  [UPSTREAM_TOOL.search]:
    'Through this gateway the search runs in one space of the mission (space); teamspace_id, filters.teamspace_ids, data_source_url and user lookups are not offered.',
  [UPSTREAM_TOOL.fetch]:
    'Through this gateway id is a page or database (id or URL) of the space; to read a data source, fetch its database.',
  [UPSTREAM_TOOL.queryDataSources]:
    'Through this gateway name the database the data sources belong to (database); view mode is not offered.',
  [UPSTREAM_TOOL.createPages]:
    'Through this gateway a parent is a page or database of the space, a data source of the database you name (database), or the teamspace of space; with no parent the page is private, so space must be "private". Templates and skills are not offered.',
  [UPSTREAM_TOOL.createDatabase]:
    'Through this gateway the parent is a page of the space; with no parent the database is private, so space must be "private".',
  [UPSTREAM_TOOL.movePages]:
    'Through this gateway the pages are in space and the new parent in to_space (both of the mission); a data source parent is not offered, and the workspace parent means "private".',
  [UPSTREAM_TOOL.updateDataSource]:
    'Through this gateway name the database the data source belongs to (database).',
  [UPSTREAM_TOOL.updateComment]: 'Through this gateway name the page of the comment (page).',
  [UPSTREAM_TOOL.deleteComment]: 'Through this gateway name the page of the comment (page).',
  [UPSTREAM_TOOL.setDiscussionResolved]:
    'Through this gateway name the page of the discussion (page).',
};

export const SPACE_NOTE =
  'Through this gateway, name the space the call works in with space: a teamspace id of the mission, or "private" (list_spaces names them; omit it when the mission has one). The gateway asks Notion where each page is and refuses one Notion does not place in that space.';

function isUpstreamTool(x: unknown): x is UpstreamTool {
  if (typeof x !== 'object' || x === null) return false;
  const t = x as Record<string, unknown>;
  const schema = t.inputSchema as Record<string, unknown> | null | undefined;
  return (
    typeof t.name === 'string' &&
    typeof t.description === 'string' &&
    typeof schema === 'object' &&
    schema !== null &&
    schema.type === 'object' &&
    typeof schema.properties === 'object' &&
    schema.properties !== null &&
    Object.values(schema.properties).every((p) => typeof p === 'object' && p !== null) &&
    (schema.required === undefined ||
      (Array.isArray(schema.required) && schema.required.every((r) => typeof r === 'string')))
  );
}

/** The upstream file, checked. */
export function readUpstreamToolList(raw: unknown): UpstreamToolList {
  const file = raw as Record<string, unknown> | null;
  if (
    typeof file !== 'object' ||
    file === null ||
    typeof file.source !== 'string' ||
    !(file.captured_at === null || typeof file.captured_at === 'string') ||
    !Array.isArray(file.tools) ||
    !file.tools.every(isUpstreamTool)
  ) {
    throw new Error(`${SERVICE_ID}: upstream-tools.json is not a list of MCP tool declarations`);
  }
  return { source: file.source, capturedAt: file.captured_at, tools: file.tools };
}

/** A name that may carry a location : an id, a URL, a parent. */
const LOOKS_LOCATING = /(^id$|_id$|_ids$|url$|urls$|parent)/i;

/** Whether the gateway offers an upstream argument of a tool as Notion's own (forwarded). */
export function isForwardedArgument(upstream: string, name: string): boolean {
  return (
    !TELEMETRY_ARGUMENTS.has(name) &&
    WITHHELD_ARGUMENTS[upstream]?.[name] === undefined &&
    LOCATING[upstream]?.[name] !== 'teamspace'
  );
}

/** The arguments of an offered tool that look like locators and that the model does not know. */
export function unmodelledLocators(tool: UpstreamTool): string[] {
  return Object.keys(tool.inputSchema.properties).filter(
    (name) =>
      isForwardedArgument(tool.name, name) &&
      LOOKS_LOCATING.test(name) &&
      LOCATING[tool.name]?.[name] === undefined,
  );
}

const SPACE_PROPERTY = {
  type: 'string',
  description:
    'The space the call works in: a teamspace id of the mission, or "private" for the private pages. May be omitted when the mission has one Notion space.',
} as const;

/** The gateway's schema of an offered tool : Notion's, with `space` and the gateway's locators. */
function gatewaySchema(tool: UpstreamTool): McpToolDeclaration['inputSchema'] {
  const properties: Record<string, unknown> = { [SPACE_ARGUMENT]: SPACE_PROPERTY };
  const required: string[] = [];
  for (const [name, extra] of Object.entries(EXTRA[tool.name] ?? {})) {
    properties[name] = extra.schema;
    if (extra.required) required.push(name);
  }
  for (const [name, schema] of Object.entries(tool.inputSchema.properties)) {
    if (!isForwardedArgument(tool.name, name)) continue;
    if (name in properties) {
      throw new Error(`${SERVICE_ID}: upstream tool '${tool.name}' declares '${name}' itself`);
    }
    properties[name] = schema;
  }
  for (const name of tool.inputSchema.required ?? []) {
    if (!isForwardedArgument(tool.name, name)) continue;
    if (!(name in properties)) {
      throw new Error(`${SERVICE_ID}: upstream tool '${tool.name}' no longer takes '${name}'`);
    }
    if (!required.includes(name)) required.push(name);
  }
  return { type: 'object', properties, ...(required.length > 0 ? { required } : {}) };
}

/** Notion's description, and what differs through the gateway. */
function descriptionOf(tool: UpstreamTool): string {
  const note = DESCRIPTION_NOTES[tool.name];
  return `${tool.description}\n\n${[SPACE_NOTE, ...(note === undefined ? [] : [note])].join(' ')}`;
}

const LIST_SPACES_DECLARATION: McpToolDeclaration = {
  name: TOOL.listSpaces,
  description:
    'List the Notion spaces of this mission: for each, its ref (what the space argument of the other tools takes: a teamspace id, or "private") and its name. Answered by the gateway, without a call to Notion.',
  inputSchema: { type: 'object', properties: {} },
};

/** The declarations the gateway offers, built from the upstream list (and refused when it is not modelled). */
export function declarationsOf(list: UpstreamToolList): {
  readonly offered: readonly McpToolDeclaration[];
  readonly upstreamOf: ReadonlyMap<string, UpstreamTool>;
} {
  const byName = new Map(list.tools.map((tool) => [tool.name, tool] as const));
  for (const tool of list.tools) {
    if (LOCATING[tool.name] === undefined && LEFT_OUT_UPSTREAM_TOOLS[tool.name] === undefined) {
      throw new Error(`${SERVICE_ID}: upstream tool '${tool.name}' is not modelled`);
    }
    if (LOCATING[tool.name] === undefined) continue;
    const unknown = unmodelledLocators(tool);
    if (unknown.length > 0) {
      throw new Error(
        `${SERVICE_ID}: upstream tool '${tool.name}' takes ${unknown.join(', ')}, which may name a page outside the mission: model it first`,
      );
    }
    for (const name of Object.keys(LOCATING[tool.name] ?? {})) {
      if (!(name in tool.inputSchema.properties)) {
        throw new Error(`${SERVICE_ID}: upstream tool '${tool.name}' no longer takes '${name}'`);
      }
    }
  }
  const offered: McpToolDeclaration[] = [LIST_SPACES_DECLARATION];
  const upstreamOf = new Map<string, UpstreamTool>();
  for (const upstreamName of Object.keys(LOCATING)) {
    const tool = byName.get(upstreamName);
    if (!tool) {
      throw new Error(`${SERVICE_ID}: upstream tool '${upstreamName}' is missing from the list`);
    }
    const name = toolNameOf(upstreamName);
    offered.push({ name, description: descriptionOf(tool), inputSchema: gatewaySchema(tool) });
    upstreamOf.set(name, tool);
  }
  return { offered, upstreamOf };
}

export const UPSTREAM_TOOL_LIST: UpstreamToolList = readUpstreamToolList(upstream);

const declared = declarationsOf(UPSTREAM_TOOL_LIST);

/** Every tool the plugin declares, `list_spaces` first. */
export const notionTools: readonly McpToolDeclaration[] = declared.offered;

/** The upstream declaration behind a gateway tool name, or `undefined` (`list_spaces`, an unknown name). */
export function upstreamToolOf(name: string): UpstreamTool | undefined {
  return declared.upstreamOf.get(name);
}

/** The upstream name of a gateway tool. */
export function upstreamNameOf(name: string): string | undefined {
  return upstreamToolOf(name)?.name;
}

/** Short titles of the tools, for the interface. */
export const notionToolTitles: Readonly<Record<string, string>> = {
  [TOOL.listSpaces]: 'List the spaces',
  [TOOL.search]: 'Search pages',
  [TOOL.fetch]: 'Read a page or database',
  [TOOL.queryDataSources]: 'Query a database',
  [TOOL.createPages]: 'Create pages',
  [TOOL.updatePage]: 'Edit a page',
  [TOOL.duplicatePage]: 'Duplicate a page',
  [TOOL.movePages]: 'Move pages',
  [TOOL.deletePages]: 'Move pages to the trash',
  [TOOL.restorePages]: 'Restore pages',
  [TOOL.createDatabase]: 'Create a database',
  [TOOL.updateDataSource]: "Change a database's columns",
  [TOOL.getComments]: 'Read comments',
  [TOOL.createComment]: 'Add a comment',
  [TOOL.updateComment]: 'Edit a comment',
  [TOOL.deleteComment]: 'Delete a comment',
  [TOOL.setDiscussionResolved]: 'Resolve a discussion',
};

/** What differs between Notion's live tool list and the plugin's model : names only. */
export interface ToolDrift {
  /** Upstream tools the model has and Notion no longer lists. */
  readonly gone: readonly string[];
  /** Tools Notion lists that the model does not know. */
  readonly unmodelled: readonly string[];
  /** Per modelled tool, the argument names that differ (`+` Notion only, `-` model only). */
  readonly arguments: Readonly<Record<string, readonly string[]>>;
}

/** The drift between a live `tools/list` answer and the model. */
export function toolDrift(
  live: unknown,
  model: readonly UpstreamTool[] = UPSTREAM_TOOL_LIST.tools,
): ToolDrift {
  const tools = (live as { tools?: unknown } | null)?.tools;
  const listed = (Array.isArray(tools) ? tools : []).filter(
    (t): t is { name: string; inputSchema?: { properties?: Record<string, unknown> } } =>
      typeof t === 'object' && t !== null && typeof (t as { name?: unknown }).name === 'string',
  );
  const liveByName = new Map(listed.map((t) => [t.name, t] as const));
  const modelNames = new Set(model.map((t) => t.name));
  const args: Record<string, string[]> = {};
  for (const tool of model) {
    const other = liveByName.get(tool.name);
    if (!other) continue;
    const mine = new Set(Object.keys(tool.inputSchema.properties));
    const theirs = new Set(Object.keys(other.inputSchema?.properties ?? {}));
    const diff = [
      ...[...theirs].filter((n) => !mine.has(n)).map((n) => `+${n}`),
      ...[...mine].filter((n) => !theirs.has(n)).map((n) => `-${n}`),
    ];
    if (diff.length > 0) args[tool.name] = diff;
  }
  return {
    gone: model.map((t) => t.name).filter((n) => !liveByName.has(n)),
    unmodelled: listed.map((t) => t.name).filter((n) => !modelNames.has(n)),
    arguments: args,
  };
}
