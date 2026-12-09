/**
 * What a call GitHub refused for a permission the token lacks tells : the permissions of
 * the tool as GitHub's token page words them, to add to the same token. A copy of the
 * GitHub plugin's sentence (ADR github-projects-is-its-own-plugin, amendment 2026-12-08).
 */

import { GITHUB_ORG_TOKEN_PERMISSIONS } from './credential.ts';

/** Longest part of GitHub's message the refusal quotes. */
const MAX_QUOTED_GITHUB_MESSAGE = 200;

export function missingPermissionSentence(tool: string, githubSaid: string): string {
  const said = (githubSaid.split('\n')[0] ?? '').slice(0, MAX_QUOTED_GITHUB_MESSAGE);
  const words = GITHUB_ORG_TOKEN_PERMISSIONS.filter((p) => p.tools.includes(tool)).map(
    (p) => `${p.name}: ${p.access === 'read' ? 'Read-only' : 'Read and write'}`,
  );
  const add = words.length > 0 ? words.join(', and ') : 'the permission this call needs';
  return `${tool} was refused by GitHub for a permission the account's token lacks (GitHub: “${said}”). Add ${add} to the token at GitHub — Settings › Developer settings › Fine-grained tokens › the token › Edit — then call again: the same token keeps working, no reconnection.`;
}
