/**
 * Shared fixtures of the github plugin tests : a fine-grained token, mission
 * resources and a context builder. No network : every context carries a
 * `mockFetch`.
 */
import type { AccountContext, ExecuteContext, Resource } from '@vaubaan/plugin-sdk';
import type { MockFetch } from '@vaubaan/plugin-sdk/testing';
import { executeContextOf } from '@vaubaan/plugin-sdk/testing';
import underTest from '../../src/index.ts';

/** A fine-grained token of the shape the field accepts ; it opens nothing. */
export const PAT = 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz';

/** An account made before the form named its repository (2026-11-16): the token alone. */
export const tokenCredential = { kind: 'api-key', fields: { token: PAT }, metadata: {} } as const;

/** An account of today: the token and its one repository. */
export const repoCredential = {
  kind: 'api-key',
  fields: { token: PAT, repository: 'acme/app' },
  metadata: {},
} as const;

/** The default branch of `acme/app`, the account's repository, as discovery lists it. */
export const appRepo: Resource = {
  service: 'github',
  ref: 'acme/app:main',
  displayName: 'main',
  // SDK 6: discovery gives a branch its type and parent (execute.ts, branchResourceOf).
  type: 'branch',
  parent: 'acme/app',
  metadata: { repository: 'acme/app', default: true },
};

/** Branches of `acme/app` as discovery lists them, the default one named `main`. */
export function branchesOf(names: readonly string[]): Resource[] {
  return names.map((name) => ({
    service: 'github',
    ref: `acme/app:${name}`,
    displayName: name,
    type: 'branch',
    parent: 'acme/app',
    metadata: { repository: 'acme/app', default: name === 'main' },
  }));
}

export function accountCtx(
  fetch: MockFetch,
  overrides: Partial<AccountContext> = {},
): AccountContext {
  return { credential: tokenCredential, fetch, ...overrides };
}

export function executeCtx(
  fetch: MockFetch,
  resources: readonly Resource[] = [appRepo],
  overrides: Partial<ExecuteContext> = {},
): ExecuteContext {
  return executeContextOf(underTest, {
    ...accountCtx(fetch, { credential: repoCredential }),
    resources,
    ...overrides,
  });
}
