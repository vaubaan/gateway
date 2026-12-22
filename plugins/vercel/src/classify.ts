/**
 * Classifier of the `vercel` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7 ; docs/spec/vaubaan-gateway.md §10
 *            ("a classification error is a security hole").
 * Handbook : docs/handbook/services/vercel.md.
 *
 * Pure : no IO, no credential, no `Date`. Every known tool maps to at least
 * one slice ; an unknown tool, a project the mission does not hold, an
 * ambiguous project, an argument the classifier cannot read, or a tool whose
 * target cannot be tied to a project is `denied` — never mapped to a broad or
 * a narrower slice.
 *
 * Conventions :
 *   - the project ref comes from `projectId`, the id or the name of a
 *     resource of the mission, and the slice names its id ; absent, it is
 *     refused, never deduced. `execute` resolves the project with the same
 *     function (`resolveProject`) ;
 *   - account-level tools (docs search, teams, projects list, registrar
 *     lookup) need no project ;
 *   - the environment is the closed Vercel triad, emitted as the
 *     `env[<label>]` segment. It is read from `target` only where the
 *     service receives that argument (`upsert_env_var`) ; `deploy_to_vercel`
 *     has no such argument upstream and is always classified on `prod` ;
 *   - a deployment and an env var sit under their environment in the data
 *     model (`project[p].env[e].deployment[d]`, `….env[e].env-var[k]`). The
 *     reads and the bypass-token mint name none (`env[*]`), except
 *     `get_runtime_logs` when its `environment` filter does : no env-scoped
 *     risk matches those slices, so the `NO_SINGLE_ENV` of `env[*]` changes
 *     no decision (`paths.ts` reads the segment as Vercel's service label) ;
 *   - an identifier that reaches a request path (project, env var id,
 *     domain, deployment) is read by one grammar per kind — `pathIdent`,
 *     `domainName`, `readDeploymentTargets` — which `execute` calls too : a
 *     value outside the grammar is denied here and refused there, never
 *     escaped, so what is classified is what is sent ;
 *   - secondary identifiers are embedded in the slice when they are a
 *     `pathIdent` and replaced by `[*]` otherwise (a domain with a dot, a
 *     deployment hostname, a rule id that only travels in a JSON body) — the
 *     catalog patterns match any ident there, so audit precision is all that
 *     is lost. The deployment segment is not proof of ownership : `execute`
 *     verifies, before the upstream call, that the deployment belongs to the
 *     resolved project ;
 *   - the thread-addressed toolbar tools (`UNBOUND_TOOLS`) are denied : a
 *     thread id cannot be tied to a project, so the call could act on any
 *     project of the team.
 *
 * Four classification rules to keep : `upsert_env_var` honours the whole
 * `target` array and emits a fan-out marker ; `delete_env_var` touches every
 * env (the API ignores the hint) ; `get_access_to_vercel_url` is a credential
 * mint (`W`) ; `list_env_vars decrypt=true` adds the plaintext slice.
 */

import {
  ANY_IDENT,
  declaredArgumentsOf,
  undeclaredArgumentDenial,
  unknownResource,
  type ClassifyOutcome,
  type Denial,
  type Resource,
  type Slice,
  type SliceSegment,
  PATH_IDENT,
  pathIdent,
} from '@vaubaan/plugin-sdk';

import { SERVICE_ID, NOT_A_PROJECT, PROJECT_TYPE, TOOL } from './identity.ts';
import {
  ACCOUNT_TOOLS,
  UNBOUND_TOOLS,
  isCustomTool,
  toolDeclaresProperty,
  toolRequiresProperty,
  vercelTools,
} from './tools.ts';

/** The SDK's path identifier grammar, re-exported for this plugin's modules. */
export { PATH_IDENT, pathIdent, UNBOUND_TOOLS };

/** Vaubaan env labels of a Vercel project. The closed Vercel triad. */
export const VERCEL_ENVS = ['prod', 'preview', 'development'] as const;
export type VercelEnv = (typeof VERCEL_ENVS)[number];

