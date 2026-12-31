/**
 * Arguments of the `supabase` service: `readSupabaseCall`, the one reader of a call, with the
 * project resolution (`resolveProjectRef`, `branchParentOf`) and the mission's projects, that
 * `parts` and `execute` share.
 *
 * Spec : docs/spec/gateway-risk-model.md §7 ; docs/spec/vaubaan-gateway.md §10
 *        ("a classification error is a security hole").
 * Handbook : docs/handbook/services/supabase.md.
 *
 * Pure : no IO, no credential, no `Date`. `execute.ts` resolves the project with the same
 * function and builds every URL from its answer, so the project a call was placed on is the
 * project the request reaches.
 *
 * ─── Cardinality markers ────────────────────────────────────────────────
 *
 * The slice DSL has no notion of cardinality, so the reader encodes it
 * as literal identifiers in the identifier position :
 *
 *   row[bulk]   a write of rows (UPDATE/DELETE, TRUNCATE, a column rewrite…).
 *               No tool writes one identified row : `row[one]` is emitted by
 *               nothing, and the catalog entry it matched is deprecated.
 *   object[one] / object[bulk]   idem for storage paths
 *   user[one]   / user[bulk]     idem for GoTrue users
 *
 * `actionsOfSlice` (`parts.ts`) reads the same literals, so `user[one].W` is the
 * single-user write and not the bulk one, and vice versa. Where the value
 * does not matter for the risk (a schema or table name in a migration), the
 * marker `any` is emitted (`UNNAMED`, which says why it is not `[*]`) ; the
 * catalog uses `[*]` there.
 *
 * A single-user or single-object write emits the marker slice **alone**
 * (`user[one].W`, `object[one].W`). The user id or object path is validated
 * but is not a slice segment : no catalog entry names an arbitrary
 * identifier there, so it would land on the fallback, and an id spelled
 * `bulk` would be read as the bulk marker.
 *
 * ─── One project resolution, shared with execute ────────────────────────
 *
 * `resolveProjectRef(args, resources)` decides which project a call targets.
 * `execute.ts` calls the same function with the same inputs and builds every
 * URL from its answer, so the project named in the authorised slices is the
 * project the request reaches. Never read `args.project_ref` anywhere else.
 *
 * ─── One grammar per identifier kind, shared with execute ───────────────
 *
 * Every argument that lands in a URL path, a query string, a host, a header
 * or the SQL text the plugin writes is read by `readIdentifiers(tool, args)`
 * (and `tableSchemas` for `list_tables`), with the grammar of its kind
 * (`identifiers.ts`). `execute.ts` reads them through the same function and
 * builds its request from the answer, never from `args`.
 *
 * ─── execute_sql is read-only, and reads two kinds of schema ────────────
 *
 * Risk-model spec §7.2 #2 : `execute_sql` is strictly read-only. The
 * reader only ever emits R slices ; `execute.ts` enforces it by calling
 * the Management API read-only endpoint, where Postgres refuses any mutation.
 *
 * Which read is decided by `query-sql.ts`, from what the SQL names :
 * `schema[any].row[bulk].R` always, plus `schema[managed].row[bulk].R` when
 * the query names a schema Supabase manages (`auth`, `vault`, `storage`…) or
 * cannot be read with confidence. `managed` is a literal marker like `bulk` :
 * the catalog entry `supabase.read-managed-schemas` names it, and no argument
 * of a tool can spell it into a slice.
 *
 * ─── apply_migration and write_sql : one slice per write class, fail closed ─
 *
 * A migration is arbitrary SQL. `migration-sql.ts` reads it against an
 * allow-list of statement shapes : the schema write is always emitted, plus
 * `row[bulk].W`, `policy[any].W`, `db-role[any].W`, `extension[any].W` for
 * the classes the recognised statements take. As soon as one statement is
 * not recognised (dynamic SQL, function body, CTE, unknown command…) every
 * class is emitted, so the mission needs all of them. A query that is not a
 * non-empty string is denied.
 *
 * `write_sql` reads its SQL with the same reader : the same slices, except that
 * SQL made only of row writes (INSERT, UPDATE, DELETE, TRUNCATE, with BEGIN /
 * COMMIT around them) emits no schema write, so it needs the bulk row write alone.
 */

