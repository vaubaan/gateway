/**
 * Deployments and environments, at GitHub : the repository's deployments and
 * the statuses of one, its environments with their protection rules, what a
 * run waits on, and the review of a run waiting on an environment
 * (`deploy-call.ts` reads the calls).
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis, §7.3 (a resource placed by
 *        a filter : proven before anything leaves), §7.4.
 *
 * A review acts on one run, classified on the branch its caller declared :
 * the run is read first and the review declined unless the run is on that
 * branch of this repository (`run-branch.ts`). Then the run's pending
 * deployments are read, and the review declined, naming the environment,
 * unless the run waits on it and GitHub says the key's owner can approve it
 * (`current_user_can_approve` : one of its required reviewers, and not barred
 * from reviewing their own run). Only then is the review posted, for that one
 * environment.
 *
 * A deployment's `payload` is never returned : whatever its creator put there
 * (a script, a URL with a token) is not what an agent follows a deployment by.
 */

import { ExecutorRefusal, UpstreamProtocolError, isList, isRecord } from '@vaubaan/plugin-sdk';

import { asDeclinedByGithub } from './ci-act-dispatch.ts';
import type { DeploymentCall } from './deploy-call.ts';
import { TOOL } from './identity.ts';
import type { OctokitLike } from './octokit-dispatch.ts';
import { assertRunOnDeclaredBranch } from './run-branch.ts';

type CallOf<T extends DeploymentCall['tool']> = Extract<DeploymentCall, { tool: T }>;

const repoOf = (call: DeploymentCall) =>
  ({ owner: call.target.owner, repo: call.target.repo }) as const;

export async function dispatchDeployment(
  octokit: OctokitLike,
  call: DeploymentCall,
): Promise<unknown> {
  switch (call.tool) {
    case TOOL.listDeployments:
      return listDeployments(octokit, call);
    case TOOL.listDeploymentStatuses:
      return listDeploymentStatuses(octokit, call);
    case TOOL.listEnvironments:
      return listEnvironments(octokit, call);
    case TOOL.listPendingDeployments:
      return { run_id: call.runId, waiting: await pendingOf(octokit, call) };
    case TOOL.reviewPendingDeployments:
      return reviewPendingDeployment(octokit, call);
  }
}

async function listDeployments(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.listDeployments>,
): Promise<unknown> {
  const { data } = await octokit.rest.repos.listDeployments({
    ...repoOf(call),
    environment: call.environment,
    ref: call.ref,
    per_page: call.perPage,
    page: call.page,
  });
  const list: unknown = data;
  return {
    deployments: isList(list) ? list.filter(isRecord).map(deploymentSummary) : [],
    next: `${TOOL.listDeploymentStatuses} with a deployment's id gives its statuses, newest first.`,
  };
}

/** A deployment cut to what it is followed by : where, what, by whom, when ; never its payload. */
function deploymentSummary(d: Record<string, unknown>): Record<string, unknown> {
  return {
    id: d.id,
    environment: d.environment,
    ref: d.ref,
    sha: d.sha,
    task: d.task,
    description: d.description,
    creator: loginOf(d.creator),
    created_at: d.created_at,
    updated_at: d.updated_at,
    production_environment: d.production_environment,
    transient_environment: d.transient_environment,
  };
}

async function listDeploymentStatuses(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.listDeploymentStatuses>,
): Promise<unknown> {
  const { data } = await octokit.rest.repos.listDeploymentStatuses({
    ...repoOf(call),
    deployment_id: call.deploymentId,
    per_page: call.perPage,
    page: call.page,
  });
  const list: unknown = data;
  return {
    deployment_id: call.deploymentId,
    statuses: isList(list)
      ? list.filter(isRecord).map((s) => ({
          id: s.id,
          state: s.state,
          description: s.description,
          environment: s.environment,
          environment_url: s.environment_url,
          log_url: s.log_url,
          creator: loginOf(s.creator),
          created_at: s.created_at,
        }))
      : [],
  };
}

async function listEnvironments(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.listEnvironments>,
): Promise<unknown> {
  const { data } = await octokit.rest.repos.getAllEnvironments({
    ...repoOf(call),
    per_page: call.perPage,
    page: call.page,
  });
  const body: unknown = data;
  const environments = isRecord(body) && isList(body.environments) ? body.environments : [];
  const out: Record<string, unknown>[] = [];
  for (const env of environments.filter(isRecord)) {
    out.push({
      name: env.name,
      ...protectionOf(env.protection_rules),
      branch_policy: await branchPolicyOf(octokit, call, env),
    });
  }
  return { total_count: isRecord(body) ? body.total_count : undefined, environments: out };
}

/** The required reviewers and the wait timer of an environment, from its protection rules. */
function protectionOf(rules: unknown): Record<string, unknown> {
  const list = isList(rules) ? rules.filter(isRecord) : [];
  const reviewers = list.find((r) => r.type === 'required_reviewers');
  const timer = list.find((r) => r.type === 'wait_timer');
  return {
    required_reviewers:
      reviewers === undefined
        ? null
        : {
            reviewers: reviewersOf(reviewers.reviewers),
            prevent_self_review: reviewers.prevent_self_review === true,
          },
    wait_timer_minutes: timer === undefined ? 0 : timer.wait_timer,
  };
}

