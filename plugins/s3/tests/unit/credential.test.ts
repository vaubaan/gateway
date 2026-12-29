/**
 * The credential of the `s3` plugin: the check at paste and the discovery of buckets, against
 * `mockFetch`: a key that lists its buckets, one that may not (an R2 token scoped to buckets),
 * and one the endpoint refuses.
 */
import { describe, expect, test } from 'vitest';

import { UpstreamAuthError, type AccountContext } from '@vaubaan/plugin-sdk';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';

import {
  BUCKETS_SETTING,
  FIELD,
  S3_KEYS_PAGE,
  discoverS3Resources,
  s3Credential,
  verifyS3Key,
} from '../../src/index.ts';

const ENDPOINT = 'https://acct.r2.cloudflarestorage.com';
const ctx = (fetch: typeof globalThis.fetch, buckets?: string): AccountContext => ({
  credential: {
    kind: 'api-key',
    fields: {
      [FIELD.endpoint]: ENDPOINT,
      [FIELD.accessKeyId]: 'AKIDEXAMPLE',
      [FIELD.secretAccessKey]: 'not-a-real-secret',
    },
    metadata: {},
  },
  fetch,
  ...(buckets === undefined ? {} : { settings: { [BUCKETS_SETTING]: buckets } }),
});

const LIST =
  '<ListAllMyBucketsResult><Buckets><Bucket><Name>agent-files</Name></Bucket>' +
  '<Bucket><Name>press-kit</Name></Bucket></Buckets></ListAllMyBucketsResult>';

describe('the s3 key — guide', () => {
  test('links R2’s token page and names its permission', () => {
    expect(s3Credential.createUrl).toBe(S3_KEYS_PAGE);
    expect(s3Credential.guide.permissions.map((p) => p.name)).toEqual([
      'Object Read',
      'Object Read & Write',
    ]);
  });
});

describe('the s3 key — verify and discovery', () => {
  test('a key that lists its buckets: the root, then each bucket under it', async () => {
    const fetch = mockFetch([{ method: 'GET', url: `${ENDPOINT}/`, body: LIST }]);
    expect(await verifyS3Key(ctx(fetch))).toEqual({
      account: 'acct.r2.cloudflarestorage.com, 2 buckets',
      expiresAt: null,
    });
    expect((await discoverS3Resources(ctx(fetch))).map((r) => [r.type, r.ref, r.parent])).toEqual([
      ['account', 'acct.r2.cloudflarestorage.com', undefined],
      ['bucket', 'agent-files', 'acct.r2.cloudflarestorage.com'],
      ['bucket', 'press-kit', 'acct.r2.cloudflarestorage.com'],
    ]);
  });

  test('a key that may not list: accepted, the root alone until the setting names buckets', async () => {
    const denied = mockFetch([
      {
        method: 'GET',
        url: `${ENDPOINT}/`,
        status: 403,
        body: '<Error><Code>AccessDenied</Code></Error>',
      },
    ]);
    expect((await verifyS3Key(ctx(denied))).account).toMatch(/buckets to name/);
    expect((await discoverS3Resources(ctx(denied))).map((r) => r.type)).toEqual(['account']);

    const named = mockFetch([{ method: 'HEAD', url: `${ENDPOINT}/agent-files`, body: '' }]);
    expect((await discoverS3Resources(ctx(named, 'agent-files'))).map((r) => r.ref)).toEqual([
      'acct.r2.cloudflarestorage.com',
      'agent-files',
    ]);
  });

  test('a bucket the setting names that the endpoint does not have is refused', async () => {
    const fetch = mockFetch([{ method: 'HEAD', url: `${ENDPOINT}/gone`, status: 404, body: '' }]);
    await expect(verifyS3Key(ctx(fetch, 'gone'))).rejects.toThrow(/no bucket 'gone'/);
  });

  test('a key the endpoint refuses is an UpstreamAuthError', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${ENDPOINT}/`,
        status: 403,
        body: '<Error><Code>InvalidAccessKeyId</Code></Error>',
      },
    ]);
    await expect(verifyS3Key(ctx(fetch))).rejects.toBeInstanceOf(UpstreamAuthError);
  });
});
