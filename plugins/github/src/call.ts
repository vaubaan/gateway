/**
 * Arguments of the `github` service : the grammars of every identifier and
 * the one reader, `readGithubCall`, that `classify` and `execute` share.
 *
 * Spec : docs/spec/gateway-risk-model.md §7 ; docs/spec/vaubaan-gateway.md §10
 *        ("a classification error is a security hole").
 *
 * Pure : no IO, no credential, no `Date`.
 *
 * What is classified must be what is sent. An identifier of a call — the
 * repository, a branch, a file path, a revision, a number — lands in a slice
 * **and** in a request (path, query string or body). Both sides therefore
 * take it from the `GithubCall` this module builds, never from the raw
 * arguments : `classify.ts` turns the call into slices, `octokit-dispatch.ts`
 * into requests. A value outside its grammar refuses the call ; nothing is
 * repaired, trimmed or defaulted on one side only.
 *
 * Why a grammar per kind and not an escape : Octokit expands a path
 * parameter with `encodeURIComponent`, which leaves `.` and `..` untouched,
 * and every URL parser then removes those segments — `/contents/..` is sent
 * as the repository endpoint, `/actions/workflows/../runs` as the runs of
 * every workflow. Each grammar below makes a dot-only segment impossible ;
 * separators and everything else are percent-encoded by Octokit.
 */

import { isList } from '@vaubaan/plugin-sdk';

import { isArtifactTool, readArtifactCall, type ArtifactCall } from './artifact-call.ts';
import { isCiActTool, readCiActCall, type CiActCall } from './ci-act.ts';
import { isCiTool, readCiCall, type CiCall } from './ci-call.ts';
import { isDeploymentTool, readDeploymentCall, type DeploymentCall } from './deploy-call.ts';
import { TOOL } from './identity.ts';
import { readPullEditCall, type PullEditCall } from './pull-call.ts';
import { isReleaseTool, readReleaseCall, type ReleaseCall } from './release-call.ts';
import { isSecretsTool, readSecretsCall, type SecretsCall } from './secrets-call.ts';
import { defaultBranchOf, isFullSha, resolveRepo, type Denied, type GithubScope } from './scope.ts';

/** Longest value a refusal quotes back. */
const MAX_QUOTED_LENGTH = 80;

// ─────────────────────────────────────────────────────────────────────────────
// Grammars — one function per kind of identifier
// ─────────────────────────────────────────────────────────────────────────────

/** Longest file path accepted (characters). */
export const MAX_PATH_LENGTH = 4096;
/** Longest branch, tag or revision accepted (characters). */
export const MAX_GIT_NAME_LENGTH = 255;
/** Longest workflow file name accepted (characters). */
export const MAX_FILE_NAME_LENGTH = 255;

/** A user or organisation login ; `_` appears in enterprise-managed logins. */
const OWNER_NAME = /^[A-Za-z0-9_-]{1,39}$/;
/** A repository name : `my.repo` and `.github` are names, `.` and `..` are not. */
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** Control characters, unpaired surrogates and line separators : in no name, no path. */
export const UNPRINTABLE = /[\p{Cc}\p{Cs}\u2028\u2029]/u;
/** What no git name holds : the above, any blank, an invisible format character, `: ? * [ \`. */
const GIT_NAME_FORBIDDEN = /[\p{Cc}\p{Cs}\p{Cf}\p{Z}:?*[\\]/u;
/** Revision operators : fine in a revision that is read (`HEAD~2`), never part of a branch or tag name. */
const REVISION_OPERATOR = /[~^]/;

/** The owner of a repository, or `null`. */
export function ownerName(value: unknown): string | null {
  return typeof value === 'string' && OWNER_NAME.test(value) ? value : null;
}

/** The name of a repository (no owner), or `null`. */
export function repoName(value: unknown): string | null {
  if (typeof value !== 'string' || !REPO_NAME.test(value)) return null;
  return value === '.' || value === '..' ? null : value;
}

export interface RepoTarget {
  readonly owner: string;
  /** Repository name, without owner. */
  readonly repo: string;
  /** `owner/repo` — the resource ref, and the first bracket of every slice. */
  readonly ref: string;
}

/** `owner/repo` with exactly one separator and two well-formed names, or `null`. */
export function repoFullName(value: unknown): RepoTarget | null {
  if (typeof value !== 'string') return null;
  const slash = value.indexOf('/');
  if (slash === -1) return null;
  const owner = ownerName(value.slice(0, slash));
  const repo = repoName(value.slice(slash + 1));
  return owner !== null && repo !== null ? { owner, repo, ref: value } : null;
}

/**
 * A file path of a repository in the one spelling the classifier reasons
 * about : relative, `/`-separated, with no empty, `.` or `..` segment, no
 * backslash and no control character. Any other spelling is refused rather
 * than normalised, so neither `isWorkflowPath` nor the request path depends
 * on how GitHub — or a URL parser — would resolve it.
 */
export function repoPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_LENGTH) {
    return null;
  }
  if (value.includes('\\') || UNPRINTABLE.test(value)) return null;
  return value.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..') ? value : null;
}