// ─────────────────────────────────────────────────────────────────────────────
// Identifier grammars — one per kind, shared with `execute`
// ─────────────────────────────────────────────────────────────────────────────

/** Longest domain name the DNS carries. */
const DOMAIN_MAX_LENGTH = 253;

/**
 * A domain name : dot-separated labels of letters, digits and inner hyphens
 * (an IDN is given in its `xn--` form), with an optional leading wildcard
 * label. Dotted by nature, so the grammar is per label : no empty label, no
 * dot-only value, no separator, no whitespace — one path segment that a URL
 * parser leaves alone.
 */
const DOMAIN_LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?';
// nosemgrep: detect-redos -- linear: labels are joined by a literal separator the label class excludes (measured: 20 000 chars in < 1 ms)
const DOMAIN_NAME = new RegExp(`^(?:\\*\\.)?${DOMAIN_LABEL}(?:\\.${DOMAIN_LABEL})*$`);

/** The value as a domain name, or `null`. */
export function domainName(value: unknown): string | null {
  return typeof value === 'string' && value.length <= DOMAIN_MAX_LENGTH && DOMAIN_NAME.test(value)
    ? value
    : null;
}

/** Refusals of a missing or malformed identifier, shared with `execute`. */
export const MALFORMED_ENV_VAR_ID = 'id: missing or malformed env var id';
export const MALFORMED_DOMAIN = 'domain: missing or malformed domain name';
export const MALFORMED_DOMAIN_NAME = 'name: missing or malformed domain name';

/** Arguments of a rewrapped tool that name a deployment (by id, hostname or URL). */
export const DEPLOYMENT_ARGS = ['idOrUrl', 'deploymentId', 'url'] as const;
export type DeploymentArg = (typeof DEPLOYMENT_ARGS)[number];

/**
 * A deployment id or a hostname : what the REST lookup accepts in its path.
 * The first character is a letter or a digit, so the value is never a
 * dot-only segment ; no separator, no escape, bounded like a domain name.
 */
const DEPLOYMENT_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,252}$/;

/** One deployment argument, read. */
export interface DeploymentTarget {
  readonly arg: DeploymentArg;
  /** Deployment id or hostname, looked up under the pinned team. */
  readonly key: string;
  /** The normalised URL to forward, for a URL-addressed tool ; `null` to forward the verified id. */
  readonly href: string | null;
}

/**
 * Read one deployment argument. A URL is reduced to its hostname for the
 * lookup and re-serialised for the forward, so the host that is verified is
 * the host the upstream tool receives. Anything else than a deployment id, a
 * hostname or a plain http(s) URL is a denial.
 */
function readDeploymentArg(arg: DeploymentArg, value: unknown): DeploymentTarget | Denial {
  if (typeof value !== 'string' || value.length === 0) {
    return { denied: `${arg}: expected a deployment id or URL.` };
  }
  if (arg !== 'url' && !value.includes('://')) {
    if (!DEPLOYMENT_KEY.test(value)) return { denied: `${arg}: malformed deployment id.` };
    return { arg, key: value, href: null };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { denied: `${arg}: expected an absolute http(s) URL of a deployment.` };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { denied: `${arg}: expected an http(s) URL.` };
  }
  if (url.username !== '' || url.password !== '') {
    return { denied: `${arg}: a URL with credentials is refused.` };
  }
  if (!DEPLOYMENT_KEY.test(url.hostname)) return { denied: `${arg}: malformed deployment host.` };
  return { arg, key: url.hostname, href: arg === 'url' ? url.href : null };
}

/**
 * The deployments a call of a rewrapped tool names, for `classify` and
 * `execute` alike. Schema-driven : every deployment argument the tool
 * declares is read (a required one must be there) ; one it does not declare
 * is a denial, since it would be forwarded without the ownership check.
 * A custom REST tool names no deployment and sends none of these arguments.
 */
