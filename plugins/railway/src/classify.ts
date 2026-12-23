/**
 * Classifier of the `railway` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §3 (slice DSL), §7 (plugin contract) ;
 *            docs/spec/vaubaan-gateway.md §10 ("a classification error is a security hole").
 * Handbook : docs/handbook/services/railway.md.
 *
 * Pure : no IO, no credential, no `Date`. Every tool maps to at least one
 * slice ; a call the plugin cannot place on the data model is `denied`
 * (never silently mapped to a broad slice).
 *
 * Conventions :
 *   - The resource is the Railway **project** (UUID). Project-scoped tools
 *     take `projectId` explicitly, the id or the exact name (display name)
 *     of a resource of the mission, and the request carries its id ; when
 *     absent, the project is the one whose discovered environments contain
 *     the `environmentId` argument. Anything else is denied, never the only
 *     project, and the refusal names no project : it points to list-projects.
 *   - `environmentId` is forwarded upstream as given, so it must designate
 *     an environment of the project the call is classified on : it is
 *     checked against the environments discovery stored on that project
 *     (`metadata.environments`). An id found nowhere in that list — or a
 *     project with no discovered environment — is denied. `accept-deploy`
 *     has nothing but `environmentId` to designate its target, so the
 *     argument is mandatory there.
 *   - The `environment[...]` segment carries the environment the call names
 *     (`environmentId`), so the call names that environment's resource
 *     (`project:environment`, the grant level) and is decided on its label
 *     (SDK 5.0, the resource tree from root). Every project-scoped call names
 *     one : `environmentId` is required wherever Railway accepts it
 *     (`TOOLS_NAMING_ENVIRONMENT`), and `list-services`, whose upstream takes
 *     the project only, fans out to one slice per environment of the project,
 *     each environment's label deciding. Only the account tools and the
 *     agent's session slice reach root. Railway has no service label : no risk
 *     is qualified.
 *   - Every identifier has one grammar, which `execute` uses too : a Railway
 *     id (`projectId`, `environmentId`, `serviceId`) is a `railwayId`, a
 *     variable name a `variableName` ; a malformed one is denied, never
 *     escaped. `execute` resolves the call with the same `resolveTarget` and
 *     `readVariableWrite`, and sends the ids they return : what is
 *     classified is what is sent.
 *   - **Every id that is forwarded is bound to the mission's project.** A
 *     `serviceId` is one of the services discovery stored on the project
 *     (`servicesOf`, `readService`, through `resolveTarget`), an
 *     `environmentId` one of its environments. Two arguments of the upstream
 *     tools name an object nothing here can bind — discovery stores no
 *     deployment and no agent thread, and the classifier is pure — so they
 *     are **refused**, never forwarded : `deploymentId` of `get-logs` and
 *     `threadId` of `railway-agent` (`UNBOUND_ARGUMENTS`). The same
 *     credential reaches every project of the workspace : a forwarded id
 *     would let a mission on one project read the logs, or continue the
 *     agent conversation, of another.
 *
 * Crucial cases :
 *   1. Variable writes emit `service-var[K1,K2,…].W`, which matches
 *      `railway.upsert-variable`. The destructive "replace every variable"
 *      case is NOT carried by the shape of that leaf : it has its own
 *      marker slice, `…service[S].service-var-replace.W`, the only thing
 *      `railway.bulk-variables-replace` matches. `railway__upsert-variables`
 *      emits the marker when `replace` is anything but absent or `false`,
 *      and when the payload is empty or malformed (pessimistic) ; the
 *      variable leaf is then a wildcard.
 *   2. `railway__railway-agent` is an opaque meta-tool. Four slices are
 *      emitted in parallel so the mission must accept the union of what the
 *      agent could touch : `account[*].agent-session.W`, the deployment
 *      catch-all, the variable catch-all and the replace marker of the
 *      project.
 */

import {
  type ClassifyOutcome,
  type Denial,
  type Resource,
  type Slice,
  type SliceSegment,
} from '@vaubaan/plugin-sdk';

import {
  railwayId,
  REPLACE_ALL_VARIABLES_ENTITY,
  type AccountKind,
  type ProjectKind,
  TOOL_KIND,
  isAccountKind,
  undeclaredArgument,
  resolveTarget,
  environmentsOf,
  unknownGiven,
  type VariableWrite,
  readVariableWrite,
  wildOne,
} from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';

export function classifyRailway(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const kind = Object.hasOwn(TOOL_KIND, tool) ? TOOL_KIND[tool] : undefined;
  if (!kind) return { denied: `unknown railway tool '${tool}'.` };
  // The rewrapped tools forward their arguments whole: one the schema does not
  // declare is refused here rather than left to the upstream schema to reject.
  const undeclared = undeclaredArgument(tool, args);
  if (undeclared !== null) return { denied: undeclared };

  if (isAccountKind(kind)) return classifyAccountOnly(kind);

  const target = resolveTarget(tool, args, resources);
  if ('denied' in target) return target;

  const write = readVariableWrite(tool, args);
  if (write !== null && 'denied' in write) return write;

  const service: SliceSegment =
    target.serviceId === null ? wildOne() : { kind: 'ident', value: target.serviceId };
  if (kind === 'read-runtime-services') return servicesFanOut(target.project, args);
  return classifyProjectScoped(kind, target.project.ref, target.environmentId, service, write);
}

/**
 * `list-services` : Railway lists a project's services and takes no environment, so the
 * call reads them for every environment of the project. One slice per environment
 * discovery listed (`environmentsOf`), each decided on that environment's label : the
 * mission must hold every environment of the project (SDK 5.0, P715 §3.4). A project whose
 * environments are unknown is refused.
 */
