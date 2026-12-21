/**
 * The one reader of a `notion` call, for `classify` and `execute` alike.
 *
 * Handbook : docs/handbook/services/notion.md.
 * ADR      : docs/decisions/plugin-identifiers-one-grammar-for-classify-and-execute.md ;
 *            docs/decisions/notion-resource-is-a-teamspace-filtered-not-proven.md.
 *
 * `readNotionCall(tool, args, resources)` checks the tool, the closed
 * argument surface, the space (one of the mission's), every id an argument
 * names through its grammar, the type of every other argument, and returns
 * what to send and what to place before sending — or the sentence refusing
 * the call. `classify` turns a `NotionCall` into slices, `execute` places its
 * pages (`place.ts`) and sends it ; neither reads `args` past it. The ids a
 * call acts on leave in their canonical form, the one classified. Pure : no
 * network, no credential, no clock.
 */

import {
  argumentTypeIssue,
  declaredArgumentsOf,
  type Denial,
  isRecord,
  undeclaredArgumentDenial,
  unknownResource,
  type Resource,
  type UnknownResource,
} from '@vaubaan/plugin-sdk';

import { notionId } from './ids.ts';
import {
  PRIVATE_REF,
  SERVICE_ID,
  SPACE_ARGUMENT,
  SPACE_TYPE,
  TOOL,
  UPSTREAM_TOOL,
  WORKSPACE_TYPE,
} from './identity.ts';
import { dataSourceId, idOrUrl } from './place.ts';
import {
  EXTRA,
  LOCATING,
  WITHHELD_COMMANDS,
  WITHHELD_FILTER_KEYS,
  WITHHELD_PAGE_KEYS,
  notionTools,
  upstreamNameOf,
} from './tools.ts';

type Args = Readonly<Record<string, unknown>>;

/** Most pages one call may name : each costs two or three requests to place. */
export const MAX_PAGES_PER_CALL = 20;

/** A page or database to place in a space before the call leaves. */
export interface Placement {
  readonly id: string;
  readonly space: string;
  /** Data sources the placed database must list (`collection://` ids). */
  readonly dataSources?: readonly string[];
}

/** A comment or discussion that must be one of a placed page's. */
export interface CommentCheck {
  readonly page: string;
  readonly comment: string;
}

/** Where a slice of the call lands : its space, and below it. */
export type Target =
  /** Notion's MCP documentation (`notion://docs/<name>`) : no space, nothing of the account. */
  | { readonly kind: 'docs' }
  | { readonly kind: 'space'; readonly space: string; readonly action: 'R' }
  | { readonly kind: 'new-page'; readonly space: string }
  | { readonly kind: 'new-database'; readonly space: string }
  | {
      readonly kind: 'page';
      readonly space: string;
      readonly page: string;
      readonly action: 'R' | 'W';
      readonly leaf?: 'subpage' | 'duplicate' | 'move' | 'trash' | 'restore';
    }
  | {
      readonly kind: 'comment';
      readonly space: string;
      readonly page: string;
      /** `null` : every comment (a read) or a new discussion (a write). */
      readonly comment: string | null;
      readonly action: 'R' | 'W';
      readonly reply?: boolean;
    }
  | {
      readonly kind: 'database';
      readonly space: string;
      readonly database: string;
      readonly action: 'R' | 'W';
    }
  | {
      readonly kind: 'entry';
      readonly space: string;
      readonly database: string;
      readonly action: 'R' | 'W';
    };

/** What a call does, read and checked. */
export type NotionCall =
  /** Answered by the gateway from the mission's spaces. */
  | { readonly kind: 'list-spaces'; readonly spaces: readonly Resource[] }
  | {
      readonly kind: 'forward';
      readonly tool: string;
      readonly upstream: string;
      /** The space the call acts in ; `null` for a docs fetch naming none. */
      readonly space: string | null;
      readonly targets: readonly Target[];
      readonly placements: readonly Placement[];
      readonly comments: readonly CommentCheck[];
      /** A search in Private : each result is placed, the others dropped. */
      readonly filterResults: boolean;
      /** What leaves for Notion. */
      readonly arguments: Readonly<Record<string, unknown>>;
    };

export type NotionCallOutcome = { readonly call: NotionCall } | Denial;

