/**
 * MCP tools of the `github` service — the subset of the official GitHub
 * MCP server a coding agent needs, synthesised over the REST API.
 *
 * Naming : `github__<verb>_<noun>`, as the official server. Every
 * repository-scoped tool takes `owner` + `repo` explicitly ; the classifier
 * checks `owner/repo` against the mission's resources.
 *
 * The CI acts (`run_workflow`, `rerun_workflow_run`, `rerun_failed_jobs`,
 * `cancel_workflow_run`, `review_pending_deployments`, risk-model spec
 * §7.2bis) run with the repository's secrets : each hits a branch the mission
 * holds, in a verb of its own. The deployment tools are in `deploy-tools.ts`,
 * the secret and variable tools in `secrets-tools.ts`, the tools on one release in
 * `release-tools.ts`.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { ARTIFACT_LIMITS } from './artifact-zip.ts';
import { MAX_WORKFLOW_INPUTS } from './ci-act.ts';
import {
  MAX_COMMENT_BODY_LENGTH,
  MAX_ISSUE_BODY_LENGTH,
  MAX_ISSUE_TITLE_LENGTH,
  MAX_ISSUE_TYPE_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_LABELS_PER_CALL,
} from './call.ts';
import { deploymentTools } from './deploy-tools.ts';
import { TOOL } from './identity.ts';
import { releaseTools } from './release-tools.ts';
import { secretsTools } from './secrets-tools.ts';
import { pageArgs, repoArgs } from './tool-args.ts';

export const githubTools: readonly McpToolDeclaration[] = [
  // Read - list
  {
    name: TOOL.listBranches,
    description: 'List branches of a repository.',
    inputSchema: { type: 'object', properties: { ...repoArgs }, required: ['owner', 'repo'] },
  },
  {
    name: TOOL.listCommits,
    description: 'List commits on a branch / ref.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, sha: { type: 'string' }, per_page: { type: 'number' } },
      required: ['owner', 'repo'],
    },
  },
  {
    name: TOOL.listPullRequests,
    description: 'List pull requests on a repository.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, state: { type: 'string', enum: ['open', 'closed', 'all'] } },
      required: ['owner', 'repo'],
    },
  },
  {
    name: TOOL.listIssues,
    description: 'List issues on a repository.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, state: { type: 'string', enum: ['open', 'closed', 'all'] } },
      required: ['owner', 'repo'],
    },
  },
  // Read - get
  {
    name: TOOL.getFileContents,
    description: 'Get the contents of a file at a ref.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, path: { type: 'string' }, ref: { type: 'string' } },
      required: ['owner', 'repo', 'path'],
    },
  },
  {
    name: TOOL.getPullRequest,
    description: 'Get a single pull request.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, pull_number: { type: 'number' } },
      required: ['owner', 'repo', 'pull_number'],
    },
  },
  {
    name: TOOL.getIssue,
    description: 'Get a single issue.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, issue_number: { type: 'number' } },
      required: ['owner', 'repo', 'issue_number'],
    },
  },
  {
    name: TOOL.getCommit,
    description: 'Get a single commit by SHA.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, sha: { type: 'string' } },
      required: ['owner', 'repo', 'sha'],
    },
  },
  // Read - a review : the conversation, the reviews, the code comments, the diff
  {
    name: TOOL.getIssueComments,
    description:
      "Read the comments of an issue, or the conversation of a pull request (a pull request's number is an issue number), oldest first: id, author, date, body, link. The comments on lines of code are read with `get_pull_request_comments`, the verdicts with `get_pull_request_reviews`.",
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, issue_number: { type: 'number' }, ...pageArgs },
      required: ['owner', 'repo', 'issue_number'],
    },
  },
  {
    name: TOOL.getPullRequestReviews,
    description:
      'Read the reviews of a pull request, oldest first: reviewer, verdict (APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING), summary body, the commit reviewed, date, link.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, pull_number: { type: 'number' }, ...pageArgs },
      required: ['owner', 'repo', 'pull_number'],
    },
  },
  {
    name: TOOL.getPullRequestComments,
    description:
      'Read the comments made on lines of code of a pull request (review comments), oldest first: id, author, file path, line (null when the line is no longer in the diff: see original_line), the diff hunk commented, body, `in_reply_to_id` when the comment answers another in its thread, the review it belongs to, date, link. Answer one with `reply_to_pull_request_comment`.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, pull_number: { type: 'number' }, ...pageArgs },
      required: ['owner', 'repo', 'pull_number'],
    },
  },
  {
    name: TOOL.getPullRequestFiles,
    description:
      'List the files a pull request changes: path, status (added, modified, removed, renamed), former path, lines added and deleted, and the patch (GitHub leaves it out for a large or binary file).',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, pull_number: { type: 'number' }, ...pageArgs },
      required: ['owner', 'repo', 'pull_number'],
    },
  },
  // Search — account-shaped : not bounded to the mission resources (risk `github.search-global`).
  {
    name: TOOL.searchCode,
    description: 'Search code with a GitHub search query.',
    inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
  },
  {
    name: TOOL.searchIssues,
    description: 'Search issues and pull requests.',
    inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
  },
  // Write - branches
  {
    name: TOOL.createBranch,
    description: 'Create a branch from a base ref.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        branch: { type: 'string', description: 'New branch name.' },
        from_branch: { type: 'string', description: 'Base branch (defaults to repo default).' },
      },
      required: ['owner', 'repo', 'branch'],
    },
  },
  // Write - files
  {
    name: TOOL.createOrUpdateFile,
    description: 'Create or update a single file in a branch.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        path: { type: 'string' },
        content: { type: 'string', description: 'UTF-8 file content.' },
        message: { type: 'string', description: 'Commit message.' },
        branch: { type: 'string' },
        sha: { type: 'string', description: 'Existing blob SHA (required to update).' },
      },
      required: ['owner', 'repo', 'path', 'content', 'message', 'branch'],
    },
  },
  {
    name: TOOL.pushFiles,
    description: 'Push multiple files in one commit to a branch.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        branch: { type: 'string' },
        message: { type: 'string' },
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, content: { type: 'string' } },
            required: ['path', 'content'],
          },
        },
      },
      required: ['owner', 'repo', 'branch', 'message', 'files'],
    },
  },
  // Write - pull requests, comments, labels
  {
    name: TOOL.createPullRequest,
    description:
      "Open a pull request from head to base, both branches of this repository. A branch of a fork (`owner:branch`) is declined: the call is decided on the repository's own branches, and no branch of it holds ':'. Open the pull request from a branch of the repository.",
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        title: { type: 'string' },
        body: { type: 'string' },
        head: { type: 'string' },
        base: { type: 'string' },
        draft: { type: 'boolean' },
      },
      required: ['owner', 'repo', 'title', 'head', 'base'],
    },
  },
  {
    name: TOOL.updatePullRequest,
    description:
      'Edit a pull request: its title, its body, its base branch, or its draft state. `draft: false` marks a draft ready for review (a draft cannot be merged); `draft: true` turns it back into a draft. An absent field is left unchanged; an empty body clears the description. Returns the pull request as it now reads.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        pull_number: { type: 'number' },
        title: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_ISSUE_TITLE_LENGTH,
          description: `The new title, at most ${MAX_ISSUE_TITLE_LENGTH} characters; blanks around it are trimmed.`,
        },
        body: {
          type: 'string',
          maxLength: MAX_ISSUE_BODY_LENGTH,
          description: 'The new body (Markdown), replacing the whole description.',
        },
        base: {
          type: 'string',
          description: 'The new base branch: the pull request then proposes its head to it.',
        },
        draft: {
          type: 'boolean',
          description: 'false: ready for review. true: back to draft.',
        },
      },
      required: ['owner', 'repo', 'pull_number'],
    },
  },
  {
    name: TOOL.addIssueComment,
    description: 'Add a comment on an issue or pull request.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        issue_number: { type: 'number' },
        body: { type: 'string' },
      },
      required: ['owner', 'repo', 'issue_number', 'body'],
    },
  },
  {
    name: TOOL.replyToPullRequestComment,
    description:
      'Reply to a comment made on a line of code of a pull request: the reply lands in its thread. `comment_id` is the id of the first comment of the thread, from `get_pull_request_comments`: GitHub takes no reply to a reply, so for a comment that has an `in_reply_to_id`, pass that id. Returns the reply posted.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        pull_number: { type: 'number' },
        comment_id: {
          type: 'number',
          description: 'The id of the first comment of the thread answered.',
        },
        body: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_COMMENT_BODY_LENGTH,
          description: 'The reply (Markdown).',
        },
      },
      required: ['owner', 'repo', 'pull_number', 'comment_id', 'body'],
    },
  },
  {
    name: TOOL.addLabels,
    description:
      "Add labels to an issue or pull request (a pull request's number is an issue number). A label the repository does not have is created. Returns the names of every label the issue now carries.",
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        issue_number: { type: 'number' },
        labels: {
          type: 'array',
          items: { type: 'string', minLength: 1, maxLength: MAX_LABEL_LENGTH },
          minItems: 1,
          maxItems: MAX_LABELS_PER_CALL,
          description: `1 to ${MAX_LABELS_PER_CALL} label names, each at most ${MAX_LABEL_LENGTH} characters; blanks around a name are trimmed.`,
        },
      },
      required: ['owner', 'repo', 'issue_number', 'labels'],
    },
  },
  {
    name: TOOL.updateIssue,
    description:
      "Edit the title, the body or the type of an issue. An absent field is left unchanged; an empty body clears the description; type null removes the issue's type. Returns the issue as it now reads, type included: GitHub drops a type change silently when the token's user lacks push access.",
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        issue_number: { type: 'number' },
        title: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_ISSUE_TITLE_LENGTH,
          description: `The new title, at most ${MAX_ISSUE_TITLE_LENGTH} characters; blanks around it are trimmed.`,
        },
        body: {
          type: 'string',
          maxLength: MAX_ISSUE_BODY_LENGTH,
          description: 'The new body (Markdown), replacing the whole description.',
        },
        type: {
          type: ['string', 'null'],
          maxLength: MAX_ISSUE_TYPE_LENGTH,
          description:
            "An issue type of the repository's organization, by name (e.g. Bug, Task); null removes the type.",
        },
      },
      required: ['owner', 'repo', 'issue_number'],
    },
  },
  // Read - ci (workflows + their runs)
  {
    name: TOOL.listWorkflows,
    description: 'List the workflows defined under .github/workflows on the repository.',
    inputSchema: { type: 'object', properties: { ...repoArgs }, required: ['owner', 'repo'] },
  },
  {
    name: TOOL.listWorkflowRuns,
    description: `List recent workflow runs on the repository, newest first, optionally filtered by workflow, branch, head commit or event. Each run gives its id, attempt, event, status, conclusion, head branch and head commit; pass its \`id\` to \`${TOOL.listWorkflowJobs}\`.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        workflow_id: {
          type: ['string', 'number'],
          description: 'Filter to runs of a specific workflow (numeric id or filename slug).',
        },
        branch: { type: 'string', description: 'Filter to runs on this branch.' },
        head_sha: {
          type: 'string',
          description: 'Filter to runs of this commit (its full SHA, 40 hex characters).',
        },
        event: {
          type: 'string',
          description:
            'Filter to runs triggered by this event (`push`, `pull_request`, `workflow_dispatch`, `schedule`…).',
        },
        ...pageArgs,
      },
      required: ['owner', 'repo'],
    },
  },
  {
    name: TOOL.getWorkflowRun,
    description: `Get one workflow run: its workflow, attempt, event, status, conclusion, head branch, head commit, times and page. Pass its \`id\` to \`${TOOL.listWorkflowJobs}\`.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        run_id: { type: 'number', description: 'The workflow run id (from `list_workflow_runs`).' },
      },
      required: ['owner', 'repo', 'run_id'],
    },
  },
  {
    name: TOOL.listWorkflowJobs,
    description: `List the jobs of a workflow run: name, status, conclusion, steps with their conclusions, html_url, started and completed times. Pass a job \`id\` to \`${TOOL.getJobLogs}\`.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        run_id: { type: 'number', description: 'The workflow run id (from `list_workflow_runs`).' },
        filter: {
          type: 'string',
          enum: ['latest', 'all'],
          description: 'Jobs of the latest attempt of the run (default) or of every attempt.',
        },
        ...pageArgs,
      },
      required: ['owner', 'repo', 'run_id'],
    },
  },
  {
    name: TOOL.getJobLogs,
    description:
      'Read the log of one workflow job as plain text, bounded: at most `max_bytes` (default 65536, at most 1048576). With `tail: true` the end of the log is kept, where a failure usually is. The answer says when the log was truncated.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        job_id: { type: 'number', description: 'The job id (from `list_workflow_jobs`).' },
        max_bytes: {
          type: 'number',
          description: 'Most bytes of the log returned (default 65536, at most 1048576).',
        },
        tail: {
          type: 'boolean',
          description: 'Keep the end of the log instead of its beginning (default false).',
        },
      },
      required: ['owner', 'repo', 'job_id'],
    },
  },
  // Read - what a run produced, on the run's branch
  {
    name: TOOL.listRunArtifacts,
    description: `List the artifacts a workflow run produced: id, name, size in bytes, expiry. Pass \`branch\`, the run's \`head_branch\` from \`${TOOL.getWorkflowRun}\`: the call is checked on it and declined when the run is on another branch. Pass an artifact's \`id\` to \`${TOOL.readArtifact}\`.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        run_id: { type: 'number', description: 'The workflow run id.' },
        branch: { type: 'string', description: "The run's branch (its `head_branch`)." },
        ...pageArgs,
      },
      required: ['owner', 'repo', 'run_id', 'branch'],
    },
  },
  {
    name: TOOL.readArtifact,
    description: `Read an artifact of a workflow run: the list of its files with their sizes and, with \`path\`, the text of that file, up to ${ARTIFACT_LIMITS.fileTextBytes} bytes once uncompressed. A binary file (not UTF-8, or holding a NUL) or a larger one is named, not returned. An artifact over ${ARTIFACT_LIMITS.zipBytes} bytes, or of more than ${ARTIFACT_LIMITS.files} files, is not read. Pass \`branch\`, the run's \`head_branch\`: the call is checked on it and declined when the artifact's run is on another branch.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        artifact_id: {
          type: 'number',
          description: `The artifact id (from \`${TOOL.listRunArtifacts}\`).`,
        },
        branch: {
          type: 'string',
          description: "The branch of the artifact's run (its `head_branch`).",
        },
        path: {
          type: 'string',
          description:
            'A file of the artifact, as its list names it: its text is returned. Omit it for the list of files.',
        },
      },
      required: ['owner', 'repo', 'artifact_id', 'branch'],
    },
  },
  // Write - ci (start, re-run, cancel : each runs with the repository's secrets ; delete an artifact)
  {
    name: TOOL.runWorkflow,
    description: `Start a workflow that has a \`workflow_dispatch\` trigger, on a branch, with its inputs. It runs with the repository's secrets. GitHub answers no run id: find the run with \`${TOOL.listWorkflowRuns}\` (event \`workflow_dispatch\`, the same branch).`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        workflow_id: {
          type: ['string', 'number'],
          description: 'The workflow: its numeric id or its file name (`deploy.yml`).',
        },
        ref: {
          type: 'string',
          description:
            'The branch to run it on (defaults to the default branch). A branch name: a tag or a commit is refused.',
        },
        inputs: {
          type: 'object',
          maxProperties: MAX_WORKFLOW_INPUTS,
          additionalProperties: { type: ['string', 'number', 'boolean'] },
          description: `The workflow's inputs by name (at most ${MAX_WORKFLOW_INPUTS}); an omitted one takes its default.`,
        },
      },
      required: ['owner', 'repo', 'workflow_id'],
    },
  },
  {
    name: TOOL.rerunWorkflowRun,
    description: `Re-run every job of a workflow run, as a new attempt of the same run (same commit, the repository's secrets). Pass \`branch\`, the run's \`head_branch\` from \`${TOOL.getWorkflowRun}\`: the call is checked on it and declined when the run is on another branch.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        run_id: { type: 'number', description: 'The workflow run id.' },
        branch: { type: 'string', description: "The run's branch (its `head_branch`)." },
        enable_debug_logging: {
          type: 'boolean',
          description: "Turn on the runner's debug logging for this attempt (default false).",
        },
      },
      required: ['owner', 'repo', 'run_id', 'branch'],
    },
  },
  {
    name: TOOL.rerunFailedJobs,
    description: `Re-run only the failed and cancelled jobs of a workflow run, and the jobs that depend on them, as a new attempt. Pass \`branch\`, the run's \`head_branch\` from \`${TOOL.getWorkflowRun}\`: the call is checked on it and declined when the run is on another branch.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        run_id: { type: 'number', description: 'The workflow run id.' },
        branch: { type: 'string', description: "The run's branch (its `head_branch`)." },
        enable_debug_logging: {
          type: 'boolean',
          description: "Turn on the runner's debug logging for this attempt (default false).",
        },
      },
      required: ['owner', 'repo', 'run_id', 'branch'],
    },
  },
  {
    name: TOOL.cancelWorkflowRun,
    description: `Cancel a queued or running workflow run; its jobs stop in the background. Pass \`branch\`, the run's \`head_branch\` from \`${TOOL.getWorkflowRun}\`: the call is checked on it and declined when the run is on another branch.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        run_id: { type: 'number', description: 'The workflow run id.' },
        branch: { type: 'string', description: "The run's branch (its `head_branch`)." },
      },
      required: ['owner', 'repo', 'run_id', 'branch'],
    },
  },
  {
    name: TOOL.deleteArtifact,
    description: `Delete an artifact of a workflow run, for good: GitHub keeps no copy, and a workflow or a person that downloads it later gets nothing. Pass \`branch\`, the run's \`head_branch\`: the call is checked on it and declined when the artifact's run is on another branch.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        artifact_id: {
          type: 'number',
          description: `The artifact id (from \`${TOOL.listRunArtifacts}\`).`,
        },
        branch: {
          type: 'string',
          description: "The branch of the artifact's run (its `head_branch`).",
        },
      },
      required: ['owner', 'repo', 'artifact_id', 'branch'],
    },
  },
  // Deployments and environments : repository-wide reads, and the review of a waiting run
  ...deploymentTools,
  // The repository's Actions secrets and variables : reads, and Administer's writes
  ...secretsTools,
  // Read - statuses of a commit
  {
    name: TOOL.listCommitStatuses,
    description:
      "List a commit's statuses — the latest of each context, as an external CI or a deployment posted it — and their combined state (`success`, `pending`, `failure`).",
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        ref: { type: 'string', description: 'The commit: a SHA, a branch or a tag.' },
        ...pageArgs,
      },
      required: ['owner', 'repo', 'ref'],
    },
  },
  // Read - rules (branch protection)
  {
    name: TOOL.getBranchProtection,
    description:
      'Get the protection rules for a branch (required reviewers, status checks, restrictions).',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, branch: { type: 'string', description: 'Branch name.' } },
      required: ['owner', 'repo', 'branch'],
    },
  },
  // Write - merge (touches `github.merge-protected` when the base is a protected branch)
  {
    name: TOOL.mergePullRequest,
    description:
      'Merge a pull request. Pass `head`, the branch it merges (read: the mission must read it), and `base`, the branch it merges into : the call is decided on both and refused when the pull request has another head or base, or a head in another repository (a fork) ; `base` defaults to the default branch.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        pull_number: { type: 'number' },
        head: { type: 'string', description: 'Head branch of the PR, in this repository.' },
        base: {
          type: 'string',
          description: 'Base branch of the PR (defaults to the default branch).',
        },
        merge_method: { type: 'string', enum: ['merge', 'squash', 'rebase'] },
      },
      required: ['owner', 'repo', 'pull_number', 'head'],
    },
  },
  {
    name: TOOL.deleteFile,
    description: 'Delete a file in a branch.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        path: { type: 'string' },
        message: { type: 'string' },
        branch: { type: 'string' },
        sha: { type: 'string' },
      },
      required: ['owner', 'repo', 'path', 'message', 'branch', 'sha'],
    },
  },
  // Write - rules (branch protection)
  {
    name: TOOL.updateBranchProtection,
    description:
      'Set/replace branch protection rules. Backed by PUT /repos/{owner}/{repo}/branches/{branch}/protection. `required_status_checks`, `required_pull_request_reviews`, `enforce_admins`, `restrictions` follow the GitHub REST shape. Pass `null` for any top-level field to disable it.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        branch: { type: 'string', description: 'Branch to protect (e.g. `main`).' },
        required_status_checks: {
          type: ['object', 'null'],
          description: '{ strict: bool, contexts: string[] } — null to clear.',
        },
        enforce_admins: {
          type: ['boolean', 'null'],
          description: 'Apply rules to admins. Null to clear.',
        },
        required_pull_request_reviews: {
          type: ['object', 'null'],
          description:
            '{ dismissal_restrictions, dismiss_stale_reviews, required_approving_review_count, … }',
        },
        restrictions: {
          type: ['object', 'null'],
          description: '{ users: string[], teams: string[], apps: string[] }',
        },
        required_linear_history: { type: 'boolean' },
        allow_force_pushes: { type: ['boolean', 'null'] },
        allow_deletions: { type: 'boolean' },
        required_conversation_resolution: { type: 'boolean' },
      },
      required: ['owner', 'repo', 'branch'],
    },
  },
  // Read - releases & tags
  {
    name: TOOL.listReleases,
    description: 'List releases on a repository. Backed by GET /repos/{owner}/{repo}/releases.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, per_page: { type: 'number' } },
      required: ['owner', 'repo'],
    },
  },
  {
    name: TOOL.listTags,
    description: 'List tags on a repository. Backed by GET /repos/{owner}/{repo}/tags.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, per_page: { type: 'number' } },
      required: ['owner', 'repo'],
    },
  },
  // Write - releases (create a tag + a release record)
  {
    name: TOOL.createRelease,
    description:
      'Create a new release on a tag (creates the tag if needed). Backed by POST /repos/{owner}/{repo}/releases.',
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        tag_name: { type: 'string', description: 'Tag name (e.g. `v1.2.3`).' },
        target_commitish: {
          type: 'string',
          description: 'Branch or commit SHA to tag — defaults to the repo default branch.',
        },
        name: { type: 'string', description: 'Release display name.' },
        body: { type: 'string', description: 'Release notes (Markdown).' },
        draft: { type: 'boolean' },
        prerelease: { type: 'boolean' },
        generate_release_notes: { type: 'boolean' },
      },
      required: ['owner', 'repo', 'tag_name'],
    },
  },
  {
    name: TOOL.deleteRelease,
    description:
      'Delete a release (does not delete the underlying tag). Backed by DELETE /repos/{owner}/{repo}/releases/{release_id}.',
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, release_id: { type: 'number' } },
      required: ['owner', 'repo', 'release_id'],
    },
  },
  // One release : read by its tag or the latest, edited, published, its files uploaded or deleted
  ...releaseTools,
];
