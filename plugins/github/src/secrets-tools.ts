/**
 * MCP tools of the `github` service for the repository's Actions secrets and
 * variables (`secrets-call.ts` reads their arguments) : two listings and a
 * variable read, under Read ; a secret set or deleted, a variable written or
 * deleted, each a permission of its own under Administer (risk-model spec
 * §7.2bis). Repository-level only : no environment's secrets or variables.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { MAX_SECRET_NAME_LENGTH, MAX_SECRET_VALUE_BYTES } from './secrets-call.ts';
import { pageArgs, repoArgs } from './tool-args.ts';

const nameArg = (what: string) => ({
  name: {
    type: 'string',
    maxLength: MAX_SECRET_NAME_LENGTH,
    description: `The ${what}'s name: letters, digits and \`_\`, not starting with a digit nor with \`GITHUB_\`. GitHub keeps it in capitals.`,
  },
});

export const secretsTools: readonly McpToolDeclaration[] = [
  {
    name: TOOL.listSecrets,
    description:
      "List the names of the repository's Actions secrets, with when each was created and last updated. GitHub never returns a secret's value.",
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, ...pageArgs },
      required: ['owner', 'repo'],
    },
  },
  {
    name: TOOL.setSecret,
    description: `Create or update an Actions secret of the repository. The value is sealed with the repository's public key before it leaves the gateway and is never shown again, not even to the person asked to approve the call. Every workflow of the repository can read it, on any branch.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        ...nameArg('secret'),
        value: {
          type: 'string',
          description: `The secret's value, at most ${MAX_SECRET_VALUE_BYTES} bytes.`,
        },
      },
      required: ['owner', 'repo', 'name', 'value'],
    },
  },
  {
    name: TOOL.deleteSecret,
    description:
      'Delete an Actions secret of the repository. GitHub keeps no copy: a workflow that reads it gets an empty string until it is set again from its source.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, ...nameArg('secret') },
      required: ['owner', 'repo', 'name'],
    },
  },
  {
    name: TOOL.listVariables,
    description:
      "List the repository's Actions variables: name, value, when each was created and last updated.",
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, ...pageArgs },
      required: ['owner', 'repo'],
    },
  },
  {
    name: TOOL.getVariable,
    description: 'Read an Actions variable of the repository: its value and dates.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, ...nameArg('variable') },
      required: ['owner', 'repo', 'name'],
    },
  },
  {
    name: TOOL.setVariable,
    description: `Create or update an Actions variable of the repository (\`\${{ vars.NAME }}\` in a workflow). GitHub keeps no former value: read it first with \`${TOOL.getVariable}\` to be able to put it back.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        ...nameArg('variable'),
        value: {
          type: 'string',
          description: `The variable's value, at most ${MAX_SECRET_VALUE_BYTES} bytes.`,
        },
      },
      required: ['owner', 'repo', 'name', 'value'],
    },
  },
  {
    name: TOOL.deleteVariable,
    description: 'Delete an Actions variable of the repository. GitHub keeps no copy of its value.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, ...nameArg('variable') },
      required: ['owner', 'repo', 'name'],
    },
  },
];
