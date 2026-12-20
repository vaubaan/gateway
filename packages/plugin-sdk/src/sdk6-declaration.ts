/**
 * The SDK 6 members of a plugin, checked together (ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §15, "when a plugin
 * loads"): the tree, the actions on it, the actions each tool may carry, and the split of
 * every sample call. Run by `definePlugin` and by a host loading a build: what a build is
 * refused for, a host refuses too. The demo data and use cases are not read here (D7).
 */

import { actionIssues } from './actions.ts';
import { isRecord } from './guards.ts';
import { partIssues } from './parts.ts';
import { resourceTypeIssues } from './resource-types.ts';
import { samplePartsAccount } from './samples.ts';
import type { ServicePlugin } from './plugin.ts';

const SDK6_MEMBERS = ['resourceTypes', 'actions', 'toolActions', 'parts'] as const;

/** Whether a plugin declares the SDK 6 contract (any of its members). Pure. */
export function declaresSdk6(
  plugin: Partial<Record<(typeof SDK6_MEMBERS)[number], unknown>>,
): boolean {
  return SDK6_MEMBERS.some((member) => plugin[member] !== undefined);
}

/**
 * The tools whose success creates a resource of the account: `creatingTools` for an SDK 6
 * plugin, `resourceCreatingTools` for a 5.x one. Pure.
 */
export function creatingToolsOf(plugin: ServicePlugin): readonly string[] {
  const declared: unknown = declaresSdk6(plugin)
    ? plugin.creatingTools
    : plugin.resourceCreatingTools;
  return Array.isArray(declared) ? (declared as readonly string[]) : [];
}

/**
 * The findings of `creatingTools`: an SDK 6 plugin names its creating tools there, never in
 * `resourceCreatingTools`; each an MCP tool of the plugin, once; `createdResources` with it.
 */
function creatingToolIssues(plugin: ServicePlugin, tools: ReadonlySet<string>): string[] {
  if (plugin.resourceCreatingTools !== undefined) {
    return ['SDK 6: name the creating tools in creatingTools, not resourceCreatingTools'];
  }
  const declared: unknown = plugin.creatingTools;
  if (declared === undefined) return [];
  if (!Array.isArray(declared) || declared.length === 0) {
    return ['creatingTools: expected a non-empty list of tool names when present'];
  }
  const issues: string[] = [];
  if (typeof plugin.createdResources !== 'function') {
    issues.push(
      'createdResources: required when creatingTools is declared (read the created resource from the answer)',
    );
  }
  const seen = new Set<unknown>();
  for (const tool of declared as readonly unknown[]) {
    if (typeof tool !== 'string' || !tools.has(tool)) {
      issues.push(`creatingTools: '${String(tool)}' is not a tool of this plugin`);
    } else if (seen.has(tool)) {
      issues.push(`creatingTools: '${tool}' is listed twice`);
    }
    seen.add(tool);
  }
  return issues;
}

/**
 * Every finding of a plugin's SDK 6 members, each with its location; empty for a plugin
 * that declares none of them. All four together, the tree and actions sound, every tool with
 * its actions and every declared action reached by a tool unless deprecated, every sample
 * call split into declared parts. Pure.
 */
export function sdk6Issues(plugin: ServicePlugin, tools: ReadonlySet<string>): string[] {
  if (!declaresSdk6(plugin)) return [];
  const missing = SDK6_MEMBERS.filter((member) => plugin[member] === undefined);
  if (missing.length > 0) return [`SDK 6: also declare ${missing.join(', ')}`];
  const creating = creatingToolIssues(plugin, tools);
  if (creating.length > 0) return creating;
  const labels = accountLabelIssues(plugin);
  if (labels.length > 0) return labels;
  const { resourceTypes, actions, toolActions } = plugin as Required<
    Pick<ServicePlugin, 'resourceTypes' | 'actions' | 'toolActions'>
  >;
  const tree = resourceTypeIssues(resourceTypes);
  if (tree.length > 0) return tree;
  const declared = actionIssues(actions, plugin.id, resourceTypes);
  if (declared.length > 0) return declared;
  const issues: string[] = [];
  if (!isRecord(toolActions)) return ['toolActions: { <tool>: [<action id>, …] }'];
  const ids = new Set(actions.map((action) => action.id));
  const reached = new Set<string>();
  for (const [tool, list] of Object.entries(toolActions)) {
    if (!tools.has(tool)) issues.push(`toolActions.${tool}: no such tool`);
    if (!Array.isArray(list) || list.length === 0) {
      issues.push(`toolActions.${tool}: at least one action`);
      continue;
    }
    for (const id of list as readonly unknown[]) {
      if (typeof id !== 'string' || !ids.has(id)) {
        issues.push(`toolActions.${tool}: '${String(id)}' is no declared action`);
      } else reached.add(id);
    }
  }
  for (const tool of tools) {
    if (!Object.hasOwn(toolActions, tool)) issues.push(`toolActions: no entry for ${tool}`);
  }
  for (const action of actions) {
    if (
      action.deprecated !== true &&
      !reached.has(action.id) &&
      !plugin.hostActions?.includes(action.id)
    ) {
      issues.push(`actions: '${action.id}' is in no tool's toolActions`);
    }
  }
  for (const id of plugin.hostActions ?? []) {
    if (!ids.has(id)) issues.push(`hostActions: '${id}' is no declared action`);
  }
  if (issues.length > 0) return issues;
  const parts = plugin.parts!.bind(plugin);
  for (const [tool, samples] of Object.entries(plugin.examples ?? {})) {
    samples.forEach((sample, i) => {
      if (sample.expectDenied === true) return;
      let outcome;
      try {
        outcome = parts(tool, sample.args, sample.resources ?? [], samplePartsAccount(sample));
      } catch (error) {
        issues.push(
          `examples.${tool}[${i}]: parts threw ${error instanceof Error ? error.name : 'an error'}`,
        );
        return;
      }
      if ('declined' in outcome) {
        issues.push(`examples.${tool}[${i}]: declined: ${outcome.declined}`);
        return;
      }
      issues.push(
        ...partIssues(outcome, tool, {
          resourceTypes,
          actions,
          toolActions,
          creatingTools: creatingToolsOf(plugin),
        }).map((issue) => `examples.${tool}[${i}]: ${issue}`),
      );
    });
  }
  return issues;
}

/**
 * SDK 6 has one kind of label, the user's (risk model §2): a word the service gives is a field
 * of a resource type, a correspondent is a resource of its own type sorted by rules. So
 * neither service labels nor qualifying label levels, which the 5.x host stores apart
 * (`account_labels`).
 */
function accountLabelIssues(plugin: ServicePlugin): string[] {
  const issues: string[] = [];
  if ((plugin.paths.serviceLabels ?? []).length > 0) {
    issues.push('paths.serviceLabels: SDK 6 has no service labels; declare a field of the type');
  }
  for (const level of plugin.paths.userLabels.filter((user) => user.qualifies === true)) {
    issues.push(
      `paths.userLabels: '${level.level}' qualifies; SDK 6 sorts it as a resource type of its own`,
    );
  }
  return issues;
}
