/**
 * The resource tree of each plugin, as its handbook opens on it
 * (`docs/handbook/services/<id>.md`, intent "Read what a plugin reaches as a tree"), in the
 * model's twelve words (ADR the-ideal-model-is-the-reference-target): the root resource type
 * in the service's word, the resource types below it, what rules sort their resources on,
 * and the actions on each type. Rendered from the plugin's declaration only, never written
 * by hand: `scripts/resource-trees.ts` writes the block between its markers, and a test
 * fails when a handbook's block no longer matches.
 *
 * A declaration of SDK 5 still names levels and groups its actions in macro-actions: a
 * type is a level, and the actions of a type are the risk entries of the macro-actions at
 * its level, in catalog order (risk → action, macro-action → action: spec vaubaan-gateway
 * §0). The levels above the first one a mission picks labels of are folded into root:
 * they name the account itself on the paths. Lot 8 moves every plugin to the declaration of
 * SDK 6, which names its resource types and their actions itself.
 */
import { ROOT_LEVEL, type RiskCatalog } from '@vaubaan/shared';
import type { PathLevel, PathsDeclaration, ServicePlugin } from '@vaubaan/plugin-sdk';

export const RESOURCE_TREE_BEGIN = '<!-- resource-tree:begin -->';
export const RESOURCE_TREE_END = '<!-- resource-tree:end -->';
export const RESOURCE_TREES_COMMAND = 'npx tsx apps/website/scripts/resource-trees.ts';

/** The handbook of a plugin, from the repository root. */
export function handbookOf(pluginId: string): string {
  return `docs/handbook/services/${pluginId}.md`;
}

interface TreeNode {
  readonly level: PathLevel;
  readonly granted: boolean;
  readonly children: TreeNode[];
}

/** What the rules of a type test, in words; empty when nothing is declared. */
function rulesLine(paths: PathsDeclaration, entity: string): string {
  const parts: string[] = [];
  for (const user of paths.userLabels.filter((label) => label.level === entity)) {
    const ways = [
      ...(user.pattern ? [`rules on ${user.pattern.on} (\`${user.pattern.example}\`)`] : []),
      ...(user.byHand ? ['by hand'] : []),
    ];
    if (ways.length > 0)
      parts.push(user.pattern ? `sorted by ${ways.join(' or ')}` : 'sorted by hand');
  }
  const marks = (paths.serviceLabels ?? []).filter((label) => label.level === entity);
  if (marks.length > 0) {
    const from = marks[0]?.readFrom === 'path' ? 'read on each call' : 'given by the service';
    parts.push(`rule field: ${marks.map((l) => l.word ?? l.name).join(', ')} (${from})`);
  }
  return parts.join('; ');
}

/**
 * The actions on a type: the risk entries of the macro-actions at its level, catalog
 * order, then the catch-all entry where it sits (it leaves with SDK 6, risk model §4.3).
 */
function actionsAt(catalog: RiskCatalog, level: string): string[] {
  const label = (id: string) => catalog.risks.find((risk) => risk.id === id)?.label ?? id;
  const own = (catalog.macro_actions ?? [])
    .filter((group) => group.level === level)
    .flatMap((group) => group.entries.map((entry) => label(entry.risk_id)));
  const fallback = catalog.risks.find((risk) => risk.fallback === true);
  return fallback?.levels?.includes(level) === true ? [...own, fallback.label] : own;
}

/**
 * The types under root: each level a mission picks labels of hangs from root, every other
 * level below the first of them hangs from the level just above it in `levels`.
 */
function treeOf(paths: PathsDeclaration): TreeNode[] {
  const firstGrant = paths.levels.findIndex((level) => paths.grant.includes(level.entity));
  const nodes: TreeNode[] = [];
  let last: TreeNode | null = null;
  for (const level of paths.levels.slice(Math.max(firstGrant, 0))) {
    const node: TreeNode = { level, granted: paths.grant.includes(level.entity), children: [] };
    if (node.granted || last === null) nodes.push(node);
    else last.children.push(node);
    last = node;
  }
  return nodes;
}

function lines(
  paths: PathsDeclaration,
  catalog: RiskCatalog,
  node: TreeNode,
  prefix: string,
  isLast: boolean,
): string[] {
  const head = `${prefix}${isLast ? '└─ ' : '├─ '}`;
  const inner = `${prefix}${isLast ? '   ' : '│  '}`;
  const rules = rulesLine(paths, node.level.entity);
  const out = [`${head}${node.level.word.one}${rules ? `  · ${rules}` : ''}`];
  const actions = node.granted ? actionsAt(catalog, node.level.entity) : [];
  const children = node.children;
  for (const action of actions) {
    out.push(`${inner}${children.length > 0 ? '│' : ' '}  ▸ ${action}`);
  }
  children.forEach((child, i) => {
    out.push(...lines(paths, catalog, child, inner, i === children.length - 1));
  });
  return out;
}

/** The tree of one plugin as plain text lines. Pure. */
export function resourceTree(plugin: Pick<ServicePlugin, 'paths' | 'catalog'>): string {
  const { paths, catalog } = plugin;
  const rootWord = paths.root.word.one;
  const out = [`${rootWord}  · root, the account itself`];
  const rootActions = actionsAt(catalog, ROOT_LEVEL);
  for (const action of rootActions) out.push(`│  ▸ ${action}`);
  if (rootActions.length === 0) out.push(`│  (no action: nothing reaches the ${rootWord})`);
  const nodes = treeOf(paths);
  nodes.forEach((node, i) => {
    out.push(...lines(paths, catalog, node, '', i === nodes.length - 1));
  });
  return out.join('\n');
}

/** The handbook's block: the markers, a heading and the tree. Pure. */
export function resourceTreeBlock(plugin: Pick<ServicePlugin, 'paths' | 'catalog'>): string {
  const only = plugin.paths.levels.find((level) => plugin.paths.grant.includes(level.entity));
  const note =
    plugin.paths.singleResource && only
      ? `\n\nThe account holds one ${only.word.one}: a call naming none is a call on it.`
      : '';
  return [
    RESOURCE_TREE_BEGIN,
    '',
    '## Resource tree',
    '',
    `Generated from \`src/paths.ts\` and \`src/risk-catalog.yaml\` by \`${RESOURCE_TREES_COMMAND}\`; ` +
      'do not edit. Each line is a resource type; ▸ marks the actions on its resources, which ' +
      'the rights of its labels name (risk model §2, §4).' +
      note,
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
