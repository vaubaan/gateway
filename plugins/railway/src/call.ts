/**
 * Arguments of the `railway` service: the target resolution (`resolveTarget`), the
 * environments and services of a project, the variable-write reader and the identifier
 * grammars, that `parts` and `execute` share.
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7 (plugin contract) ;
 *            docs/spec/vaubaan-gateway.md §10 ("a classification error is a security hole").
 * Handbook : docs/handbook/services/railway.md.
 *
 * Pure : no IO, no credential, no `Date`. Conventions :
 *   - The project is a resource of the mission. Project-scoped tools take `projectId`
 *     explicitly, the id or the exact name (display name) of a resource of the mission, and
 *     the request carries its id ; when absent, the project is the one whose discovered
 *     environments contain the `environmentId` argument. Anything else is refused, never the
 *     only project, and the refusal names no project : it points to list-projects.
 *   - `environmentId` is forwarded upstream as given, so it must designate an environment of
 *     the project the call is split on : it is checked against the environments discovery
 *     stored on that project (`metadata.environments`). An id found nowhere in that list — or a
 *     project with no discovered environment — is refused. `accept-deploy` has nothing but
 *     `environmentId` to designate its target, so the argument is mandatory there.
 *   - Every identifier has one grammar, which `parts` and `execute` both use : a Railway id
 *     (`projectId`, `environmentId`, `serviceId`) is a `railwayId`, a variable name a
 *     `variableName` ; a malformed one is refused, never escaped. Both resolve the call with
 *     the same `resolveTarget` and `readVariableWrite`, and `execute` sends the ids they
 *     return : what is split is what is sent.
 *   - **Every id that is forwarded is bound to the mission's project.** A `serviceId` is one
 *     of the services discovery stored on the project (`servicesOf`, `readService`, through
 *     `resolveTarget`), an `environmentId` one of its environments. Two arguments of the
 *     upstream tools name an object nothing here can bind — discovery stores no deployment
 *     and no agent thread, and the split is pure — so they are **refused**, never forwarded :
 *     `deploymentId` of `get-logs` and `threadId` of `railway-agent` (`UNBOUND_ARGUMENTS`). The
 *     same credential reaches every project of the workspace : a forwarded id would let a
 *     mission on one project read the logs, or continue the agent conversation, of another.
 *   - `upsert-variables` replaces every variable when `replace` is anything but absent or
 *     `false`, and when the payload is empty or malformed (pessimistic) : the split then adds
 *     `bulk-variables-replace`.
 */