/**
 * A revision GitHub resolves for a read : a branch, a tag, a full ref
 * (`refs/tags/v1`), a commit SHA, or one of those with `~N` / `^N`. The rules
 * are those of `git check-ref-format` : `/`-separated components, none empty,
 * none starting with a dot or ending in `.lock`, no `..`, no `@{`, no blank
 * or control character. A component can therefore never be `.` or `..`.
 */
export function revision(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_GIT_NAME_LENGTH) {
    return null;
  }
  if (GIT_NAME_FORBIDDEN.test(value)) return null;
  if (value === '@' || value.includes('..') || value.includes('@{')) return null;
  if (value.startsWith('-') || value.endsWith('.')) return null;
  const wellFormed = value
    .split('/')
    .every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'));
  return wellFormed ? value : null;
}

/**
 * Every path under `.github/workflows/`: GitHub asks the `workflows`
 * permission for any change there, nested or not, whatever the extension.
 */
export const WORKFLOW_DIRECTORY = /^\.github\/workflows\//i;

/** A change under `.github/workflows/` (what the git remote counts as a workflow change). */
export function isUnderWorkflowDirectory(path: string): boolean {
  return WORKFLOW_DIRECTORY.test(path);
}

/** GitHub recognizes workflow files at `.github/workflows/*.yml` and `.yaml`. */
export function isWorkflowPath(path: string): boolean {
  return /^\.github\/workflows\/[^/]+\.(yml|yaml)$/i.test(path);
}

/** A name git accepts for a ref : a revision without revision operators. */
function refName(value: unknown): string | null {
  const name = revision(value);
  return name !== null && !REVISION_OPERATOR.test(name) ? name : null;
}

/** `refs/heads/main` or `heads/main` : a ref, where a branch name is expected. */
function isRefSpelling(name: string): boolean {
  return name.startsWith('refs/') || name.startsWith('heads/');
}

/**
 * A branch name, not a ref : `refs/heads/main` or `heads/main` could reach
 * `main` under a spelling the protected-branch patterns do not match.
 */
export function branchName(value: unknown): string | null {
  const name = refName(value);
  return name !== null && !isRefSpelling(name) ? name : null;
}

/** A tag name, not a ref (`v1.2.3`, never `refs/tags/v1.2.3`). */
export function tagName(value: unknown): string | null {
  const name = refName(value);
  return name !== null && !name.startsWith('refs/') ? name : null;
}

/** The head of a pull request : a branch of the repository, or `owner:branch` for a fork. */
export function pullRequestHead(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const colon = value.indexOf(':');
  if (colon === -1) return branchName(value);
  const wellFormed =
    ownerName(value.slice(0, colon)) !== null && branchName(value.slice(colon + 1)) !== null;
  return wellFormed ? value : null;
}

