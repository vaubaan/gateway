/**
 * The test kit's replay of a plugin's use cases on its demo data (SDK 6.0).
 *
 * Spec : docs/spec/gateway-risk-model.md §4.6, §15 ("in each plugin's tests (the test kit)").
 * ADR  : docs/decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md (D7: the
 *        requirement lives here and in the catalog's check, never in a gateway's load).
 *
 * Every call of every use case is split by the plugin against the demo data: each must give
 * declared parts (`partIssues`), never a refusal of the plugin nor no part at all. The calls
 * per action of a busy day (a use case's calls times its `runsPerBusyDay`, one per call and
 * action) are set beside each action's default limit, so the plugin's handbook can say where
 * its limits come from. The kit fails when the demo data or the use cases are missing.
 */

import { rowOf } from '@vaubaan/policy-engine';
import type { McpToolDeclaration, Resource } from '@vaubaan/shared';

import type { ActionDeclaration } from '../actions.ts';
import { demoIssues, type PluginDemo } from '../demo.ts';
import { partIssues, type PartsAccount, type PartsOutcome } from '../parts.ts';
import type { ResourceType } from '../resource-types.ts';

/** What the replay needs of a plugin: its declaration and its split. */
export interface SplittingPlugin {
  readonly id: string;
  readonly resourceTypes: readonly ResourceType[];
  readonly actions: readonly ActionDeclaration[];
  readonly toolActions: Readonly<Record<string, readonly string[]>>;
  readonly tools: readonly Pick<McpToolDeclaration, 'name'>[];
  /** The tools whose parts may say what the call creates. */
  readonly creatingTools?: readonly string[];
  parts(
    tool: string,
    args: Readonly<Record<string, unknown>>,
    resources: readonly Resource[],
    account?: PartsAccount,
  ): PartsOutcome;
}

/** One action's line: the calls of a busy day beside its default limit. */
export interface ActionVolume {
  readonly action: string;
  readonly label: string;
  /** Calls with a part of this action, over a busy day of every use case. */
  readonly busyDay: number;
  readonly defaultLimit: number;
  readonly periodSeconds: number;
  /** The action's row, read from its facts (risk model §4.6). */
  readonly row: 1 | 2 | 3 | 4;
  /** The default limit the busy day calls for (`defaultLimitFrom`); `undefined` when no use case reaches it. */
  readonly suggestedLimit: number | undefined;
  /** The use cases that reach it, by id. */
  readonly useCases: readonly string[];
}

export interface UseCaseReplay {
  /** Every finding; empty when the demo data, the use cases and every split hold. */
  readonly issues: readonly string[];
  /** Every declared action, in declaration order, reached or not. */
  readonly volumes: readonly ActionVolume[];
}

/** The demo data as the resources a gateway would hand `parts`. Pure. */
export function demoResources(plugin: Pick<SplittingPlugin, 'id'>, demo: PluginDemo): Resource[] {
  return demo.resources.map((resource) => ({
    service: plugin.id,
    ref: resource.ref,
    displayName: resource.name,
    type: resource.type,
    ...(resource.parent !== undefined ? { parent: resource.parent } : {}),
    ...(resource.fields !== undefined ? { fields: resource.fields } : {}),
    ...(resource.metadata !== undefined ? { metadata: resource.metadata } : {}),
  }));
}

