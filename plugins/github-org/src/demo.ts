/**
 * The demo data and use cases of the `github-org` plugin (SDK 6, `definePluginDemo`): what
 * the test kit replays to size the default limits (risk model §4.6). Invented: Nordwind, a
 * small team building a weather app, with a handful of repositories; no real organization.
 *
 * A busy day, a heavy working day rather than an average one, is one agent looking after the
 * organization's CI settings: a deploy key rotated, a new repository given the secrets and
 * variables it needs, a region switched, an old secret retired.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { itemRefOf, ORGANIZATION_TYPE, SECRET_TYPE, VARIABLE_TYPE } from './parts.ts';
import { VISIBILITY_FIELD } from './resource-types.ts';

const ORG = 'nordwind';
const secret = (name: string, visibility: string) => ({
  type: SECRET_TYPE,
  ref: itemRefOf('secret', name),
  name,
  parent: ORG,
  fields: { [VISIBILITY_FIELD]: visibility },
});
const variable = (name: string, visibility: string) => ({
  type: VARIABLE_TYPE,
  ref: itemRefOf('variable', name),
  name,
  parent: ORG,
  fields: { [VISIBILITY_FIELD]: visibility },
});

export const githubOrgDemo = definePluginDemo({
  resources: [
    { type: ORGANIZATION_TYPE, ref: ORG, name: ORG },
    secret('DEPLOY_KEY', 'selected'),
    secret('NPM_TOKEN', 'private'),
    secret('SENTRY_DSN_OLD', 'selected'),
    variable('REGION', 'all'),
    variable('RELEASE_CHANNEL', 'selected'),
  ],
  useCases: [
    {
      id: 'check-who-reads-a-secret',
      title: 'List the secrets and check which repositories read one',
      runsPerBusyDay: 6,
      calls: [
        { tool: TOOL.listSecrets, args: { per_page: 100 } },
        { tool: TOOL.listSecretRepositories, args: { name: 'DEPLOY_KEY' } },
      ],
    },
    {
      id: 'rotate-a-deploy-key',
      title: 'Write the new value of a rotated deploy key',
      runsPerBusyDay: 2,
      calls: [{ tool: TOOL.setSecret, args: { name: 'DEPLOY_KEY', value: 'demo-new-key' } }],
    },
    {
      id: 'onboard-a-repository',
      title: 'Let a new repository read the deploy key and the release channel',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.listSecretRepositories, args: { name: 'DEPLOY_KEY' } },
        {
          tool: TOOL.setSecretRepositories,
          args: { name: 'DEPLOY_KEY', repositories: ['nordwind/web', 'nordwind/radar'] },
        },
        {
          tool: TOOL.setVariableRepositories,
          args: { name: 'RELEASE_CHANNEL', repositories: ['nordwind/web', 'nordwind/radar'] },
        },
      ],
    },
    {
      id: 'add-a-service-secret',
      title: 'Add the secret of a new service for the repositories that call it',
      runsPerBusyDay: 2,
      calls: [
        {
          tool: TOOL.setSecret,
          args: {
            name: 'MAPS_API_KEY',
            value: 'demo-maps-key',
            visibility: 'selected',
            repositories: ['nordwind/radar'],
          },
        },
      ],
    },
    {
      id: 'share-a-registry-token',
      title: 'Open the package registry token to every private repository',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.setSecret,
          args: { name: 'NPM_TOKEN', value: 'demo-npm-token', visibility: 'private' },
        },
      ],
    },
    {
      id: 'switch-a-region',
      title: 'Read the variables and switch the deploy region',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.listVariables, args: {} },
        { tool: TOOL.getVariable, args: { name: 'REGION' } },
        { tool: TOOL.setVariable, args: { name: 'REGION', value: 'eu-central-1' } },
      ],
    },
    {
      id: 'add-a-variable',
      title: 'Add a variable every repository reads',
      runsPerBusyDay: 1,
      calls: [
        {
          tool: TOOL.setVariable,
          args: { name: 'NODE_VERSION', value: '26', visibility: 'all' },
        },
      ],
    },
    {
      id: 'retire-old-settings',
      title: 'Delete a secret and a variable nothing reads any more',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.listVariableRepositories, args: { name: 'RELEASE_CHANNEL' } },
        { tool: TOOL.deleteSecret, args: { name: 'SENTRY_DSN_OLD' } },
        { tool: TOOL.deleteVariable, args: { name: 'RELEASE_CHANNEL' } },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default githubOrgDemo;
