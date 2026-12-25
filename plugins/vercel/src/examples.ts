/**
 * Representative calls of every tool of the `vercel` service
 * (`ServicePlugin.examples`) : the samples the plugin's tests run through the
 * kit and the site splits into parts when it builds (ADR
 * plugin-contract-and-credential-spec, amendment 2026-11-05).
 *
 * Every sample runs on one project ; the environment of a call comes from its
 * arguments (`parts.ts`), so preview and production writes are both sampled. The
 * thread-addressed toolbar tools are left out (`excludedTools`) : a thread cannot be bound to
 * a project.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { PROJECT_TYPE, SERVICE_ID, TEAM_TYPE, TOOL } from './identity.ts';

/** The account's root, the team, as discovery lists it (SDK 6). */
export const EXAMPLE_TEAM: Resource = {
  service: SERVICE_ID,
  ref: 'team_abc',
  displayName: 'team',
  type: TEAM_TYPE,
};

/** The one project the samples run on. */
export const EXAMPLE_PROJECT: Resource = {
  service: SERVICE_ID,
  ref: 'prj_abc',
  displayName: 'app',
  type: PROJECT_TYPE,
  parent: EXAMPLE_TEAM.ref,
  // What discovery writes: a refusal must tell none of it.
  metadata: { team_id: EXAMPLE_TEAM.ref, team_slug: 'acme', framework: 'nextjs' },
};

const p = { projectId: EXAMPLE_PROJECT.ref };

export const vercelExamples: ToolSamples = samplesOn([EXAMPLE_TEAM, EXAMPLE_PROJECT], {
  [TOOL.searchVercelDocumentation]: [{ args: { topic: 'routing' } }],
  [TOOL.listTeams]: [{ args: {} }],
  [TOOL.listProjects]: [{ args: { teamId: 'team_abc' } }],
  [TOOL.checkDomainAvailabilityAndPrice]: [{ args: { names: ['example.com'] } }],
  [TOOL.getProject]: [
    { args: { ...p, teamId: 'team_abc' } },
    // A call that names no project is declined, even when the account holds only one.
    { args: {}, expectDenied: true },
    // A project the account does not hold: an unknown value, said with unknownResource.
    { args: { projectId: 'prj_unknown' }, expectDenied: true },
    // By its name: a resource of the same name outside the mission changes nothing (P923).
    { args: { projectId: EXAMPLE_PROJECT.displayName } },
  ],
  [TOOL.listProjectDomains]: [{ args: p }],
  [TOOL.listDeployments]: [{ args: p }],
  [TOOL.getDeployment]: [{ args: { ...p, idOrUrl: 'dpl_1' } }],
  [TOOL.getDeploymentBuildLogs]: [{ args: { ...p, idOrUrl: 'dpl_1' } }],
  [TOOL.getRuntimeLogs]: [
    { args: { ...p, deploymentId: 'dpl_1' } },
    { args: { ...p, environment: 'production' } },
  ],
  [TOOL.webFetchVercelUrl]: [{ args: { ...p, url: 'https://app-git-main.vercel.app/' } }],
  [TOOL.listToolbarThreads]: [{ args: p }],
  [TOOL.listEnvVars]: [{ args: p }, { args: { ...p, decrypt: true } }],
  [TOOL.deployToVercel]: [{ args: p }, { args: {}, expectDenied: true }],
  [TOOL.getAccessToVercelUrl]: [{ args: { ...p, url: 'https://app-git-main.vercel.app/' } }],
  [TOOL.upsertEnvVar]: [
    { args: { ...p, key: 'K', value: 'v', target: ['preview'] } },
    { args: { ...p, key: 'K', value: 'v' } },
    {
      args: { ...p, key: 'K', value: 'v', target: ['preview', 'staging'] },
      expectDenied: true,
    },
  ],
  [TOOL.deleteEnvVar]: [{ args: { ...p, id: 'env_1' } }],
  [TOOL.updateProjectSettings]: [{ args: { ...p, framework: 'nextjs' } }],
  [TOOL.disconnectGit]: [{ args: p }],
  [TOOL.addProjectDomain]: [{ args: { ...p, name: 'www.example.com' } }],
  [TOOL.verifyProjectDomain]: [{ args: { ...p, domain: 'www.example.com' } }],
  [TOOL.removeProjectDomain]: [{ args: { ...p, domain: 'www.example.com' } }],
  [TOOL.getFirewallConfig]: [{ args: p }],
  [TOOL.toggleFirewall]: [{ args: { ...p, enabled: true } }],
  [TOOL.upsertFirewallRule]: [
    { args: { ...p, name: 'r', active: true, conditionGroup: [], action: { type: 'deny' } } },
  ],
  [TOOL.removeFirewallRule]: [{ args: { ...p, ruleId: 'rule_1' } }],
  [TOOL.manageIpBlocking]: [{ args: { ...p, operation: 'insert', ip: '10.0.0.1' } }],
});