function servicesFanOut(
  project: Resource,
  args: Readonly<Record<string, unknown>>,
): ClassifyOutcome {
  const environments = environmentsOf(project);
  if (environments.length === 0) return unknownGiven(args);
  const slices = environments.flatMap((env) => {
    const envId = railwayId(env.id);
    return envId === null
      ? []
      : [
          slice(
            [
              name('project'),
              { kind: 'ident', value: project.ref },
              name('environment'),
              { kind: 'ident', value: envId },
              name('service'),
              wildOne(),
            ],
            'R',
          ),
        ];
  });
  if (slices.length !== environments.length) {
    return { denied: `${TOOL.listServices}: an environment of the project is not a Railway id.` };
  }
  return { slices };
}

// ─────────────────────────────────────────────────────────────────────────────
// Resource resolution
// ─────────────────────────────────────────────────────────────────────────────

export type { Denial };

// ─────────────────────────────────────────────────────────────────────────────
// Slice builders
// ─────────────────────────────────────────────────────────────────────────────

function classifyAccountOnly(kind: AccountKind): ClassifyOutcome {
  switch (kind) {
    case 'read-account-bare':
      return { slices: [slice([name('account'), wildOne()], 'R')] };
    case 'read-account-projects':
      return { slices: [slice([name('account'), wildOne(), name('project'), wildOne()], 'R')] };
    case 'write-create-project':
      return { slices: [slice([name('account'), wildOne(), name('project')], 'W')] };
    default:
      return unsupportedKind(kind);
  }
}

/** Exhaustiveness guard : a kind added to the table without a case does not compile, and is refused. */
function unsupportedKind(kind: never): Denial {
  return { denied: `unsupported railway tool kind '${String(kind)}'.` };
}

function classifyProjectScoped(
  kind: ProjectKind,
  projectRef: string,
  env: string | null,
  service: SliceSegment,
  write: VariableWrite | null,
): ClassifyOutcome {
  const envSeg: SliceSegment = env === null ? wildOne() : { kind: 'ident', value: env };
  const project = [name('project'), { kind: 'ident', value: projectRef } as SliceSegment];

  switch (kind) {
    case 'read-runtime-services':
      // Fanned out per environment before this switch (`servicesFanOut`).
      return { denied: `${TOOL.listServices}: classified per environment of the project.` };

    case 'read-runtime-deployments':
      return {
        slices: [
          slice(
            [
              ...project,
              name('environment'),
              envSeg,
              name('service'),
              wildOne(),
              name('deployment'),
              wildOne(),
            ],
            'R',
          ),
        ],
      };

    case 'read-runtime-status':
      return {
        slices: [
          slice(
            [
              ...project,
              name('environment'),
              envSeg,
              name('service'),
              service,
              name('deployment'),
              wildOne(),
              name('status'),
            ],
            'R',
          ),
        ],
      };

    case 'read-runtime-logs':
      return {
        slices: [
          slice(
            [
              ...project,
              name('environment'),
              envSeg,
              name('service'),
              service,
              name('deployment'),
              wildOne(),
              name('logs'),
            ],
            'R',
          ),
        ],
      };

    case 'write-deploy':
      return {
        slices: [
          slice(
            [...project, name('environment'), envSeg, name('service'), service, name('deployment')],
            'W',
          ),
        ],
      };

    case 'read-variables':
      return {
        slices: [
          slice([...project, name('environment'), envSeg, name('service-var'), wildOne()], 'R'),
        ],
      };

    case 'write-variable':
    case 'write-variables-bulk': {
      if (write === null) return { denied: 'variables: the write could not be read.' };
      const scope = [...project, name('environment'), envSeg, name('service'), service];
      return {
        slices: write.replacesAll
          ? [variableWriteSlice(scope, write.segment), replaceAllVariablesSlice(scope)]
          : [variableWriteSlice(scope, write.segment)],
      };
    }

    case 'write-agent': {
      const scope = [...project, name('environment'), envSeg, name('service'), wildOne()];
      return {
        slices: [
          // 1. the meta-tool itself → `railway.agent-action`.
          slice([name('account'), wildOne(), name('agent-session')], 'W'),
          // 2. deployment catch-all → `railway.deploy`.
          slice([...scope, name('deployment')], 'W'),
          // 3. variable catch-all → `railway.upsert-variable`.
          variableWriteSlice(scope, wildOne()),
          // 4. the agent may replace every variable → `railway.bulk-variables-replace`.
          replaceAllVariablesSlice(scope),
        ],
      };
    }

    default:
      return unsupportedKind(kind);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Variable writes
// ─────────────────────────────────────────────────────────────────────────────

/** `…service[S].service-var[<leaf>].W` — matched by `railway.upsert-variable`. */
function variableWriteSlice(scope: readonly SliceSegment[], leaf: SliceSegment): Slice {
  return slice([...scope, name('service-var'), leaf], 'W');
}

/** `…service[S].service-var-replace.W` — the only slice `railway.bulk-variables-replace` matches. */
function replaceAllVariablesSlice(scope: readonly SliceSegment[]): Slice {
  return slice([...scope, name(REPLACE_ALL_VARIABLES_ENTITY)], 'W');
}

// ─────────────────────────────────────────────────────────────────────────────
// Segment helpers
// ─────────────────────────────────────────────────────────────────────────────

function name(value: string): SliceSegment {
  return { kind: 'name', value };
}

function slice(path: SliceSegment[], action: Slice['action']): Slice {
  return { service: SERVICE_ID, path, action };
}
