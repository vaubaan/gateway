/**
 * The resource tree of each plugin, as its handbook opens on it
 * (`docs/handbook/services/<id>.md`, intent "Read what a plugin reaches as a tree"): the
 * root in the service's word, the levels of `paths.ts` top-down, the levels a mission
 * ticks marked, and the macro-actions of the risk catalog at root and at each ticked
 * level (ADR a-plugin-declares-its-resource-tree-from-root). Rendered from the plugin's
 * declaration only, never written by hand: `scripts/resource-trees.ts` writes the block
 * between its markers, and a test fails when a handbook's block no longer matches.
 *
 * The levels above the first ticked one are folded into root: they name the account
 * itself or a container a mission never ticks, and no macro-action sits on them.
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

/** What a person does with the labels of a level, in words; empty when nothing. */
function labelsLine(paths: PathsDeclaration, entity: string): string {
  const parts: string[] = [];
  const service = (paths.serviceLabels ?? []).filter((label) => label.level === entity);
  if (service.length > 0) {
    const from = service[0]?.readFrom === 'path' ? 'read on each call' : 'given by the service';
    parts.push(`service labels ${service.map((l) => l.word ?? l.name).join(', ')} (${from})`);
  }
  for (const user of paths.userLabels.filter((label) => label.level === entity)) {
    const ways = [
      ...(user.pattern ? [`by ${user.pattern.on} (\`${user.pattern.example}\`)`] : []),
      ...(user.byHand ? ['by hand'] : []),
    ];
    const qualifies = user.qualifies === true ? ', qualifying permissions' : '';
    parts.push(`your labels ${ways.join(' or ')}${qualifies}`);
  }
  return parts.join('; ');
}

/** The macro-actions of a level, catalog order, "Anything else" last where the fallback sits. */
function actionsAt(catalog: RiskCatalog, level: string): string[] {
  const own = (catalog.macro_actions ?? []).filter((a) => a.level === level).map((a) => a.label);
  const fallback = catalog.risks.find((risk) => risk.fallback === true);
  return fallback?.levels?.includes(level) === true ? [...own, 'Anything else'] : own;
}

/**
 * The levels under root: each ticked level hangs from root, every other level below the
 * first ticked one hangs from the level just above it in `levels`.
 */
function treeOf(paths: PathsDeclaration): { above: PathLevel[]; nodes: TreeNode[] } {
  const firstGrant = paths.levels.findIndex((level) => paths.grant.includes(level.entity));
  const above = paths.levels.slice(0, Math.max(firstGrant, 0));
  const nodes: TreeNode[] = [];
  let last: TreeNode | null = null;
  for (const level of paths.levels.slice(Math.max(firstGrant, 0))) {
    const node: TreeNode = { level, granted: paths.grant.includes(level.entity), children: [] };
    if (node.granted || last === null) nodes.push(node);
    else last.children.push(node);
    last = node;
  }
  return { above, nodes };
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
  const marks = [
    ...(node.granted ? ['ticked by a mission'] : []),
    ...(labelsLine(paths, node.level.entity) ? [labelsLine(paths, node.level.entity)] : []),
  ];
  const out = [
    `${head}${node.level.word.one}${marks.length > 0 ? `  · ${marks.join(' · ')}` : ''}`,
  ];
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
  const { above, nodes } = treeOf(paths);
  const root = [`${paths.root.word.one}  · root, the account itself`];
  if (above.length > 0) {
    root[0] += ` · also named on paths: ${above.map((level) => level.word.one).join(', ')}`;
  }
  const rootActions = actionsAt(catalog, ROOT_LEVEL);
  const out = [...root];
  for (const action of rootActions) out.push(`│  ▸ ${action}`);
  if (rootActions.length === 0) out.push('│  (no macro-action: every call names an item below)');
  nodes.forEach((node, i) => {
    out.push(...lines(paths, catalog, node, '', i === nodes.length - 1));
  });
  return out.join('\n');
}

/** The handbook's block: the markers, a heading and the tree. Pure. */
export function resourceTreeBlock(plugin: Pick<ServicePlugin, 'paths' | 'catalog'>): string {
  const note = plugin.paths.singleResource
    ? '\n\nThe account holds one resource of its ticked level: a call naming none is a call on it.'
    : '';
  return [
    RESOURCE_TREE_BEGIN,
    '',
    '## Resource tree',
    '',
    `Generated from \`src/paths.ts\` and \`src/risk-catalog.yaml\` by \`${RESOURCE_TREES_COMMAND}\`; ` +
      'do not edit. ▸ marks the macro-actions a label of that level offers (risk model §4.7).' +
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