const DECLARATION_OF = new Map(notionTools.map((t) => [t.name, t] as const));
const DECLARED_ARGUMENTS = declaredArgumentsOf(notionTools);

/** The refusal for an argument `tool` does not declare, `null` when there is none. */
export function undeclaredArgument(tool: string, args: Args): string | null {
  return undeclaredArgumentDenial(DECLARED_ARGUMENTS, tool, args);
}

export const NO_NOTION_SPACE = 'list_spaces: no Notion space can be listed';

/** Where a refused call finds the spaces it may name (`list_spaces` keeps to the mission). */
const PICK_SPACE = `${TOOL.listSpaces} lists the ones you can name.`;

/** The mission's Notion spaces, in mission order: never the workspace, the root (SDK 6). */
export function spacesOf(resources: readonly Resource[]): Resource[] {
  return resources.filter((r) => r.service === SERVICE_ID && r.type !== WORKSPACE_TYPE);
}

/** A space ref : `private`, or a teamspace id in canonical form ; `null` otherwise. */
export function spaceRef(value: unknown): string | null {
  return value === PRIVATE_REF ? PRIVATE_REF : notionId(value);
}

/**
 * The space a `space` argument names, when it is one of those given (the account's known ones
 * for `parts`, the mission's for `execute`); the refusal otherwise. An absent space is never
 * deduced, even when one alone is given, and a refusal names no space and counts none.
 */
export function resolveSpace(
  name: string,
  value: unknown,
  resources: readonly Resource[],
): { readonly space: string } | Denial {
  if (value === undefined) {
    return { denied: `${name}: argument missing; name one with ${name}. ${PICK_SPACE}` };
  }
  const ref = spaceRef(value);
  if (ref === null) return { denied: `${name}: expected a teamspace id or "private".` };
  if (!spacesOf(resources).some((r) => r.ref === ref))
    return unknownResource(SPACE_TYPE, String(value));
  return { space: ref };
}

/** A refusal thrown while reading a call, with the unknown value it names, if any. */
class Refused extends Error {
  constructor(
    message: string,
    readonly unknown?: UnknownResource,
  ) {
    super(message);
  }
}

const DOCS_PREFIX = 'notion://docs/';

function isDocsId(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(DOCS_PREFIX);
}

/** Notion's own arguments of a call : required present, types checked, as given. */
function forwardedArguments(
  tool: string,
  upstream: string,
  declaration: NonNullable<ReturnType<typeof DECLARATION_OF.get>>,
  args: Args,
): Record<string, unknown> {
  const forwarded: Record<string, unknown> = {};
  const extra = EXTRA[upstream] ?? {};
  for (const [name, schema] of Object.entries(declaration.inputSchema.properties ?? {})) {
    if (name === SPACE_ARGUMENT || name in extra) continue;
    const value = args[name];
    if (value === undefined) {
      if (declaration.inputSchema.required?.includes(name))
        refuse(`${name}: required by '${tool}'.`);
      continue;
    }
    const issue = argumentTypeIssue(name, schema, value);
    if (issue !== null) refuse(issue);
    forwarded[name] = value;
  }
  for (const [name, { required }] of Object.entries(extra)) {
    if (required && args[name] === undefined)
      refuse(`${name}: required by '${tool}' through this gateway.`);
  }
  return forwarded;
}

/**
 * A fetch of Notion's MCP documentation : `id` through its grammar, `space` optional (checked
 * when given), nothing placed. Its one target is the root leaf `docs`.
 */
function readDocsFetch(
  tool: string,
  upstream: string,
  forwarded: Record<string, unknown>,
  args: Args,
  resources: readonly Resource[],
): NotionCall {
  if (!/^notion:\/\/docs\/[a-z0-9-]{1,80}$/.test(String(forwarded.id)))
    refuse('id: expected notion://docs/<name>.');
  let space: string | null = null;
  if (args[SPACE_ARGUMENT] !== undefined) {
    const resolved = resolveSpace(SPACE_ARGUMENT, args[SPACE_ARGUMENT], resources);
    if ('denied' in resolved) refuse(resolved);
    space = resolved.space;
  }
  return {
    kind: 'forward',
    tool,
    upstream,
    space,
    targets: [{ kind: 'docs' }],
    placements: [],
    comments: [],
    filterResults: false,
    arguments: forwarded,
  };
}

