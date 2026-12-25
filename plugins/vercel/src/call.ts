/**
 * Arguments of the `vercel` service: `readVercelCall` and `readCheckedVercelCall`, the readers
 * of a call, with the project resolution, the environment triad and the identifier grammars,
 * that `parts` and `execute` share.
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7 ; docs/spec/vaubaan-gateway.md §10
 *            ("a classification error is a security hole").
 * Handbook : docs/handbook/services/vercel.md.
 *
 * Pure : no IO, no credential, no `Date`. The project ref comes from `projectId`, the id or
 * the name of a resource of the mission ; absent, it is refused, never deduced. `execute`
 * resolves the project with the same function (`resolveProject`).
 *
 * Conventions :
 *   - account-level tools (docs search, teams, projects list, registrar lookup) need no
 *     project ;
 *   - the environment is the closed Vercel triad. It is read from `target` only where the
 *     service receives that argument (`upsert_env_var`) ; `deploy_to_vercel` has no such
 *     argument upstream and is always on production ;
 *   - an identifier that reaches a request path (project, env var id, domain, deployment) is
 *     read by one grammar per kind — `pathIdent`, `domainName`, `readDeploymentTargets` —
 *     which `execute` calls too : a value outside the grammar is refused on both sides, never
 *     escaped, so what is split is what is sent. A deployment named in a call is not proof of
 *     ownership : `execute` verifies, before the upstream call, that it belongs to the
 *     resolved project ;
 *   - the thread-addressed toolbar tools (`UNBOUND_TOOLS`) are refused : a thread id cannot
 *     be tied to a project, so the call could act on any project of the team.
 *
 * Four rules to keep : `upsert_env_var` honours the whole `target` array and adds the fan-out
 * on more than one environment ; `delete_env_var` touches every environment (the API ignores
 * the hint) ; `get_access_to_vercel_url` is a credential mint ; `list_env_vars decrypt=true`
 * adds the plaintext read.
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
 * The deployments a call of a rewrapped tool names, for `parts` and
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
 *  not an array or holds a literal the gateway cannot read : the call is
 *  then refused, never split on the readable part alone. */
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

/** Every tool `parts` knows, project-rooted ones included. */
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

/** True for a tool `parts` splits (account- or project-rooted). */
export function isClassifiedTool(tool: string): boolean {
  return ACCOUNT_TOOLS.has(tool) || PROJECT_TOOLS.has(tool);
}

/**
 * Resolve the project a call touches : `projectId`, one of the Vercel projects given by its id
 * (`prj_…`), or one the mission reaches by its name (the resource's display name, Vercel's
 * project slug; `resourceByName`, P923) ; the answer is always the resource's id, a
 * `pathIdent`. A missing `projectId` is never deduced, not even the only project, and a
 * refusal names no project outside the mission and counts none : `parts` receives every
 * project of the account, the mission's and the others (handbook plugin-sdk-6-porting, "What a
 * refusal of parts() says"), so it repeats only what the agent gave and points to
 * `list_projects`. A name no mission project bears is declined as an id no project bears,
 * whatever the account holds under it; a name several mission projects share (two teams) is
 * declined naming their ids.
 */
export function resolveProject(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  required: boolean,
  account?: PartsAccount,
): { ref: string | null } | Denial {
  // The team, the account's root, and the environments are no projects (SDK 6 discovery).
  const own = resources.filter((r) => r.service === SERVICE_ID && !NOT_A_PROJECT.has(r.type ?? ''));
  if (args.projectId === undefined)
    return required ? { denied: PROJECT_ID_MISSING } : { ref: null };
  const given = args.projectId;
  const byRef = own.find((r) => r.ref === given);
  if (byRef !== undefined) return refOf(byRef);
  if (typeof given === 'string') {
    const byName = resourceByName(own, account, (r) => r.displayName === given, {
      type: PROJECT_TYPE,
      argument: 'projectId',
      value: given,
    });
    if (byName !== undefined) return 'denied' in byName ? byName : refOf(byName);
  }
  // No ref, and no resource's name: a value no resource bears, unless it is no name at all
  // (`givenName`), so a name outside the mission and one nowhere read alike (P923).
  const explicit = pathIdent(given) ?? givenName(given);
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
 * The whole reading `parts` judges a call by : `readVercelCall`, then the
 * identifiers of a request path (`malformedVercelArgument`), then the closed surface
 * (`undeclaredArgument`). `execute` applies the same three, the identifiers where it sends
 * them.
 */
export function readCheckedVercelCall(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
): VercelCallReading | Denial {
  const call = readVercelCall(tool, args, resources, account);
  if ('denied' in call) return call;
  const malformed = malformedVercelArgument(tool, args) ?? undeclaredArgument(tool, args);
  return malformed === null ? call : { denied: malformed };
}

/**
 * The refusal of an identifier that reaches a request path and is outside its grammar (an env
 * var id, a domain), or `null`. `parts` refuses with it ; `execute` reads the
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
 * the one rule `parts` and `execute` both apply, so neither side sends what the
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
 * env var write. The one reading `parts` and `execute` share, so
 * what one refuses the other refuses with the same sentence, and what is judged is what is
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
  account?: PartsAccount,
): VercelCallReading | Denial {
  if (UNBOUND_TOOLS.has(tool)) return { denied: unboundToolDenial(tool) };
  const accountTool = ACCOUNT_TOOLS.has(tool);
  if (!accountTool && !PROJECT_TOOLS.has(tool)) {
    return { denied: `unknown vercel tool '${tool}'.` };
  }
  // Account tools accept a projectId too (it is then checked, not used).
  const project = resolveProject(args, resources, !accountTool, account);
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