/** The number of a pull request, an issue or a release : a positive integer. */
export function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * A workflow, by numeric id or by file name (`ci.yml`). The name is one path
 * segment : no separator, not `.` or `..`, no control character.
 */
export function workflowRef(value: unknown): string | number | null {
  if (typeof value === 'number') return positiveInteger(value);
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_FILE_NAME_LENGTH) {
    return null;
  }
  if (value === '.' || value === '..') return null;
  return /[/\\]/.test(value) || UNPRINTABLE.test(value) ? null : value;
}

/** Longest label name accepted (characters), GitHub's own limit. */
export const MAX_LABEL_LENGTH = 50;
/** Most labels one `add_labels` call puts. */
export const MAX_LABELS_PER_CALL = 20;

/** What `add_labels` requires of its `labels` argument, as worded in refusals. */
export const LABELS_SHAPE = `'labels' to be 1 to ${MAX_LABELS_PER_CALL} label names, each 1 to ${MAX_LABEL_LENGTH} printable characters once trimmed`;

/**
 * A label name, trimmed : 1 to `MAX_LABEL_LENGTH` characters, no control
 * character or line separator. The trimmed name is the one the slice names
 * and the one GitHub receives. A label is sent in the request body, never in
 * a path, so `/`, `.` and `%` are ordinary characters of a name.
 */
export function labelName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (name.length === 0 || name.length > MAX_LABEL_LENGTH) return null;
  return UNPRINTABLE.test(name) ? null : name;
}

/**
 * The `labels` argument of `add_labels`, or `null` unless it is a list of 1
 * to `MAX_LABELS_PER_CALL` label names. An empty list is refused : GitHub
 * reads `labels: []` as "remove every label".
 */
function readLabels(value: unknown): string[] | null {
  if (!isList(value) || value.length === 0 || value.length > MAX_LABELS_PER_CALL) return null;
  const out: string[] = [];
  for (const item of value) {
    const name = labelName(item);
    if (name === null) return null;
    out.push(name);
  }
  return out;
}

/** Longest issue title GitHub accepts (characters). */
export const MAX_ISSUE_TITLE_LENGTH = 256;
/** Longest issue body GitHub accepts (characters). */
export const MAX_ISSUE_BODY_LENGTH = 65536;

/**
 * A new issue title, trimmed : 1 to `MAX_ISSUE_TITLE_LENGTH` characters, no
 * control character or line separator (GitHub refuses an empty title).
 */
export function issueTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const title = value.trim();
  if (title.length === 0 || title.length > MAX_ISSUE_TITLE_LENGTH) return null;
  return UNPRINTABLE.test(title) ? null : title;
}

/**
 * A new issue body : any text up to `MAX_ISSUE_BODY_LENGTH` characters, sent
 * as given. An empty string is a body : it clears the description.
 */
export function issueBody(value: unknown): string | null {
  return typeof value === 'string' && value.length <= MAX_ISSUE_BODY_LENGTH ? value : null;
}

/** Longest issue type name accepted (characters). */
export const MAX_ISSUE_TYPE_LENGTH = 256;

/** An issue type, by name, trimmed : printable, 1 to `MAX_ISSUE_TYPE_LENGTH` characters. */
function issueTypeName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (name.length === 0 || name.length > MAX_ISSUE_TYPE_LENGTH) return null;
  return UNPRINTABLE.test(name) ? null : name;
}

/** Most items GitHub answers per page (`per_page`). */
export const MAX_PER_PAGE = 100;

/** A page of a listing GitHub paginates : `per_page` 1 to 100 and `page` from 1, each optional. */
export interface PageRequest {
  readonly perPage: number | undefined;
  readonly page: number | undefined;
}

/** `per_page` and `page` of a paginated read, or the refusal's wording. */
export function readPage(args: Readonly<Record<string, unknown>>): PageRequest | string {
  const perPage = optional(args.per_page, (v) => {
    const n = positiveInteger(v);
    return n !== null && n <= MAX_PER_PAGE ? n : null;
  });
  if (perPage === null) return `'per_page' must be an integer from 1 to ${MAX_PER_PAGE}`;
  const page = optional(args.page, positiveInteger);
  if (page === null) return "'page' must be a positive integer";
  return { perPage, page };
}