import {
  declaredArgumentsOf,
  givenName,
  isList,
  isRecord,
  resourceByName,
  undeclaredArgumentDenial,
  unknownResource,
  type Denial,
  type PartsAccount,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL, projectUrl } from './identity.ts';
import { PROJECT_TYPE } from './resource-types.ts';
import {
  advisorType,
  base64Text,
  bucketId,
  emailAddress,
  mediaType,
  objectPath,
  pageNumber,
  signedUrlTtl,
  pathIdent,
  projectRefIdent,
  sliceName,
  tableSchemas,
} from './identifiers.ts';
import { readDeployLink } from './functions.ts';
import { i, n, project, slice, UNNAMED } from './slice-helpers.ts';
import { migrationSlices, writeSqlSlices } from './sql-slices.ts';
import { readQuerySql } from './query-sql.ts';
import { supabaseTools } from './tools.ts';

export type Args = Readonly<Record<string, unknown>>;

/** Read one identifier from the arguments ; `null` when it is missing or malformed. */
type Reader = (args: Args) => string | null;

/** The identifiers of one call, by argument name. Asking for one the tool does not read is a bug. */
export type ToolIdentifiers = (name: string) => string;

interface ToolDescriptor {
  /**
   * The identifier arguments of the tool, each with its grammar, in the order
   * they are checked. The key names the argument in the denial. `execute`
   * builds its request from the same values (`readIdentifiers`).
   */
  readonly ids?: Readonly<Record<string, Reader>>;
  /** Turn the call into slices for the resolved project ref ; `string` = denial reason. */
  readonly produce: (id: ToolIdentifiers, projectRef: string, args: Args) => Slice[] | string;
}

/** The reader of a required argument held to one grammar. */
function arg(name: string, grammar: (value: unknown) => string | null): Record<string, Reader> {
  return { [name]: (args) => grammar(args[name]) };
}

/** The schema marker of a read that reaches the schemas Supabase manages. */
const MANAGED = 'managed';

function missing(name: string): string {
  return `${name}: missing or malformed.`;
}

/** A SQL text the reader accepts : a non-blank string. */
function sqlText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

// ─── per-tool producers ─────────────────────────────────────────────────────

const settingsRead = (_id: ToolIdentifiers, ref: string): Slice[] => [
  slice([...project(ref), n('project-settings')], 'R'),
];

/** Single-user write : the `user[one]` cardinality marker, the slice the catalog matches. */
function userWrite(ref: string): Slice[] {
  return [slice([...project(ref), n('user'), i('one')], 'W')];
}

/**
 * The fields of a user that sign in as them, or grant them roles: setting one is the
 * `credential` slice beside the user write. At creation the identity is new, so only
 * `app_metadata` (roles, claims) counts; an update takes over an existing user.
 */
const CREDENTIAL_FIELDS_AT_UPDATE = [
  'password',
  'email',
  'email_confirm',
  'phone',
  'phone_confirm',
  'app_metadata',
] as const;
const CREDENTIAL_FIELDS_AT_CREATE = ['app_metadata'] as const;

function userWriteWithCredential(ref: string, args: Args, fields: readonly string[]): Slice[] {
  const touches = fields.some((field) => args[field] !== undefined && args[field] !== null);
  return touches
    ? [...userWrite(ref), slice([...project(ref), n('user'), i('one'), n('credential')], 'W')]
    : userWrite(ref);
}

/** Single-object write : the `object[one]` cardinality marker under its bucket. */
function objectWrite(ref: string, bucket: string): Slice[] {
  return [slice([...project(ref), n('bucket'), i(bucket), n('object'), i('one')], 'W')];
}