function refuse(sentence: string | Denial): never {
  if (typeof sentence === 'string') throw new Refused(sentence);
  throw new Refused(sentence.denied, sentence.unknown);
}

/** An id or a Notion URL ending in one, canonical ; refused otherwise. */
function pageId(name: string, value: unknown): string {
  return idOrUrl(value) ?? refuse(`${name}: expected a Notion page or database id, or its URL.`);
}

/** A discussion or comment id, or a `discussion://…/<id>` URL ; the id, canonical. */
function discussionId(name: string, value: unknown): string {
  if (typeof value === 'string' && value.startsWith('discussion://')) {
    const last = value.slice('discussion://'.length).split('/').at(-1);
    const id = notionId(last);
    if (id !== null && /^discussion:\/\/[0-9a-fA-F/-]+$/.test(value)) return id;
  }
  return notionId(value) ?? refuse(`${name}: expected a Notion discussion or comment id.`);
}

function dataSource(name: string, value: unknown): string {
  return dataSourceId(value) ?? refuse(`${name}: expected a data source (collection://…).`);
}

/** The pages of a list argument, canonical, at most `MAX_PAGES_PER_CALL`. */
function pageList(name: string, value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) refuse(`${name}: expected a list of page ids.`);
  if (value.length > MAX_PAGES_PER_CALL) {
    refuse(`${name}: at most ${MAX_PAGES_PER_CALL} pages per call through this gateway.`);
  }
  const ids = value.map((v, i) => pageId(`${name}[${i}]`, v));
  return [...new Set(ids)];
}

const COLLECTION_IN_TEXT = /collection:\/\/[0-9a-fA-F-]{32,36}/g;

/**
 * The one reader of a call. Every refusal is a sentence the agent can act on.
 */
export function readNotionCall(
  tool: string,
  args: Args,
  resources: readonly Resource[],
): NotionCallOutcome {
  if (!DECLARATION_OF.has(tool)) return { denied: `unknown tool '${tool}'` };
  const undeclared = undeclaredArgument(tool, args);
  if (undeclared !== null) return { denied: undeclared };
  if (tool === TOOL.listSpaces) {
    const spaces = spacesOf(resources);
    if (spaces.length === 0) return { denied: NO_NOTION_SPACE };
    return { call: { kind: 'list-spaces', spaces } };
  }
  try {
    return { call: readForward(tool, args, resources) };
  } catch (err) {
    if (err instanceof Refused) {
      return err.unknown === undefined
        ? { denied: err.message }
        : { denied: err.message, unknown: err.unknown };
    }
    throw err;
  }
}

