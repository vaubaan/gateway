/**
 * Structural assertions every plugin test suite runs.
 *
 * Spec : docs/spec/vaubaan-gateway.md §10. Framework-agnostic : each assertion throws a plain
 * `PluginAssertionError` listing every finding, so it works under vitest, node:test or a CI
 * script. The split of every tool is the kit's `assertPartsCoverage` (`parts-coverage.ts`).
 */

import { isExplicitRiskId, type McpToolResult, type RiskId } from '@vaubaan/shared';

import { pluginIssues } from '../define-plugin.ts';
import type { ServicePlugin } from '../plugin.ts';

export class PluginAssertionError extends Error {
  constructor(
    readonly subject: string,
    readonly findings: readonly string[],
  ) {
    super(`${subject}:\n  - ${findings.join('\n  - ')}`);
    this.name = 'PluginAssertionError';
  }
}

function fail(subject: string, findings: readonly string[]): void {
  if (findings.length > 0) throw new PluginAssertionError(subject, findings);
}

/** `definePlugin`'s checks, as an assertion (useful on a plugin built without it). */
export function assertPluginWellFormed(plugin: ServicePlugin): void {
  fail(`plugin '${String(plugin.id)}' is not well-formed`, pluginIssues(plugin));
}

/**
 * No id of a list of rights (a persisted restriction, a mission's rights) may be a wildcard
 * or a sentinel.
 */
export function assertNoWildcard(ids: readonly RiskId[]): void {
  fail(
    'wildcard or sentinel in RiskId list',
    ids.filter((id) => !isExplicitRiskId(id)).map((id) => `'${id}' is not an explicit RiskId`),
  );
}

// The sample types are the contract's (`ServicePlugin.examples`); re-exported so the kit's
// existing imports keep working.
export type { SampleCall, ToolSamples } from '../samples.ts';

/**
 * The entries of `args` that `tool` declares in its input schema. For test
 * tables that feed one argument object to a whole family of tools : an
 * argument a tool does not declare is declined by its `parts`
 * (`undeclaredArgumentDenial`), which would hide the rule the table is about.
 */
export function declaredOnly(
  plugin: Pick<ServicePlugin, 'tools'>,
  tool: string,
  args: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const declaration = plugin.tools.find((t) => t.name === tool);
  if (!declaration) throw new Error(`declaredOnly: '${tool}' is not a tool of this plugin`);
  const names = new Set(Object.keys(declaration.inputSchema.properties ?? {}));
  return Object.fromEntries(Object.entries(args).filter(([key]) => names.has(key)));
}

/**
 * The reason of a call the executor declined : awaits `execute`, requires an
 * `isError` result (a throw would be a service failure, and fails the test as
 * one) and returns its text.
 */
export async function refusalText(run: Promise<McpToolResult>): Promise<string> {
  const result = await run;
  if (result.isError !== true) {
    throw new PluginAssertionError('expected the executor to decline the call', [
      `got a result without isError: ${JSON.stringify(result.content).slice(0, 200)}`,
    ]);
  }
  const [first] = result.content;
  return first?.type === 'text' ? first.text : '';
}
