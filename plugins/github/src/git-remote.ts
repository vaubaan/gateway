/**
 * The GitHub git remote : the service side of `https://<instance>/git/github/<owner>/<repo>.git`.
 *
 * Spec : docs/spec/vaubaan-gateway.md §4.1 ter "Git remote", §2.4 ;
 *        docs/spec/gateway-risk-model.md §7.
 * ADR  : docs/decisions/gateway-as-git-remote.md.
 * Handbook : docs/handbook/git-remote.md, docs/handbook/services/github.md.
 *
 * What the host asks of this plugin (`GitRemoteCapability`), module by module :
 *
 *   upstream   git-credential.ts  the repository's smart HTTP endpoint and the
 *                                 credential to present there, in memory
 *   inspect    git-inspect.ts     whether each update's tip changes the CI
 *                                 workflows, before the pack leaves the gateway
 *   provenance git-provenance.ts  the branches each update's commits come
 *                                 from, before the pack leaves the gateway
 *   review     git-review.ts      what each ref update brings, read at GitHub
 *   execute    git-moves.ts       the reviewed refs moved, each reported
 *   REST       git-rest.ts        the reads and writes both of them use
 *
 * `github__git_fetch` is never executed here : the host relays the bytes.
 */
import type { GitRemoteCapability } from '@vaubaan/plugin-sdk/git';

import { GITHUB_WEB_BASE } from './api.ts';
import { GIT_FETCH_TOOL, GIT_PUSH_TOOL } from './git-call.ts';
import { repositoryOf, upstream } from './git-credential.ts';
import { inspectPack } from './git-inspect.ts';
import { provenance } from './git-provenance.ts';
import { compareUrl, review } from './git-review.ts';

export { COMPARE_MAX_COMMITS, COMPARE_MAX_FILES } from './git-rest.ts';
export { COMMITS_REVIEWED_MAX } from './git-review.ts';
export { executeGit } from './git-moves.ts';

/** The plugin's git remote. */
export const githubGitRemote: GitRemoteCapability = {
  fetchTool: GIT_FETCH_TOOL,
  pushTool: GIT_PUSH_TOOL,
  // A branch push needs `git-push` on the branch's label; a tag push `git-push-tag` at root.
  pushRisk: ['github.git-push', 'github.git-push-tag'],
  repositoryOf,
  upstream,
  inspectPack,
  provenance,
  review,
  compareUrl,
  insteadOf: `${GITHUB_WEB_BASE}/`,
  abilities: [
    { risk_id: 'github.read-repository', words: 'clone and fetch' },
    { risk_id: 'github.git-push', words: 'push branches' },
    // Every branch push writes on its branch (`gitPartsOf`, parts.ts): `protected-branch-write`
    // on a protected one (GitHub's protection, the default branch, a branch the push creates
    // until discovery reads it), `branch-write` on any other.
    {
      risk_id: 'github.branch-write',
      words: 'push to working branches (unprotected at GitHub, not the default branch)',
    },
    {
      risk_id: 'github.protected-branch-write',
      words: 'push to protected branches, the default branch and a branch the push creates',
    },
    { risk_id: 'github.force-push', words: 'force-push (rewrite a branch)' },
    { risk_id: 'github.branch-delete', words: 'delete branches' },
    { risk_id: 'github.git-push-tag', words: 'push tags' },
    { risk_id: 'github.force-push-tag', words: 'move a tag (force-push)' },
    { risk_id: 'github.tag-write', words: 'push and delete tags' },
    {
      risk_id: 'github.workflow-write-via-file',
      words: 'change CI workflows (.github/workflows/)',
    },
  ],
};