function readForward(tool: string, args: Args, resources: readonly Resource[]): NotionCall {
  const upstream = upstreamNameOf(tool) ?? refuse(`unknown tool '${tool}'`);
  const declaration = DECLARATION_OF.get(tool) ?? refuse(`unknown tool '${tool}'`);
  // Notion's own arguments : required present, types checked, forwarded as given.
  const forwarded = forwardedArguments(tool, upstream, declaration, args);
  // Notion's docs hold nothing of the account : a fetch of one needs no space (SDK 5.0, root).
  if (upstream === UPSTREAM_TOOL.fetch && isDocsId(forwarded.id)) {
    return readDocsFetch(tool, upstream, forwarded, args, resources);
  }
  const resolved = resolveSpace(SPACE_ARGUMENT, args[SPACE_ARGUMENT], resources);
  if ('denied' in resolved) refuse(resolved);
  const { space } = resolved;

  const targets: Target[] = [];
  const placements: Placement[] = [];
  const comments: CommentCheck[] = [];
  const place = (id: string, where: string = space, dataSources?: readonly string[]): void => {
    placements.push({ id, space: where, ...(dataSources ? { dataSources } : {}) });
  };
  const roles = LOCATING[upstream] ?? {};
  const named = (role: string): string | undefined =>
    Object.keys(roles).find((n) => roles[n] === role && forwarded[n] !== undefined);
  let filterResults = false;

  switch (upstream) {
    case UPSTREAM_TOOL.search: {
      const filters = forwarded.filters;
      if (isRecord(filters)) {
        for (const key of Object.keys(filters)) {
          if (WITHHELD_FILTER_KEYS.has(key))
            refuse(`filters.${key}: the gateway writes the teamspace from space.`);
        }
      }
      if (forwarded.page_url !== undefined) place(pageId('page_url', forwarded.page_url));
      if (space === PRIVATE_REF) filterResults = true;
      else forwarded.teamspace_id = space;
      targets.push({ kind: 'space', space, action: 'R' });
      break;
    }
    case UPSTREAM_TOOL.fetch: {
      const value = forwarded.id;
      if (typeof value === 'string' && /^(collection|view):\/\//.test(value)) {
        refuse('id: a data source or a view is read through its database: fetch the database.');
      }
      const page = pageId('id', value);
      forwarded.id = page;
      place(page);
      targets.push({ kind: 'page', space, page, action: 'R' });
      break;
    }
    case UPSTREAM_TOOL.queryDataSources: {
      const database = pageId('database', args.database);
      const data = forwarded.data;
      if (!isRecord(data)) refuse('data: expected an object.');
      if (data.mode === 'view' || data.view_url !== undefined)
        refuse('data: view mode is not offered; query the data source.');
      let sources: string[];
      if (Array.isArray(data.data_source_urls)) {
        sources = data.data_source_urls.map((v, i) => dataSource(`data.data_source_urls[${i}]`, v));
        const query = typeof data.query === 'string' ? data.query : '';
        for (const match of query.matchAll(COLLECTION_IN_TEXT)) {
          const mentioned = dataSource('data.query', match[0]);
          if (!sources.includes(mentioned))
            refuse(`data.query: names ${match[0]}, which data_source_urls does not list.`);
        }
      } else if (data.data_source_url !== undefined) {
        sources = [dataSource('data.data_source_url', data.data_source_url)];
      } else {
        refuse('data: expected data_source_urls (sql mode) or data_source_url (rows mode).');
      }
      place(database, space, sources);
      targets.push({ kind: 'entry', space, database, action: 'R' });
      break;
    }
    case UPSTREAM_TOOL.createPages:
    case UPSTREAM_TOOL.createDatabase: {
      const isDatabase = upstream === UPSTREAM_TOOL.createDatabase;
      if (!isDatabase) {
        const pages = forwarded.pages;
        if (!Array.isArray(pages) || pages.length === 0) refuse('pages: expected a list of pages.');
        pages.forEach((item, i) => {
          if (!isRecord(item)) refuse(`pages[${i}]: expected an object.`);
          for (const key of Object.keys(WITHHELD_PAGE_KEYS)) {
            if (item[key] !== undefined)
              refuse(`pages[${i}].${key}: not offered — ${WITHHELD_PAGE_KEYS[key]}.`);
          }
        });
      }
      const parent = forwarded.parent;
      const created = (): Target =>
        isDatabase ? { kind: 'new-database', space } : { kind: 'new-page', space };
      if (parent === undefined) {
        if (space !== PRIVATE_REF)
          refuse(
            'parent: without a parent Notion makes a private page; give a parent in the space, or space "private".',
          );
        targets.push(created());
        break;
      }
      if (!isRecord(parent)) refuse('parent: expected an object.');
      if (parent.page_id !== undefined) {
        const page = pageId('parent.page_id', parent.page_id);
        place(page);
        targets.push(
          isDatabase ? created() : { kind: 'page', space, page, action: 'W', leaf: 'subpage' },
        );
      } else if (!isDatabase && parent.database_id !== undefined) {
        const database = pageId('parent.database_id', parent.database_id);
        place(database);
        targets.push({ kind: 'entry', space, database, action: 'W' });
      } else if (!isDatabase && parent.data_source_id !== undefined) {
        const source = dataSource('parent.data_source_id', parent.data_source_id);
        const database = pageId(
          'database',
          args.database ?? refuse('database: required with a data source parent.'),
        );
        place(database, space, [source]);
        targets.push({ kind: 'entry', space, database, action: 'W' });
      } else if (!isDatabase && parent.teamspace_id !== undefined) {
        if (space === PRIVATE_REF || notionId(parent.teamspace_id) !== space) {
          refuse('parent.teamspace_id: must be the teamspace of space.');
        }
        targets.push(created());
      } else {
        refuse('parent: expected page_id, database_id, data_source_id or teamspace_id.');
      }
      break;
    }
    case UPSTREAM_TOOL.updatePage: {
      if (WITHHELD_COMMANDS.has(String(forwarded.command)))
        refuse(`command: '${String(forwarded.command)}' is not offered.`);
      const page = pageId('page_id', forwarded.page_id);
      forwarded.page_id = page;
      place(page);
      targets.push({ kind: 'page', space, page, action: 'W' });
      break;
    }
    case UPSTREAM_TOOL.duplicatePage: {
      const page = pageId('page_id', forwarded.page_id);
      forwarded.page_id = page;
      place(page);
      targets.push({ kind: 'page', space, page, action: 'W', leaf: 'duplicate' });
      break;
    }
    case UPSTREAM_TOOL.deletePages:
    case UPSTREAM_TOOL.restorePages: {
      const leaf = upstream === UPSTREAM_TOOL.deletePages ? 'trash' : 'restore';
      const pages = pageList('page_ids', forwarded.page_ids);
      forwarded.page_ids = pages;
      for (const page of pages) {
        place(page);
        targets.push({ kind: 'page', space, page, action: 'W', leaf });
      }
      break;
    }
    case UPSTREAM_TOOL.movePages: {
      const resolvedTo = resolveSpace('to_space', args.to_space ?? args[SPACE_ARGUMENT], resources);
      if ('denied' in resolvedTo) refuse(resolvedTo);
      const to = resolvedTo.space;
      const pages = pageList('page_or_database_ids', forwarded.page_or_database_ids);
      forwarded.page_or_database_ids = pages;
      for (const page of pages) {
        place(page);
        targets.push({ kind: 'page', space, page, action: 'W', leaf: 'move' });
      }
      const parent = forwarded.new_parent;
      if (!isRecord(parent)) refuse('new_parent: expected an object.');
      if (parent.page_id !== undefined || parent.database_id !== undefined) {
        const key = parent.page_id !== undefined ? 'page_id' : 'database_id';
        const destination = pageId(`new_parent.${key}`, parent[key]);
        place(destination, to);
        targets.push({ kind: 'page', space: to, page: destination, action: 'W', leaf: 'move' });
      } else if (parent.type === 'workspace') {
        if (to !== PRIVATE_REF)
          refuse(
            'new_parent: the workspace parent makes the pages private; to_space must be "private".',
          );
        targets.push({ kind: 'page', space: to, page: '*', action: 'W', leaf: 'move' });
      } else {
        refuse(
          'new_parent: expected page_id, database_id or type "workspace"; a data source parent is not offered.',
        );
      }
      break;
    }
    case UPSTREAM_TOOL.updateDataSource: {
      const database = pageId('database', args.database);
      const source = dataSource('data_source_id', forwarded.data_source_id);
      place(database, space, [source]);
      targets.push({ kind: 'database', space, database, action: 'W' });
      break;
    }
    case UPSTREAM_TOOL.getComments:
    case UPSTREAM_TOOL.createComment: {
      const page = pageId('page_id', forwarded.page_id);
      forwarded.page_id = page;
      place(page);
      const thread = named('discussion');
      const comment = thread === undefined ? null : discussionId(thread, forwarded[thread]);
      if (upstream === UPSTREAM_TOOL.getComments) {
        targets.push({ kind: 'comment', space, page, comment, action: 'R' });
      } else {
        targets.push({
          kind: 'comment',
          space,
          page,
          comment,
          action: 'W',
          reply: comment !== null,
        });
      }
      break;
    }
    case UPSTREAM_TOOL.updateComment:
    case UPSTREAM_TOOL.deleteComment:
    case UPSTREAM_TOOL.setDiscussionResolved: {
      const page = pageId('page', args.page);
      const key = upstream === UPSTREAM_TOOL.setDiscussionResolved ? 'discussion_id' : 'comment_id';
      const comment = discussionId(key, forwarded[key]);
      place(page);
      comments.push({ page, comment });
      targets.push({ kind: 'comment', space, page, comment, action: 'W' });
      break;
    }
    default:
      refuse(`unknown tool '${tool}'`);
  }

  return {
    kind: 'forward',
    tool,
    upstream,
    space,
    targets,
    placements,
    comments,
    filterResults,
    arguments: forwarded,
  };
}
