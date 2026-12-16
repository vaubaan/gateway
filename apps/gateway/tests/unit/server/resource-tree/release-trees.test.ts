/**
 * `release-trees.json` is the tree every plugin of `plugins/*` declares: the dry run of the
 * resource tree's start steps plans with it (`resource-tree.mjs`; handbook labels-migration,
 * "Dry run before the deploy"). Run `npm run resource-tree:trees` in `apps/gateway` when it fails.
 */
import { expect, it } from 'vitest';

import released from '../../../../src/server/resource-tree/release-trees.json' with { type: 'json' };
import { repoReleaseTrees } from '../../../../src/server/resource-tree/repo-trees';

it('holds the tree each plugin of the repository declares (`npm run resource-tree:trees`)', async () => {
  expect(released).toEqual(await repoReleaseTrees());
}, 60_000);
