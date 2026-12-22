/**
 * The test kit's check of a plugin's split (SDK 6): every tool has a sample call, every
 * sample splits into declared parts (`sdk6Issues`, the same check a host runs), and every
 * action a tool may carry is reached by a sample of that tool (risk model §15: "every tool
 * has a sample call split into declared parts"). Every `expectDenied` sample is declined by
 * the split, and so is a tool the plugin does not declare under its own prefix: a host routes
 * such a name to the plugin (`serviceForTool`), so its split is what refuses it. Every resource
 * of the plugin a sample lists names one of its resource types: the gateway stores no SDK 6
 * resource without one (spec risk model §4.7), so a sample without one shows a resource no
 * discovery could give. Checked here, in the kit, never when a plugin loads: a host refuses
 * nothing new at load.
 */

import { toolPrefixFor } from '@vaubaan/shared';

import type { ServicePlugin } from '../plugin.ts';
import { ROOT_UNKNOWN } from '../resource-types.ts';
import { declaredToolNames } from '../define-plugin.ts';
import { samplePartsAccount } from '../samples.ts';
import { sdk6Issues } from '../sdk6-declaration.ts';

/** Every finding; empty when the split is covered. Pure. */
export function partsCoverageIssues(plugin: ServicePlugin): string[] {
  const tools = declaredToolNames(plugin);
  const issues = sdk6Issues(plugin, tools);
  if (issues.length > 0) return issues;
  if (!plugin.parts || !plugin.toolActions) return ['SDK 6: the plugin declares no parts'];
  const examples = plugin.examples ?? {};
  issues.push(...untypedResourceIssues(plugin));
  for (const tool of tools) {
    const samples = examples[tool] ?? [];
    if (samples.length === 0) {
      issues.push(`examples: no sample call of ${tool}`);
      continue;
    }
    const reached = new Set<string>();
    for (const [index, sample] of samples.entries()) {
      const outcome = plugin.parts(
        tool,
        sample.args,
        sample.resources ?? [],
        samplePartsAccount(sample),
      );
      if (sample.expectDenied === true) {
        if ('parts' in outcome) {
          issues.push(
            `examples: ${tool} sample ${index + 1} expects a refusal, the split gives parts`,
          );
        }
        continue;
      }
      if ('parts' in outcome) for (const part of outcome.parts) reached.add(part.action);
    }
    for (const action of plugin.toolActions[tool] ?? []) {
      if (!reached.has(action)) issues.push(`examples: no sample of ${tool} reaches ${action}`);
    }
  }
  issues.push(...undeclaredToolIssues(plugin, tools));
  return issues;
}

/** Each resource of the plugin a sample lists that names none of its resource types. */
function untypedResourceIssues(plugin: ServicePlugin): string[] {
  const types = new Set((plugin.resourceTypes ?? []).map((type) => type.id));
  const issues: string[] = [];
  for (const [tool, samples] of Object.entries(plugin.examples ?? {})) {
    samples.forEach((sample, i) => {
      (sample.resources ?? []).forEach((resource, j) => {
        if (resource.service !== plugin.id) return;
        if (typeof resource.type === 'string' && types.has(resource.type)) return;
        issues.push(
          `examples.${tool}[${i}].resources[${j}].type: '${String(resource.type)}' is no resource ` +
            'type: the gateway stores no resource without one',
        );
      });
    });
  }
  return issues;
}

/** A name under the plugin's prefix that none of its tools has. */
export const UNDECLARED_TOOL_SUFFIX = 'not_a_declared_tool';

/**
 * A tool the plugin does not declare, named under its prefix, given the arguments and the
 * resources of each sample that splits: the split must decline it, and not for a missing root
 * (the sample's resources hold it, so a decline for the root proves nothing of the tool).
 */
function undeclaredToolIssues(plugin: ServicePlugin, tools: ReadonlySet<string>): string[] {
  const parts = plugin.parts?.bind(plugin);
  if (!parts) return [];
  const name = `${toolPrefixFor(plugin.id)}${UNDECLARED_TOOL_SUFFIX}`;
  if (tools.has(name)) return [];
  const issues: string[] = [];
  for (const tool of tools) {
    for (const sample of plugin.examples?.[tool] ?? []) {
      if (sample.expectDenied === true) continue;
      if (
        !('parts' in parts(tool, sample.args, sample.resources ?? [], samplePartsAccount(sample)))
      ) {
        continue;
      }
      const outcome = parts(name, sample.args, sample.resources ?? [], samplePartsAccount(sample));
      if ('parts' in outcome) {
        issues.push(`${name}, with the arguments of a sample of ${tool}: the split gives parts`);
      } else if (outcome.declined === ROOT_UNKNOWN) {
        issues.push(
          `${name}, with the resources of a sample of ${tool}: declined for the root, not the tool`,
        );
      }
    }
  }
  return [...new Set(issues)];
}

/** The kit's assertion: throws, listing every finding. */
export function assertPartsCoverage(plugin: ServicePlugin): void {
  const issues = partsCoverageIssues(plugin);
  if (issues.length > 0) {
    throw new Error(`${plugin.id}: the split is not covered:\n  - ${issues.join('\n  - ')}`);
  }
}