/** The secret names of a call : each a string, or an object whose `key` is one ; `null` when one is not. */
function secretNames(raw: unknown, key: string): string[] | null {
  if (!isList(raw) || raw.length === 0) return null;
  const names: string[] = [];
  for (const item of raw) {
    const name = sliceName(isRecord(item) ? item[key] : item);
    if (!name) return null;
    names.push(name);
  }
  return names;
}

export const TOOLS: Readonly<Record<string, ToolDescriptor>> = {
  // ─── db ───────────────────────────────────────────────────────────────────
  [TOOL.getProject]: { produce: settingsRead },
  [TOOL.getAnonKey]: { produce: settingsRead },
  [TOOL.getAdvisors]: {
    // The advisor family is a path segment of the request : a closed set.
    ids: { type: (args) => advisorType(args.type) },
    produce: settingsRead,
  },
  [TOOL.listTables]: {
    produce: (_id, ref, args) => {
      // The schema names are written into the SQL text `execute` sends.
      if (tableSchemas(args) === null) return missing('schemas');
      return [slice([...project(ref), n('schema'), UNNAMED, n('table'), UNNAMED], 'R')];
    },
  },
  [TOOL.listMigrations]: {
    produce: (_id, ref) => [slice([...project(ref), n('migration'), UNNAMED], 'R')],
  },
  [TOOL.applyMigration]: {
    produce: (_id, ref, args) => {
      const query = sqlText(args.query);
      return query === null ? missing('query') : migrationSlices(query, ref);
    },
  },
  // Free-form SQL that writes, on the writable endpoint, without a migration record.
  [TOOL.writeSql]: {
    produce: (_id, ref, args) => {
      const query = sqlText(args.query);
      return query === null ? missing('query') : writeSqlSlices(query, ref);
    },
  },
  // Always R : the read-only endpoint enforces it. The data read, plus the managed
  // schemas when the SQL names one or cannot be read with confidence (fail closed).
  [TOOL.executeSql]: {
    produce: (_id, ref, args) => {
      const query = sqlText(args.query);
      if (query === null) return missing('query');
      const rows = (schema: SliceSegment): Slice =>
        slice([...project(ref), n('schema'), schema, n('row'), i('bulk')], 'R');
      return readQuerySql(query).managed ? [rows(UNNAMED), rows(i(MANAGED))] : [rows(UNNAMED)];
    },
  },

  // ─── preview branches ─────────────────────────────────────────────────────
  // Listed under the parent project ; read, deleted and reset under the branch
  // itself, a resource with the service label `preview` (ADR a-plugin-declares-
  // levels-labels-and-rule-names-on-its-paths) : judged on the branch's holding.
  [TOOL.listBranches]: {
    produce: (_id, ref) => [slice([...project(ref), n('branch'), UNNAMED], 'R')],
  },
  [TOOL.getBranch]: {
    produce: (_id, ref) => [slice([...project(ref), n('branch')], 'R')],
  },
  [TOOL.deleteBranch]: {
    produce: (_id, ref) => [slice([...project(ref), n('branch'), n('delete')], 'W')],
  },
  [TOOL.resetBranch]: {
    produce: (_id, ref) => [slice([...project(ref), n('branch'), n('reset')], 'W')],
  },

  // ─── storage ──────────────────────────────────────────────────────────────
  [TOOL.listBuckets]: {
    produce: (_id, ref) => [slice([...project(ref), n('bucket'), UNNAMED], 'R')],
  },
  [TOOL.getStorageConfig]: {
    produce: (_id, ref) => [slice([...project(ref), n('storage-config')], 'R')],
  },
  [TOOL.updateStorageConfig]: {
    produce: (_id, ref) => [slice([...project(ref), n('storage-config')], 'W')],
  },
  [TOOL.createBucket]: {
    // Storage names the bucket after `id`, and after `name` when `id` is
    // absent. A malformed `id` is a denial : `name` is not a second chance,
    // `execute` sends both as given.
    ids: { id: (args) => bucketId(args.id !== undefined ? args.id : args.name) },
    produce: (id, ref) => [slice([...project(ref), n('bucket'), i(id('id'))], 'W')],
  },
  [TOOL.updateBucket]: {
    ids: arg('id', bucketId),
    produce: (id, ref) => [slice([...project(ref), n('bucket'), i(id('id'))], 'W')],
  },
  [TOOL.deleteBucket]: {
    ids: arg('id', bucketId),
    // The bucket itself, plus the cascade on every object it holds.
    produce: (id, ref) => [
      slice([...project(ref), n('bucket'), i(id('id'))], 'W'),
      slice([...project(ref), n('bucket'), i(id('id')), n('object'), i('bulk')], 'W'),
    ],
  },
  [TOOL.listObjects]: {
    ids: arg('bucket', bucketId),
    produce: (id, ref) => [
      slice([...project(ref), n('bucket'), i(id('bucket')), n('object'), UNNAMED], 'R'),
    ],
  },
  [TOOL.uploadObject]: {
    ids: {
      ...arg('bucket', bucketId),
      ...arg('path', objectPath),
      // The media type becomes a request header.
      content_type: (args) => mediaType(args.content_type),
      // The bytes to store: absent or of another type, `String(undefined)` would be
      // uploaded as six bytes of valid base64 over the object.
      content_base64: (args) => base64Text(args.content_base64),
    },
    produce: (id, ref) => objectWrite(ref, id('bucket')),
  },
  [TOOL.deleteObject]: {
    ids: { ...arg('bucket', bucketId), ...arg('path', objectPath) },
    produce: (id, ref) => objectWrite(ref, id('bucket')),
  },
  [TOOL.createSignedUrl]: {
    ids: {
      ...arg('bucket', bucketId),
      ...arg('path', objectPath),
      expires_in: (args) => signedUrlTtl(args.expires_in),
    },
    produce: (id, ref) => [
      slice(
        [
          ...project(ref),
          n('bucket'),
          i(id('bucket')),
          n('object'),
          i(id('path')),
          n('signed-url'),
          UNNAMED,
        ],
        'R',
      ),
    ],
  },

  // ─── auth ─────────────────────────────────────────────────────────────────
  [TOOL.getAuthConfig]: {
    produce: (_id, ref) => [slice([...project(ref), n('auth-config')], 'R')],
  },
  [TOOL.updateAuthConfig]: {
    produce: (_id, ref) => [slice([...project(ref), n('auth-config')], 'W')],
  },
  [TOOL.listSsoProviders]: {
    produce: (_id, ref) => [slice([...project(ref), n('sso-provider'), UNNAMED], 'R')],
  },
  [TOOL.getSsoProvider]: {
    ids: arg('provider_id', pathIdent),
    produce: (id, ref) => [slice([...project(ref), n('sso-provider'), i(id('provider_id'))], 'R')],
  },
  [TOOL.createSsoProvider]: {
    ids: arg('type', pathIdent),
    produce: (id, ref) => [slice([...project(ref), n('sso-provider'), i(id('type'))], 'W')],
  },
  [TOOL.updateSsoProvider]: {
    ids: arg('provider_id', pathIdent),
    produce: (id, ref) => [slice([...project(ref), n('sso-provider'), i(id('provider_id'))], 'W')],
  },
  [TOOL.deleteSsoProvider]: {
    ids: arg('provider_id', pathIdent),
    produce: (id, ref) => [slice([...project(ref), n('sso-provider'), i(id('provider_id'))], 'W')],
  },
  [TOOL.listThirdPartyAuth]: {
    produce: (_id, ref) => [slice([...project(ref), n('third-party-auth'), UNNAMED], 'R')],
  },
  [TOOL.getThirdPartyAuth]: {
    ids: arg('tpa_id', pathIdent),
    produce: (id, ref) => [slice([...project(ref), n('third-party-auth'), i(id('tpa_id'))], 'R')],
  },
  [TOOL.createThirdPartyAuth]: {
    ids: arg('type', pathIdent),
    produce: (id, ref) => [slice([...project(ref), n('third-party-auth'), i(id('type'))], 'W')],
  },
  [TOOL.deleteThirdPartyAuth]: {
    ids: arg('tpa_id', pathIdent),
    produce: (id, ref) => [slice([...project(ref), n('third-party-auth'), i(id('tpa_id'))], 'W')],
  },
  [TOOL.listUsers]: {
    // Both numbers are written into the query string of the request.
    ids: {
      page: (args) => pageNumber(args.page, 1),
      per_page: (args) => pageNumber(args.per_page, 50),
    },
    produce: (_id, ref) => [slice([...project(ref), n('user'), UNNAMED], 'R')],
  },
  [TOOL.getUser]: {
    ids: arg('user_id', pathIdent),
    produce: (id, ref) => [slice([...project(ref), n('user'), i(id('user_id'))], 'R')],
  },
  [TOOL.createUser]: {
    // The identity does not exist yet : one user is created, whatever names it.
    produce: (_id, ref, args) => userWriteWithCredential(ref, args, CREDENTIAL_FIELDS_AT_CREATE),
  },
  [TOOL.updateUser]: {
    ids: arg('user_id', pathIdent),
    produce: (_id, ref, args) => userWriteWithCredential(ref, args, CREDENTIAL_FIELDS_AT_UPDATE),
  },
  [TOOL.deleteUser]: {
    ids: arg('user_id', pathIdent),
    produce: (_id, ref) => userWrite(ref),
  },
  [TOOL.generateLink]: {
    ids: { ...arg('email', emailAddress), ...arg('type', pathIdent) },
    produce: (id, ref) => [
      slice([...project(ref), n('user'), i(id('email')), n('link'), i(id('type'))], 'W'),
    ],
  },

  // ─── functions ────────────────────────────────────────────────────────────
  [TOOL.listFunctions]: {
    produce: (_id, ref) => [slice([...project(ref), n('edge-function'), UNNAMED], 'R')],
  },
  [TOOL.getFunction]: {
    ids: arg('function_slug', pathIdent),
    produce: (id, ref) => [
      slice([...project(ref), n('edge-function'), i(id('function_slug'))], 'R'),
    ],
  },
  [TOOL.getFunctionBody]: {
    ids: arg('function_slug', pathIdent),
    produce: (id, ref) => [
      slice([...project(ref), n('edge-function'), i(id('function_slug')), n('function-body')], 'R'),
      slice([...project(ref), n('edge-function'), i(id('function_slug'))], 'R'),
    ],
  },
  [TOOL.listFunctionSecrets]: {
    produce: (_id, ref) => [slice([...project(ref), n('function-secret'), UNNAMED], 'R')],
  },
  [TOOL.createFunction]: {
    ids: arg('slug', pathIdent),
    produce: (id, ref) => [slice([...project(ref), n('edge-function'), i(id('slug'))], 'W')],
  },
  [TOOL.updateFunction]: {
    ids: arg('function_slug', pathIdent),
    produce: (id, ref) => [
      slice([...project(ref), n('edge-function'), i(id('function_slug'))], 'W'),
    ],
  },
  [TOOL.deleteFunction]: {
    ids: arg('function_slug', pathIdent),
    produce: (id, ref) => [
      slice([...project(ref), n('edge-function'), i(id('function_slug'))], 'W'),
    ],
  },
  [TOOL.deployFunction]: {
    ids: arg('slug', pathIdent),
    produce: (id, ref, args) => {
      // A deployment replaces what runs : the code (`files`, in whatever shape the
      // caller gave it) and how it is exposed (`verify_jwt`, the entrypoint). Both
      // writes, always — `update_function` prices the same changes as a body write.
      if (args.files !== undefined && !Array.isArray(args.files)) return missing('files');
      return [
        slice(
          [...project(ref), n('edge-function'), i(id('slug')), n('function-deployment'), UNNAMED],
          'W',
        ),
        slice([...project(ref), n('edge-function'), i(id('slug'))], 'W'),
      ];
    },
  },
  [TOOL.createDeployLink]: {
    ids: arg('slug', pathIdent),
    produce: (id, ref, args) => {
      // The link deploys what deploy_function deploys : priced the same, when it is made.
      const read = readDeployLink(args);
      if (typeof read === 'string') return read;
      return [
        slice(
          [...project(ref), n('edge-function'), i(id('slug')), n('function-deployment'), UNNAMED],
          'W',
        ),
        slice([...project(ref), n('edge-function'), i(id('slug'))], 'W'),
      ];
    },
  },
  [TOOL.createFunctionSecrets]: {
    produce: (_id, ref, args) => {
      const names = secretNames(args.secrets, 'name');
      if (!names) return missing('secrets');
      return names.map((name) => slice([...project(ref), n('function-secret'), i(name)], 'W'));
    },
  },
  [TOOL.deleteFunctionSecrets]: {
    produce: (_id, ref, args) => {
      const names = secretNames(args.names, 'name');
      if (!names) return missing('names');
      return names.map((name) => slice([...project(ref), n('function-secret'), i(name)], 'W'));
    },
  },
};

