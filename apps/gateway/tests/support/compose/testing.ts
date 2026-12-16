/**
 * Test helpers for the composition root. Not for production.
 *
 * `memoryStoreDeps` swaps the SQLite file for the store's `:memory:` mode
 * (same schema, same repositories, gone on `close()`) and compiles in the
 * repository's plugins (`support/plugins/repository.ts`); `fakePlugin()` is the
 * smallest plugin `definePlugin` accepts, so registry-dependent behaviour
 * (service-app check, catalog index) can be exercised without
 * real plugins.
 */
import { definePlugin, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { apiKeyCredentialFixture } from '@vaubaan/plugin-sdk/testing';
import { parseSlice } from '@vaubaan/policy-engine';
import type { RiskCatalog } from '@vaubaan/shared';

import argon2 from 'argon2';

import {
  PASSWORD_HASH_LIMITS,
  verifyPassword,
  type PasswordHasher,
} from '../../../src/server/crypto/password';
import { openMemoryStore } from '../../../src/server/store';
import type { RootDeps } from '../../../src/server/compose/root';
import { REPOSITORY_PLUGINS } from '../plugins/repository';

/** argon2id at the smallest cost: the same algorithm and format, about 1 ms a hash. */
const CHEAP_HASH_LIMITS = { ...PASSWORD_HASH_LIMITS, memoryCost: 1024, timeCost: 1 } as const;
let cheapDecoy: Promise<string> | null = null;

/**
 * The password hashing of a test root: argon2id at 1 MiB instead of 64, so a suite that signs
 * people in does not spend seconds per password. The real cost is proved where it matters:
 * `src/server/crypto/password.test.ts`, the equal-cost answers of
 * `src/server/auth/sign-in-accounts.test.ts`, and one integration test of
 * `tests/integration/auth/sign-in-accounts.test.ts` on `argon2Passwords`.
 */
export const cheapPasswords: PasswordHasher = {
  hash: (password) => argon2.hash(password, CHEAP_HASH_LIMITS),
  verify: verifyPassword,
  verifyDecoy: async (password) => {
    cheapDecoy ??= argon2.hash('not-a-password-anyone-holds', CHEAP_HASH_LIMITS);
    return verifyPassword(await cheapDecoy, password);
  },
};

/**
 * `RootDeps` slice that opens the store in memory instead of on disk, with every plugin of
 * this repository compiled in (production compiles only `vaubaan` and `ssh`), and hashes
 * passwords cheaply (`cheapPasswords`).
 */
export const memoryStoreDeps: Pick<
  RootDeps,
  'openStore' | 'requestRestart' | 'bundled' | 'passwords'
> = {
  openStore: async ({ encryptor, catalog }) => openMemoryStore({ encryptor, catalog }),
  // "Restart now" never ends the test process.
  requestRestart: () => undefined,
  bundled: REPOSITORY_PLUGINS,
  passwords: cheapPasswords,
};

const FAKE_CATALOG: RiskCatalog = {
  service: 'acme',
  risks: [
    {
      id: 'acme.read-things',
      label: 'Read things',
      reason: 'Reads leak nothing but the thing itself.',
      matches: 'acme.space[**].thing[**].R',
      vector: {
        reversibility: 'reversible',
        blast: 'single',
        data: 'data',
        cost: 'free',
        visibility: 'internal',
      },
    },
    {
      id: 'acme.thing-write',
      label: 'Write a thing',
      reason: 'Reversible edit of one thing.',
      matches: 'acme.space[**].thing[**].W',
      acceptable_in_envs: ['staging', 'prod'],
      vector: {
        reversibility: 'reversible',
        blast: 'single',
        data: 'data',
        cost: 'free',
        visibility: 'team',
      },
    },
    {
      id: 'acme.uncategorized-write',
      label: 'Uncategorized write',
      reason: 'Catch-all for writes the catalog does not name.',
      matches: 'acme.**.W',
      levels: ['space'],
      vector: {
        reversibility: 'costly',
        blast: 'env',
        data: 'data',
        cost: 'free',
        visibility: 'internal',
      },
    },
  ],
  macro_actions: [
    {
      id: 'read',
      label: 'Read',
      level: 'space',
      description: 'Read things.',
      entries: [
        { risk_id: 'acme.read-things', quota: 100, rate_limit: { max: 60, window_seconds: 60 } },
      ],
    },
    {
      id: 'write',
      label: 'Write',
      level: 'space',
      description: 'Write things.',
      entries: [
        { risk_id: 'acme.thing-write', quota: 100, rate_limit: { max: 60, window_seconds: 60 } },
      ],
    },
  ],
};

/** A valid plugin with service id `acme`, one tool, one env-scoped risk. */
export function fakePlugin(): ServicePlugin {
  return definePlugin({
    id: 'acme',
    displayName: 'Acme',
    version: '0.0.1',
    tools: [
      {
        name: 'acme__list_things',
        description: 'List the things of a space.',
        inputSchema: { type: 'object', properties: { space: { type: 'string' } } },
      },
    ],
    paths: {
      root: { word: { one: 'account', other: 'accounts' } },
      levels: [{ entity: 'space', word: { one: 'space', other: 'spaces' } }],
      grant: ['space'],
      // The words the qualified risk names: labels of the service, given at discovery.
      serviceLabels: ['staging', 'prod'].map((name) => ({
        name,
        level: 'space',
        readFrom: 'discovery' as const,
        effect: `The service runs the space as ${name}.`,
      })),
      userLabels: [{ level: 'space', byHand: true }],
      ruleCanName: ['space'],
    },
    dataModel: {
      service: 'acme',
      planes: [
        {
          slug: 'space',
          entities: [
            {
              name: 'space',
              parent: null,
              cardinalities: ['one'],
              description: 'A space.',
            },
            {
              name: 'thing',
              parent: 'space',
              cardinalities: ['one', 'unbounded'],
              description: 'A thing.',
            },
          ],
        },
      ],
    },
    catalog: FAKE_CATALOG,
    credential: apiKeyCredentialFixture([{ name: 'api_key', label: 'API key', secret: true }]),
    classify(_tool, args, resources) {
      const space =
        typeof args.space === 'string'
          ? args.space
          : resources.length === 1
            ? resources[0]!.ref
            : null;
      if (!space) return { denied: 'space: argument missing' };
      return { slices: [parseSlice(`acme.space[${space}].thing[*].R`)] };
    },
    async execute() {
      return { content: [{ type: 'text', text: '[]' }] };
    },
    async discoverResources() {
      return [];
    },
  });
}
