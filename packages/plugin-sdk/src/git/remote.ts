/**
 * `GitRemoteCapability` — what a plugin declares so that the instance can be
 * its agents' git remote (`https://<instance>/git/<service id>/<repository>.git`).
 *
 * Spec : docs/spec/vaubaan-gateway.md §4.1 ter "Git remote" (the second door
 *        of the execution surface), §2.4.
 * ADR  : docs/decisions/gateway-as-git-remote.md,
 *        docs/decisions/protocol-doors-belong-to-the-host.md.
 * Handbook : docs/handbook/git-remote.md.
 *
 * The host owns the transport : it authenticates the mission key, relays
 * fetches, reads a push's command list, stores the pack at the service
 * under a temporary ref, and decides through the call pipeline like any
 * tool call. The plugin owns everything service-shaped :
 *
 *   - which URL path names a repository, and its resource ref ;
 *   - the upstream endpoint and the credential to present there, minted or
 *     decrypted in memory from the account (`upstream`) — the key of the
 *     agent never reaches the service, the service's credential never
 *     reaches the agent ;
 *   - the inspection of a push's own objects before anything is sent
 *     (`inspectPack`) : whether each update's tip changes the CI workflow
 *     definitions, from objects the host hashed itself ;
 *   - the review of a push before the decision (`review`) : for each ref,
 *     fast-forward or not, how many commits, which files, which of them are
 *     CI workflow files — read from the service, never from the pack ;
 *   - the two tools the pipeline decides and audits : `fetchTool` (never
 *     executed by `execute` : the host relays the bytes) and `pushTool`,
 *     whose `execute` moves the real refs with the reviewed old ids as
 *     compare-and-swap values.
 *
 * Neither tool is listed in `tools` nor callable over MCP : the host
 * refuses them on the MCP door and refuses every other tool on the git
 * door, so the arguments of a push are always the host's review, never an
 * agent's claim.
 */

import type { ExecuteContext } from '../plugin.ts';
import type { GitPackObjects } from './pack.ts';
import type { GitUpstream } from './receive-pack.ts';

/** What the upstream credential is for : reading refs and packs, or writing refs. */
export type GitAccess = 'read' | 'write';

/** One ref update of a push, as git sent it ; `null` is the zero id. */
export interface GitRefUpdate {
  /** Full ref name (`refs/heads/feature/x`, `refs/tags/v1.2.0`). */
  readonly ref: string;
  readonly old: string | null;
  readonly new: string | null;
}

export const GIT_UPDATE_KINDS = ['create', 'fast-forward', 'force', 'delete'] as const;
export type GitUpdateKind = (typeof GIT_UPDATE_KINDS)[number];

/**
 * A ref update after review : what the pipeline classifies and the creator
 * reads on an approval request. Deterministic for a given `(ref, old, new)`
 * so that the same push, sent again, has the same fingerprint.
 */
export interface GitReviewedUpdate extends GitRefUpdate {
  readonly kind: GitUpdateKind;
  /** Commits the update brings that the base did not have. */
  readonly commits: number;
  /** Paths the update changes, sorted ; renames list both names. */
  readonly files: readonly string[];
  /** The subset of `files` that are CI workflow definitions. */
  readonly workflow_files: readonly string[];
  /**
   * The branches (names, `feature/x`) the update's commits come from, other than the ref it
   * writes: each is read, a part of the push like every other (risk model §2.1, "the source of
   * a copy is read"; ADR gateway-as-git-remote, amendment 2026-12-23). Found by `provenance`
   * before the pack is stored; empty for a delete and for a plugin without `provenance`.
   */
  readonly reads: readonly string[];
}

/**
 * What a push's own objects change in the paths the service guards (CI
 * workflow definitions), per ref update, read before the pack leaves the
 * gateway (ADR gateway-as-git-remote). `workflow_files` is
 * empty when the tip of the update provably leaves them as they are.
 */
export interface GitInspectedUpdate {
  readonly ref: string;
  readonly workflow_files: readonly string[];
}

/** Where one written ref's commits come from: the branches it reads. */
export interface GitProvenanceUpdate {
  readonly ref: string;
  readonly reads: readonly string[];
}

export type GitProvenance =
  | { readonly ok: true; readonly updates: readonly GitProvenanceUpdate[] }
  /** A commit traced to no branch the mission reaches, or a bound passed: refused, nothing stored. */
  | { readonly ok: false; readonly reason: string };

export type GitReview =
  | { readonly ok: true; readonly updates: readonly GitReviewedUpdate[] }
  /** The push cannot be reviewed (too large, unrelated history) : the host refuses it, fail closed. */
  | { readonly ok: false; readonly reason: string };

/** Arguments of the fetch tool, built by the host. */
export interface GitFetchArguments {
  readonly repository: string;
  /** `refs` (the advertisement or `ls-refs`) or `pack` (objects). */
  readonly step: 'refs' | 'pack';
}