/**
 * The identifier arguments of a call, each read by the grammar of its kind —
 * the **only** place that reads them, for `partsOfSupabase` and for
 * `executeSupabase` alike. The reader builds its slices from the answer
 * and the executor its URLs, query strings and headers : what is split
 * is what is sent. A missing or malformed identifier is a denial, never
 * escaped nor replaced.
 */
export function readIdentifiers(
  tool: string,
  args: Args,
): { readonly id: ToolIdentifiers } | { readonly denied: string } {
  const descriptor = descriptorOf(tool);
  if (!descriptor) return { denied: `unknown supabase tool '${tool}'.` };
  const values = new Map<string, string>();
  for (const [name, read] of Object.entries(descriptor.ids ?? {})) {
    const value = read(args);
    if (value === null) return { denied: missing(name) };
    values.set(name, value);
  }
  return {
    id: (name) => {
      const value = values.get(name);
      if (value === undefined) {
        throw new Error(`${SERVICE_ID}: tool '${tool}' reads no identifier '${name}'`);
      }
      return value;
    },
  };
}

/** The descriptor of a declared tool ; an inherited key (`constructor`) is no tool. */
function descriptorOf(tool: string): ToolDescriptor | undefined {
  return Object.hasOwn(TOOLS, tool) ? TOOLS[tool] : undefined;
}

