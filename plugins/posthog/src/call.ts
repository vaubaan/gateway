/**
 * The one reader of a `posthog` call, shared by `parts` and `execute`.
 *
 * Spec     : docs/spec/posthog.md §3.3, §6, §7.
 * Handbook : docs/handbook/services/posthog.md.
 *
 * `readCall` turns `(tool, args, resources)` into the project, the slices the
 * call touches and the request it sends ; `parts` turns the slices into the
 * actions on the project, `execute` sends the request. What is executed is
 * what was split : the request is built field by field from the arguments this
 * reader accepted, and the project in its path is the resource the parts name.
 *
 * The slices (one per entity and verb) are read by `parts.ts` only:
 *
 *   reads      → project[<p>].<entity>[<id>|*].R
 *   SQL        → project[<p>].events.R
 *   analyses   → project[<p>].(insight|dashboard|annotation)[*].W
 *   flags      → project[<p>].flag[<id>|*].W
 *   flag delete→ project[<p>].flag[<id>].delete.W
 *
 * Fields follow PostHog's OpenAPI schema (`https://us.posthog.com/api/schema/`,
 * read 2026-12-01) ; the routes are those PostHog's own MCP tools wrap
 * (`services/mcp/schema/cli-catalog-tools.json` of PostHog's repository).
 */

import {
  ANY_IDENT,
  declaredArgumentsOf,
  type Denial,
  undeclaredArgumentDenial,
  unknownResource,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import { PROJECT_TYPE } from './parts.ts';
import { posthogTools } from './tools.ts';

/** A request to PostHog, relative to `/api/projects/<project>/`. */
export interface PosthogRequest {
  readonly method: 'GET' | 'POST' | 'PATCH';
  /** Path below the project, starting and ending with `/` (`/dashboards/12/`). */
  readonly path: string;
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
  readonly body?: Readonly<Record<string, unknown>>;
}

/** What `readCall` read : the project, the slices, the request. */
export interface PosthogCall {
  readonly project: string;
  readonly slices: readonly Slice[];
  readonly request: PosthogRequest;
}

export type Denied = Denial;

// ─────────────────────────────────────────────────────────────────────────────
// Grammars
// ─────────────────────────────────────────────────────────────────────────────

/** A PostHog numeric id (project, dashboard, insight, flag, experiment) : 1 to 18 digits, no leading zero. */
const NUMERIC_ID = /^[1-9][0-9]{0,17}$/;

/** An error issue id : a UUID. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A feature flag key : PostHog accepts letters, digits, `-` and `_`. */
const FLAG_KEY = /^[A-Za-z0-9_-]{1,400}$/;

/** An enum-like value PostHog validates itself (`status`, `orderBy`) : a short lowercase word. */
const WORD = /^[A-Za-z_]{1,32}$/;

/** Longest free text accepted (a search, a name, a description). */
export const MAX_TEXT = 2000;

/** Longest SQL query accepted. */
export const MAX_SQL = 20000;

/** Largest page an agent may ask for. */
export const MAX_LIMIT = 100;

/** The value as a PostHog numeric id, or `null`. A number or a string of digits. */
export function numericId(value: unknown): string | null {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  return typeof text === 'string' && NUMERIC_ID.test(text) ? text : null;
}

/** The value as an error issue id (a UUID, lower-cased), or `null`. */
export function issueId(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// The project
// ─────────────────────────────────────────────────────────────────────────────

/** Where a refused call finds the projects it may name: PostHog has no tool that lists them. */
const PICK_PROJECT = "The mission's catalog (GET /mcp/catalog) lists the projects you can name.";

/**
 * The project a call runs on : `args.project`, a numeric id AND one of the PostHog projects
 * given (the account's known ones for `parts`, the mission's for `execute`). Anything else is
 * refused, never substituted, and an absent project is never deduced, even when one alone is
 * given. A refusal names no project and counts none: those `parts` reads may lie outside the
 * mission.
 */
export function resolveProject(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): { readonly ref: string } | Denied {
  if (args.project === undefined) {
    return { denied: `project: argument missing; name one with project. ${PICK_PROJECT}` };
  }
  const ref = numericId(args.project);
  if (ref === null) return { denied: 'project: expected the numeric id of a PostHog project' };
  // A project, never the account's root resource (SDK 6); a resource with no type is one (SDK 5).
  const known = resources.some(
    (r) => r.service === SERVICE_ID && (r.type ?? 'project') === 'project' && r.ref === ref,
  );
  return known ? { ref } : unknownResource(PROJECT_TYPE, String(args.project));
}

// ─────────────────────────────────────────────────────────────────────────────
// Arguments
// ─────────────────────────────────────────────────────────────────────────────

class Refused extends Error {}

function refuse(message: string): never {
  throw new Refused(message);
}

function requiredId(args: Readonly<Record<string, unknown>>, name = 'id'): string {
  return numericId(args[name]) ?? refuse(`${name}: expected a numeric PostHog id`);
}

function optionalId(args: Readonly<Record<string, unknown>>, name: string): string | undefined {
  return args[name] === undefined ? undefined : requiredId(args, name);
}

function optionalText(
  args: Readonly<Record<string, unknown>>,
  name: string,
  max = MAX_TEXT,
): string | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > max) {
    refuse(`${name}: expected a string of at most ${max} characters`);
  }
  return value;
}

