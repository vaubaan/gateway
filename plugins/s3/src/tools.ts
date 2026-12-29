/**
 * MCP tools of the `s3` service. Every tool names its `bucket`, one of the mission's; a call
 * without it, or with a bucket the mission does not hold, is refused, naming none.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';

const bucketArg = {
  bucket: { type: 'string', description: 'Bucket name, one of the buckets of the mission.' },
};
const keyArg = {
  key: {
    type: 'string',
    description:
      "Object key (`exports/report.pdf`): letters, digits, ! - _ . * ' ( ) and /, at most 1024.",
  },
};

export const s3Tools: readonly McpToolDeclaration[] = [
  {
    name: TOOL.listObjects,
    description:
      'List the objects of a bucket under a prefix: keys, sizes and dates, a page at a time.',
    inputSchema: {
      type: 'object',
      properties: {
        ...bucketArg,
        prefix: { type: 'string', description: 'Only keys starting with it (`exports/`).' },
        max_keys: { type: 'number', description: 'Keys per page, 1 to 1000 (default 100).' },
        continuation_token: {
          type: 'string',
          description: 'The `next_continuation_token` of the previous page.',
        },
      },
      required: ['bucket'],
    },
  },
  {
    name: TOOL.putObject,
    description:
      "Put a small file in a bucket under a key; an object already there is replaced. The file comes as base64 and the whole request must stay under the gateway's 4 MiB, so about 3 MiB of file: for a larger one, use s3__create_upload_link.",
    inputSchema: {
      type: 'object',
      properties: {
        ...bucketArg,
        ...keyArg,
        content_base64: {
          type: 'string',
          description: 'The file, in standard base64 (padded, no line breaks).',
        },
        content_type: {
          type: 'string',
          description: 'Its media type (`application/pdf`); `application/octet-stream` by default.',
        },
      },
      required: ['bucket', 'key', 'content_base64'],
    },
  },
  {
    name: TOOL.presignGet,
    description:
      'Hand out a link that reads one object without credentials until it expires: one hour by default, seven days at most. Whoever holds the link reads the file; give it only to the tool that needs it.',
    inputSchema: {
      type: 'object',
      properties: {
        ...bucketArg,
        ...keyArg,
        expires_in: {
          type: 'number',
          description: 'Seconds the link is valid, 1 to 604800 (default 3600).',
        },
      },
      required: ['bucket', 'key'],
    },
  },
  {
    name: TOOL.deleteObject,
    description: 'Delete one object. Cannot be undone unless the bucket keeps versions.',
    inputSchema: {
      type: 'object',
      properties: { ...bucketArg, ...keyArg },
      required: ['bucket', 'key'],
    },
  },
  {
    name: TOOL.createUploadLink,
    description:
      'Make a one-time link to send a file of any size (up to 5 GiB) to a bucket under a key, from your shell: the answer is a curl command that PUTs the file to the gateway, which streams it to the bucket. The link takes one upload of exactly `size` bytes within 15 minutes and needs no login; an object already there is replaced. No write link of the bucket is handed out.',
    inputSchema: {
      type: 'object',
      properties: {
        ...bucketArg,
        ...keyArg,
        size: {
          type: 'number',
          description: "The file's size in bytes (`stat -c %s <file>`, `wc -c < <file>`).",
        },
        content_type: {
          type: 'string',
          description: 'Its media type (`video/mp4`); `application/octet-stream` by default.',
        },
      },
      required: ['bucket', 'key', 'size'],
    },
  },
];

/** What each tool does, in a few words: the head of an approval request. */
export const s3ToolTitles: Readonly<Record<string, string>> = {
  [TOOL.listObjects]: 'List the files of a bucket',
  [TOOL.putObject]: 'Put a file in a bucket',
  [TOOL.presignGet]: 'Hand out a read link to a file',
  [TOOL.deleteObject]: 'Delete a file',
  [TOOL.createUploadLink]: 'Send a large file to a bucket',
};
