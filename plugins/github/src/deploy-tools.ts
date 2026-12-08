/**
 * MCP tools of the `github` service for deployments and environments
 * (`deploy-call.ts` reads their arguments) : four repository-wide reads, and
 * the review of a run waiting on an environment, an act of Run CI (risk-model
 * spec §7.2bis). "Environment" is GitHub's word.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { MAX_COMMENT_BODY_LENGTH } from './call.ts';
import { MAX_ENVIRONMENT_NAME_LENGTH } from './deploy-call.ts';
import { TOOL } from './identity.ts';
import { pageArgs, repoArgs } from './tool-args.ts';

export const deploymentTools: readonly McpToolDeclaration[] = [
  {
    name: TOOL.listDeployments,
    description: `List the deployments of a repository, newest first: id, environment, ref, commit, task, creator, dates. Pass a deployment's \`id\` to \`${TOOL.listDeploymentStatuses}\` for its statuses. Its payload is not returned.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        environment: {
          type: 'string',
          maxLength: MAX_ENVIRONMENT_NAME_LENGTH,
          description: 'Only the deployments to this environment (`production`).',
        },
        ref: {
          type: 'string',
          description:
            'Only the deployments of this branch, tag or commit: a filter of the listing.',
        },
        ...pageArgs,
      },
      required: ['owner', 'repo'],
    },
  },
  {
    name: TOOL.listDeploymentStatuses,
    description:
      'List the statuses of a deployment, newest first: state (queued, in_progress, success, failure, error, inactive), description, environment and log URLs.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        deployment_id: {
          type: 'number',
          description: `The deployment id (from \`${TOOL.listDeployments}\`).`,
        },
        ...pageArgs,
      },
      required: ['owner', 'repo', 'deployment_id'],
    },
  },
  {
    name: TOOL.listEnvironments,
    description:
      'List the environments of a repository with their protection rules: required reviewers (people by login, teams by slug, and whether a person may review a run they started), wait timer in minutes, and which branches may deploy (any, the protected ones, or name patterns).',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, ...pageArgs },
      required: ['owner', 'repo'],
    },
  },
  {
    name: TOOL.listPendingDeployments,
    description: `List the environments a workflow run waits on before its deployment jobs go on: each environment's name, its reviewers, its wait timer, and whether the key's owner can approve it (\`current_user_can_approve\`). Review one with \`${TOOL.reviewPendingDeployments}\`.`,
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, run_id: { type: 'number', description: 'The workflow run id.' } },
      required: ['owner', 'repo', 'run_id'],
    },
  },
  {
    name: TOOL.reviewPendingDeployments,
    description: `Approve or reject a workflow run waiting on an environment's review: approved, its deployment jobs go on with the environment's secrets; rejected, they fail. Only when the key's owner is one of the environment's reviewers (\`current_user_can_approve\` in \`${TOOL.listPendingDeployments}\`); otherwise declined, naming the environment. Pass \`branch\`, the run's \`head_branch\` from \`${TOOL.getWorkflowRun}\`: the call is checked on it and declined when the run is on another branch.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        run_id: { type: 'number', description: 'The workflow run id.' },
        branch: { type: 'string', description: "The run's branch (its `head_branch`)." },
        environment: {
          type: 'string',
          maxLength: MAX_ENVIRONMENT_NAME_LENGTH,
          description: 'The name of the environment the run waits on (`production`).',
        },
        state: { type: 'string', enum: ['approved', 'rejected'] },
        comment: {
          type: 'string',
          maxLength: MAX_COMMENT_BODY_LENGTH,
          description: 'Why: GitHub shows it with the review.',
        },
      },
      required: ['owner', 'repo', 'run_id', 'branch', 'environment', 'state', 'comment'],
    },
  },
];