const DECLARED_ARGUMENTS = declaredArgumentsOf(supabaseTools);

/** Where a refused call finds the projects it may name (`list_projects` keeps to the mission). */
const PICK_PROJECT = `${TOOL.listProjects} lists the ones you can name.`;

/**
 * Which project the call targets — the **only** place that decides it, for
 * `partsOfSupabase` and for `executeSupabase` alike.
 *
 *   - `project_ref` names one of the Supabase projects given (the account's known ones for
 *     `parts`, the mission's for `execute`) by its ref, or one the mission reaches by its exact
 *     name (`resourceByName`: the account's projects outside the mission are never looked at
 *     for a name, P923) ; the answer is always the resource's ref, held to the ref grammar. A
 *     name no mission project bears is declined as a ref no project bears (`unknownResource`),
 *     whatever the account holds under it ; a name several mission projects share is declined
 *     naming their refs ; anything else, an array or an object included, is a denial — never
 *     coerced, never skipped. The
 *     value as the agent gave it comes back with the ref (`given`) : a later refusal names it,
 *     never the ref it resolved to (SDK `unknownResource`) ;
 *   - `project_ref` absent : refused, never deduced, even when one project alone is given ;
 *   - the camelCase `projectRef` is not an argument of any tool : a call
 *     carrying it is denied, so no second spelling can name another project.
 *
 * A refusal names no project outside the mission and counts none (those `parts` reads may lie
 * outside it) : it sends to `supabase__list_projects`, which keeps to the mission.
 */
