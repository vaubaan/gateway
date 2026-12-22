/**
 * The guard of the merges of migration 0083 (Refacto, 2026-12-22): 0083 gave a mission's 5.x
 * right on a merged id to several SDK 6 actions, and the porting tables paired them
 * (`most_permissive`, `grant_with`), so the merged right never applies alone. Read from the
 * frozen copy beside the migration (`migrations/inputs/0083/inputs.json`), which outlives the
 * plugins' `porting/` folders: on the plugins of this repository, no sample call reaches an
 * action of a pair without a part of one of its partners. Stays after the tag, with the copy
 * (handbook plugin-sdk-6-porting, "Rights of merged ids").
 */
import { samplePartsAccount, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import { REPOSITORY_PLUGINS } from '../../../tests/support/plugins/repository';
import { readFrozenInputs } from './inputs';

/** By plugin id, each paired action and its partners, as 0083 merged them. */
function pairsOf(): Map<string, Readonly<Record<string, readonly string[]>>> {
  const pairs = new Map<string, Readonly<Record<string, readonly string[]>>>();
  for (const [id, inputs] of Object.entries(readFrozenInputs().plugins)) {
    const paired = { ...inputs.mostPermissive, ...inputs.grantWith };
    if (Object.keys(paired).length > 0) pairs.set(id, paired);
  }
  return pairs;
}

/** Each sample call that reaches an action of a pair without a part of a partner; and each
 *  paired action no sample reaches, which would leave the guard empty for it. */
function pairIssues(
  plugin: ServicePlugin,
  paired: Readonly<Record<string, readonly string[]>>,
): string[] {
  const parts = plugin.parts?.bind(plugin);
  if (parts === undefined) return [`${plugin.id}: splits no call into parts`];
  const issues: string[] = [];
  const reachedOnce = new Set<string>();
  for (const [tool, samples] of Object.entries(plugin.examples ?? {})) {
    samples.forEach((sample, i) => {
      if (sample.expectDenied === true) return;
      const outcome = parts(tool, sample.args, sample.resources ?? [], samplePartsAccount(sample));
      if (!('parts' in outcome)) return;
      const reached = new Set(outcome.parts.map((part) => part.action));
      for (const [action, partners] of Object.entries(paired)) {
        if (!reached.has(action)) continue;
        reachedOnce.add(action);
        if (!partners.some((partner) => reached.has(partner))) {
          issues.push(
            `${plugin.id}: examples.${tool}[${i}] reaches ${action} without a part of ${partners.join(' or ')}`,
          );
        }
      }
    });
  }
  for (const action of Object.keys(paired)) {
    if (!reachedOnce.has(action)) issues.push(`${plugin.id}: no sample reaches ${action}`);
  }
  return issues;
}

describe('the guard of the merges of migration 0083', () => {
  const pairs = pairsOf();

  it('reads the pairs of the frozen copy', () => {
    expect([...pairs.keys()].sort()).toEqual(['brevo', 'resend']);
  });

  it('no call of a plugin of the repository reaches an action of a pair without its partner', () => {
    const issues = [...pairs].flatMap(([id, paired]) => {
      const plugin = REPOSITORY_PLUGINS.find((p) => p.id === id);
      return plugin === undefined
        ? [`${id}: paired by 0083, not a plugin of this repository`]
        : pairIssues(plugin, paired);
    });
    expect(issues).toEqual([]);
  });
});
