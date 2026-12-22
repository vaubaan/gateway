/**
 * The resource tree of the `upstash-redis` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * The root is the Upstash account the key belongs to (its ref the account's email, Upstash's
 * own name for the account: the Basic auth user); its Redis databases are under it. Listing
 * and creating databases sit on the account; everything else on the database it names. Key
 * spaces are no type: nobody sorts keys by hand. A database whose name holds `prod` is
 * labelled production by default; the label starts with no rights.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ACCOUNT_TYPE, DATABASE_TYPE } from './identity.ts';

export const upstashRedisResourceTypes: readonly ResourceType[] = [
  {
    id: ACCOUNT_TYPE,
    word: { one: 'account', other: 'accounts' },
    narrative:
      'Seeing which databases of the account the mission holds, filtered to the mission and without their REST tokens, and creating one: it joins the mission at once and can be deleted again, but it may cost money on a paid plan.',
  },
  {
    id: DATABASE_TYPE,
    example: '*-prod',
    word: { one: 'database', other: 'databases' },
    parent: ACCOUNT_TYPE,
    defaultRules: [
      { label: 'production', operator: 'or', when: [{ field: 'name', glob: '*prod*' }] },
    ],
    narrative:
      'Reading a database’s configuration, statistics and values, writing and deleting keys, flushing it, running any command, renaming or deleting it. Reading values is apart: sessions and cached credentials live in Redis. A deletion, an expiry or a flush is back only from a backup; an arbitrary command can do all of it.',
  },
];
