/**
 * The GitHub section of a mission's card (SDK 3.1, `ServicePlugin.missionCard`): the git
 * remote of the repository whose branches the card holds, the address an agent clones and pushes with,
 * the mission key as its password. What git may do there is the card's own rows: the
 * section never restates them.
 *
 * Intent : docs/intents/scope-a-mission-with-my-own-labels.md, "Label and grant each
 *          service at its own level".
 */
import { topRefOf, type MissionCardInput, type MissionCardSection } from '@vaubaan/plugin-sdk';

const KEY_IS_THE_PASSWORD = 'The mission key is the password; nothing else is needed.';

export function githubMissionCard(input: MissionCardInput): MissionCardSection | null {
  // The card's items are branches (`acme/web:main`): one remote per repository they are in.
  const repositories = [...new Set(input.items.map((item) => topRefOf(item.ref)))];
  const lines = repositories.flatMap((repository) => {
    const remote = input.gitRemoteOf(repository);
    return remote === null ? [] : [{ text: repository, value: remote }];
  });
  if (lines.length === 0) return null;
  return {
    title: lines.length === 1 ? 'Git remote' : 'Git remotes',
    lines: [...lines, { text: KEY_IS_THE_PASSWORD }],
  };
}