function requiredText(
  args: Readonly<Record<string, unknown>>,
  name: string,
  max = MAX_TEXT,
): string {
  const value = optionalText(args, name, max);
  if (value === undefined || value.trim() === '') refuse(`${name}: expected a non-empty string`);
  return value;
}

function optionalBoolean(
  args: Readonly<Record<string, unknown>>,
  name: string,
): boolean | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') refuse(`${name}: expected true or false`);
  return value;
}

function optionalInteger(
  args: Readonly<Record<string, unknown>>,
  name: string,
  min: number,
  max: number,
): number | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    refuse(`${name}: expected an integer from ${min} to ${max}`);
  }
  return value;
}

function optionalWord(args: Readonly<Record<string, unknown>>, name: string): string | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !WORD.test(value)) refuse(`${name}: expected a single word`);
  return value;
}

function optionalObject(
  args: Readonly<Record<string, unknown>>,
  name: string,
): Readonly<Record<string, unknown>> | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    refuse(`${name}: expected a JSON object`);
  }
  return value as Readonly<Record<string, unknown>>;
}

function requiredObject(
  args: Readonly<Record<string, unknown>>,
  name: string,
): Readonly<Record<string, unknown>> {
  return optionalObject(args, name) ?? refuse(`${name}: expected a JSON object`);
}

/** A date PostHog reads as ISO 8601 : checked by `Date.parse`, sent as given. */
function requiredDate(args: Readonly<Record<string, unknown>>, name: string): string {
  const value = args[name];
  if (typeof value !== 'string' || value.length > 64 || Number.isNaN(Date.parse(value))) {
    refuse(`${name}: expected an ISO 8601 date and time`);
  }
  return value;
}

/** The fields of a list : `search`, `limit`, `offset`. */
function pageOf(
  args: Readonly<Record<string, unknown>>,
): Readonly<Record<string, string | number | undefined>> {
  return {
    search: optionalText(args, 'search', 200),
    limit: optionalInteger(args, 'limit', 1, MAX_LIMIT),
    offset: optionalInteger(args, 'offset', 0, 1_000_000),
  };
}

