/**
 * MCP tools of the `github-org` service, over GitHub's REST API for an organization's
 * Actions secrets and variables (`/orgs/{org}/actions/secrets|variables/…`). The
 * organization is the account's : no tool takes it.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { MAX_PER_PAGE, MAX_REPOSITORIES, MAX_VARIABLES_PER_PAGE } from './call.ts';
import { TOOL } from './identity.ts';

const nameArg = (kind: string) => ({
  name: {
    type: 'string',
    description: `The ${kind}'s name: letters, digits and '_', as GitHub keeps it (in capitals).`,
  },
});

const pageArgs = (max: number) => ({
  per_page: { type: 'integer', minimum: 1, maximum: max },
  page: { type: 'integer', minimum: 1 },
});

const repositoriesArg = {
  repositories: {
    type: 'array',
    maxItems: MAX_REPOSITORIES,
    items: { type: 'string', description: "'owner/name', a repository of the organization." },
    description: 'The repositories that read it, every one named; an empty list: none.',
  },
};

const reachArgs = (kind: string) => ({
  visibility: {
    type: 'string',
    enum: ['all', 'private', 'selected'],
    description: `Which repositories read the ${kind}: every one, every private one, or the ones named in 'repositories'. Omitted: an existing ${kind} keeps its own; a new one is read by none.`,
  },
  repositories: {
    ...repositoriesArg.repositories,
    description: "With visibility 'selected': the repositories that read it ('owner/name').",
  },
});

export const githubOrgTools: readonly McpToolDeclaration[] = [
  {
    name: TOOL.listSecrets,
    description:
      "List the organization's Actions secrets: name, which repositories read it (visibility) and dates. GitHub never returns a value.",
    inputSchema: { type: 'object', properties: { ...pageArgs(MAX_PER_PAGE) } },
  },
  {
    name: TOOL.listSecretRepositories,
    description:
      "List the repositories that read an organization secret whose visibility is 'selected'.",
    inputSchema: {
      type: 'object',
      properties: { ...nameArg('secret'), ...pageArgs(MAX_PER_PAGE) },
      required: ['name'],
    },
  },
  {
    name: TOOL.setSecret,
    description:
      "Create or update an organization secret. The value is sealed with the organization's public key before it leaves the gateway; it is never shown again. Its reach changes only when visibility is given.",
    inputSchema: {
      type: 'object',
      properties: {
        ...nameArg('secret'),
        value: { type: 'string', description: 'The value, at most 48 KiB.' },
        ...reachArgs('secret'),
      },
      required: ['name', 'value'],
    },
  },
  {
    name: TOOL.setSecretRepositories,
    description:
      "Set the repositories that read an organization secret whose visibility is 'selected' (the whole list).",
    inputSchema: {
      type: 'object',
      properties: { ...nameArg('secret'), ...repositoriesArg },
      required: ['name', 'repositories'],
    },
  },
  {
    name: TOOL.deleteSecret,
    description: 'Delete an organization secret. GitHub keeps no copy.',
    inputSchema: { type: 'object', properties: { ...nameArg('secret') }, required: ['name'] },
  },
  {
    name: TOOL.listVariables,
    description:
      "List the organization's Actions variables: name, value, which repositories read it (visibility) and dates.",
    inputSchema: { type: 'object', properties: { ...pageArgs(MAX_VARIABLES_PER_PAGE) } },
  },
  {
    name: TOOL.getVariable,
    description: 'Read an organization variable: its value and visibility.',
    inputSchema: { type: 'object', properties: { ...nameArg('variable') }, required: ['name'] },
  },
  {
    name: TOOL.listVariableRepositories,
    description:
      "List the repositories that read an organization variable whose visibility is 'selected'.",
    inputSchema: {
      type: 'object',
      properties: { ...nameArg('variable'), ...pageArgs(MAX_PER_PAGE) },
      required: ['name'],
    },
  },
  {
    name: TOOL.setVariable,
    description:
      'Create or update an organization variable. Its reach changes only when visibility is given.',
    inputSchema: {
      type: 'object',
      properties: {
        ...nameArg('variable'),
        value: { type: 'string', description: 'The value, at most 48 KiB.' },
        ...reachArgs('variable'),
      },
      required: ['name', 'value'],
    },
  },
  {
    name: TOOL.setVariableRepositories,
    description:
      "Set the repositories that read an organization variable whose visibility is 'selected' (the whole list).",
    inputSchema: {
      type: 'object',
      properties: { ...nameArg('variable'), ...repositoriesArg },
      required: ['name', 'repositories'],
    },
  },
  {
    name: TOOL.deleteVariable,
    description: 'Delete an organization variable. GitHub keeps no copy.',
    inputSchema: { type: 'object', properties: { ...nameArg('variable') }, required: ['name'] },
  },
];

/** What each tool does, for people (the head of an approval request). */
export const githubOrgToolTitles: Readonly<Record<string, string>> = {
  [TOOL.listSecrets]: "List the organization's secret names",
  [TOOL.listSecretRepositories]: 'List repositories that read a secret',
  [TOOL.setSecret]: 'Set an organization secret',
  [TOOL.setSecretRepositories]: 'Choose which repositories read a secret',
  [TOOL.deleteSecret]: 'Delete an organization secret',
  [TOOL.listVariables]: "List the organization's variables",
  [TOOL.getVariable]: 'Read an organization variable',
  [TOOL.listVariableRepositories]: 'List repositories that read a variable',
  [TOOL.setVariable]: 'Set an organization variable',
  [TOOL.setVariableRepositories]: 'Choose which repositories read a variable',
  [TOOL.deleteVariable]: 'Delete an organization variable',
};