/**
 * Which branches may deploy to an environment : any, the protected ones, or the
 * name patterns GitHub keeps for it (read with a call of their own).
 */
async function branchPolicyOf(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.listEnvironments>,
  env: Record<string, unknown>,
): Promise<unknown> {
  const policy = env.deployment_branch_policy;
  if (!isRecord(policy)) return { kind: 'any-branch' };
  if (policy.protected_branches === true) return { kind: 'protected-branches' };
  if (policy.custom_branch_policies !== true || typeof env.name !== 'string') {
    return { kind: 'unknown' };
  }
  const { data } = await octokit.rest.repos.listDeploymentBranchPolicies({
    ...repoOf(call),
    environment_name: env.name,
    per_page: 100,
  });
  const body: unknown = data;
  const patterns = isRecord(body) && isList(body.branch_policies) ? body.branch_policies : [];
  return {
    kind: 'name-patterns',
    patterns: patterns.filter(isRecord).map((p) => ({ name: p.name, type: p.type ?? 'branch' })),
  };
}

/** A pending deployment of a run, as the agent and the review read it. */
interface Waiting {
  readonly environment: string;
  readonly environment_id: number;
  readonly current_user_can_approve: boolean;
  readonly wait_timer_minutes: unknown;
  readonly wait_timer_started_at: unknown;
  readonly reviewers: unknown;
}

/** The environments run `runId` waits on, with whether the key's owner can approve each. */
async function pendingOf(
  octokit: OctokitLike,
  call: {
    readonly tool: string;
    readonly target: DeploymentCall['target'];
    readonly runId: number;
  },
): Promise<Waiting[]> {
  const { data } = await octokit.rest.actions.getPendingDeploymentsForRun({
    owner: call.target.owner,
    repo: call.target.repo,
    run_id: call.runId,
  });
  const list: unknown = data;
  if (!isList(list)) {
    throw new UpstreamProtocolError(
      `${call.tool}: could not read what run ${call.runId} waits on; nothing done.`,
    );
  }
  const out: Waiting[] = [];
  for (const p of list.filter(isRecord)) {
    const env = p.environment;
    if (!isRecord(env) || typeof env.name !== 'string' || typeof env.id !== 'number') continue;
    out.push({
      environment: env.name,
      environment_id: env.id,
      current_user_can_approve: p.current_user_can_approve === true,
      wait_timer_minutes: p.wait_timer,
      wait_timer_started_at: p.wait_timer_started_at,
      reviewers: reviewersOf(p.reviewers),
    });
  }
  return out;
}

/** Longest list of names a refusal quotes. */
const MAX_NAMED = 10;

const namesOf = (waiting: readonly Waiting[]): string =>
  waiting
    .slice(0, MAX_NAMED)
    .map((w) => `'${w.environment.slice(0, 100)}'`)
    .join(', ');

/**
 * Approves or rejects run `runId` waiting on `environment`, once the run is placed on
 * the declared branch and GitHub says the key's owner can approve it.
 */
async function reviewPendingDeployment(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.reviewPendingDeployments>,
): Promise<unknown> {
  await assertRunOnDeclaredBranch(octokit, call);
  const waiting = await pendingOf(octokit, call);
  const env = call.environment;
  const pending =
    waiting.find((w) => w.environment === env) ??
    waiting.find((w) => w.environment.toLowerCase() === env.toLowerCase());
  if (pending === undefined) {
    throw new ExecutorRefusal(
      `${call.tool}: run ${call.runId} waits on no review of the environment '${env.slice(0, 100)}' (${waiting.length === 0 ? 'it waits on none' : `it waits on ${namesOf(waiting)}`}); nothing done.`,
    );
  }
  if (!pending.current_user_can_approve) {
    throw new ExecutorRefusal(
      `${call.tool}: GitHub does not let the key's owner review the environment '${pending.environment.slice(0, 100)}' of run ${call.runId}: they are not one of its required reviewers, or it forbids reviewing a run they started; nothing done. Ask one of its reviewers.`,
    );
  }
  try {
    await octokit.rest.actions.reviewPendingDeploymentsForRun({
      ...repoOf(call),
      run_id: call.runId,
      environment_ids: [pending.environment_id],
      state: call.state,
      comment: call.comment,
    });
  } catch (e: unknown) {
    throw asDeclinedByGithub(e, call.tool);
  }
  return {
    done: call.state,
    environment: pending.environment,
    run_id: call.runId,
    branch: call.branch,
    next:
      call.state === 'approved'
        ? `The run's jobs for '${pending.environment}' go on (after its wait timer, if any): get_workflow_run ${call.runId} follows it.`
        : `The run's jobs for '${pending.environment}' fail: get_workflow_run ${call.runId} reads the run's conclusion.`,
  };
}

/** The reviewers of an environment, by login (a person) or by slug (a team). */
function reviewersOf(value: unknown): unknown[] {
  if (!isList(value)) return [];
  return value.filter(isRecord).map((r) => {
    const who = isRecord(r.reviewer) ? r.reviewer : {};
    return r.type === 'Team'
      ? { type: 'Team', slug: who.slug, name: who.name }
      : { type: r.type, login: who.login };
  });
}

function loginOf(user: unknown): unknown {
  return isRecord(user) ? user.login : null;
}