/** Longest comment body GitHub accepts (characters). */
export const MAX_COMMENT_BODY_LENGTH = 65536;

/** A comment body : non-blank text up to `MAX_COMMENT_BODY_LENGTH` characters, sent as given. */
export function commentBody(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  return value.length <= MAX_COMMENT_BODY_LENGTH ? value : null;
}

export interface FileEntry {
  readonly path: string;
  readonly content: string;
}

/** What `push_files` requires of its `files` argument, as worded in refusals. */
export const FILES_SHAPE = "'files' to be a non-empty array of { path, content } strings";

/**
 * The `files` argument of `push_files`, or `undefined` unless it is a
 * non-empty array whose every entry has a string `path` and a string
 * `content`.
 */
function readFileEntries(args: Readonly<Record<string, unknown>>): FileEntry[] | undefined {
  const raw: unknown = args.files;
  if (!isList(raw) || raw.length === 0) return undefined;
  const out: FileEntry[] = [];
  for (const item of raw) {
    if (!isFileEntry(item)) return undefined;
    out.push({ path: item.path, content: item.content });
  }
  return out;
}

function isFileEntry(item: unknown): item is FileEntry {
  if (item === null || typeof item !== 'object') return false;
  const path: unknown = 'path' in item ? item.path : undefined;
  const content: unknown = 'content' in item ? item.content : undefined;
  return typeof path === 'string' && path.length > 0 && typeof content === 'string';
}

// ─────────────────────────────────────────────────────────────────────────────
// The call — what `classify` turns into slices and `execute` into requests
// ─────────────────────────────────────────────────────────────────────────────

/** A repository-scoped call : `target` is one of the mission's repositories. */
export type RepoCall =
  | CiCall
  | CiActCall
  | ArtifactCall
  | DeploymentCall
  | SecretsCall
  | ReleaseCall
  | PullEditCall
  | NonCiCall;

/**
 * A repository-scoped call other than a CI read (`ci-call.ts`), act (`ci-act.ts`),
 * artifact call (`artifact-call.ts`), deployment call (`deploy-call.ts`), secret
 * and variable call (`secrets-call.ts`) or call on one release (`release-call.ts`).
 */