/** The object without its `undefined` fields. */
function defined(fields: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

// ─────────────────────────────────────────────────────────────────────────────
// Slices
// ─────────────────────────────────────────────────────────────────────────────

const ANY: SliceSegment = ANY_IDENT;

function ident(value: string): SliceSegment {
  return { kind: 'ident', value };
}

function slice(
  project: string,
  entity: string,
  id: SliceSegment | null,
  action: 'R' | 'W',
  leaf?: string,
): Slice {
  const path: SliceSegment[] = [
    { kind: 'name', value: 'project' },
    ident(project),
    { kind: 'name', value: entity },
  ];
  if (id !== null) path.push(id);
  if (leaf !== undefined) path.push({ kind: 'name', value: leaf });
  return { service: SERVICE_ID, path, action };
}

// ─────────────────────────────────────────────────────────────────────────────
// The reader
// ─────────────────────────────────────────────────────────────────────────────

const DECLARED = declaredArgumentsOf(posthogTools);

/**
 * The one reader of a call : the closed argument surface, the project, then
 * the tool and each argument through its grammar (`readTool`, whose default
 * refuses an unknown tool). Every refusal is a sentence the agent can act on.
 */
export function readCall(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PosthogCall | Denied {
  const undeclared = undeclaredArgumentDenial(DECLARED, tool, args);
  if (undeclared !== null) return { denied: undeclared };
  const project = resolveProject(args, resources);
  if ('denied' in project) return project;
  try {
    const read = readTool(tool, args, project.ref);
    return { project: project.ref, ...read };
  } catch (error) {
    if (error instanceof Refused) return { denied: error.message };
    throw error;
  }
}

function readTool(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  p: string,
): { readonly slices: readonly Slice[]; readonly request: PosthogRequest } {
  switch (tool) {
    case TOOL.dashboardsGetAll:
      return {
        slices: [slice(p, 'dashboard', ANY, 'R')],
        request: { method: 'GET', path: '/dashboards/', query: pageOf(args) },
      };
    case TOOL.dashboardGet: {
      const id = requiredId(args);
      return {
        slices: [slice(p, 'dashboard', ident(id), 'R')],
        request: { method: 'GET', path: `/dashboards/${id}/` },
      };
    }
    case TOOL.insightsList:
      return {
        slices: [slice(p, 'insight', ANY, 'R')],
        request: { method: 'GET', path: '/insights/', query: { ...pageOf(args), saved: true } },
      };
    case TOOL.insightGet: {
      const id = requiredId(args);
      return {
        slices: [slice(p, 'insight', ident(id), 'R')],
        request: { method: 'GET', path: `/insights/${id}/` },
      };
    }
    case TOOL.insightQuery: {
      // The insight's result, computed now if the cache is stale.
      const id = requiredId(args);
      return {
        slices: [slice(p, 'insight', ident(id), 'R')],
        request: { method: 'GET', path: `/insights/${id}/`, query: { refresh: 'blocking' } },
      };
    }
    case TOOL.featureFlagGetAll:
      return {
        slices: [slice(p, 'flag', ANY, 'R')],
        request: {
          method: 'GET',
          path: '/feature_flags/',
          query: { ...pageOf(args), active: optionalBoolean(args, 'active') },
        },
      };
    case TOOL.featureFlagGetDefinition: {
      const id = requiredId(args);
      return {
        slices: [slice(p, 'flag', ident(id), 'R')],
        request: { method: 'GET', path: `/feature_flags/${id}/` },
      };
    }
    case TOOL.experimentList:
      return {
        slices: [slice(p, 'experiment', ANY, 'R')],
        request: { method: 'GET', path: '/experiments/', query: pageOf(args) },
      };
    case TOOL.experimentGet: {
      const id = requiredId(args);
      return {
        slices: [slice(p, 'experiment', ident(id), 'R')],
        request: { method: 'GET', path: `/experiments/${id}/` },
      };
    }
    case TOOL.annotationsList:
      return {
        slices: [slice(p, 'annotation', ANY, 'R')],
        request: { method: 'GET', path: '/annotations/', query: pageOf(args) },
      };
    case TOOL.errorIssuesList:
      return {
        slices: [slice(p, 'error-issue', ANY, 'R')],
        request: {
          method: 'POST',
          path: '/error_tracking/query/issues/',
          body: defined({
            status: optionalWord(args, 'status'),
            searchQuery: optionalText(args, 'searchQuery', 500),
            orderBy: optionalWord(args, 'orderBy'),
            limit: optionalInteger(args, 'limit', 1, MAX_LIMIT),
            offset: optionalInteger(args, 'offset', 0, 1_000_000),
          }),
        },
      };
    case TOOL.errorIssue: {
      const id = issueId(args.issueId) ?? refuse('issueId: expected the UUID of an error issue');
      return {
        slices: [slice(p, 'error-issue', ident(id), 'R')],
        request: { method: 'POST', path: '/error_tracking/query/issue/', body: { issueId: id } },
      };
    }
    case TOOL.executeSql:
      return {
        slices: [slice(p, 'events', null, 'R')],
        request: {
          method: 'POST',
          path: '/query/',
          body: { query: { kind: 'HogQLQuery', query: requiredText(args, 'query', MAX_SQL) } },
        },
      };
    case TOOL.insightCreate:
      return {
        slices: [slice(p, 'insight', ANY, 'W')],
        request: {
          method: 'POST',
          path: '/insights/',
          body: defined({
            name: requiredText(args, 'name', 400),
            description: optionalText(args, 'description', 400),
            query: requiredObject(args, 'query'),
            saved: true,
          }),
        },
      };
    case TOOL.dashboardCreate:
      return {
        slices: [slice(p, 'dashboard', ANY, 'W')],
        request: {
          method: 'POST',
          path: '/dashboards/',
          body: defined({
            name: requiredText(args, 'name', 400),
            description: optionalText(args, 'description'),
            pinned: optionalBoolean(args, 'pinned'),
          }),
        },
      };
    case TOOL.annotationCreate: {
      // Always the project's (or one insight's) : `scope` is not an argument,
      // so an organization-wide annotation cannot be asked for.
      const insight = optionalId(args, 'dashboard_item');
      return {
        slices: [slice(p, 'annotation', ANY, 'W')],
        request: {
          method: 'POST',
          path: '/annotations/',
          body: defined({
            content: requiredText(args, 'content', 8192),
            date_marker: requiredDate(args, 'date_marker'),
            dashboard_item: insight === undefined ? undefined : Number(insight),
            scope: insight === undefined ? 'project' : 'dashboard_item',
            creation_type: 'USR',
          }),
        },
      };
    }
    case TOOL.createFeatureFlag: {
      const key = args.key;
      if (typeof key !== 'string' || !FLAG_KEY.test(key)) {
        refuse('key: expected letters, digits, - and _ only');
      }
      return {
        slices: [slice(p, 'flag', ANY, 'W')],
        request: {
          method: 'POST',
          path: '/feature_flags/',
          body: defined({
            key,
            name: optionalText(args, 'name'),
            filters: optionalObject(args, 'filters'),
            active: optionalBoolean(args, 'active'),
          }),
        },
      };
    }
    case TOOL.updateFeatureFlag: {
      const id = requiredId(args);
      const changes = defined({
        name: optionalText(args, 'name'),
        filters: optionalObject(args, 'filters'),
        active: optionalBoolean(args, 'active'),
      });
      if (Object.keys(changes).length === 0) refuse('name, filters or active: nothing to change');
      return {
        slices: [slice(p, 'flag', ident(id), 'W')],
        request: {
          method: 'PATCH',
          path: `/feature_flags/${id}/`,
          body: {
            ...changes,
            ...defined({ version: optionalInteger(args, 'version', 0, 1_000_000) }),
          },
        },
      };
    }
    case TOOL.featureFlagEnable:
    case TOOL.featureFlagDisable: {
      const id = requiredId(args);
      const verb = tool === TOOL.featureFlagEnable ? 'enable' : 'disable';
      return {
        slices: [slice(p, 'flag', ident(id), 'W')],
        request: {
          method: 'POST',
          path: `/feature_flags/${id}/${verb}/`,
          body: defined({ version: optionalInteger(args, 'version', 0, 1_000_000) }),
        },
      };
    }
    case TOOL.deleteFeatureFlag: {
      // PostHog deletes a flag softly (`deleted: true`), as its own MCP tool does.
      const id = requiredId(args);
      return {
        slices: [slice(p, 'flag', ident(id), 'W', 'delete')],
        request: {
          method: 'PATCH',
          path: `/feature_flags/${id}/`,
          body: {
            deleted: true,
            ...defined({ version: optionalInteger(args, 'version', 0, 1_000_000) }),
          },
        },
      };
    }
    default:
      return refuse(`unknown tool '${tool}'`);
  }
}