export function readDeploymentTargets(
  tool: string,
  args: Readonly<Record<string, unknown>>,
): { readonly targets: readonly DeploymentTarget[] } | Denial {
  if (isCustomTool(tool)) return { targets: [] };
  const targets: DeploymentTarget[] = [];
  for (const arg of DEPLOYMENT_ARGS) {
    if (!toolDeclaresProperty(tool, arg)) {
      if (args[arg] !== undefined) return { denied: `${arg}: not an argument of ${tool}.` };
      continue;
    }
    if (args[arg] === undefined) {
      if (toolRequiresProperty(tool, arg)) return { denied: `${arg}: argument missing.` };
      continue;
    }
    const target = readDeploymentArg(arg, args[arg]);
    if ('denied' in target) return target;
    targets.push(target);
  }
  return { targets };
}

/** Map a Vercel-side `target` literal to a Vaubaan env label. */
export function toVercelEnv(target: unknown): VercelEnv | null {
  if (target === 'production' || target === 'prod') return 'prod';
  if (target === 'preview') return 'preview';
  if (target === 'development') return 'development';
  return null;
}

/** The `environment` literals `get_runtime_logs` accepts upstream, mapped to env labels. */
const RUNTIME_LOG_ENVS: Readonly<Record<string, VercelEnv>> = {
  production: 'prod',
  preview: 'preview',
};

/**
 * The `env` segment of a `get_runtime_logs` call : the environment its
 * `environment` filter names, `[*]` when it names none (absent, or a value
 * the upstream schema refuses — forwarded as given, so not denied here).
 * Audit precision only : no env-scoped risk matches a read.
 */
function runtimeLogEnv(environment: unknown): SliceSegment {
  const env =
    typeof environment === 'string' && Object.hasOwn(RUNTIME_LOG_ENVS, environment)
      ? RUNTIME_LOG_ENVS[environment]
      : undefined;
  return env === undefined ? ANY_IDENT : ident(env);
}

/** Vercel's name of each environment: the `target` literal its API takes, and the
 *  environment resource's name (`parts.ts`). */
export const ENVIRONMENT_NAME: Readonly<Record<VercelEnv, string>> = {
  prod: 'production',
  preview: 'preview',
  development: 'development',
};

/** The `target` literals the Vercel API accepts, mapped to env labels. `execute`
 *  sends the environments read from them, so no other spelling is read here. */
const UPSERT_TARGETS: Readonly<Record<string, VercelEnv>> = Object.fromEntries(
  VERCEL_ENVS.map((env) => [ENVIRONMENT_NAME[env], env]),
);

const UPSERT_TARGET_DENIAL =
  "target: expected an array of 'production', 'preview' or 'development' (omit it for all three)";

/** Normalise an `upsert_env_var` target array to the set of envs it affects.
 *  Absent or empty → all three (Vercel's default). `null` when the value is
 *  not an array or holds a literal the classifier cannot read : the call is
 *  then refused, never classified on the readable part alone. */
export function envsForUpsert(target: unknown): VercelEnv[] | null {
  if (target === undefined) return [...VERCEL_ENVS];
  if (!Array.isArray(target)) return null;
  if (target.length === 0) return [...VERCEL_ENVS];
  const seen = new Set<VercelEnv>();
  for (const t of target) {
    const env =
      typeof t === 'string' && Object.hasOwn(UPSERT_TARGETS, t) ? UPSERT_TARGETS[t] : null;
    if (env === null || env === undefined) return null;
    seen.add(env);
  }
  return [...seen];
}

function slice(action: 'R' | 'W', segments: readonly SliceSegment[]): Slice {
  return { service: SERVICE_ID, path: segments, action };
}

function name(value: string): SliceSegment {
  return { kind: 'name', value };
}

function ident(value: string): SliceSegment {
  return { kind: 'ident', value };
}

/** Every tool the classifier knows, project-rooted ones included. */
const PROJECT_TOOLS: ReadonlySet<string> = new Set([
  TOOL.getProject,
  TOOL.listProjectDomains,
  TOOL.listDeployments,
  TOOL.getDeployment,
  TOOL.getDeploymentBuildLogs,
  TOOL.getRuntimeLogs,
  TOOL.webFetchVercelUrl,
  TOOL.listToolbarThreads,
  TOOL.listEnvVars,
  TOOL.deployToVercel,
  TOOL.getAccessToVercelUrl,
  TOOL.upsertEnvVar,
  TOOL.deleteEnvVar,
  TOOL.updateProjectSettings,
  TOOL.disconnectGit,
  TOOL.addProjectDomain,
  TOOL.verifyProjectDomain,
  TOOL.removeProjectDomain,
  TOOL.getFirewallConfig,
  TOOL.toggleFirewall,
  TOOL.upsertFirewallRule,
  TOOL.removeFirewallRule,
  TOOL.manageIpBlocking,
]);

