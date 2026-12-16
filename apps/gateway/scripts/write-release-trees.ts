/**
 * Writes `src/server/resource-tree/release-trees.json`: the resource tree each plugin of
 * `plugins/*` declares (grant levels, each permission's levels, `carries_rights_of`), for the
 * dry run of the resource tree's start steps (`resource-tree.mjs`). Run
 * `npm run resource-tree:trees` in `apps/gateway` after changing a plugin's tree;
 * `release-trees.test.ts` fails until the file matches.
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { format, resolveConfig } from 'prettier';

import { repoReleaseTrees } from '../src/server/resource-tree/repo-trees';

const target = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../src/server/resource-tree/release-trees.json',
);
const options = (await resolveConfig(target)) ?? {};
writeFileSync(
  target,
  await format(JSON.stringify(await repoReleaseTrees()), { ...options, filepath: target }),
);
process.stdout.write(`wrote ${target}\n`);
