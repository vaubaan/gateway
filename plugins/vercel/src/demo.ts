/**
 * The demo data and use cases of the `vercel` plugin (SDK 6, `definePluginDemo`): what the
 * test kit replays to size the default limits (risk model §4.6). Invented: the Nordwind team,
 * a small company with its weather site and its docs on Vercel; no real team or project.
 *
 * A busy day, a heavy working day rather than an average one, is one agent shipping one web
 * project: previews checked after each push, a production error chased in the logs, a
 * preview variable set, a release to production, and now and then a domain, a firewall rule
 * or a build setting.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { VERCEL_ENVS } from './classify.ts';
import { ENVIRONMENT_TYPE, PROJECT_TYPE, TEAM_TYPE, TOOL } from './identity.ts';
import { ENVIRONMENT_NAME, environmentRefOf } from './parts.ts';

const TEAM = 'team_nordwind';
const environments = (project: string) =>
  VERCEL_ENVS.map((env) => ({
    type: ENVIRONMENT_TYPE,
    ref: environmentRefOf(project, env),
    name: ENVIRONMENT_NAME[env],
    parent: project,
  }));
const web = { projectId: 'prj_web' };
const PREVIEW = 'https://web-git-feat-radar-nordwind.vercel.app/';

export const vercelDemo = definePluginDemo({
  resources: [
    { type: TEAM_TYPE, ref: TEAM, name: 'Nordwind' },
    { type: PROJECT_TYPE, ref: 'prj_web', name: 'web', parent: TEAM },
    ...environments('prj_web'),
    { type: PROJECT_TYPE, ref: 'prj_docs', name: 'docs', parent: TEAM },
    ...environments('prj_docs'),
  ],
  useCases: [
    {
      id: 'check-a-preview',
      title: 'Check the preview of a push: its build, its logs, its page and its comments',
      runsPerBusyDay: 12,
      calls: [
        { tool: TOOL.listDeployments, args: web },
        { tool: TOOL.getDeployment, args: { ...web, idOrUrl: 'dpl_7Hq2' } },
        { tool: TOOL.getDeploymentBuildLogs, args: { ...web, idOrUrl: 'dpl_7Hq2' } },
        { tool: TOOL.webFetchVercelUrl, args: { ...web, url: PREVIEW } },
        { tool: TOOL.listToolbarThreads, args: web },
      ],
    },
    {
      id: 'chase-a-production-error',
      title: 'Read the runtime logs of production to find an error',
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.getRuntimeLogs, args: { ...web, environment: 'production' } },
        { tool: TOOL.getDeployment, args: { ...web, idOrUrl: 'dpl_5Pz9' } },
      ],
    },
    {
      id: 'share-a-protected-preview',
      title: 'Give a reviewer a link to a protected preview',
      runsPerBusyDay: 2,
      calls: [{ tool: TOOL.getAccessToVercelUrl, args: { ...web, url: PREVIEW } }],
    },
    {
      id: 'set-a-preview-variable',
      title: 'Set a variable on preview for a feature under test',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.listEnvVars, args: web },
        {
          tool: TOOL.upsertEnvVar,
          args: { ...web, key: 'RADAR_BETA', value: 'on', target: ['preview'] },
        },
      ],
    },
    {
      id: 'release-to-production',
      title: 'Deploy the project to production',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.getProject, args: web },
        { tool: TOOL.deployToVercel, args: web },
      ],
    },
    {
      id: 'rotate-a-key',
      title: 'Read a key in clear, then write its new value on every environment',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listEnvVars, args: { ...web, decrypt: true } },
        { tool: TOOL.upsertEnvVar, args: { ...web, key: 'MAPS_API_KEY', value: 'demo-key' } },
      ],
    },
    {
      id: 'retire-a-variable',
      title: 'Delete a variable no build reads any more',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.deleteEnvVar, args: { ...web, id: 'env_k1R' } }],
    },
    {
      id: 'change-the-build',
      title: 'Change the build command of a project',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getProject, args: web },
        { tool: TOOL.updateProjectSettings, args: { ...web, buildCommand: 'npm run build:site' } },
      ],
    },
    {
      id: 'move-to-a-new-domain',
      title: 'Check a domain, add it to the project and verify it',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.checkDomainAvailabilityAndPrice, args: { names: ['nordwind-weather.com'] } },
        { tool: TOOL.listProjectDomains, args: web },
        { tool: TOOL.addProjectDomain, args: { ...web, name: 'www.nordwind-weather.com' } },
        { tool: TOOL.verifyProjectDomain, args: { ...web, domain: 'www.nordwind-weather.com' } },
      ],
    },
    {
      id: 'block-an-abuser',
      title: 'Read the firewall, block an address and add a rate rule',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getFirewallConfig, args: web },
        { tool: TOOL.manageIpBlocking, args: { ...web, operation: 'insert', ip: '203.0.113.9' } },
        {
          tool: TOOL.upsertFirewallRule,
          args: {
            ...web,
            name: 'slow-down-api',
            active: true,
            conditionGroup: [],
            action: { type: 'rate_limit' },
          },
        },
        { tool: TOOL.toggleFirewall, args: { ...web, enabled: true } },
      ],
    },
    {
      id: 'find-the-project',
      title: 'Find the team and the project to work on, and read the docs on a setting',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.listTeams, args: {} },
        { tool: TOOL.listProjects, args: {} },
        { tool: TOOL.searchVercelDocumentation, args: { topic: 'build command' } },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default vercelDemo;