/** The refusal an agent reads for a tool of `UNBOUND_TOOLS`. */
export function unboundToolDenial(tool: string): string {
  return (
    `${tool}: a toolbar thread cannot be bound to a project of this mission ` +
    `(the tool takes a thread id and no project) — the tool is refused. ` +
    `Use ${TOOL.listToolbarThreads} to read the threads of a mission project.`
  );
}

/** True for the account-rooted tools, which need no project. */
export function isAccountTool(tool: string): boolean {
  return ACCOUNT_TOOLS.has(tool);
}

/** True for a tool the classifier maps to slices (account- or project-rooted). */
export function isClassifiedTool(tool: string): boolean {
  return ACCOUNT_TOOLS.has(tool) || PROJECT_TOOLS.has(tool);
}

/**
 * Resolve the project a call touches : `projectId`, one of the Vercel projects given, by its
 * id (`prj_…`) or by its name (the resource's display name, Vercel's project slug) ; the
 * answer is always the resource's id, a `pathIdent`. A missing `projectId` is never deduced,
 * not even the only project, and a refusal names no project and counts none : `parts`
 * receives every project of the account, the mission's and the others (handbook
 * plugin-sdk-6-porting, "What a refusal of parts() says"), so it repeats only what the agent
 * gave and points to `list_projects`.
 */
export function resolveProject(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  required: boolean,
): { ref: string | null } | Denial {
  // The team, the account's root, and the environments are no projects (SDK 6 discovery).
  const own = resources.filter((r) => r.service === SERVICE_ID && !NOT_A_PROJECT.has(r.type ?? ''));
  if (args.projectId === undefined)
    return required ? { denied: PROJECT_ID_MISSING } : { ref: null };
  const given = args.projectId;
  const byRef = own.find((r) => r.ref === given);
  if (byRef !== undefined) return refOf(byRef);
  const byName = own.filter((r) => r.displayName === given);
  // A name two projects share (two teams) is declined as a name no project bears: telling
  // them apart would say a second project exists (P852); the agent names it by its id.
  if (byName.length === 1) return refOf(byName[0]!);
  const explicit = pathIdent(given);
  if (explicit === null) return { denied: 'projectId: malformed project ref' };
  return unknownResource(PROJECT_TYPE, explicit);
}

/** The resource's id as the call sends it : it reaches the request path like an argument does. */
function refOf(resource: Resource): { ref: string } | { denied: string } {
  const ref = pathIdent(resource.ref);
  return ref === null
    ? { denied: 'projectId: the project ref of this mission is not a path-safe identifier' }
    : { ref };
}

/** Where the agent finds the projects it may name : the list answers within the mission. */
const LIST_HINT = `${TOOL.listProjects} lists the ones you can name.`;

/** The refusal of a call that names no project. */
export const PROJECT_ID_MISSING = `projectId: argument missing; name one with projectId. ${LIST_HINT}`;

const DECLARED_ARGUMENTS = declaredArgumentsOf(vercelTools);
/** Checked here, then dropped and written again by `execute` (`pinArgs`) : never forwarded as given. */
const ROUTING_ARGUMENTS: ReadonlySet<string> = new Set(['teamId', 'projectId']);

/**
 * Classify a Vercel tool call into the slice(s) it touches.
 *
 * The call is read by `readCheckedVercelCall`, the reading `parts` judges by too (`execute`
 * applies the same rules) ; the slices are then written from what it read.
 */
export function classifyVercel(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  const call = readCheckedVercelCall(tool, args, resources);
  return 'denied' in call ? call : slicesOf(tool, args, call);
}

