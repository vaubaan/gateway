/**
 * The GitHub section of a mission's card (SDK 3.1, `ServicePlugin.missionCard`): the git
 * remote of each repository the card holds, the address an agent clones and pushes with,
 * the mission key as its password. What git may do there is the card's own rows: the
 * section never restates them.
 *
 * Intent : docs/intents/scope-a-mission-with-my-own-labels.md, "Label and grant each
 *          service at its own level".
 */
import type { MissionCardInput, MissionCardSection } from '@vaubaan/plugin-sdk';

const KEY_IS_THE_PASSWORD = 'The mission key is the password; nothing else is needed.';

export function githubMissionCard(input: MissionCardInput): MissionCardSection | null {
  const lines = input.items.flatMap((item) => {
    const remote = input.gitRemoteOf(item.ref);
    return remote === null ? [] : [{ text: item.name || item.ref, value: remote }];
  });
  if (lines.length === 0) return null;
  return {
    title: lines.length === 1 ? 'Git remote' : 'Git remotes',
    lines: [...lines, { text: KEY_IS_THE_PASSWORD }],
  };
}
