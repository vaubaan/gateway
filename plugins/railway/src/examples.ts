/**
 * Representative calls of every tool of the `railway` service
 * (`ServicePlugin.examples`) : the samples the plugin's tests run through the
 * kit and the site reads when it builds (ADR
 * plugin-contract-and-credential-spec, amendment 2026-11-05).
 *
 * The default mission holds one staging project ; a sample that needs the
 * prod project too says so.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { ACCOUNT_RESOURCE, environmentResources, projectResources } from './environments.ts';
import { TOOL } from './identity.ts';

export const EXAMPLE_PROJECT_STAGING = '00000000-0000-4000-8000-000000000001';
export const EXAMPLE_PROJECT_PROD = '00000000-0000-4000-8000-000000000002';
export const EXAMPLE_SERVICE = '00000000-0000-4000-8000-00000000000a';
export const EXAMPLE_ENV_STAGING = '00000000-0000-4000-8000-0000000000e1';
export const EXAMPLE_ENV_PROD = '00000000-0000-4000-8000-0000000000e2';

/** The staging environment of a project, as discovery lists it (`environmentResources`). */
export const [EXAMPLE_STAGING] = environmentResources({
  id: EXAMPLE_PROJECT_STAGING,
  name: 'api-staging',
  environments: [{ id: EXAMPLE_ENV_STAGING, name: 'staging' }],
  services: [{ id: EXAMPLE_SERVICE, name: 'api' }],
}) as [Resource];

/** The production environment of another project of the same service. */
export const [EXAMPLE_PROD] = environmentResources({
  id: EXAMPLE_PROJECT_PROD,
  name: 'api',
  environments: [{ id: EXAMPLE_ENV_PROD, name: 'production' }],
  services: [{ id: EXAMPLE_SERVICE, name: 'api' }],
}) as [Resource];

/** The projects of those environments, as SDK 6 discovery lists them under the root. */
const [STAGING_PROJECT] = projectResources({
  id: EXAMPLE_PROJECT_STAGING,
  name: 'api-staging',
  environments: [],
  services: [],
}) as [Resource];
const [PROD_PROJECT] = projectResources({
  id: EXAMPLE_PROJECT_PROD,
  name: 'api',
  environments: [],
  services: [],
}) as [Resource];

const both = [ACCOUNT_RESOURCE, STAGING_PROJECT, EXAMPLE_STAGING, PROD_PROJECT, EXAMPLE_PROD];
const onStaging = { projectId: EXAMPLE_PROJECT_STAGING, environmentId: EXAMPLE_ENV_STAGING };

export const railwayExamples: ToolSamples = samplesOn(
  [ACCOUNT_RESOURCE, STAGING_PROJECT, EXAMPLE_STAGING],
  {
    [TOOL.whoami]: [{ args: {} }],
    [TOOL.listProjects]: [{ args: {} }],
    [TOOL.createProject]: [{ args: { name: 'new' } }],
    [TOOL.listServices]: [
      { args: { projectId: EXAMPLE_PROJECT_STAGING } },
      // A call that names no project is declined, even when the account holds only one.
      { args: {}, expectDenied: true },
      // A project the account does not hold : an unknown value, said with unknownResource.
      { args: { projectId: '00000000-0000-4000-8000-0000000000ff' }, expectDenied: true },
      // By its name: a resource of the same name outside the mission changes nothing (P923).
      { args: { projectId: STAGING_PROJECT.displayName } },
    ],
    [TOOL.listDeployments]: [
      { args: { ...onStaging, limit: 10 } },
      // Naming no environment, no label could decide it (SDK 5.0).
      { args: { projectId: EXAMPLE_PROJECT_STAGING, limit: 10 }, expectDenied: true },
    ],
    [TOOL.getStatus]: [
      { args: { ...onStaging } },
      { args: { projectId: EXAMPLE_PROJECT_STAGING }, expectDenied: true },
    ],
    [TOOL.getLogs]: [{ args: { ...onStaging, serviceId: EXAMPLE_SERVICE } }],
    [TOOL.redeploy]: [
      { args: { ...onStaging, serviceId: EXAMPLE_SERVICE } },
      {
        args: {
          projectId: EXAMPLE_PROJECT_PROD,
          serviceId: EXAMPLE_SERVICE,
          environmentId: EXAMPLE_ENV_PROD,
        },
        resources: both,
      },
    ],
    [TOOL.acceptDeploy]: [
      { args: { environmentId: EXAMPLE_ENV_STAGING } },
      // two projects, no projectId : resolved through the discovered environments.
      { args: { environmentId: EXAMPLE_ENV_PROD }, resources: both },
      // one project, an environment it does not own : outside the mission.
      { args: { environmentId: EXAMPLE_ENV_PROD }, expectDenied: true },
    ],
    [TOOL.railwayAgent]: [{ args: { ...onStaging, message: 'scale the worker' } }],
    [TOOL.listVariables]: [{ args: { ...onStaging } }],
    [TOOL.upsertVariable]: [{ args: { ...onStaging, name: 'API_KEY', value: 'x' } }],
    [TOOL.upsertVariables]: [
      { args: { ...onStaging, variables: { A: '1' } } },
      { args: { ...onStaging, variables: { A: '1' }, replace: true } },
      // two projects, an environment none of them declares : ambiguous.
      {
        args: { environmentId: 'env-unknown', variables: { A: '1' } },
        resources: both,
        expectDenied: true,
      },
    ],
    [TOOL.deleteVariable]: [{ args: { ...onStaging, name: 'OLD' } }],
  },
);