/** Arguments of the push tool, built by the host from the review. */
export interface GitPushArguments {
  readonly repository: string;
  readonly updates: readonly GitReviewedUpdate[];
}

/** Outcome of the push tool, per ref, in the text of its result (JSON). */
export interface GitPushResult {
  readonly updates: readonly {
    readonly ref: string;
    readonly ok: boolean;
    readonly error?: string;
  }[];
}

/**
 * What one action of the plugin means for git, in the interface's words
 * ("push to branches named feature/*, fix/*…"). The mission page sorts these
 * lines into "can", "asks you first" and "cannot" from the mission's policy:
 * the plugin says what each permission is for git, the policy says whether
 * the mission holds it.
 */
export interface GitAbility {
  readonly risk_id: string;
  /** A verb phrase completing "With git, the agent can …" (`push tags`). */
  readonly words: string;
}

export interface GitRemoteCapability {
  /** Audited name of a fetch (`github__git_fetch`) ; classified, never executed by `execute`. */
  readonly fetchTool: string;
  /** Audited name of a push (`github__git_push`) ; classified and executed. */
  readonly pushTool: string;
  /**
   * The action a push touches (`github.git-push`), or the actions one may
   * touch (a branch push, a tag push at root); each a declared action (`definePlugin`). A mission that holds
   * none is refused the push advertisement itself, before any write credential
   * is minted for it; each ref is then judged on its own.
   */
  readonly pushRisk: string | readonly string[];
  /**
   * The resource ref of the repository a URL path names (`acme/app` for
   * `/git/github/acme/app.git`: the service segment and the `.git` suffix
   * already removed), or `null` when
   * the path names no repository of this service. Pure.
   */
  repositoryOf(path: string): string | null;
  /** The upstream repository endpoint and the credential to present there, for this access. */
  upstream(ctx: ExecuteContext, repository: string, access: GitAccess): Promise<GitUpstream>;
  /**
   * Review the updates of a push whose objects the service already holds
   * (the host stored the pack under temporary refs first). Reads only.
   */
  review(
    ctx: ExecuteContext,
    repository: string,
    updates: readonly GitRefUpdate[],
  ): Promise<GitReview>;
  /**
   * What the updates of a push change in the CI workflow definitions, decided
   * from the push's own objects (`objects`, hashed by the host) and the
   * service's existing ones — BEFORE the pack is stored at the service, so
   * that a mission that may not change CI is refused with nothing sent.
   * Fail closed: whatever cannot be determined (an object neither in the pack
   * nor at the service, a service error, a limit) counts as changed. A
   * throw refuses the push. Reads only. Absent: the plugin guards no path.
   */
  inspectPack?(
    ctx: ExecuteContext,
    repository: string,
    updates: readonly GitRefUpdate[],
    objects: GitPackObjects,
  ): Promise<readonly GitInspectedUpdate[]>;
  /**
   * Where the commits of each written ref come from, decided from the push's own objects
   * (`objects`) BEFORE the pack is stored at the service: walked from `new` through the
   * commits the pack carries, each parent it does not carry must be reachable from the head of
   * a branch of the mission (`ctx.resources`), never any other branch of the service. The
   * branches found are the update's `reads`, parts of the same call (risk model §2.1). An
   * update it cannot trace, or a bound passed, is `ok: false`: the push is refused with nothing
   * stored. A throw refuses the push. Reads only. Absent: the plugin's pushes copy nothing.
   */
  provenance?(
    ctx: ExecuteContext,
    repository: string,
    updates: readonly GitRefUpdate[],
    objects: GitPackObjects,
  ): Promise<GitProvenance>;
  /**
   * Whether the service credential of this account can carry the push,
   * asked once the mission has decided on what the inspection found and
   * BEFORE the pack is stored at the service: the sentence that refuses it
   * (a permission the account lacks, by name), or `null`. The mission's
   * decision never depends on it — it is asked after the precheck — and the
   * host asks `upstream` again afterwards, so a credential renewed here is
   * the one the pack is sent with. A throw refuses the push. Absent: the
   * service's own refusal, once the pack is sent, is the only one.
   */
  admitPush?(
    ctx: ExecuteContext,
    repository: string,
    updates: readonly GitInspectedUpdate[],
  ): Promise<string | null>;
  /**
   * The prefix of the service's own git URLs (`https://github.com/`). The
   * setup kit rewrites it to the instance (`url.<instance>/git/<service id>/.insteadOf`),
   * so a hard-coded service URL, a submodule or a script goes through the
   * mission too. Absent: the kit offers no rewrite.
   */
  readonly insteadOf?: string;
  /** What the plugin's actions mean for git, most common first; each `risk_id` a declared action. */
  readonly abilities?: readonly GitAbility[];
  /** A page of the service showing what an update brings, for the person who approves it. */
  compareUrl?(repository: string, update: GitReviewedUpdate): string | null;
}

/** Prefix of the temporary refs the host pushes a pack under ; never a valid target for an agent. */
export const GIT_TEMPORARY_REF_PREFIX = 'refs/vaubaan/';
