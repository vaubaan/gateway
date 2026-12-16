/**
 * The proof of a catalog's levels (SDK 5.0.0, ADR a-plugin-declares-its-resource-tree-from-root):
 * the plugin's own examples, classified by its classifier and placed by the host's reading
 * (`levelsOfSlice`), land every permission they touch at the level its macro-action declares.
 * `definePlugin` refuses a plugin whose examples prove otherwise, so a build, the catalog's
 * publish (which imports the archive) and a host start refuse it alike.
 */
import { prepareCatalog, risksTouchedBy } from '@vaubaan/policy-engine';
import type { RiskId } from '@vaubaan/shared';

import type { ServicePlugin } from './plugin.ts';
import { sampleAccount, type ToolSamples } from './samples.ts';
import { levelsOfSlice } from './slice-level.ts';

export interface LevelOptions {
  /**
   * Fail when a permission of a macro-action is reached by no example at its level (a dead
   * right, or a group declared where no call lands). Default true.
   */
  readonly requireEveryRisk?: boolean;
}

/**
 * Each permission the plugin's examples touch, at the level its macro-action declares, the
 * fallback at a level it is offered at, and (by default) every grouped permission reached at its
 * level by one example at least. Empty when the levels hold. `definePlugin` runs it on a plugin
 * that declares examples; `assertLevelsMatchExamples` throws its findings.
 */
export function levelFindings(
  plugin: Pick<ServicePlugin, 'catalog' | 'paths' | 'classify' | 'examples'>,
  samples: ToolSamples | undefined = plugin.examples,
  options: LevelOptions = {},
): string[] {
  if (samples === undefined) return ['no samples: declare `examples` on the plugin'];
  const indexed = prepareCatalog(plugin.catalog, { warn: () => undefined });
  const levelOf = new Map<RiskId, string>();
  for (const action of plugin.catalog.macro_actions ?? []) {
    for (const entry of action.entries) levelOf.set(entry.risk_id, action.level);
  }
  const fallback = plugin.catalog.risks.find((r) =>
    indexed.entries.some((e) => e.fallback && e.entry.id === r.id),
  );
  const reached = new Set<string>();
  const findings: string[] = [];
  for (const [tool, calls] of Object.entries(samples)) {
    calls.forEach((sample, i) => {
      const where = `'${tool}' sample #${i + 1}`;
      // A refused call lands nowhere; a sample naming no resources cannot be placed.
      if (sample.expectDenied || sample.resources === undefined) return;
      const resources = sample.resources;
      let outcome;
      try {
        outcome = plugin.classify(tool, sample.args, resources, sampleAccount(sample));
      } catch {
        return; // the coverage assertion reports a classifier that throws.
      }
      if (!('slices' in outcome)) return;
      for (const slice of outcome.slices) {
        const levels = levelsOfSlice(plugin.paths, slice, resources);
        for (const risk of risksTouchedBy(slice, indexed)) {
          if (fallback !== undefined && risk === fallback.id) {
            const offered = fallback.levels ?? [];
            if (!levels.some((l) => offered.includes(l))) {
              findings.push(
                `${where}: touches the fallback at ${levels.join(', ')}, outside its levels (${offered.join(', ') || 'none'})`,
              );
            }
            continue;
          }
          const declared = levelOf.get(risk);
          if (declared === undefined) continue; // a deprecated risk, in no macro-action.
          if (levels.includes(declared)) reached.add(`${risk}@${declared}`);
          else {
            findings.push(
              `${where}: '${risk}' lands at ${levels.join(', ')} but its macro-action is at '${declared}'`,
            );
          }
        }
      }
    });
  }
  if (options.requireEveryRisk ?? true) {
    for (const [risk, level] of levelOf) {
      if (!reached.has(`${risk}@${level}`)) {
        findings.push(
          `'${risk}' (macro-action at '${level}') is reached by no example at its level`,
        );
      }
    }
  }
  return findings;
}
