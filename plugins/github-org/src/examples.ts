/**
 * Representative calls of every tool (`ServicePlugin.examples`) : what the tests run
 * through the kit and the site classifies to show worked calls. The mission holds the
 * secret `DEPLOY_KEY` and the variable `REGION` of the organization `acme`.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';

/** The account's root, the organization, as discovery lists it (SDK 6). */
export const EXAMPLE_ORGANIZATION: Resource = {
  service: SERVICE_ID,
  ref: 'acme',
  displayName: 'acme',
  type: 'organization',
};
export const EXAMPLE_SECRET: Resource = {
  service: SERVICE_ID,
  ref: 'secrets:DEPLOY_KEY',
  displayName: 'DEPLOY_KEY',
  level: 'secret',
  type: 'secret',
  parent: 'acme',
  fields: { visibility: 'selected' },
  metadata: { kind: 'secret', visibility: 'selected' },
};
export const EXAMPLE_VARIABLE: Resource = {
  service: SERVICE_ID,
  ref: 'variables:REGION',
  displayName: 'REGION',
  level: 'variable',
  type: 'variable',
  parent: 'acme',
  fields: { visibility: 'all' },
  metadata: { kind: 'variable', visibility: 'all' },
};

export const githubOrgExamples: ToolSamples = samplesOn(
  [EXAMPLE_ORGANIZATION, EXAMPLE_SECRET, EXAMPLE_VARIABLE],
  {
    [TOOL.listSecrets]: [{ args: { per_page: 50 } }],
    [TOOL.listSecretRepositories]: [{ args: { name: 'DEPLOY_KEY' } }],
    [TOOL.setSecret]: [
      { args: { name: 'DEPLOY_KEY', value: 'example-not-a-secret' } },
      {
        args: {
          name: 'DEPLOY_KEY',
          value: 'example-not-a-secret',
          visibility: 'selected',
          repositories: ['acme/web'],
        },
      },
      { args: { name: 'DEPLOY_KEY', value: 'example-not-a-secret', visibility: 'private' } },
      // A reach that names repositories only with visibility 'selected'.
      {
        args: { name: 'DEPLOY_KEY', value: 'x', visibility: 'all', repositories: ['acme/web'] },
        expectDenied: true,
      },
    ],
    [TOOL.setSecretRepositories]: [
      { args: { name: 'DEPLOY_KEY', repositories: ['acme/web', 'acme/api'] } },
    ],
    [TOOL.deleteSecret]: [{ args: { name: 'DEPLOY_KEY' } }],
    [TOOL.listVariables]: [{ args: {} }],
    [TOOL.getVariable]: [{ args: { name: 'REGION' } }],
    [TOOL.listVariableRepositories]: [{ args: { name: 'REGION', page: 2 } }],
    [TOOL.setVariable]: [
      { args: { name: 'REGION', value: 'eu-west-1' } },
      { args: { name: 'REGION', value: 'eu-west-1', visibility: 'all' } },
    ],
    [TOOL.setVariableRepositories]: [{ args: { name: 'REGION', repositories: ['acme/web'] } }],
    [TOOL.deleteVariable]: [{ args: { name: 'REGION' } }],
  },
);