type NonCiCall = { readonly target: RepoTarget } & (
  | {
      readonly tool:
        | typeof TOOL.listBranches
        | typeof TOOL.listTags
        | typeof TOOL.listPullRequests
        | typeof TOOL.listIssues
        | typeof TOOL.listReleases
        | typeof TOOL.listWorkflows;
    }
  | { readonly tool: typeof TOOL.listCommits; readonly at: GitAt }
  | {
      readonly tool: typeof TOOL.getFileContents;
      readonly path: string;
      readonly at: GitAt;
    }
  | { readonly tool: typeof TOOL.getCommit; readonly sha: string }
  | {
      readonly tool: typeof TOOL.getPullRequest;
      readonly pullNumber: number;
    }
  | {
      readonly tool: typeof TOOL.getIssue | typeof TOOL.addIssueComment;
      readonly issueNumber: number;
    }
  | ({
      readonly tool: typeof TOOL.getIssueComments;
      readonly issueNumber: number;
    } & PageRequest)
  | ({
      readonly tool:
        | typeof TOOL.getPullRequestReviews
        | typeof TOOL.getPullRequestComments
        | typeof TOOL.getPullRequestFiles;
      readonly pullNumber: number;
    } & PageRequest)
  | {
      readonly tool: typeof TOOL.replyToPullRequestComment;
      readonly pullNumber: number;
      /** The review comment answered : its thread gets the reply. */
      readonly commentId: number;
      readonly body: string;
    }
  | {
      readonly tool: typeof TOOL.addLabels;
      readonly issueNumber: number;
      /** Trimmed names : one slice each, and the body GitHub receives. */
      readonly labels: readonly string[];
    }
  | {
      readonly tool: typeof TOOL.updateIssue;
      readonly issueNumber: number;
      /** The new title, trimmed ; unchanged when absent. */
      readonly title: string | undefined;
      /** The new body, as given ; unchanged when absent. */
      readonly body: string | undefined;
      /** The issue type by name, `null` to remove it ; unchanged when absent. */
      readonly type: string | null | undefined;
    }
  | {
      readonly tool: typeof TOOL.getBranchProtection | typeof TOOL.updateBranchProtection;
      readonly branch: string;
    }
  | {
      readonly tool: typeof TOOL.createBranch;
      readonly branch: string;
      /**
       * The branch copied : `from_branch`, or the default branch discovery marks when absent,
       * the one the parts read and the dispatcher sends (risk model §2.1, the source of a copy).
       */
      readonly fromBranch: string;
    }
  | {
      readonly tool: typeof TOOL.createOrUpdateFile | typeof TOOL.deleteFile;
      readonly branch: string;
      readonly path: string;
    }
  | {
      readonly tool: typeof TOOL.pushFiles;
      readonly branch: string;
      readonly files: readonly FileEntry[];
    }
  | {
      readonly tool: typeof TOOL.createPullRequest;
      readonly head: string;
      readonly base: string;
    }
  | {
      readonly tool: typeof TOOL.mergePullRequest;
      readonly pullNumber: number;
      /**
       * The declared base, the default branch when omitted : classified on, then compared
       * with the pull request's real base.
       */
      readonly base: string;
      /**
       * The branch merged, read like any source of a copy (risk model §2.1), then compared with
       * the pull request's real head, which must be in this repository.
       */
      readonly head: string;
    }
  | {
      readonly tool: typeof TOOL.createRelease;
      readonly tagName: string;
      /**
       * The branch the release is cut from, read like any source of a copy (risk model §2.1) :
       * `target_commitish`, or the default branch discovery marks when omitted. Never a commit,
       * whose branch the gateway cannot tell. Sent to GitHub as it is.
       */
      readonly from: { readonly branch: string };
    }
  | { readonly tool: typeof TOOL.deleteRelease; readonly releaseId: number }
);

export type GithubCall =
  /** Account-shaped : not bound to a repository of the mission. */
  { readonly tool: typeof TOOL.searchCode | typeof TOOL.searchIssues } | RepoCall;

/** Where a read starts or a release is cut : a branch, or a commit by its full SHA. */
export type GitAt = { readonly branch: string } | { readonly commit: string };

/** The revision of a `GitAt`, as GitHub receives it. */
export function revisionOf(at: GitAt): string {
  return 'branch' in at ? at.branch : at.commit;
}

/**
 * Read the arguments of one tool call against the account's repository and the
 * branches shown (`scope.ts`). Returns the call with every identifier checked by its
 * grammar and every omitted branch resolved to the default one, or the refusal.
 * `classify` and `execute` both start here.
 */
