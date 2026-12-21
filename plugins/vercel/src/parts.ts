/**
 * How the `vercel` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §6 (rule fields at call time), §7.
 * Handbook : docs/handbook/services/vercel.md.
 *
 * Pure. A call is first read by `classifyVercel`'s reader, the one `execute` sends from
 * (project, deployment arguments, undeclared arguments, domains, env var ids): what it
 * refuses is declined here with the same sentence. Then:
 *
 * - the team tools (docs, teams, projects, registrar) are one part on the team, the root;
 * - a write that lands in an environment is a part on that environment, the project's child
 *   (risk model §2.3: production and preview do not carry the same stakes):
 *   `upsert_env_var` one part per environment of its `target` (all three when absent),
 *   `delete_env_var` all three (Vercel removes the variable from every environment whatever
 *   the hint), `deploy_to_vercel` production (it takes no target). A write on more than one
 *   environment adds `env-var-fan-out` on the project;
 * - every other call names no environment: a part on its project (risk model §3.1). A read
 *   in the project also carries `read-project`, the baseline every project read assumes, as
 *   the 5.x catalog's co-matching pattern did: a label never reads deployments, variables or
 *   the firewall without it.
 */

import {
  declinedOf,
  type Part,
  type PartsOutcome,
  qualifiedRef,
  type Resource,
  ROOT_UNKNOWN,
  rootResourceOf,
} from '@vaubaan/plugin-sdk';

import {
  classifyVercel,
  envsForUpsert,
  resolveProject,
  VERCEL_ENVS,
  type VercelEnv,
} from './classify.ts';
import { ENVIRONMENT_TYPE, PROJECT_TYPE, SERVICE_ID, TEAM_TYPE, TOOL } from './identity.ts';
import { vercelResourceTypes } from './resource-types.ts';
import { ACCOUNT_TOOLS } from './tools.ts';

/** Vercel's name of each environment: the environment resource's name. */
export const ENVIRONMENT_NAME: Readonly<Record<VercelEnv, string>> = {
  prod: 'production',
  preview: 'preview',
  development: 'development',
};

/** The ref of a project's environment: the project's ref, then its name (`prj_web:production`). */
export function environmentRefOf(project: string, env: VercelEnv): string {
  return qualifiedRef(project, ENVIRONMENT_NAME[env]);
}

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readAccount: a('read-account'),
  readPublic: a('read-public'),
  readProject: a('read-project'),
  readDeployment: a('read-deployment'),
  readEnvVar: a('read-env-var'),
  readEnvVarPlaintext: a('read-env-var-plaintext'),
  fetchDeploymentUrl: a('fetch-deployment-url'),
  mintBypassToken: a('mint-bypass-token'),
  deploy: a('deploy'),
  envVarWrite: a('env-var-write'),
  envVarFanOut: a('env-var-fan-out'),
  projectSettingsWrite: a('project-settings-write'),
  firewallRead: a('firewall-read'),
  firewallWrite: a('firewall-write'),
  firewallRuleWrite: a('firewall-rule-write'),
  ipRuleWrite: a('ip-rule-write'),
  domainWrite: a('domain-write'),
} as const;

/** The action of a project tool whose call is one part with no environment. */
const PROJECT_ACTION: Readonly<Record<string, string>> = {
  [TOOL.getProject]: ACTION.readProject,
  [TOOL.listProjectDomains]: ACTION.readProject,
  [TOOL.listDeployments]: ACTION.readDeployment,
  [TOOL.getDeployment]: ACTION.readDeployment,
  [TOOL.getDeploymentBuildLogs]: ACTION.readDeployment,
  [TOOL.getRuntimeLogs]: ACTION.readDeployment,
  [TOOL.listToolbarThreads]: ACTION.readDeployment,
  [TOOL.webFetchVercelUrl]: ACTION.fetchDeploymentUrl,
  [TOOL.getAccessToVercelUrl]: ACTION.mintBypassToken,
  [TOOL.updateProjectSettings]: ACTION.projectSettingsWrite,
  [TOOL.disconnectGit]: ACTION.projectSettingsWrite,
  [TOOL.addProjectDomain]: ACTION.domainWrite,
  [TOOL.verifyProjectDomain]: ACTION.domainWrite,
  [TOOL.removeProjectDomain]: ACTION.domainWrite,
  [TOOL.getFirewallConfig]: ACTION.firewallRead,
  [TOOL.toggleFirewall]: ACTION.firewallWrite,
  [TOOL.upsertFirewallRule]: ACTION.firewallRuleWrite,
  [TOOL.removeFirewallRule]: ACTION.firewallRuleWrite,
  [TOOL.manageIpBlocking]: ACTION.ipRuleWrite,
};

