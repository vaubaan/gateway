/**
 * Writes the resource tree at the top of every plugin's handbook
 * (`src/content/resource-trees.ts`). Run it when a test says a tree changed:
 *
 *   npx tsx apps/website/scripts/resource-trees.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { discoverPluginDirs, importPlugin } from '../src/content/plugins';
import { REPO_ROOT } from '../src/content/repo';
import { handbookOf, resourceTreeBlock, withResourceTree } from '../src/content/resource-trees';

async function main(): Promise<void> {
  for (const dir of discoverPluginDirs(REPO_ROOT)) {
    const plugin = await importPlugin(REPO_ROOT, dir);
    const file = join(REPO_ROOT, handbookOf(plugin.id));
    const before = readFileSync(file, 'utf8');
    const after = withResourceTree(before, resourceTreeBlock(plugin));
    if (after !== before) {
      writeFileSync(file, after);
      process.stdout.write(`wrote ${handbookOf(plugin.id)}\n`);
    }
  }
}

void main();
