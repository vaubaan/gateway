/**
 * The words of the labels on a service's page (risk model §4.4): the rule, the map's
 * toggle and its notes. Pure, over `PluginInfo`: no run-time import of the plugin SDK.
 */
import type { LabelsInfo, PluginInfo } from './info';
import type { MapChip } from './page-data';

/**
 * The rule of the labels that qualify permissions (risk model §4.4), worded with the
 * plugin's own words: the service's word for its labels, the level the owner labels.
 */
export function labelRuleOf(labels: LabelsInfo): string {
  const word = labels.serviceWord?.one ?? 'service label';
  switch (labels.source) {
    case 'call':
      return `The ${word} is read from each call: the plugin reads it on what the call names, a word of the service, never one you set. A permission tied to a ${word} is held once per ${word}, and a call counts against the one it touches.`;
    case 'discovery':
      return `The ${word} is the service's own label of each item, as the gateway finds it there. A permission tied to a ${word} is held once per ${word}, and is refused on an item that has another.`;
    case 'owner': {
      const level = labels.qualifyingWord?.other ?? 'items';
      return `Your labels of the ${level} qualify permissions: a permission is held once per label, and once for anyone not labelled. A call that reaches several labels needs the permission of each.`;
    }
    case 'none':
      return 'No permission of this service depends on a label: each is held once, whatever the item.';
  }
}

/** The most service labels the map's toggle draws (its CSS is written for this many). */
export const LABEL_TOGGLE_MAX = 6;

/**
 * The service labels of the map's toggle: only when the data model carries a label
 * and the catalog names some; in the reverse of the order the catalog first names
 * them, so its production comes first.
 */
export function toggleLabelsOf(plugin: PluginInfo): string[] {
  const { serviceLabels, carriers } = plugin.labels;
  if (carriers.length === 0 || serviceLabels.length === 0) return [];
  return [...serviceLabels].reverse();
}

/**
 * What changes from one service label to another on the map, and what a label of the
 * owner moves: one sentence each, over each permission's chips at its first macro-action.
 */
export function mapLabelNotes(
  plugin: PluginInfo,
  firstChips: ReadonlyMap<string, readonly MapChip[]>,
  envs: readonly string[],
): string[] {
  const risks = new Map(plugin.risks.map((r) => [r.id, r]));
  const word = plugin.labels.serviceWord?.one ?? 'service label';
  const notes: string[] = [];
  if (envs.length > 0) {
    const distinct = [...firstChips.values()].map((chips) => chips[0]!);
    const held = distinct.filter((c) => risks.get(c.riskId)?.acceptableInEnvs !== null);
    const once = distinct.filter((c) => risks.get(c.riskId)?.acceptableInEnvs === null);
    if (held.length > 0 && held.length <= once.length) {
      notes.push(`Held once per ${word}: ${held.map((c) => c.label).join('; ')}.`);
    } else if (once.length > 0) {
      notes.push(
        `Held once, whatever the ${plugin.grantWord.one}: ${once.map((c) => c.label).join('; ')}. Every other permission is held once per ${word}.`,
      );
    }
    for (const env of envs) {
      const refused = held.filter((c) => !risks.get(c.riskId)!.acceptableInEnvs!.includes(env));
      if (refused.length > 0) {
        notes.push(`Not accepted on ${env}: ${refused.map((c) => c.label).join('; ')}.`);
      }
    }
    for (const env of envs) {
      const moved = held.filter((c) => {
        const risk = risks.get(c.riskId)!;
        const variant = risk.labelVariants.find((v) => v.label === env);
        return variant !== undefined && variant.acceptable && variant.row !== risk.row;
      });
      if (moved.length > 0) {
        notes.push(`In another row on ${env}: ${moved.map((c) => c.label).join('; ')}.`);
      }
    }
  }
  // The owner's labels qualify a permission: a label word of the catalog may move its row.
  const owned = new Map<string, { words: string; labels: string[] }>();
  for (const chips of plugin.labels.source === 'owner' ? firstChips.values() : []) {
    const risk = risks.get(chips[0]!.riskId)!;
    for (const variant of risk.labelVariants) {
      if (variant.row === risk.row) continue;
      const group = owned.get(variant.label) ?? { words: variant.words, labels: [] };
      group.labels.push(risk.label);
      owned.set(variant.label, group);
    }
  }
  for (const { words, labels } of owned.values()) {
    notes.push(`In another row for ${words}: ${labels.join('; ')}.`);
  }
  return notes;
}