/**
 * The whole reading `classify` and `parts` judge a call by : `readVercelCall`, then the
 * identifiers of a request path (`malformedVercelArgument`), then the closed surface
 * (`undeclaredArgument`). `execute` applies the same three, the identifiers where it sends
 * them.
 */
export function readCheckedVercelCall(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): VercelCallReading | Denial {
  const call = readVercelCall(tool, args, resources);
  if ('denied' in call) return call;
  const malformed = malformedVercelArgument(tool, args) ?? undeclaredArgument(tool, args);
  return malformed === null ? call : { denied: malformed };
}

/**
 * The refusal of an identifier that reaches a request path and is outside its grammar (an env
 * var id, a domain), or `null`. `classify` and `parts` refuse with it ; `execute` reads the
 * same identifiers with the same grammars (`pathIdent`, `domainName`) and refuses with the
 * same sentence, after telling a missing one apart.
 */
export function malformedVercelArgument(
  tool: string,
  args: Readonly<Record<string, unknown>>,
): string | null {
  if (tool === TOOL.deleteEnvVar && pathIdent(args.id) === null) return MALFORMED_ENV_VAR_ID;
  if (tool === TOOL.addProjectDomain && domainName(args.name) === null) {
    return MALFORMED_DOMAIN_NAME;
  }
  // The domain is a path segment of the request : `execute` reads it with `domainName` too.
  if (
    (tool === TOOL.verifyProjectDomain || tool === TOOL.removeProjectDomain) &&
    domainName(args.domain) === null
  ) {
    return MALFORMED_DOMAIN;
  }
  return null;
}

/**
 * The refusal for an argument `tool` does not declare, `null` when there is none :
 * the one rule `classify` and `execute` both apply, so neither side sends what the
 * other never read.
 */
export function undeclaredArgument(
  tool: string,
  args: Readonly<Record<string, unknown>>,
): string | null {
  return undeclaredArgumentDenial(DECLARED_ARGUMENTS, tool, args, ROUTING_ARGUMENTS);
}

/** What `readVercelCall` read of a call it accepts. */
export interface VercelCallReading {
  /** The project's id (`resolveProject`) ; `null` for an account tool that names none. */
  readonly project: string | null;
  /** The deployments the call names, read by `readDeploymentTargets`. */
  readonly deployments: readonly DeploymentTarget[];
  /**
   * The environments an env var write lands in : those of `upsert_env_var`'s `target` (all
   * three when absent or empty), all three for `delete_env_var` ; `null` for any other tool.
   */
  readonly envs: readonly VercelEnv[] | null;
}

/**
 * Read a Vercel tool call : the tool, its project, its deployments and the environments of an
 * env var write. The one reading `classify` (5.x), `parts` (SDK 6) and `execute` share, so
 * what one refuses the others refuse with the same sentence, and what is judged is what is
 * sent (`execute` writes `upsert_env_var`'s `target` from `envs`).
 *
 * The arguments the rules read are judged by those rules, in their own words. The surface is
 * closed by `undeclaredArgument` (`readCheckedVercelCall`, `execute`) : the rewrapped tools
 * forward their arguments whole, so one the tool's schema does not declare is refused rather
 * than left to the upstream schema to reject (two upstream schemas are open :
 * `deploy_to_vercel`, `list_teams`).
 */
export function readVercelCall(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): VercelCallReading | Denial {
  if (UNBOUND_TOOLS.has(tool)) return { denied: unboundToolDenial(tool) };
  const accountTool = ACCOUNT_TOOLS.has(tool);
  if (!accountTool && !PROJECT_TOOLS.has(tool)) {
    return { denied: `unknown vercel tool '${tool}'.` };
  }
  // Account tools accept a projectId too (it is then checked, not used).
  const project = resolveProject(args, resources, !accountTool);
  if ('denied' in project) return project;
  const deployments = readDeploymentTargets(tool, args);
  if ('denied' in deployments) return deployments;

  let envs: VercelEnv[] | null = null;
  if (tool === TOOL.upsertEnvVar) {
    envs = envsForUpsert(args.target);
    if (envs === null) return { denied: UPSERT_TARGET_DENIAL };
  } else if (tool === TOOL.deleteEnvVar) {
    // The upstream API removes the var from EVERY env it lives in — the `target` arg is
    // only a hint.
    envs = [...VERCEL_ENVS];
  }
  return { project: project.ref, deployments: deployments.targets, envs };
}

