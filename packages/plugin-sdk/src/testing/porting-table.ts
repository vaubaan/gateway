/**
 * The porting table of a ported plugin (lot 7, P780 = C;
 * docs/handbook/plugin-sdk-6-porting.md, "Rights of merged ids"): `porting/action-ids.yaml`
 * beside `src/`, read here and by the one migration of rights of the release, never by a
 * gateway. Goes with the 5.x contract.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PluginDemo } from '../demo.ts';
import type { PartsOutcome } from '../parts.ts';
import type { ServicePlugin } from '../plugin.ts';
import { samplePartsAccount } from '../samples.ts';
import {
  pairedActionsOf,
  parsePortingTable,
  PORTING_TABLE_PATH,
  portingTableIssues,
  type PortingTable,
} from '../port-actions.ts';

import { demoResources } from './use-cases.ts';

/**
 * Every call of the samples and of the use cases that reaches an action of the table's
 * `most_permissive` or `grant_with` without a part of one of its partners: such a call would
 * take the merged, most permissive right alone (supervisor's condition, 2026-12-18). Pure.
 */
export function pairingIssues(
  plugin: ServicePlugin,
  table: PortingTable,
  demo?: PluginDemo,
): string[] {
  const pairs = pairedActionsOf(table);
  if (Object.keys(pairs).length === 0) return [];
  if (demo === undefined) return ['the table pairs actions: pass the demo to check its use cases'];
  const parts = plugin.parts?.bind(plugin);
  if (parts === undefined) return ['the plugin declares no parts'];
  const issues: string[] = [];
  const check = (at: string, outcome: PartsOutcome): void => {
    if (!('parts' in outcome)) return;
    const reached = new Set(outcome.parts.map((part) => part.action));
    for (const [action, partners] of Object.entries(pairs)) {
      if (reached.has(action) && !partners.some((partner) => reached.has(partner))) {
        issues.push(`${at}: reaches ${action} without a part of ${partners.join(' or ')}`);
      }
    }
  };
  for (const [tool, samples] of Object.entries(plugin.examples ?? {})) {
    samples.forEach((sample, i) => {
      if (sample.expectDenied === true) return;
      check(
        `examples.${tool}[${i}]`,
        parts(tool, sample.args, sample.resources ?? [], samplePartsAccount(sample)),
      );
    });
  }
  const resources = demoResources(plugin, demo);
  for (const useCase of demo.useCases) {
    useCase.calls.forEach((call, i) => {
      check(
        `use case ${useCase.id}, call ${i} (${call.tool})`,
        parts(call.tool, call.args, resources, demo.account),
      );
    });
  }
  return issues;
}

/**
 * Reads the plugin's porting table and fails on any issue: against its SDK 6 actions and,
 * while the plugin still carries it, every risk id of its SDK 5 catalog; and, when it pairs
 * actions, every sample and use-case call that reaches one without its partner.
 */
export function assertPortingTable(
  pluginDir: string | URL,
  plugin: ServicePlugin,
  demo?: PluginDemo,
): PortingTable {
  const dir = pluginDir instanceof URL ? pluginDir.pathname : pluginDir;
  const file = join(dir, ...PORTING_TABLE_PATH.split('/'));
  const table = parsePortingTable(readFileSync(file, 'utf8'));
  const formerRiskIds = (plugin.catalog as ServicePlugin['catalog'] | undefined)?.risks.map(
    (risk) => risk.id,
  );
  const issues = [
    ...portingTableIssues(table, plugin.actions ?? [], plugin.id, formerRiskIds),
    ...pairingIssues(plugin, table, demo),
  ];
  if (issues.length > 0) {
    throw new Error(`${plugin.id}: ${PORTING_TABLE_PATH}:\n  - ${issues.join('\n  - ')}`);
  }
  return table;
}