export function resolveProjectRef(
  args: Args,
  resources: readonly Resource[],
  account?: PartsAccount,
): { ref: string; given: string } | Denial {
  if (args.projectRef !== undefined) {
    return { denied: 'projectRef: unknown argument, name the project with project_ref.' };
  }
  if (args.project_ref === undefined) {
    return {
      denied: `project_ref: argument missing; name the project with project_ref, its ref or its name. ${PICK_PROJECT}`,
    };
  }
  const own = resources.filter(isProjectResource);
  const given = args.project_ref;
  const byRef = own.find((r) => r.ref === given);
  if (byRef !== undefined) return refOf(byRef, byRef.ref);
  if (typeof given === 'string') {
    const byName = resourceByName(own, account, (r) => r.displayName === given, {
      type: PROJECT_TYPE,
      argument: 'project_ref',
      value: given,
    });
    if (byName !== undefined) return 'denied' in byName ? byName : refOf(byName, given);
  }
  // No ref, and no resource's name: a value no resource bears, unless it is no name at all
  // (`givenName`), so a name outside the mission and one nowhere read alike (P923).
  const explicit = projectRefIdent(given) ?? givenName(given);
  if (explicit === null) return { denied: missing('project_ref') };
  return unknownResource(PROJECT_TYPE, explicit);
}