/** The slices of a call `readCheckedVercelCall` accepted. */
function slicesOf(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  call: VercelCallReading,
): ClassifyOutcome {
  const projectSeg: SliceSegment = call.project !== null ? ident(call.project) : ANY_IDENT;
  const deploymentSeg = deploymentSegment(call.deployments);
  /** `project[p].env[<env>].deployment` : a deployment sits under its environment. */
  const deploymentIn = (env: SliceSegment): SliceSegment[] => [
    name('project'),
    projectSeg,
    name('env'),
    env,
    name('deployment'),
  ];

  switch (tool) {
    // ─── Reads — account-level ────────────────────────────────────────

    case TOOL.searchVercelDocumentation:
      return { slices: [slice('R', [name('account'), name('docs')])] };

    case TOOL.listTeams:
      return { slices: [slice('R', [name('account'), name('team'), ANY_IDENT])] };

    case TOOL.listProjects:
      return { slices: [slice('R', [name('account'), name('project'), ANY_IDENT])] };

    case TOOL.checkDomainAvailabilityAndPrice:
      return { slices: [slice('R', [name('account'), name('domain-registrar')])] };

    // ─── Reads — project-rooted metadata ──────────────────────────────

    case TOOL.getProject:
      return { slices: [slice('R', [name('project'), projectSeg, name('project-settings')])] };

    case TOOL.listProjectDomains:
      return { slices: [slice('R', [name('project'), projectSeg, name('domain'), ANY_IDENT])] };

    // ─── Reads — under an environment the call does not name (`env[*]`) ─

    case TOOL.listDeployments:
      return { slices: [slice('R', [...deploymentIn(ANY_IDENT), ANY_IDENT])] };

    case TOOL.getDeployment:
      return { slices: [slice('R', [...deploymentIn(ANY_IDENT), deploymentSeg])] };

    case TOOL.getDeploymentBuildLogs:
      return {
        slices: [slice('R', [...deploymentIn(ANY_IDENT), deploymentSeg, name('build-log')])],
      };

    // The one read that names its environment : `environment` filters the logs.
    case TOOL.getRuntimeLogs:
      return {
        slices: [
          slice('R', [
            ...deploymentIn(runtimeLogEnv(args.environment)),
            deploymentSeg,
            name('runtime-log'),
          ]),
        ],
      };

    case TOOL.webFetchVercelUrl:
      return {
        slices: [slice('R', [...deploymentIn(ANY_IDENT), deploymentSeg, name('fetch')])],
      };

    case TOOL.listToolbarThreads:
      return {
        slices: [
          slice('R', [
            ...deploymentIn(ANY_IDENT),
            deploymentSeg,
            name('toolbar-thread'),
            ANY_IDENT,
          ]),
        ],
      };

    // Plaintext discriminated : `decrypt=true` adds its own slice.
    case TOOL.listEnvVars: {
      const envVars = [name('project'), projectSeg, name('env'), ANY_IDENT, name('env-var')];
      const baseRead = slice('R', [...envVars, ANY_IDENT]);
      if (args.decrypt === true) {
        return { slices: [baseRead, slice('R', [...envVars, ANY_IDENT, name('plaintext')])] };
      }
      return { slices: [baseRead] };
    }

    // ─── Writes — deployment ─────────────────────────────────────────

    // The upstream tool declares no argument : a `target` would be read here
    // and ignored there, letting the caller pick the cheaper risk. Always prod.
    case TOOL.deployToVercel:
      return {
        slices: [
          slice('W', [name('project'), projectSeg, name('env'), ident('prod'), name('deployment')]),
        ],
      };

    // A credential mint, not a deployment read, even though the API is a GET.
    case TOOL.getAccessToVercelUrl:
      return {
        slices: [slice('W', [...deploymentIn(ANY_IDENT), deploymentSeg, name('bypass-token')])],
      };

    // ─── Writes — env-var (fan-out + delete-all-envs) ─────────────────

    case TOOL.upsertEnvVar: {
      const envs = call.envs!;
      const key = safeIdent(args.key);
      const slices: Slice[] = envs.map((e) =>
        slice('W', [name('project'), projectSeg, name('env'), ident(e), name('env-var'), key]),
      );
      if (envs.length > 1) {
        slices.push(slice('W', [name('project'), projectSeg, name('env-var-fan-out')]));
      }
      return { slices };
    }

    case TOOL.deleteEnvVar: {
      // The upstream API removes the var from EVERY env it lives in — the
      // `target` arg is only a hint. Emit slices on all 3 envs so the right
      // risks are touched regardless of the hint, plus the fan-out marker.
      // `malformedVercelArgument` read the id as a `pathIdent`.
      const envVarId = safeIdent(args.id);
      const slices: Slice[] = call.envs!.map((e) =>
        slice('W', [name('project'), projectSeg, name('env'), ident(e), name('env-var'), envVarId]),
      );
      slices.push(slice('W', [name('project'), projectSeg, name('env-var-fan-out')]));
      return { slices };
    }

    // ─── Writes — project settings ───────────────────────────────────

    // Unlinking the repository changes how every future deployment is built
    // (no more Git-triggered builds) : the same build-pipeline posture.
    case TOOL.updateProjectSettings:
    case TOOL.disconnectGit:
      return { slices: [slice('W', [name('project'), projectSeg, name('project-settings')])] };

    // ─── Writes — domains ────────────────────────────────────────────

    // Domains contain `.`, which the slice DSL refuses : FQDNs fall back to `[*]`.
    // `malformedVercelArgument` read the domain with `domainName`.
    case TOOL.addProjectDomain:
      return {
        slices: [slice('W', [name('project'), projectSeg, name('domain'), safeIdent(args.name)])],
      };

    case TOOL.verifyProjectDomain:
    case TOOL.removeProjectDomain:
      return {
        slices: [slice('W', [name('project'), projectSeg, name('domain'), safeIdent(args.domain)])],
      };

    // ─── Reads — firewall ────────────────────────────────────────────

    case TOOL.getFirewallConfig:
      return { slices: [slice('R', [name('project'), projectSeg, name('firewall')])] };

    // ─── Writes — firewall ───────────────────────────────────────────

    case TOOL.toggleFirewall:
      return { slices: [slice('W', [name('project'), projectSeg, name('firewall')])] };

    case TOOL.upsertFirewallRule:
    case TOOL.removeFirewallRule:
      return {
        slices: [
          slice('W', [
            name('project'),
            projectSeg,
            name('firewall'),
            name('firewall-rule'),
            safeIdent(args.ruleId),
          ]),
        ],
      };

    // `id` names the rule of a `remove` only : `execute` does not send it on an `insert`.
    case TOOL.manageIpBlocking:
      return {
        slices: [
          slice('W', [
            name('project'),
            projectSeg,
            name('firewall'),
            name('ip-rule'),
            args.operation === 'remove' ? safeIdent(args.id) : ANY_IDENT,
          ]),
        ],
      };

    default:
      return { denied: `unknown vercel tool '${tool}'.` };
  }
}

/**
 * An ident segment when the value is a `pathIdent`, `[*]` otherwise. For
 * values that do not reach a request path (a JSON body field) or that were
 * already read by their own grammar (a domain) : only audit precision is at
 * stake.
 */
function safeIdent(value: unknown): SliceSegment {
  const id = pathIdent(value);
  return id === null ? ANY_IDENT : ident(id);
}

/**
 * The deployment segment of a slice : the id when the call names exactly one
 * deployment by a slice-safe id, `[*]` otherwise (a hostname, a URL, no
 * deployment argument). Audit precision only : ownership of the deployment
 * is verified by `execute`, on the targets `readDeploymentTargets` returned.
 */
function deploymentSegment(targets: readonly DeploymentTarget[]): SliceSegment {
  return targets.length === 1 ? safeIdent(targets[0]!.key) : ANY_IDENT;
}