export function readGithubCall(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  scope: GithubScope,
): GithubCall | Denied {
  // Global searches — not repo-scoped, so no resource lookup.
  if (tool === TOOL.searchCode || tool === TOOL.searchIssues) return { tool };

  // Every other tool needs `owner` + `repo`, the account's repository.
  const target = resolveRepo(args, scope);
  if ('denied' in target) return target;
  if (isCiTool(tool)) return readCiCall(tool, args, target);
  if (isCiActTool(tool)) return readCiActCall(tool, args, target, scope);
  if (isArtifactTool(tool)) return readArtifactCall(tool, args, target);
  if (isDeploymentTool(tool)) return readDeploymentCall(tool, args, target);
  if (isSecretsTool(tool)) return readSecretsCall(tool, args, target);
  if (isReleaseTool(tool)) return readReleaseCall(tool, args, target);
  if (tool === TOOL.updatePullRequest) return readPullEditCall(tool, args, target);

  switch (tool) {
    case TOOL.listBranches:
    case TOOL.listTags:
    case TOOL.listPullRequests:
    case TOOL.listIssues:
    case TOOL.listReleases:
    case TOOL.listWorkflows:
      return { tool, target };

    case TOOL.listCommits: {
      const at = readAt(args.sha, 'sha', scope, target);
      if ('denied' in at) return rewrapped(tool, at);
      return { tool, target, at };
    }
    case TOOL.getFileContents: {
      if (!isGiven(args.path)) return denied(tool, "requires 'path'");
      const path = repoPath(args.path);
      if (path === null) return denied(tool, notACanonicalPath(args.path));
      const at = readAt(args.ref, 'ref', scope, target);
      if ('denied' in at) return rewrapped(tool, at);
      return { tool, target, path, at };
    }
    case TOOL.getCommit: {
      if (!isGiven(args.sha)) return denied(tool, "requires 'sha'");
      const sha = revision(args.sha);
      if (sha === null) return denied(tool, notARevision('sha', args.sha));
      return { tool, target, sha };
    }
    case TOOL.getPullRequest: {
      const pullNumber = positiveInteger(args.pull_number);
      if (pullNumber === null) return denied(tool, "requires 'pull_number'");
      return { tool, target, pullNumber };
    }
    case TOOL.getIssue:
    case TOOL.addIssueComment: {
      const issueNumber = positiveInteger(args.issue_number);
      if (issueNumber === null) return denied(tool, "requires 'issue_number'");
      return { tool, target, issueNumber };
    }
    case TOOL.getIssueComments: {
      const issueNumber = positiveInteger(args.issue_number);
      if (issueNumber === null) return denied(tool, "requires 'issue_number'");
      const page = readPage(args);
      if (typeof page === 'string') return denied(tool, page);
      return { tool, target, issueNumber, ...page };
    }
    case TOOL.getPullRequestReviews:
    case TOOL.getPullRequestComments:
    case TOOL.getPullRequestFiles: {
      const pullNumber = positiveInteger(args.pull_number);
      if (pullNumber === null) return denied(tool, "requires 'pull_number'");
      const page = readPage(args);
      if (typeof page === 'string') return denied(tool, page);
      return { tool, target, pullNumber, ...page };
    }
    case TOOL.replyToPullRequestComment: {
      const pullNumber = positiveInteger(args.pull_number);
      if (pullNumber === null) return denied(tool, "requires 'pull_number'");
      const commentId = positiveInteger(args.comment_id);
      if (commentId === null) {
        return denied(tool, "requires 'comment_id', the id of a code comment of the pull request");
      }
      const body = commentBody(args.body);
      if (body === null) {
        return denied(
          tool,
          `requires 'body', non-blank text of at most ${MAX_COMMENT_BODY_LENGTH} characters`,
        );
      }
      return { tool, target, pullNumber, commentId, body };
    }
    case TOOL.addLabels: {
      const issueNumber = positiveInteger(args.issue_number);
      if (issueNumber === null) return denied(tool, "requires 'issue_number'");
      const labels = readLabels(args.labels);
      if (labels === null) return denied(tool, `requires ${LABELS_SHAPE}`);
      return { tool, target, issueNumber, labels };
    }
    case TOOL.updateIssue: {
      const issueNumber = positiveInteger(args.issue_number);
      if (issueNumber === null) return denied(tool, "requires 'issue_number'");
      // `body: ''` is a value (it clears the description), not an absent argument.
      const title = optional(args.title, issueTitle);
      if (title === null) {
        return denied(
          tool,
          `'title' must be 1 to ${MAX_ISSUE_TITLE_LENGTH} printable characters once trimmed`,
        );
      }
      const body = args.body === undefined || args.body === null ? undefined : issueBody(args.body);
      if (body === null) {
        return denied(tool, `'body' must be text of at most ${MAX_ISSUE_BODY_LENGTH} characters`);
      }
      // `type: null` removes the type : only an omitted `type` leaves it.
      let type: string | null | undefined;
      if (args.type === null) type = null;
      else if (args.type !== undefined) {
        type = issueTypeName(args.type);
        if (type === null) {
          return denied(
            tool,
            `'type' must be an issue type name of 1 to ${MAX_ISSUE_TYPE_LENGTH} printable characters, or null to remove it`,
          );
        }
      }
      if (title === undefined && body === undefined && type === undefined) {
        return denied(tool, "requires 'title', 'body' or 'type'");
      }
      return { tool, target, issueNumber, title, body, type };
    }
    case TOOL.getBranchProtection:
    case TOOL.updateBranchProtection: {
      if (!isGiven(args.branch)) return denied(tool, "requires 'branch'");
      const branch = branchName(args.branch);
      if (branch === null) return denied(tool, notABranch(args.branch));
      // `branch[B].protection` names the branch : the host decides it on the branch's label.
      return { tool, target, branch };
    }
    case TOOL.createBranch: {
      if (!isGiven(args.branch)) return denied(tool, "requires 'branch'");
      const branch = branchName(args.branch);
      if (branch === null) return denied(tool, notABranch(args.branch));
      const declared = optional(args.from_branch, branchName);
      if (declared === null) return denied(tool, notABranch(args.from_branch));
      const fromBranch = declared ?? defaultBranchOf(scope, target);
      if (typeof fromBranch !== 'string') return rewrapped(tool, fromBranch);
      return { tool, target, branch, fromBranch };
    }
    case TOOL.createOrUpdateFile:
    case TOOL.deleteFile: {
      if (!isGiven(args.branch) || !isGiven(args.path)) {
        return denied(tool, "requires 'branch' and 'path'");
      }
      const branch = branchName(args.branch);
      if (branch === null) return denied(tool, notABranch(args.branch));
      const path = repoPath(args.path);
      if (path === null) return denied(tool, notACanonicalPath(args.path));
      return { tool, target, branch, path };
    }
    case TOOL.pushFiles: {
      if (!isGiven(args.branch)) return denied(tool, "requires 'branch'");
      const branch = branchName(args.branch);
      if (branch === null) return denied(tool, notABranch(args.branch));
      const files = readFileEntries(args);
      if (!files) return denied(tool, `requires ${FILES_SHAPE}`);
      const badPath = files.find((f) => repoPath(f.path) === null);
      if (badPath !== undefined) return denied(tool, notACanonicalPath(badPath.path));
      return { tool, target, branch, files };
    }
    case TOOL.createPullRequest: {
      if (!isGiven(args.head) || !isGiven(args.base)) {
        return denied(tool, "requires 'head' and 'base'");
      }
      const head = pullRequestHead(args.head);
      if (head === null) {
        return denied(tool, `head '${quoted(args.head)}' must be 'branch' or 'owner:branch'`);
      }
      const base = branchName(args.base);
      if (base === null) return denied(tool, notABranch(args.base));
      return { tool, target, head, base };
    }
    case TOOL.mergePullRequest: {
      const pullNumber = positiveInteger(args.pull_number);
      if (pullNumber === null) return denied(tool, "requires 'pull_number'");
      // The declared base selects the risk class (`merge-protected` covers
      // `branch[main|master|...].merge-into.W`) ; GitHub never receives it, so
      // the dispatcher reads the pull request and refuses the merge when its
      // real base is another branch. Omitted, it is the default branch.
      const declared = optional(args.base, branchName);
      if (declared === null) return denied(tool, notABranch(args.base));
      // The head is merged into the base: it is read (risk model §2.1), so it is named.
      if (!isGiven(args.head)) return denied(tool, HEAD_REQUIRED);
      const head = branchName(args.head);
      if (head === null) return denied(tool, notABranch(args.head));
      const base = declared ?? defaultBranchOf(scope, target);
      if (typeof base !== 'string') return rewrapped(tool, base);
      return { tool, target, pullNumber, base, head };
    }
    case TOOL.createRelease: {
      if (!isGiven(args.tag_name)) return denied(tool, "requires 'tag_name'");
      const tag = tagName(args.tag_name);
      if (tag === null) {
        return denied(tool, `tag_name '${quoted(args.tag_name)}' is not a tag name`);
      }
      // A release copies the code it is cut from (its tag, its archives) : that branch is read
      // (risk model §2.1), `target_commitish` or the default one, never a commit.
      const from = readAt(args.target_commitish, 'target_commitish', scope, target);
      if ('denied' in from) return rewrapped(tool, from);
      if ('commit' in from) return denied(tool, RELEASE_FROM_A_BRANCH);
      return { tool, target, tagName: tag, from };
    }
    case TOOL.deleteRelease: {
      const releaseId = positiveInteger(args.release_id);
      if (releaseId === null) return denied(tool, "requires 'release_id'");
      return { tool, target, releaseId };
    }
    default:
      return { denied: `unknown github tool '${tool}'` };
  }
}