/**
 * The tools that act on a preview branch itself : the resource they name must be one discovery
 * described as a branch. Any other ref, a project of the mission among them, is declined as an
 * unknown project (`unknownResource`), word for word as a ref no project bears: a refusal that
 * told them apart would say whether a ref exists outside the mission (P852; Lot 7,
 * 2026-12-23). The refusal names the value the agent gave, a project's name as given, never
 * the ref it resolved to: the "reach this resource" it raises cites that value alone.
 * `execute` checks it again at Supabase before acting.
 */
const BRANCH_ONLY_TOOLS: ReadonlySet<string> = new Set([
  TOOL.getBranch,
  TOOL.deleteBranch,
  TOOL.resetBranch,
]);

/**
 * The parent project of a mission resource discovery described as a preview
 * branch (`metadata.parent_project_ref`, held to the ref grammar), or `null`
 * for a project or a ref the mission does not hold. A default branch is never
 * a resource : it is the project itself.
 */
export function branchParentOf(ref: string, resources: readonly Resource[]): string | null {
  const resource = resources.find((r) => r.service === SERVICE_ID && r.ref === ref);
  const metadata = resource?.metadata;
  if (metadata === undefined) return null;
  const parent = projectRefIdent(metadata.parent_project_ref);
  return parent !== null && parent !== ref ? parent : null;
}

/**
 * The resource's ref as the call sends it (a URL path segment and a host label), with the
 * value the agent named it by.
 */
function refOf(resource: Resource, given: string): { ref: string; given: string } | Denial {
  const ref = projectRefIdent(resource.ref);
  return ref === null ? { denied: missing('project_ref') } : { ref, given };
}

/** One project of the mission, as `list_projects` answers it. */
export interface MissionProject {
  readonly ref: string;
  readonly name: string;
  readonly region: unknown;
  readonly url: string;
  /** A preview branch : its parent project's ref and its git branch. */
  readonly branch_of?: string;
  readonly git_branch?: unknown;
}

