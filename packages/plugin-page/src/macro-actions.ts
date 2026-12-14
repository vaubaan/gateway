/**
 * The anchors other pages link to, and what a macro-action covers (website spec §2.3,
 * gateway spec §4.2 "Reference"): pure, shared by the HTML page and the site's Markdown twin.
 */
import type { PluginInfo } from './info';

/** The anchor of a permission, from its unqualified id (`risk-github.read-code`): the gateway's pages link to it. */
export function riskAnchorOf(riskId: string): string {
  return `risk-${riskId}`;
}

/** The anchor of a macro-action (`macro-read`). */
export function macroAnchorOf(actionId: string): string {
  return `macro-${actionId}`;
}

/** What a macro-action covers, as its card lists it: its permissions and the tools that touch them. */
export interface MacroActionCover {
  /** Its permissions in catalog order, by their label; `id` is the anchor's (`#risk-<id>`). */
  readonly permissions: readonly { readonly id: string; readonly label: string }[];
  /** The tools whose classified examples touch one of its permissions, in the tools' order. */
  readonly tools: readonly string[];
}

/**
 * The permissions and tools of one macro-action, so that "which one covers this tool?" is read
 * on its card. A tool without a classified example touches nothing and is under no card.
 */
export function macroActionCover(
  plugin: PluginInfo,
  action: PluginInfo['macroActions'][number],
): MacroActionCover {
  const ids = new Set<string>(action.entries.map((entry) => entry.riskId));
  const labels = new Map(plugin.risks.map((risk) => [risk.id, risk.label]));
  return {
    permissions: action.entries.map((entry) => ({
      id: entry.riskId,
      label: labels.get(entry.riskId) ?? entry.riskId,
    })),
    tools: plugin.tools
      .filter((tool) => tool.touches.some((id) => ids.has(id)))
      .map((tool) => tool.name),
  };
}
