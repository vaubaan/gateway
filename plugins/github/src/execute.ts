/**
 * Upstream calls of the `github` service : `execute` and `discoverResources`.
 *
 * Spec : docs/spec/vaubaan-gateway.md §2.4 — the credential arrives
 *        decrypted in the context, is used for one call, and is never
 *        returned to the executor.
 *
 * Every call sends the account's token as the bearer and dispatches over
 * Octokit with the injected `fetch`. What the token may do is what its owner
 * ticked at GitHub, which GitHub enforces : 401 / 403 from GitHub →
 * `UpstreamAuthError`.
 */

import { Octokit } from '@octokit/rest';
import {
  CredentialRefusal,
  ExecutorRefusal,
  UpstreamAuthError,
  declining,
  httpJson,
  isList,
  isRecord,
  jsonResult,
  type AccountContext,
  type ExecuteContext,
  type McpToolResult,
  type PluginLogger,
  type DiscoveredResources,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { GITHUB_API_BASE, HTTP_FORBIDDEN, githubApiHeaders } from './api.ts';
import { readArtifact } from './artifact-dispatch.ts';
import { branchName, readGithubCall, type GithubCall, type RepoTarget } from './call.ts';
import { fetchGithubRepository, githubRepositoryOf, githubTokenOf } from './credential.ts';
import { isGitTool } from './git-call.ts';
import { executeGit } from './git-remote.ts';
import { DEFAULT_BRANCH_MARK, SERVICE_ID, TOOL } from './identity.ts';
import { readJobLogs } from './job-logs.ts';
import { dispatchGithubTool, type OctokitLike } from './octokit-dispatch.ts';
import { BRANCH_TYPE, PROTECTION_FIELD, REPOSITORY_TYPE } from './resource-types.ts';
import { isMissingPermissionRefusal, missingPermissionSentence } from './permissions.ts';
import { branchRefOf, githubScopeOf, NOT_ONE_REPOSITORY } from './scope.ts';

/** Branches per page and page cap of `discoverResources` (GitHub maxes `per_page` at 100). */
export const DISCOVERY_PAGE_SIZE = 100;
export const DISCOVERY_MAX_PAGES = 10;

/**
 * What the reader denies, and the merge guard that does not hold, is declined :
 * an `isError` result (`ExecutorRefusal`), no request sent for it, nothing failed
 * at GitHub. A failure of GitHub is thrown.
 */
export function executeGithub(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  if (isGitTool(tool)) return declining(() => executeGit(ctx, tool, args));
  return declining(() => executeRead(ctx, tool, args));
}

async function executeRead(
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Promise<McpToolResult> {
  // The reader the split used, over the same mission branches : the
  // call that runs is the call that was split, or nothing runs.
  const call = readGithubCall(tool, args, githubScopeOf(githubRepositoryOf(ctx), ctx.resources));
  if ('denied' in call) throw new ExecutorRefusal(refusalOf(tool, call.denied));
  try {
    return await send(ctx, call, args, githubTokenOf(ctx));
  } catch (e: unknown) {
    throw asAuthError(e, call.tool);
  }
}

/**
 * One request of a checked call with `token` : the job log read bounded, an artifact
 * downloaded and read bounded, any other tool over Octokit.
 */
async function send(
  ctx: ExecuteContext,
  call: GithubCall,
  args: Readonly<Record<string, unknown>>,
  token: string,
): Promise<McpToolResult> {
  if (call.tool === TOOL.getJobLogs) return readJobLogs(ctx, token, call);
  const octokit: OctokitLike = new Octokit({
    auth: token,
    request: { fetch: ctx.fetch, ...(ctx.signal ? { signal: ctx.signal } : {}) },
    // Octokit logs failed requests ; route them to the host logger, never to the console.
    log: octokitLog(ctx.logger),
  });
  if (call.tool === TOOL.readArtifact) return readArtifact(ctx, token, octokit, call);
  return jsonResult(await dispatchGithubTool(octokit, call, args));
}

/** The HTTP status Octokit's `RequestError` carries, if `e` is one. */
function statusOf(e: unknown): number | undefined {
  return isRecord(e) && typeof e.status === 'number' ? e.status : undefined;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * 401 / 403 from GitHub → `UpstreamAuthError` ; anything else as it is. A 403
 * for a permission the token lacks names the permissions of `tool` to add to
 * the token at GitHub.
 */
function asAuthError(e: unknown, tool: string): unknown {
  const status = statusOf(e);
  if (status === HTTP_FORBIDDEN && isMissingPermissionRefusal(status, messageOf(e))) {
    return new UpstreamAuthError(missingPermissionSentence(tool, messageOf(e)), status);
  }
  if (status === 401 || status === HTTP_FORBIDDEN) {
    return new UpstreamAuthError(`github rejected the credential: ${messageOf(e)}`, status);
  }
  return e;
}

/**
 * What `execute` answers for a call the reader refuses : the split's
 * sentence, led by the tool name (`tool 'x' requires …` → `x requires …`).
 * Declined, like every refusal of this executor — nothing was sent.
 */
function refusalOf(tool: string, denied: string): string {
  const readerLead = `tool '${tool}' `;
  if (denied.startsWith(readerLead)) return `${tool} ${denied.slice(readerLead.length)}`;
  return denied.startsWith(tool) ? denied : `${tool}: ${denied}`;
}

/**
 * Resources of the account : the branches of its one repository (named on the connect
 * form), `GET /repos/{owner}/{repo}` for the default branch then
 * `GET /repos/{owner}/{repo}/branches?protected=true` (`protectedBranchNames`) and
 * `GET /repos/{owner}/{repo}/branches`, each paged by `DISCOVERY_PAGE_SIZE` up to
 * `DISCOVERY_MAX_PAGES`. Each is `owner/repo:branch` (`resource-types.ts`), named by its branch,
 * its metadata marking the default branch (`scope.ts` reads it). An account that names no repository is refused
 * with `NOT_ONE_REPOSITORY` : its owner reconnects it. An answer that is not a list is
 * GitHub's failure (`UpstreamProtocolError`), not a repository without branches.
 * Stopped at `DISCOVERY_MAX_PAGES` on a full page, the list is cut (`truncated`): GitHub may
 * hold more branches, so the host marks none it did not see as gone. A repository of exactly
 * that many branches is flagged too, which deletes nothing.
 */
export async function discoverGithubResources(
  ctx: AccountContext,
): Promise<readonly Resource[] | DiscoveredResources> {
  const named = githubRepositoryOf(ctx);
  if (named === null) throw new CredentialRefusal(`GitHub: ${NOT_ONE_REPOSITORY}`);
  const repository = await fetchGithubRepository(ctx, named);
  const defaultBranch =
    typeof repository.default_branch === 'string' ? repository.default_branch : null;
  const headers = githubApiHeaders(githubTokenOf(ctx));
  const base = `${GITHUB_API_BASE}/repos/${encodeURIComponent(named.owner)}/${encodeURIComponent(named.repo)}/branches`;
  // The root first: the repository the account names, the parent of every branch.
  const out: Resource[] = [
    { service: SERVICE_ID, ref: named.ref, displayName: named.ref, type: REPOSITORY_TYPE },
  ];
  const listed: unknown[] = [];
  let truncated = true;
  for (let page = 1; page <= DISCOVERY_MAX_PAGES; page++) {
    const url = `${base}?per_page=${DISCOVERY_PAGE_SIZE}&page=${page}`;
    const branches = await httpJson(ctx, { url, headers }, isList);
    listed.push(...branches);
    if (branches.length < DISCOVERY_PAGE_SIZE) {
      truncated = false;
      break;
    }
  }
  // Read after the list, and before any branch is described: a failure lists nothing.
  const guarded = await protectedBranchNames(ctx, base, headers);
  for (const branch of listed) {
    const resource = branchResourceOf(named, branch, defaultBranch, guarded);
    if (resource !== null) {
      out.push(resource);
      continue;
    }
    // A name the reader of the calls would refuse is of no use to a mission : it is
    // left out, and said, instead of listing a branch no call can name.
    ctx.logger?.warn('github: branch left out, its name is not a branch name', {
      name: String(isRecord(branch) ? branch.name : branch).slice(0, 200),
    });
  }
  return truncated ? { resources: out, truncated: true } : out;
}

/**
 * The branches GitHub protects, by name: `GET …/branches?protected=true`, which "returns only
 * branches protected by branch protections or rulesets" (GitHub REST, Branches), paged as the
 * branch list. A branch's own `protected` field may say `false` for one a ruleset protects: the
 * filter's answer wins, and only ever tightens. `'all'`: the filter's pages ran out on a full
 * one, so GitHub may protect a branch it did not show: every branch counts as protected (fail
 * closed). A read that fails fails the discovery, as the branch list's does: the account keeps
 * what it listed, and nothing turns unprotected because of it.
 */
async function protectedBranchNames(
  ctx: AccountContext,
  base: string,
  headers: Readonly<Record<string, string>>,
): Promise<ReadonlySet<string> | 'all'> {
  const names = new Set<string>();
  for (let page = 1; page <= DISCOVERY_MAX_PAGES; page++) {
    const url = `${base}?protected=true&per_page=${DISCOVERY_PAGE_SIZE}&page=${page}`;
    const branches = await httpJson(ctx, { url, headers }, isList);
    for (const branch of branches) {
      const name = isRecord(branch) ? branchName(branch.name) : null;
      if (name !== null) names.add(name);
    }
    if (branches.length < DISCOVERY_PAGE_SIZE) return names;
  }
  return 'all';
}

/** One branch of `/branches` as a resource, or `null` when its name is no branch name. */
function branchResourceOf(
  target: RepoTarget,
  branch: unknown,
  defaultBranch: string | null,
  guarded: ReadonlySet<string> | 'all',
): Resource | null {
  if (!isRecord(branch)) return null;
  const name = branchName(branch.name);
  if (name === null) return null;
  const isProtected = branch.protected === true || guarded === 'all' || guarded.has(name);
  return {
    service: SERVICE_ID,
    ref: branchRefOf(target, name),
    displayName: name,
    // SDK 6: its type, its parent and the rule field GitHub gives it.
    type: BRANCH_TYPE,
    parent: target.ref,
    fields: { [PROTECTION_FIELD]: isProtected ? 'protected' : 'unprotected' },
    metadata: {
      repository: target.ref,
      [DEFAULT_BRANCH_MARK]: name === defaultBranch,
    },
  };
}

type OctokitLog = NonNullable<ConstructorParameters<typeof Octokit>[0]>['log'];

function octokitLog(logger: PluginLogger | undefined): OctokitLog {
  const to =
    (level: 'debug' | 'info' | 'warn' | 'error') =>
    (...parts: unknown[]) => {
      if (!logger) return;
      // nosemgrep: unsafe-dynamic-method -- level is one of the four literals of the closure above
      logger[level](parts.map(String).join(' '), { source: 'octokit' });
    };
  return { debug: to('debug'), info: to('info'), warn: to('warn'), error: to('error') };
}
