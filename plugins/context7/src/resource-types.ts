/**
 * The resource tree of the `context7` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the one library index the key queries, the account itself (risk model §2.3),
 * its ref a constant (`INDEX_REF`): both tools act on it, so a call needs no resource
 * argument. It carries the teamspace's private sources (P715). A library is no type: nobody
 * sorts the libraries of the world by hand, and a search names none.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { INDEX_TYPE } from './parts.ts';

export const context7ResourceTypes: readonly ResourceType[] = [
  {
    id: INDEX_TYPE,
    word: { one: 'library index', other: 'library indexes' },
    narrative:
      'Finding a library and reading its documentation while the agent codes. Nothing is written anywhere, but the question leaves the company: Context7 stores the queries it receives, and a question may quote code or internal context. Every call spends the key’s monthly Context7 quota.',
  },
];
