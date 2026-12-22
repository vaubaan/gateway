/**
 * The resource tree of the `notion` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the workspace chosen at consent; under it, each teamspace the person joined and
 * their private pages, the spaces. Listing the mission's spaces and reading Notion's MCP
 * documentation sit on the workspace; every read and write of a page, a database or a
 * comment sits on the space it is in (ADR notion-resource-is-a-teamspace-filtered-not-proven).
 * Pages and databases are no type: they are found by search, not listed, and the space is
 * what a person sorts.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { SPACE_TYPE, WORKSPACE_TYPE } from './identity.ts';

export const notionResourceTypes: readonly ResourceType[] = [
  {
    id: WORKSPACE_TYPE,
    word: { one: 'workspace', other: 'workspaces' },
    narrative:
      'Seeing which teamspaces and private space the mission holds, answered from what discovery found, and Notion’s MCP documentation: Notion’s own text, which the agent reads to write pages in Notion’s format.',
  },
  {
    id: SPACE_TYPE,
    example: 'client-*',
    word: { one: 'teamspace or private space', other: 'teamspaces and private spaces' },
    parent: WORKSPACE_TYPE,
    narrative:
      'Reading, writing, commenting and reorganizing pages and databases, under the name of the person who connected Notion. Querying a database is apart (one call exports a table), comments too (often more candid). Overwriting keeps the old text only in page history; a move changes who can open a page, the trash hides it for everyone.',
  },
];
