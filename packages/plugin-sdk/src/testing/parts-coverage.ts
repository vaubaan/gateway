/**
 * The test kit's check of a plugin's split (SDK 6): every tool has a sample call, every
 * sample splits into declared parts (`sdk6Issues`, the same check a host runs), and every
 * action a tool may carry is reached by a sample of that tool (risk model §15: "every tool
 * has a sample call split into declared parts").
 */

import type { ServicePlugin } from '../plugin.ts';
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
  for (const tool of tools) {
    const samples = examples[tool] ?? [];
    if (samples.length === 0) {
      issues.push(`examples: no sample call of ${tool}`);
      continue;
    }
    const reached = new Set<string>();
    for (const sample of samples) {
      if (sample.expectDenied === true) continue;
      const outcome = plugin.parts(
        tool,
        sample.args,
        sample.resources ?? [],
        samplePartsAccount(sample),
      );
      if ('parts' in outcome) for (const part of outcome.parts) reached.add(part.action);
    }
    for (const action of plugin.toolActions[tool] ?? []) {
      if (!reached.has(action)) issues.push(`examples: no sample of ${tool} reaches ${action}`);
    }
  }
  return issues;
}

/** The kit's assertion: throws, listing every finding. */
export function assertPartsCoverage(plugin: ServicePlugin): void {
  const issues = partsCoverageIssues(plugin);
  if (issues.length > 0) {
    throw new Error(`${plugin.id}: the split is not covered:\n  - ${issues.join('\n  - ')}`);
  }
}
