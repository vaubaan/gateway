/**
 * The demo data and use cases of the `railway` plugin (SDK 6, `definePluginDemo`): what the
 * test kit replays to size the default limits (risk model §4.6). Invented: the Nordwind
 * account, a small company running its weather API and its worker on Railway; no real
 * account or project.
 *
 * A busy day, a heavy working day rather than an average one, is one agent running one
 * project: deploys watched on staging, a production error chased in the logs, staging
 * redeployed, a release to production, a variable set or rotated, and now and then a project
 * created, every variable of staging replaced, or Railway's own agent asked.
 *
 * An environment carries in its metadata what Railway's reader binds ids to, the project and
 * its environments and services, as discovery stores it (`environmentResources`).
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { environmentResources } from './environments.ts';
import { ACCOUNT_REF, ACCOUNT_TYPE, PROJECT_TYPE, TOOL } from './identity.ts';

const PROJECT = 'nw-api';
const PRODUCTION = 'nw-env-production';
const STAGING = 'nw-env-staging';
const API = 'nw-svc-api';
const WORKER = 'nw-svc-worker';

const environments = environmentResources({
  id: PROJECT,
  name: 'weather-api',
  environments: [
    { id: PRODUCTION, name: 'production' },
    { id: STAGING, name: 'staging' },
  ],
  services: [
    { id: API, name: 'api' },
    { id: WORKER, name: 'worker' },
  ],
}).map((env) => ({
  type: env.type ?? '',
  ref: env.ref,
  name: env.displayName,
  parent: PROJECT,
  fields: env.fields,
  metadata: env.metadata,
}));

const staging = { projectId: PROJECT, environmentId: STAGING };
const production = { projectId: PROJECT, environmentId: PRODUCTION };

export const railwayDemo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: ACCOUNT_REF, name: 'Nordwind' },
    { type: PROJECT_TYPE, ref: PROJECT, name: 'weather-api', parent: ACCOUNT_REF },
    ...environments,
  ],
  useCases: [
    {
      id: 'watch-a-deploy',
      title: 'Watch a deploy on staging: its status and its deployments',
      runsPerBusyDay: 10,
      calls: [
        { tool: TOOL.getStatus, args: staging },
        { tool: TOOL.listDeployments, args: { ...staging, limit: 5 } },
      ],
    },
    {
      id: 'chase-a-production-error',
      title: 'Read the logs of the API in production to find an error',
      runsPerBusyDay: 6,
      calls: [{ tool: TOOL.getLogs, args: { ...production, serviceId: API, limit: 200 } }],
    },
    {
      id: 'redeploy-staging',
      title: 'Redeploy the worker on staging after a fix',
      runsPerBusyDay: 4,
      calls: [{ tool: TOOL.redeploy, args: { ...staging, serviceId: WORKER } }],
    },
    {
      id: 'release-to-production',
      title: 'Release to production: accept the staged changes, then check the status',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.acceptDeploy, args: { environmentId: PRODUCTION } },
        { tool: TOOL.getStatus, args: production },
      ],
    },
    {
      id: 'set-a-staging-variable',
      title: 'Set a variable on staging for a feature under test',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listVariables, args: { ...staging, serviceId: API } },
        {
          tool: TOOL.upsertVariable,
          args: { ...staging, serviceId: API, name: 'RADAR_V2', value: '1' },
        },
      ],
    },
    {
      id: 'rotate-a-production-key',
      title: 'Rotate a key of the API in production',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listVariables, args: { ...production, serviceId: API } },
        {
          tool: TOOL.upsertVariable,
          args: { ...production, serviceId: API, name: 'WEATHER_KEY', value: 'new' },
        },
      ],
    },
    {
      id: 'replace-staging-variables',
      title: 'Replace every variable of the worker on staging from a fresh file',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.upsertVariables,
          args: { ...staging, serviceId: WORKER, variables: { QUEUE: 'q2' }, replace: true },
        },
      ],
    },
    {
      id: 'retire-a-variable',
      title: 'Delete a variable no build reads any more',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.deleteVariable, args: { ...staging, serviceId: API, name: 'OLD_FLAG' } },
      ],
    },
    {
      id: 'find-the-project',
      title: 'Find who is signed in, the project and its services',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.whoami, args: {} },
        { tool: TOOL.listProjects, args: {} },
        { tool: TOOL.listServices, args: { projectId: PROJECT } },
      ],
    },
    {
      id: 'create-a-project',
      title: 'Create a project for a new service',
      runsPerBusyDay: 1,
      calls: [{ tool: TOOL.createProject, args: { name: 'tiles' } }],
    },
    {
      id: 'ask-railway-agent',
      title: "Ask Railway's agent to scale the worker on staging",
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.railwayAgent,
          args: { ...staging, message: 'scale the worker to two replicas' },
        },
      ],
    },
  ],
});

export default railwayDemo;
