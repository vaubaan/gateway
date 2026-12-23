/**
 * A GitHub account as github 6.0.0 serves it, for tests: one repository named by the
 * account (`repository`, a public field of the form and a field of the credential), and
 * its branches as items (`owner/repo:branch`, as discovery lists them); or one connected
 * before 2026-11-16, which names none. Not for production.
 */
import { githubPlugin } from '@vaubaan/plugin-github';

import { serializeSecret } from '../../../src/server/accounts';
import { unsortedLevelsOf } from '../../../src/server/accounts/label-placement';
import { labelPathsOf } from '../../../src/server/accounts/level-scope';
import type { Store } from '../../../src/server/store';
import type { AccountRecord } from '../../../src/server/store/types';

export interface GithubAccountInput {
  /** Its first user. */
  readonly firstUserId: string;
  readonly displayName: string;
  readonly token: string;
  /** `owner/repo`. */
  readonly repository: string;
  /** Its branches, the first the default one. Default: `main`. */
  readonly branches?: readonly string[];
  /** The branches GitHub protects. Default: none. */
  readonly protectedBranches?: readonly string[];
}

/** The item ref of a branch of a repository: `acme/app:main`. */
export const branchRef = (repository: string, branch: string): string => `${repository}:${branch}`;

/**
 * Creates the account with its Unsorted label and lists its branches, as a connection and its
 * discovery would.
 */
export async function createGithubAccount(
  store: Pick<Store, 'accounts' | 'accountSorting'>,
  input: GithubAccountInput,
): Promise<AccountRecord> {
  const account = await store.accounts.create({
    service: 'github',
    firstUserId: input.firstUserId,
    displayName: input.displayName,
    credential: serializeSecret({
      kind: 'api-key',
      fields: { token: input.token, repository: input.repository },
      metadata: {},
    }),
    metadata: { fields: { repository: input.repository } },
  });
  store.accountSorting.ensureUnsortedLabels(
    account.id,
    unsortedLevelsOf(labelPathsOf(githubPlugin)),
  );
  await syncGithubBranches(store, account.id, input.repository, input.branches ?? ['main'], {
    protectedBranches: input.protectedBranches,
  });
  return account;
}

/**
 * A GitHub account as connected before 2026-11-16, kept by every update since: its
 * credential and its form name no repository, and it lists no item (migration 0050 left
 * the repository rows of such an account alone; a test that needs them adds them).
 */
export async function createGithubAccountNamingNoRepository(
  store: Pick<Store, 'accounts'>,
  input: Pick<GithubAccountInput, 'firstUserId' | 'displayName' | 'token'>,
): Promise<AccountRecord> {
  return store.accounts.create({
    service: 'github',
    firstUserId: input.firstUserId,
    displayName: input.displayName,
    credential: serializeSecret({ kind: 'api-key', fields: { token: input.token }, metadata: {} }),
    metadata: { fields: {} },
  });
}

/** Lists `branches` as the account's items, the first the default one. */
export async function syncGithubBranches(
  store: Pick<Store, 'accounts'>,
  accountId: string,
  repository: string,
  branches: readonly string[],
  options: { readonly protectedBranches?: readonly string[] } = {},
): Promise<void> {
  await store.accounts.syncDiscoveredResources(
    accountId,
    branches.map((name, i) => ({
      ref: branchRef(repository, name),
      displayName: name,
      serviceLabel: null,
      // As GitHub 6.0.0's discovery lists a branch: with its type, which the placement reads.
      level: 'branch',
      // As discovery lists a branch: its protection is a rule field (risk model §2.3).
      fields: {
        protection: options.protectedBranches?.includes(name) ? 'protected' : 'unprotected',
      },
      metadata: {
        repository,
        default: i === 0,
        protected: options.protectedBranches?.includes(name) ?? false,
      },
    })),
  );
}
