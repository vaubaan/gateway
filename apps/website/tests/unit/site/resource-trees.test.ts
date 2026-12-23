/**
 * The resource tree each plugin's handbook opens on (`src/content/resource-trees.ts`):
 * rendered from the plugin's SDK 6 declaration (resource types and actions), never written
 * by hand.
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

type Type = NonNullable<ServicePlugin['resourceTypes']>[number];
type Action = NonNullable<ServicePlugin['actions']>[number];

const word = (one: string): Type['word'] => ({ one, other: `${one}s` });

/** An action of the true SDK 6 shape on `type`. */
function action(id: string, type: string, extra: Partial<Action> = {}): Action {
  return {
    id: `x.${id}`,
    type,
    label: `Label of ${id}`,
    reason: 'A reason.',
    facts: {
      reversibility: 'reversible',
      blast: 'single',
      data: 'data',
      cost: 'free',
      visibility: 'internal',
    },
    defaultLimit: { limit: 10, periodSeconds: 86_400 },
    ...extra,
  };
}

/** A zone service: an account, its zones and lists, a zone's records. */
const TYPES: Type[] = [
  { id: 'account', word: word('account') },
  { id: 'zone', word: word('zone'), parent: 'account', example: '*.dev' },
  { id: 'record', word: word('record'), parent: 'zone', nameWord: 'host' },
  { id: 'list', word: word('list'), parent: 'account' },
];

describe('the resource trees of the handbooks', () => {
  it(`every plugin's handbook opens on the tree of its declaration (else: ${RESOURCE_TREES_COMMAND})`, async () => {
    for (const dir of discoverPluginDirs(REPO_ROOT)) {
      const loaded = await importPlugin(REPO_ROOT, dir);
      const handbook = readFileSync(join(REPO_ROOT, handbookOf(loaded.id)), 'utf8');
      expect(handbook, handbookOf(loaded.id)).toContain(resourceTreeBlock(loaded));
    }
  }, 60_000);

  it('hangs each type from the one it names as parent, root first, in declaration order', () => {
    const tree = resourceTree({ resourceTypes: TYPES, actions: [action('see', 'account')] });
    expect(tree.split('\n').filter((line) => !line.includes('▸'))).toEqual([
      'account  · root, the account itself',
      '├─ zone  · sorted by rules on name (`*.dev`) or by hand',
      '│  └─ record  · sorted by rules or by hand',
      '└─ list  · sorted by rules or by hand',
    ]);
  });

  it("lists the label of each action under its type, root's at root, in declaration order", () => {
    const tree = resourceTree({
      resourceTypes: TYPES,
      actions: [
        action('list-zones', 'account'),
        action('edit-record', 'zone'),
        action('purge', 'zone'),
        action('read-record', 'record'),
      ],
    });
    expect(tree).toBe(
      [
        'account  · root, the account itself',
        '│  ▸ Label of list-zones',
        '├─ zone  · sorted by rules on name (`*.dev`) or by hand',
        '│  │  ▸ Label of edit-record',
        '│  │  ▸ Label of purge',
        '│  └─ record  · sorted by rules or by hand',
        '│        ▸ Label of read-record',
        '└─ list  · sorted by rules or by hand',
      ].join('\n'),
    );
  });

  it('leaves out a deprecated action', () => {
    const tree = resourceTree({
      resourceTypes: TYPES,
      actions: [action('see', 'account'), action('old', 'account', { deprecated: true })],
    });
    expect(tree).toContain('▸ Label of see');
    expect(tree).not.toContain('Label of old');
  });

  it('says so when nothing sits at root', () => {
    const tree = resourceTree({ resourceTypes: TYPES, actions: [action('purge', 'zone')] });
    expect(tree.split('\n')[1]).toBe('│  (no action: nothing reaches the account)');
  });

  it("says what a type's rules test: its name word with its example, then its rule fields", () => {
    const tree = resourceTree({
      resourceTypes: [
        { id: 'account', word: word('account') },
        {
          id: 'record',
          word: word('record'),
          parent: 'account',
          nameWord: 'host',
          example: 'www-*',
          fields: [
            { name: 'env', word: 'environment', values: ['prod', 'dev'] },
            { name: 'kind', word: 'kind' },
          ],
        },
      ],
      actions: [action('see', 'account')],
    });
    expect(tree.split('\n')[2]).toBe(
      '└─ record  · sorted by rules on host (`www-*`) or by hand; rule field: environment, kind',
    );
  });

  it('refuses a declaration with no root type', () => {
    expect(() =>
      resourceTree({
        resourceTypes: [{ id: 'zone', word: word('zone'), parent: 'x' }],
        actions: [],
      }),
    ).toThrow('the plugin declares no root type');
  });

  it('names the two files it is generated from and the command that writes it', () => {
    const block = resourceTreeBlock({ resourceTypes: TYPES, actions: [] });
    expect(block).toContain(
      `Generated from \`src/resource-types.ts\` and \`src/actions.yaml\` by \`${RESOURCE_TREES_COMMAND}\`; do not edit.`,
    );
    expect(block.startsWith(`${RESOURCE_TREE_BEGIN}\n`)).toBe(true);
    expect(block.endsWith(`\n${RESOURCE_TREE_END}`)).toBe(true);
    expect(block).not.toMatch(/paths\.ts|risk-catalog|Uncategorized/);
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
