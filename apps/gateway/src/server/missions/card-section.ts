/**
 * The plugin's own section of a mission's card (SDK 3.1 `ServicePlugin.missionCard`;
 * spec §4.2 "a plugin may add its own section to it (the Git remote address) without
 * restating the rights"). Pure but for the plugin's function.
 *
 * The host hands the plugin what the card reaches today and the addresses only it
 * knows (the git remote of each item, when the plugin declares one), and draws what comes
 * back only when it keeps `MISSION_CARD_LIMITS`: a plugin's text is untrusted.
 */
import {
  missionCardIssues,
  type MissionCardItem,
  type MissionCardSection,
  type PluginRegistry,
} from '@vaubaan/plugin-sdk';

import { gitRemoteUrl } from '../git/paths';

export function missionCardSection(input: {
  readonly registry: PluginRegistry;
  readonly publicUrl: URL;
  readonly service: string;
  readonly items: readonly MissionCardItem[];
}): MissionCardSection | null {
  const plugin = input.registry.get(input.service)?.plugin;
  if (!plugin?.missionCard) return null;
  const remote = plugin.gitRemote !== undefined;
  let section: MissionCardSection | null;
  try {
    section = plugin.missionCard({
      items: input.items,
      gitRemoteOf: (ref) => (remote ? gitRemoteUrl(input.publicUrl, input.service, ref) : null),
    });
  } catch {
    // expected: a plugin whose section throws only loses its section; the card stands.
    return null;
  }
  if (section === null || missionCardIssues(section).length > 0) return null;
  return {
    title: section.title,
    lines: section.lines.map((line) => ({
      text: line.text,
      ...(line.value === undefined ? {} : { value: line.value }),
    })),
  };
}
