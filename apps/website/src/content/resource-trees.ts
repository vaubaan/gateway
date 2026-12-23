/**
 * The resource tree of each plugin, as its handbook opens on it
 * (`docs/handbook/services/<id>.md`, intent "Read what a plugin reaches as a tree"), in the
 * model's twelve words (ADR the-ideal-model-is-the-reference-target): the root resource type
 * in the service's word, the resource types below it, what rules sort their resources on,
 * and the actions on each type. Rendered from the plugin's SDK 6 declaration only (its
 * `resourceTypes` and `actions`), never written by hand: `scripts/resource-trees.ts` writes
 * the block between its markers, and a test fails when a handbook's block no longer matches.
 */
import { rootTypeOf, type ResourceType, type ServicePlugin } from '@vaubaan/plugin-sdk';

export const RESOURCE_TREE_BEGIN = '<!-- resource-tree:begin -->';
export const RESOURCE_TREE_END = '<!-- resource-tree:end -->';
export const RESOURCE_TREES_COMMAND = 'npx tsx apps/website/scripts/resource-trees.ts';

/** What a tree is drawn from: the plugin's resource types and its actions. */
export type TreeSource = Pick<ServicePlugin, 'resourceTypes' | 'actions'>;

/** The handbook of a plugin, from the repository root. */
export function handbookOf(pluginId: string): string {
  return `docs/handbook/services/${pluginId}.md`;
}

/** What the rules of a type below root test, in words. */
function rulesLine(type: ResourceType): string {
  const name = type.nameWord ?? 'name';
  const parts = [
    type.example !== undefined
      ? `sorted by rules on ${name} (\`${type.example}\`) or by hand`
      : 'sorted by rules or by hand',
  ];
  const fields = type.fields ?? [];
  if (fields.length > 0) parts.push(`rule field: ${fields.map((f) => f.word).join(', ')}`);
  return parts.join('; ');
}

/** The labels of the actions on a type, in declaration order; a deprecated action is left out. */
function actionsOn(plugin: TreeSource, type: string): string[] {
  return (plugin.actions ?? [])
    .filter((action) => action.type === type && action.deprecated !== true)
    .map((action) => action.label);
}

function lines(plugin: TreeSource, type: ResourceType, prefix: string, isLast: boolean): string[] {
  const types = plugin.resourceTypes ?? [];
  const head = `${prefix}${isLast ? '└─ ' : '├─ '}`;
  const inner = `${prefix}${isLast ? '   ' : '│  '}`;
  const out = [`${head}${type.word.one}  · ${rulesLine(type)}`];
  const children = types.filter((child) => child.parent === type.id);
  for (const action of actionsOn(plugin, type.id)) {
    out.push(`${inner}${children.length > 0 ? '│' : ' '}  ▸ ${action}`);
  }
  children.forEach((child, i) => {
    out.push(...lines(plugin, child, inner, i === children.length - 1));
  });
  return out;
}

/**
 * The tree of one plugin as plain text lines: root first with its actions, then each type
 * under the type it hangs from, in declaration order, each with its actions. Pure.
 */
export function resourceTree(plugin: TreeSource): string {
  const types = plugin.resourceTypes ?? [];
  const root = rootTypeOf(types);
  if (root === undefined) throw new Error('resource tree: the plugin declares no root type');
  const rootWord = root.word.one;
  const out = [`${rootWord}  · root, the account itself`];
  const rootActions = actionsOn(plugin, root.id);
  for (const action of rootActions) out.push(`│  ▸ ${action}`);
  if (rootActions.length === 0) out.push(`│  (no action: nothing reaches the ${rootWord})`);
  const children = types.filter((type) => type.parent === root.id);
  children.forEach((type, i) => {
    out.push(...lines(plugin, type, '', i === children.length - 1));
  });
  return out.join('\n');
}

/** The handbook's block: the markers, a heading and the tree. Pure. */
export function resourceTreeBlock(plugin: TreeSource): string {
  return [
    RESOURCE_TREE_BEGIN,
    '',
    '## Resource tree',
    '',
    `Generated from \`src/resource-types.ts\` and \`src/actions.yaml\` by \`${RESOURCE_TREES_COMMAND}\`; ` +
      'do not edit. Each line is a resource type; ▸ marks the actions on its resources, which ' +
      'the rights of its labels name (risk model §2, §4).',
    '',
    '```text',
    resourceTree(plugin),
    '```',
    '',
    RESOURCE_TREE_END,
  ].join('\n');
}

/**
 * The handbook with its block in place: replaced between the markers, or, the first time,
 * inserted before the first `## ` heading. Pure.
 */
export function withResourceTree(handbook: string, block: string): string {
  const begin = handbook.indexOf(RESOURCE_TREE_BEGIN);
  const end = handbook.indexOf(RESOURCE_TREE_END);
  if (begin !== -1 && end > begin) {
    return handbook.slice(0, begin) + block + handbook.slice(end + RESOURCE_TREE_END.length);
  }
  const firstSection = handbook.search(/^## /m);
  if (firstSection === -1) return `${handbook.trimEnd()}\n\n${block}\n`;
  return `${handbook.slice(0, firstSection)}${block}\n\n${handbook.slice(firstSection)}`;
}