/**
 * The reads that also carry the reads they assume, as the 5.x catalog's co-matching patterns
 * did: every read in the project assumes `read-project`, a fetch of a deployment's page also
 * reads the deployment.
 */
const BASELINE_OF: Readonly<Record<string, readonly string[]>> = {
  [ACTION.readDeployment]: [ACTION.readProject],
  [ACTION.fetchDeploymentUrl]: [ACTION.readDeployment, ACTION.readProject],
  [ACTION.readEnvVar]: [ACTION.readProject],
  [ACTION.firewallRead]: [ACTION.readProject],
};

/** The action of a team tool. */
const TEAM_ACTION: Readonly<Record<string, string>> = {
  [TOOL.searchVercelDocumentation]: ACTION.readPublic,
  [TOOL.checkDomainAvailabilityAndPrice]: ACTION.readPublic,
  [TOOL.listTeams]: ACTION.readAccount,
  [TOOL.listProjects]: ACTION.readAccount,
};

export function partsOfVercel(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const read = classifyVercel(tool, args, resources);
  // The classifier returns the project's refusal whole, its unknown value with it.
  if ('denied' in read) return declinedOf(read);
  if (ACCOUNT_TOOLS.has(tool)) {
    const team = rootResourceOf(resources, vercelResourceTypes);
    if (team === undefined) return { declined: ROOT_UNKNOWN };
    return { parts: [{ type: TEAM_TYPE, resource: team.ref, action: TEAM_ACTION[tool]! }] };
  }
  const project = resolveProject(args, resources, true);
  if ('denied' in project) return declinedOf(project);
  if (project.ref === null) return { declined: `${tool}: no project` };
  const ref = project.ref;
  const on = (action: string): Part => ({ type: PROJECT_TYPE, resource: ref, action });
  const inEnv = (action: string, env: VercelEnv): Part => ({
    type: ENVIRONMENT_TYPE,
    resource: environmentRefOf(ref, env),
    action,
  });
  switch (tool) {
    case TOOL.listEnvVars:
      return {
        parts:
          args.decrypt === true
            ? [on(ACTION.readEnvVar), on(ACTION.readEnvVarPlaintext), on(ACTION.readProject)]
            : [on(ACTION.readEnvVar), on(ACTION.readProject)],
      };
    case TOOL.deployToVercel:
      return { parts: [inEnv(ACTION.deploy, 'prod')] };
    case TOOL.upsertEnvVar:
    case TOOL.deleteEnvVar: {
      const envs = tool === TOOL.deleteEnvVar ? [...VERCEL_ENVS] : envsForUpsert(args.target);
      if (envs === null) return { declined: `${tool}: target unreadable` };
      const parts = envs.map((env) => inEnv(ACTION.envVarWrite, env));
      return { parts: envs.length > 1 ? [...parts, on(ACTION.envVarFanOut)] : parts };
    }
    default: {
      const action = PROJECT_ACTION[tool];
      return action === undefined
        ? { declined: `unknown vercel tool '${tool}'.` }
        : { parts: [on(action), ...(BASELINE_OF[action] ?? []).map((base) => on(base))] };
    }
  }
}

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const vercelToolActions: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(Object.entries(TEAM_ACTION).map(([tool, action]) => [tool, [action]])),
  ...Object.fromEntries(
    Object.entries(PROJECT_ACTION).map(([tool, action]) => [
      tool,
      [action, ...(BASELINE_OF[action] ?? [])],
    ]),
  ),
  [TOOL.listEnvVars]: [ACTION.readEnvVar, ACTION.readEnvVarPlaintext, ACTION.readProject],
  [TOOL.deployToVercel]: [ACTION.deploy],
  [TOOL.upsertEnvVar]: [ACTION.envVarWrite, ACTION.envVarFanOut],
  [TOOL.deleteEnvVar]: [ACTION.envVarWrite, ACTION.envVarFanOut],
};