/** The note `list_projects` answers with : what it lists, and how to name a project. */
export const LIST_PROJECTS_NOTE =
  "The Supabase projects of this mission on this account; the account's other projects are left out. " +
  'A preview branch is listed as a project of its own, with `branch_of` naming its parent. ' +
  'Name one in `project_ref` by its ref or its name.';

/**
 * `list_projects` : the mission's projects of this account. Read from the
 * resources the gateway passes, never from Supabase : a project outside the
 * mission is not named, and the names listed are the names
 * `resolveProjectRef` accepts.
 */
export function missionProjects(resources: readonly Resource[]): {
  projects: MissionProject[];
  note: string;
} {
  const projects = resources.filter(isProjectResource).map((r) => {
    const parent = branchParentOf(r.ref, resources);
    return {
      ref: r.ref,
      name: r.displayName,
      region: r.metadata?.region ?? null,
      url: projectUrl(r.ref),
      ...(parent !== null ? { branch_of: parent, git_branch: r.metadata?.git_branch ?? null } : {}),
    };
  });
  return { projects, note: LIST_PROJECTS_NOTE };
}

/**
 * The slice of `list_projects` : one root leaf, `projects-list.R`, naming no
 * project (SDK 5.0, the resource tree from root) : the listing reads the
 * gateway's own records, so it is decided on the account's root, not on
 * each project's label. Refused when the mission holds no project.
 */
function readListProjects(
  args: Args,
  resources: readonly Resource[],
): SupabaseCallReading | Denial {
  const undeclared = undeclaredArgumentDenial(DECLARED_ARGUMENTS, TOOL.listProjects, args);
  if (undeclared !== null) return { denied: undeclared };
  if (!resources.some(isProjectResource)) {
    return { denied: 'The mission holds no Supabase project.' };
  }
  return { slices: [slice([n(PROJECTS_LIST)], 'R')], project: null };
}

/** A project or a preview branch, never the account's root (SDK 6 lists it first). */
function isProjectResource(r: Resource): boolean {
  return r.service === SERVICE_ID && (r.type ?? 'project') === 'project';
}

/** The root leaf `list_projects` reads (`supabase.projects-list.R`). */
export const PROJECTS_LIST = 'projects-list';

/** One call, read once : its slices, and the project it acts on with the identifiers it carries. */
export interface SupabaseCallReading {
  readonly slices: Slice[];
  /** `null` for `list_projects`, which the gateway answers from its resources. */
  readonly project: { readonly ref: string; readonly id: ToolIdentifiers } | null;
}

/**
 * The one reading of a call that `partsOfSupabase` and
 * `executeSupabase` share : the project (`resolveProjectRef`), the identifiers
 * (`readIdentifiers`), the declared arguments and the slices. A refusal here is the refusal
 * of all three, for the same reason.
 */
export function readSupabaseCall(
  tool: string,
  args: Args,
  resources: readonly Resource[],
  account?: PartsAccount,
): SupabaseCallReading | Denial {
  if (tool === TOOL.listProjects) return readListProjects(args, resources);
  const descriptor = descriptorOf(tool);
  if (!descriptor) return { denied: `unknown supabase tool '${tool}'.` };
  const target = resolveProjectRef(args, resources, account);
  if ('denied' in target) return target;
  if (BRANCH_ONLY_TOOLS.has(tool) && branchParentOf(target.ref, resources) === null) {
    return unknownResource(PROJECT_TYPE, target.given);
  }
  const read = readIdentifiers(tool, args);
  if ('denied' in read) return read;
  // `execute` builds most request bodies from the arguments: one the schema does not
  // declare is priced by no rule, and is refused rather than forwarded.
  const undeclared = undeclaredArgumentDenial(DECLARED_ARGUMENTS, tool, args);
  if (undeclared !== null) return { denied: undeclared };
  const produced = descriptor.produce(read.id, target.ref, args);
  if (typeof produced === 'string') return { denied: produced };
  return { slices: produced, project: { ref: target.ref, id: read.id } };
}