import {
  declaredArgumentsOf,
  givenName,
  resourceByName,
  undeclaredArgumentDenial,
  unknownResource,
  type Denial,
  type PartsAccount,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { ENVIRONMENT_TYPE, PROJECT_TYPE, SERVICE_ID, TOOL } from './identity.ts';
import { railwayTools, TOOLS_NAMING_ENVIRONMENT, UNBOUND_ARGUMENTS } from './tools.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Identifier grammars — one per kind, shared with `execute`
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An id Railway issues (project, environment, service, deployment — UUIDs) :
 * letters, digits, `_` and `-`, bounded. No dot, no separator, no escape :
 * the value is safe in a resource ref and names one object wherever the
 * service places it. Anything else is refused rather than escaped.
 */
export const RAILWAY_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The value as a Railway id, or `null`. */
export function railwayId(value: unknown): string | null {
  return typeof value === 'string' && RAILWAY_ID.test(value) ? value : null;
}

/**
 * A variable name : no comma, no bracket, no whitespace, bounded. It travels as a GraphQL
 * variable only.
 */
export const VARIABLE_NAME = /^[a-zA-Z0-9_./~-]{1,256}$/;

/** The value as a variable name, or `null`. */
export function variableName(value: unknown): string | null {
  return typeof value === 'string' && VARIABLE_NAME.test(value) ? value : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Tool table
// ─────────────────────────────────────────────────────────────────────────────

export type AccountKind =
  | 'read-account-bare' // whoami
  | 'read-account-projects' // list-projects
  | 'write-create-project'; // create-project

export type ProjectKind =
  | 'read-runtime-services' // list-services
  | 'read-runtime-deployments' // list-deployments
  | 'read-runtime-status' // get-status
  | 'read-runtime-logs' // get-logs
  | 'write-deploy' // redeploy, accept-deploy
  | 'write-agent' // railway-agent (meta-tool)
  | 'read-variables' // list-variables
  | 'write-variable' // upsert-variable, delete-variable
  | 'write-variables-bulk'; // upsert-variables (replace=true OR replace=false)

type Kind = AccountKind | ProjectKind;

export const TOOL_KIND: Readonly<Record<string, Kind>> = {
  [TOOL.whoami]: 'read-account-bare',
  [TOOL.listProjects]: 'read-account-projects',
  [TOOL.createProject]: 'write-create-project',
  [TOOL.listServices]: 'read-runtime-services',
  [TOOL.listDeployments]: 'read-runtime-deployments',
  [TOOL.getStatus]: 'read-runtime-status',
  [TOOL.getLogs]: 'read-runtime-logs',
  [TOOL.redeploy]: 'write-deploy',
  [TOOL.acceptDeploy]: 'write-deploy',
  [TOOL.railwayAgent]: 'write-agent',
  [TOOL.listVariables]: 'read-variables',
  [TOOL.upsertVariable]: 'write-variable',
  [TOOL.deleteVariable]: 'write-variable',
  [TOOL.upsertVariables]: 'write-variables-bulk',
};

const ACCOUNT_ONLY: ReadonlySet<Kind> = new Set<Kind>([
  'read-account-bare',
  'read-account-projects',
  'write-create-project',
]);

export function isAccountKind(kind: Kind): kind is AccountKind {
  return ACCOUNT_ONLY.has(kind);
}

/**
 * Tools whose upstream schema has no `projectId` : `environmentId` is the
 * only argument the request carries to designate their target, so it is
 * mandatory. The agent may still name the project in `projectId` (declared
 * to it, `tools.ts`) : it is read here, then dropped by `execute`.
 */
const ENVIRONMENT_REQUIRED =
  'environmentId: required, it is the only id the request carries to name the target.';
const TOOLS_ADDRESSED_BY_ENVIRONMENT: ReadonlySet<string> = new Set([TOOL.acceptDeploy]);

/** The refusal of a read of `TOOLS_NAMING_ENVIRONMENT` (`tools.ts`) without `environmentId`. */
export const ENVIRONMENT_NAMED_REQUIRED =
  'environmentId: required — name the environment the call reads, one of the project’s ' +
  `environments as ${TOOL.listProjects} lists them ; its label decides the call.`;

/** True when the tool needs a Railway project resource. */
export function isProjectScopedTool(tool: string): boolean {
  const kind = TOOL_KIND[tool];
  return kind !== undefined && !isAccountKind(kind);
}

// ─────────────────────────────────────────────────────────────────────────────
// Entry point
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Every project-scoped tool declares `projectId` (`tools.ts`), checked by
 * `resolveTarget` and written again by `execute` where the upstream schema
 * takes it ; an account-level tool declares none, so one given there is
 * refused like any undeclared argument, never forwarded unread.
 */
const DECLARED_ARGUMENTS = declaredArgumentsOf(railwayTools);

/**
 * The refusal for an argument `tool` does not declare, `null` when there is none :
 * the one rule `parts` and `execute` both apply, so neither side sends what the
 * other never read.
 */
export function undeclaredArgument(
  tool: string,
  args: Readonly<Record<string, unknown>>,
): string | null {
  return unboundArgument(tool, args) ?? undeclaredArgumentDenial(DECLARED_ARGUMENTS, tool, args);
}

/**
 * The refusal for an argument that names an object the plugin cannot bind to
 * the mission's project (`UNBOUND_ARGUMENTS`), `null` when the call carries
 * none. Present is refused, whatever the value — `null` and `''` included :
 * the argument is not read, so no value of it is acceptable.
 */
export function unboundArgument(
  tool: string,
  args: Readonly<Record<string, unknown>>,
): string | null {
  const unbound = Object.hasOwn(UNBOUND_ARGUMENTS, tool) ? UNBOUND_ARGUMENTS[tool] : undefined;
  if (unbound === undefined) return null;
  for (const [name, instead] of Object.entries(unbound)) {
    if (Object.hasOwn(args, name)) {
      return `${name}: not accepted by '${tool}' — it cannot be bound to the mission's project, so it is not sent. ${instead}`;
    }
  }
  return null;
}

/** Where the agent finds the projects it may name : the list answers within the mission. */
const LIST_HINT = `${TOOL.listProjects} lists the ones you can name, with their environments and services.`;

/** The refusal of a project-scoped call that names neither its project nor an environment of it. */
export const PROJECT_ID_MISSING = `projectId: argument missing; name one with projectId. ${LIST_HINT}`;

/**
 * What a project-scoped call runs on, as `parts` and `execute` both read
 * it. Every id went through `railwayId` ; `project` is a resource of the
 * mission, and `environmentId` and `serviceId`, when given, are one of its
 * discovered environments and one of its discovered services. There is no
 * other id : a call that names a deployment or an agent thread is refused
 * before it gets here (`unboundArgument`).
 */
export interface RailwayTarget {
  readonly project: Resource;
  readonly environmentId: string | null;
  readonly serviceId: string | null;
}

/**
 * Resolve the target of a project-scoped call — the **only** place that
 * decides it. `execute` calls it with the same inputs and writes the request
 * from its answer, so a call reaches the project, environment and service its
 * parts name, or nothing at all.
 */
export function resolveTarget(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
): RailwayTarget | Denial {
  const project = locateProject(tool, args, resources, account);
  if ('denied' in project) return project;
  // The ref of the resource is sent like an argument is : same grammar.
  if (railwayId(project.ref) === null) {
    return { denied: 'projectId: the project ref of this mission is not a Railway identifier.' };
  }

  const environment = readEnvironment(tool, args, project);
  if ('denied' in environment) return environment;

  const service = readService(args, project);
  if ('denied' in service) return service;
  return { project, environmentId: environment.id, serviceId: service.id };
}

/** `{ id, name }` pairs the discovery stores under `metadata.environments`. */
export interface RailwayEnvironmentRef {
  readonly id: string;
  readonly name: string;
}

/** Read the discovered Railway environments of a project resource (empty when absent or malformed). */
export function environmentsOf(resource: Resource): readonly RailwayEnvironmentRef[] {
  const raw = resource.metadata?.environments;
  if (!Array.isArray(raw)) return [];
  const out: RailwayEnvironmentRef[] = [];
  for (const item of raw) {
    if (
      typeof item === 'object' &&
      item !== null &&
      typeof (item as { id?: unknown }).id === 'string' &&
      typeof (item as { name?: unknown }).name === 'string'
    ) {
      out.push({ id: (item as { id: string }).id, name: (item as { name: string }).name });
    }
  }
  return out;
}

/** `{ id, name }` pairs the discovery stores under `metadata.services`. */
export interface RailwayServiceRef {
  readonly id: string;
  readonly name: string;
}

/**
 * The discovered services of a project resource ; `null` when the resource carries no
 * list at all (it was discovered before services were recorded), which is not the same
 * as a project with no service.
 */
export function servicesOf(resource: Resource): readonly RailwayServiceRef[] | null {
  const raw = resource.metadata?.services;
  if (!Array.isArray(raw)) return null;
  const out: RailwayServiceRef[] = [];
  for (const item of raw) {
    if (
      typeof item === 'object' &&
      item !== null &&
      typeof (item as { id?: unknown }).id === 'string' &&
      typeof (item as { name?: unknown }).name === 'string'
    ) {
      out.push({ id: (item as { id: string }).id, name: (item as { name: string }).name });
    }
  }
  return out;
}

/**
 * Read `serviceId` and bind it to the located project, as `readEnvironment` binds the
 * environment. The id is sent upstream and the OAuth token reaches every project of
 * the workspace : a service the project does not own would scope the call — a
 * redeploy, a variable write, the upstream agent's context — outside the mission
 * while the parts name the mission's project. `id` is `null` when the call names
 * no service.
 */
function readService(
  args: Readonly<Record<string, unknown>>,
  project: Resource,
): { readonly id: string | null } | Denial {
  if (args.serviceId === undefined) return { id: null };
  const serviceId = railwayId(args.serviceId);
  if (serviceId === null) return { denied: 'serviceId: malformed ref.' };
  // Services are facts of the project, no resource type: an unknown one, or none listed, is
  // the project as the agent named it, unknown (P852, option B; no fact of discovery told).
  const known = servicesOf(project);
  if (known === null || !known.some((service) => service.id === serviceId)) {
    return unknownGiven(args);
  }
  return { id: serviceId };
}

/**
 * The value the agent named the project by, unknown: its `projectId`, else the `environmentId`
 * that found the project (`locateProject` finds it by no other way). Never what was deduced.
 */
export function unknownGiven(args: Readonly<Record<string, unknown>>): Denial {
  return args.projectId !== undefined
    ? unknownResource(PROJECT_TYPE, String(args.projectId))
    : unknownResource(ENVIRONMENT_TYPE, String(args.environmentId));
}

/**
 * The Railway project the call targets : named by `projectId`, or by the environment
 * `environmentId` names. `projectId` names one of the projects given by its ref, or one the
 * mission reaches by its exact display name (the project's name; `resourceByName`, P923) —
 * never a partial or case-folded match — and the answer is the resource, whose ref the request
 * carries. A name no mission project bears is declined as an id no project bears, whatever the
 * account holds under it; a name several mission projects share is declined naming their ids. A
 * project the call names neither way is never deduced, not even the only one, and a refusal
 * names no project outside the mission and counts none : `parts` receives every project of the
 * account, the mission's and the others (handbook plugin-sdk-6-porting, "What a refusal of
 * parts() says").
 */
function locateProject(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account: PartsAccount | undefined,
): Resource | Denial {
  const own = resources.filter((r) => r.service === SERVICE_ID);

  if (args.projectId !== undefined) {
    const given = args.projectId;
    const byRef = own.find((r) => r.ref === given);
    if (byRef !== undefined) return byRef;
    if (typeof given === 'string') {
      const byName = resourceByName(own, account, (r) => r.displayName === given, {
        type: PROJECT_TYPE,
        argument: 'projectId',
        value: given,
      });
      if (byName !== undefined) return byName;
    }
    // No ref, and no resource's name: a value no resource bears, unless it is no name at all
    // (`givenName`), so a name outside the mission and one nowhere read alike (P923).
    const explicit = railwayId(given) ?? givenName(given);
    if (explicit === null) {
      return {
        denied: `projectId: malformed ref, and not the name of a known project. ${LIST_HINT}`,
      };
    }
    return unknownResource(PROJECT_TYPE, explicit);
  }

  // No projectId : the environment, when given, names its project.
  if (args.environmentId !== undefined) {
    if (railwayId(args.environmentId) === null) return { denied: 'environmentId: malformed ref.' };
    const byEnv = own.filter((r) => environmentsOf(r).some((e) => e.id === args.environmentId));
    if (byEnv.length === 1) return byEnv[0]!;
    // Held by none, or by more than one project of the account: the same answer (P852).
    return unknownResource(ENVIRONMENT_TYPE, String(args.environmentId));
  }
  if (TOOLS_ADDRESSED_BY_ENVIRONMENT.has(tool))
    return { denied: `${ENVIRONMENT_REQUIRED} ${LIST_HINT}` };
  return { denied: PROJECT_ID_MISSING };
}

/**
 * Read `environmentId` and bind it to the located project, whichever way it
 * was located. The id is sent upstream and the OAuth token reaches every
 * project of the workspace, so an id the project does not own would run the
 * call outside the mission while the parts name the mission's project.
 * `id` is `null` when the call names no environment.
 */
function readEnvironment(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  project: Resource,
): { readonly id: string | null } | Denial {
  if (args.environmentId === undefined) {
    if (TOOLS_ADDRESSED_BY_ENVIRONMENT.has(tool)) return { denied: ENVIRONMENT_REQUIRED };
    if (TOOLS_NAMING_ENVIRONMENT.has(tool)) return { denied: ENVIRONMENT_NAMED_REQUIRED };
    return { id: null };
  }
  const environmentId = railwayId(args.environmentId);
  if (environmentId === null) return { denied: 'environmentId: malformed ref.' };
  const known = environmentsOf(project);
  // None listed under the project given, or not this one: parts() sees every project of the
  // account, the mission's or not, so no fact of its discovery is told (P852, option B).
  if (!known.some((e) => e.id === environmentId)) {
    return unknownResource(ENVIRONMENT_TYPE, environmentId);
  }
  return { id: environmentId };
}

/** Whether a variable write replaces every variable. */
export interface VariableWrite {
  readonly replacesAll: boolean;
}

/**
 * The variables a call writes, as `parts` and `execute` both read them ;
 * `null` for a tool that writes none. A denial here is a refusal there.
 */
export function readVariableWrite(
  tool: string,
  args: Readonly<Record<string, unknown>>,
): VariableWrite | Denial | null {
  const kind = TOOL_KIND[tool];
  if (kind === 'write-variable') return singleVariableWrite(args);
  if (kind === 'write-variables-bulk') return bulkVariableWrite(args);
  return null;
}

/**
 * `upsert-variable` / `delete-variable` : one named variable, never every one. A missing or
 * malformed name is denied : the call would not say which variable it writes.
 */
function singleVariableWrite(args: Readonly<Record<string, unknown>>): VariableWrite | Denial {
  if (args.name === undefined || args.name === '') return { denied: 'name: required.' };
  const id = variableName(args.name);
  if (id === null) return { denied: 'name: malformed variable name.' };
  return { replacesAll: false };
}

/**
 * `upsert-variables` : the keys of `variables` when the call only upserts them.
 * It replaces every variable when `replace` is set to anything but `false` (a non-boolean is
 * not trusted to mean "no"), and when the payload is empty or not an object
 * (pessimistic). A malformed key is denied.
 */
function bulkVariableWrite(args: Readonly<Record<string, unknown>>): VariableWrite | Denial {
  if (args.replace !== undefined && args.replace !== false) {
    return { replacesAll: true };
  }
  const vars = args.variables;
  if (vars && typeof vars === 'object' && !Array.isArray(vars)) {
    const keys = Object.keys(vars);
    if (keys.length > 0) {
      if (!keys.every((k) => variableName(k) !== null)) {
        return { denied: 'variables: malformed variable name.' };
      }
      return { replacesAll: false };
    }
  }
  return { replacesAll: true };
}
