/**
 * The resource tree of the `context7` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the teamspace the key belongs to; under it, its one library index, which
 * discovery lists. Both tools act on the index: nothing reaches the teamspace itself. The
 * index stays a type of its own, though it is the account's only resource, because it
 * carries the teamspace's private sources (P715). A library is no type: nobody sorts the
 * libraries of the world by hand, and a search names none.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { INDEX_TYPE, TEAMSPACE_TYPE } from './parts.ts';

export const context7ResourceTypes: readonly ResourceType[] = [
  { id: TEAMSPACE_TYPE, word: { one: 'teamspace', other: 'teamspaces' } },
  {
    id: INDEX_TYPE,
    word: { one: 'library index', other: 'library indexes' },
    parent: TEAMSPACE_TYPE,
    narrative:
      'Finding a library and reading its documentation while the agent codes. Nothing is written anywhere, but the question leaves the company: Context7 stores the queries it receives, and a question may quote code or internal context. Every call spends the key’s monthly Context7 quota.',
  },
];