/** Replay every use case on the demo data. Pure: the plugin's split is. */
export function replayUseCases(plugin: SplittingPlugin, demo: PluginDemo): UseCaseReplay {
  const tools = plugin.tools.map((tool) => tool.name);
  const issues = demoIssues(demo, { resourceTypes: plugin.resourceTypes, tools });
  const counts = new Map<string, { busyDay: number; useCases: Set<string> }>();
  if (issues.length === 0) {
    const resources = demoResources(plugin, demo);
    for (const useCase of demo.useCases) {
      useCase.calls.forEach((call, i) => {
        const at = `use case ${useCase.id}, call ${i} (${call.tool})`;
        let outcome: PartsOutcome;
        try {
          outcome = plugin.parts(call.tool, call.args, resources, demo.account);
        } catch (error) {
          issues.push(`${at}: parts threw ${error instanceof Error ? error.name : 'an error'}`);
          return;
        }
        if ('declined' in outcome) {
          issues.push(`${at}: declined by the plugin: ${outcome.declined}`);
          return;
        }
        issues.push(...partIssues(outcome, call.tool, plugin).map((issue) => `${at}: ${issue}`));
        for (const action of new Set(outcome.parts.map((part) => part.action))) {
          const count = counts.get(action) ?? { busyDay: 0, useCases: new Set<string>() };
          count.busyDay += useCase.runsPerBusyDay;
          count.useCases.add(useCase.id);
          counts.set(action, count);
        }
      });
    }
  }
  const volumes = plugin.actions.map((action) => ({
    action: action.id,
    label: action.label,
    busyDay: counts.get(action.id)?.busyDay ?? 0,
    row: rowOf(action.facts),
    suggestedLimit:
      counts.get(action.id) === undefined
        ? undefined
        : defaultLimitFrom(counts.get(action.id)?.busyDay ?? 0, rowOf(action.facts)),
    defaultLimit: action.defaultLimit.limit,
    periodSeconds: action.defaultLimit.periodSeconds,
    useCases: [...(counts.get(action.id)?.useCases ?? [])],
  }));
  return { issues, volumes };
}

/**
 * The kit's assertion: throws, listing every finding, when the demo data or the use cases
 * are missing or a call of them does not split into declared parts. Returns the volumes,
 * for a test that prints them or checks a limit against its busy day.
 */
export function assertUseCases(
  plugin: SplittingPlugin,
  demo: PluginDemo | undefined,
): readonly ActionVolume[] {
  if (demo === undefined) {
    throw new Error(`${plugin.id}: no demo data and no use cases (src/demo.ts, definePluginDemo)`);
  }
  const replay = replayUseCases(plugin, demo);
  if (replay.issues.length > 0) {
    throw new Error(
      `${plugin.id}: the use cases do not replay:\n  - ${replay.issues.join('\n  - ')}`,
    );
  }
  return replay.volumes;
}

/** The volumes as a Markdown table a handbook can carry: action, busy day, default limit. Pure. */
export function volumesTable(volumes: readonly ActionVolume[]): string {
  const day = 24 * 3600;
  const period = (seconds: number) =>
    seconds === day ? 'day' : seconds % day === 0 ? `${seconds / day} days` : `${seconds} s`;
  return [
    '| Action | Busy day | Default limit |',
    '| --- | --- | --- |',
    ...volumes.map(
      (v) =>
        `| ${v.label} (\`${v.action}\`) | ${v.busyDay} | ${v.defaultLimit} per ${period(v.periodSeconds)} |`,
    ),
  ].join('\n');
}

/** The headroom over a busy day, by row: twice for a harmless act, none for one that cannot be repaired. */
export const LIMIT_HEADROOM: Readonly<Record<1 | 2 | 3 | 4, number>> = {
  1: 2,
  2: 1.5,
  3: 1.25,
  4: 1,
};

/** The steps of a round number in each power of ten: 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, … */
const ROUND_STEPS = [10, 12, 15, 20, 25, 30, 40, 50, 60, 80] as const;
const SMALL_ROUND = [1, 2, 3, 4, 5, 6, 8] as const;

/** The smallest round number at or above `value` (at least 1). Pure. */
export function roundUpLimit(value: number): number {
  if (value <= 1) return 1;
  for (const step of SMALL_ROUND) if (value <= step) return step;
  for (let scale = 1; ; scale *= 10) {
    for (const step of ROUND_STEPS) if (value <= step * scale) return step * scale;
  }
}

/**
 * An action's default limit from the calls of a busy day of its use cases (risk model §4.6,
 * rule validated for lot 8): the day times the row's headroom (×2, ×1.5, ×1.25, ×1 for rows
 * 1 to 4), rounded up to a round number. Pure.
 */
export function defaultLimitFrom(busyDay: number, row: 1 | 2 | 3 | 4): number {
  return roundUpLimit(busyDay * LIMIT_HEADROOM[row]);
}
