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
  type ClassifyOutcome,
  type Resource,
  type Slice,
  type SliceSegment,
  PATH_IDENT,
  pathIdent,
} from '@vaubaan/plugin-sdk';

import {
  type VercelEnv,
  type DeploymentTarget,
  readCheckedVercelCall,
  type VercelCallReading,
} from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { UNBOUND_TOOLS } from './tools.ts';

/** The SDK's path identifier grammar, re-exported for this plugin's modules. */
export { PATH_IDENT, pathIdent, UNBOUND_TOOLS };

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

function slice(action: 'R' | 'W', segments: readonly SliceSegment[]): Slice {
  return { service: SERVICE_ID, path: segments, action };
}

function name(value: string): SliceSegment {
  return { kind: 'name', value };
}

function ident(value: string): SliceSegment {
  return { kind: 'ident', value };
}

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
