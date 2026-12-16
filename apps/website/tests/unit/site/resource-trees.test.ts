/**
 * The resource tree each plugin's handbook opens on (`src/content/resource-trees.ts`):
 * rendered from the plugin's declaration, never written by hand.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ServicePlugin } from '@vaubaan/plugin-sdk';

import { discoverPluginDirs, importPlugin } from '../../../src/content/plugins';
import { REPO_ROOT } from '../../../src/content/repo';
import {
  handbookOf,
  RESOURCE_TREE_BEGIN,
  RESOURCE_TREE_END,
  RESOURCE_TREES_COMMAND,
  resourceTree,
  resourceTreeBlock,
  withResourceTree,
} from '../../../src/content/resource-trees';

function plugin(
  paths: Partial<ServicePlugin['paths']>,
  macroActions: { id: string; label: string; level: string }[],
  fallbackLevels: string[],
): Pick<ServicePlugin, 'paths' | 'catalog'> {
  return {
    paths: {
      root: { word: { one: 'account', other: 'accounts' } },
      levels: [],
      grant: [],
      userLabels: [],
      ruleCanName: [],
      ...paths,
    },
    catalog: {
      risks: [{ id: 'x.uncategorized-write', fallback: true, levels: fallbackLevels }],
      macro_actions: macroActions.map((a) => ({ ...a, description: '', entries: [] })),
    } as unknown as ServicePlugin['catalog'],
  };
}

describe('the resource trees of the handbooks', () => {
  it(`every plugin's handbook opens on the tree of its declaration (else: ${RESOURCE_TREES_COMMAND})`, async () => {
    for (const dir of discoverPluginDirs(REPO_ROOT)) {
      const loaded = await importPlugin(REPO_ROOT, dir);
      const handbook = readFileSync(join(REPO_ROOT, handbookOf(loaded.id)), 'utf8');
      expect(handbook, handbookOf(loaded.id)).toContain(resourceTreeBlock(loaded));
    }
  }, 60_000);

  it('hangs the ticked levels from root, the levels below from the one above, and folds the levels above into root', () => {
    const tree = resourceTree(
      plugin(
        {
          levels: [
            { entity: 'org', word: { one: 'organization', other: 'organizations' } },
            { entity: 'zone', word: { one: 'zone', other: 'zones' } },
            { entity: 'record', word: { one: 'record', other: 'records' } },
            { entity: 'list', word: { one: 'list', other: 'lists' } },
          ],
          grant: ['zone', 'list'],
          userLabels: [{ level: 'zone', pattern: { on: 'name', example: '*.dev' }, byHand: true }],
        },
        [
          { id: 'see', label: 'See the account', level: 'root' },
          { id: 'edit', label: 'Edit records', level: 'zone' },
        ],
        ['zone'],
      ),
    );
    expect(tree).toBe(
      [
        'account  · root, the account itself · also named on paths: organization',
        '│  ▸ See the account',
        '├─ zone  · ticked by a mission · your labels by name (`*.dev`) or by hand',
        '│  │  ▸ Edit records',
        '│  │  ▸ Anything else',
        '│  └─ record',
        '└─ list  · ticked by a mission',
      ].join('\n'),
    );
  });

  it('says so when nothing sits at root', () => {
    const tree = resourceTree(
      plugin(
        {
          levels: [{ entity: 'drive', word: { one: 'drive', other: 'drives' } }],
          grant: ['drive'],
        },
        [{ id: 'read', label: 'Read', level: 'drive' }],
        ['drive'],
      ),
    );
    expect(tree.split('\n')[1]).toBe('│  (no macro-action: every call names an item below)');
  });

  it('replaces the block between its markers, or inserts it before the first section', () => {
    const block = `${RESOURCE_TREE_BEGIN}\nnew\n${RESOURCE_TREE_END}`;
    expect(withResourceTree('# T\n\nIntro.\n\n## Start\n', block)).toBe(
      `# T\n\nIntro.\n\n${block}\n\n## Start\n`,
    );
    expect(
      withResourceTree(
        `# T\n\n${RESOURCE_TREE_BEGIN}\nold\n${RESOURCE_TREE_END}\n\n## Start\n`,
        block,
      ),
    ).toBe(`# T\n\n${block}\n\n## Start\n`);
  });
});