/**
 * An optional revision a call reads or cuts from : a full commit SHA names a commit, a
 * branch name a branch (checked by the host on the slice, or here for a release), and an
 * omitted one the default branch. A tag, a short SHA or `HEAD~2` is refused : the
 * gateway cannot tell which branch it is on.
 */
function readAt(
  value: unknown,
  argument: string,
  scope: GithubScope,
  target: RepoTarget,
): GitAt | Denied {
  if (!isGiven(value)) {
    const branch = defaultBranchOf(scope, target);
    return typeof branch === 'string' ? { branch } : branch;
  }
  if (typeof value === 'string' && isFullSha(value)) return { commit: value };
  const branch = branchName(value);
  if (branch !== null) return { branch };
  return {
    denied: `'${argument}' must be a branch name or a full commit SHA, got '${quoted(value)}'`,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/** An argument the caller filled in : `undefined`, `null` and `''` all mean "not given". */
export function isGiven(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

/**
 * An optional identifier : `undefined` when not given, the checked value when
 * it fits its grammar, `null` when it was given and does not. A value of the
 * wrong type is not "absent" : it is refused.
 */
export function optional<T>(
  value: unknown,
  grammar: (value: unknown) => T | null,
): T | undefined | null {
  return isGiven(value) ? grammar(value) : undefined;
}

/** A refused value as a refusal quotes it : bounded, printable. */
export function quoted(value: unknown): string {
  if (typeof value !== 'string') return `<${typeof value}>`;
  const printable = value.replace(/[\p{Cc}\p{Cs}\u2028\u2029]/gu, '?');
  return printable.length > MAX_QUOTED_LENGTH
    ? `${printable.slice(0, MAX_QUOTED_LENGTH)}…`
    : printable;
}

function notACanonicalPath(path: unknown): string {
  return `path '${quoted(path)}' must be relative, with no empty, '.' or '..' segment and no backslash`;
}

export function notABranch(branch: unknown): string {
  if (typeof branch === 'string' && isRefSpelling(branch) && refName(branch) !== null) {
    return `branch '${quoted(branch)}' must be a branch name such as 'main', not a ref`;
  }
  return `branch '${quoted(branch)}' is not a branch name`;
}

export function notARevision(key: string, value: unknown): string {
  return `${key} '${quoted(value)}' is not a branch, a tag or a commit`;
}

export function denied(tool: string, message: string): Denied {
  return { denied: `tool '${tool}' ${message}` };
}

const HEAD_REQUIRED =
  "requires 'head', the branch the pull request merges, in this repository: the gateway reads it before merging it. Add 'head' (get_pull_request gives it)";

const RELEASE_FROM_A_BRANCH =
  "'target_commitish' must name a branch: a release copies the code it is cut from, which the gateway reads on a branch, never on a commit";

/** A reader's refusal for `tool`: an unknown resource as it is (P852), any other with the tool. */
export function rewrapped(tool: string, refusal: Denied): Denied {
  return refusal.unknown === undefined ? denied(tool, refusal.denied) : refusal;
}
