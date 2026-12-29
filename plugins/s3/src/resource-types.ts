/**
 * The resource tree of the `s3` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §2).
 *
 * The root is the account: one access key at one endpoint, its ref the endpoint's host. The
 * buckets the key reaches hang under it. An object key is no resource: nobody sorts files by
 * hand, and a prefix is not a place.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

export const ACCOUNT_TYPE = 'account';
export const BUCKET_TYPE = 'bucket';

export const s3ResourceTypes: readonly ResourceType[] = [
  { id: ACCOUNT_TYPE, word: { one: 'account', other: 'accounts' } },
  {
    id: BUCKET_TYPE,
    example: 'agent-files',
    word: { one: 'bucket', other: 'buckets' },
    parent: ACCOUNT_TYPE,
    defaultRules: [{ label: 'buckets', operator: 'or', when: [{ field: 'name', glob: '*' }] }],
    narrative:
      'A bucket holds the files an agent puts there to hand them to another tool. Listing tells names and sizes only; writing may replace a file; a read link lets whoever holds it read one file until it expires; a deleted file does not come back. Each is its own action.',
  },
];
