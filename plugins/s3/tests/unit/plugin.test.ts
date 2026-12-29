/**
 * The `s3` plugin: the SDK kit, the split's refusals, and each tool run against `mockFetch`
 * (no network, no credential of a real store).
 */
import { readFileSync } from 'node:fs';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  UpstreamAuthError,
  UpstreamHttpError,
  type CredentialSecret,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  assertPluginWellFormed,
  executeContextOf,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import s3Plugin, {
  ACTION,
  BUCKET_TYPE,
  EXAMPLE_BACKUPS,
  EXAMPLE_FILES,
  FIELD,
  SERVICE_ID,
  NO_UPLOAD_LINK,
  TOOL,
  isStandardBase64,
  s3Account,
} from '../../src/index.ts';
import { BUCKET_MISSING, MALFORMED_KEY } from '../../src/call.ts';

const ENDPOINT = 'https://acct.r2.cloudflarestorage.com';
const SUPABASE = 'https://proj.supabase.co/storage/v1/s3';
const credential: CredentialSecret = {
  kind: 'api-key',
  fields: {
    [FIELD.endpoint]: ENDPOINT,
    [FIELD.region]: 'auto',
    [FIELD.accessKeyId]: 'AKIDEXAMPLE',
    [FIELD.secretAccessKey]: 'not-a-real-secret',
  },
  metadata: {},
};
const ROOT: Resource = {
  service: SERVICE_ID,
  type: 'account',
  ref: 'acct.r2.cloudflarestorage.com',
  displayName: 'acct.r2.cloudflarestorage.com',
};

const contextOf = (
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = [EXAMPLE_FILES],
): ExecuteContext =>
  executeContextOf(s3Plugin, { credential, fetch, resources: [ROOT, ...resources] });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-26T10:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('s3 plugin — structural kit', () => {
  test('well-formed, its version the package version', () => {
    assertPluginWellFormed(s3Plugin);
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    );
    expect(manifest).toMatchObject({ version: s3Plugin.version, name: '@vaubaan/plugin-s3' });
  });

  test('hostile identifiers are refused by the split and by execute', async () => {
    const report = await assertIdentifiersRefused(s3Plugin, s3Plugin.examples, {
      resources: [EXAMPLE_FILES],
      context: (fetch, resources) => ({ credential, fetch, resources }),
      fallbackBody: '',
    });
    expect(report.toolsChecked).toBe(s3Plugin.tools.length);
  });

  test('hostile keys and buckets: dot segments, separators and encodings are refused', () => {
    for (const key of [
      '..',
      '.',
      'a/../b',
      '%2e%2e',
      '..%2f',
      '%2f',
      'x\ny',
      'r1?x=1#y',
      '/abs',
      'a//b',
    ]) {
      expect(
        s3Plugin.parts(TOOL.deleteObject, { bucket: 'agent-files', key }, [EXAMPLE_FILES]),
      ).toEqual({
        declined: MALFORMED_KEY,
      });
    }
    for (const bucket of ['..', 'a..b', 'UPPER', '192.168.0.1', 'ab', 'a/b']) {
      expect(s3Plugin.parts(TOOL.listObjects, { bucket }, [EXAMPLE_FILES])).toEqual({
        declined: 'bucket: malformed name',
      });
    }
  });
});

describe('partsOfS3', () => {
  const both = [EXAMPLE_FILES, EXAMPLE_BACKUPS];
  const on = (resource: string, action: string) => ({
    parts: [{ type: BUCKET_TYPE, resource, action }],
  });

  test('each tool is one part on its bucket, under its own action', () => {
    expect(s3Plugin.parts(TOOL.listObjects, { bucket: 'db-backups' }, both)).toEqual(
      on('db-backups', ACTION.list),
    );
    expect(
      s3Plugin.parts(
        TOOL.putObject,
        { bucket: 'agent-files', key: 'a.txt', content_base64: 'YQ==' },
        both,
      ),
    ).toEqual(on('agent-files', ACTION.write));
    expect(s3Plugin.parts(TOOL.presignGet, { bucket: 'agent-files', key: 'a.txt' }, both)).toEqual(
      on('agent-files', ACTION.readLink),
    );
    expect(
      s3Plugin.parts(TOOL.deleteObject, { bucket: 'agent-files', key: 'a.txt' }, both),
    ).toEqual(on('agent-files', ACTION.delete));
  });

  test('a bucket outside the mission is declined, naming only the value given', () => {
    expect(s3Plugin.parts(TOOL.listObjects, { bucket: 'db-backups' }, [EXAMPLE_FILES])).toEqual({
      declined: "'db-backups' is not a known bucket",
      unknown: { type: BUCKET_TYPE, ref: 'db-backups' },
    });
    expect(s3Plugin.parts(TOOL.listObjects, {}, [EXAMPLE_FILES])).toEqual({
      declined: BUCKET_MISSING,
    });
  });

  test('a read link beyond seven days, an undeclared argument or a bad base64 is declined', () => {
    const declined = (tool: string, args: Record<string, unknown>) =>
      'declined' in s3Plugin.parts(tool, args, [EXAMPLE_FILES]);
    expect(
      declined(TOOL.presignGet, { bucket: 'agent-files', key: 'a', expires_in: 604_801 }),
    ).toBe(true);
    expect(declined(TOOL.presignGet, { bucket: 'agent-files', key: 'a', expires_in: 0 })).toBe(
      true,
    );
    expect(declined(TOOL.presignGet, { bucket: 'agent-files', key: 'a', method: 'PUT' })).toBe(
      true,
    );
    expect(
      declined(TOOL.putObject, { bucket: 'agent-files', key: 'a', content_base64: 'not base64!' }),
    ).toBe(true);
  });

  test('a media type is type/subtype with optional parameters, read part by part', () => {
    const typed = (content_type: unknown) =>
      'declined' in
      s3Plugin.parts(
        TOOL.putObject,
        { bucket: 'agent-files', key: 'a', content_base64: 'aGVsbG8=', content_type },
        [EXAMPLE_FILES],
      );
    for (const ok of ['video/mp4', 'text/plain; charset=utf-8', 'text/plain;charset=utf-8;q=1']) {
      expect(typed(ok)).toBe(false);
    }
    for (const bad of [
      'video',
      'a/b/c',
      '/mp4',
      'text/plain;',
      'text/plain; charset',
      'text/plain\r\nx: y',
      `text/${'a'.repeat(600)}`,
      `a/${'a;'.repeat(5000)}`,
      42,
    ]) {
      expect(typed(bad)).toBe(true);
    }
  });
});

describe('executeS3', () => {
  test('put_object sends the decoded bytes, signed, and answers size and ETag', async () => {
    const fetch = mockFetch([
      {
        method: 'PUT',
        url: `${ENDPOINT}/agent-files/exports/report.pdf`,
        headers: { etag: '"abc"' },
        body: '',
      },
    ]);
    const result = await s3Plugin.execute(contextOf(fetch), TOOL.putObject, {
      bucket: 'agent-files',
      key: 'exports/report.pdf',
      content_base64: 'aGVsbG8=',
      content_type: 'application/pdf',
    });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
      bucket: 'agent-files',
      key: 'exports/report.pdf',
      size: 5,
      etag: '"abc"',
    });
    const sent = fetch.calls[0]!;
    expect(sent.body).toBe('hello');
    expect(sent.headers['content-type']).toBe('application/pdf');
    expect(sent.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261226\/auto\/s3\/aws4_request,/,
    );
    expect(JSON.stringify(sent.headers)).not.toContain('not-a-real-secret');
  });

  test('presign_get checks the object, then answers a read link with its expiry, no secret', async () => {
    const fetch = mockFetch([
      { method: 'HEAD', url: `${ENDPOINT}/agent-files/exports/report.pdf`, body: '' },
    ]);
    const result = await s3Plugin.execute(contextOf(fetch), TOOL.presignGet, {
      bucket: 'agent-files',
      key: 'exports/report.pdf',
      expires_in: 900,
    });
    const answer = JSON.parse((result.content[0] as { text: string }).text) as {
      url: string;
      expires_at: string;
    };
    expect(answer.expires_at).toBe('2026-12-26T10:15:00.000Z');
    const url = new URL(answer.url);
    expect(url.origin + url.pathname).toBe(`${ENDPOINT}/agent-files/exports/report.pdf`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(answer.url).not.toContain('not-a-real-secret');
    expect(fetch.calls).toHaveLength(1);
  });

  test('presign_get on a missing object signs nothing', async () => {
    const fetch = mockFetch([{ method: 'HEAD', url: /agent-files/, status: 404, body: '' }]);
    await expect(
      s3Plugin.execute(contextOf(fetch), TOOL.presignGet, {
        bucket: 'agent-files',
        key: 'gone.pdf',
      }),
    ).rejects.toBeInstanceOf(UpstreamHttpError);
  });

  test('list_objects reads a ListObjectsV2 page, entities decoded, with its next token', async () => {
    const xml =
      '<?xml version="1.0"?><ListBucketResult><IsTruncated>true</IsTruncated>' +
      '<Contents><Key>exports/a&amp;b.pdf</Key><Size>12</Size><LastModified>2026-12-25T08:00:00.000Z</LastModified></Contents>' +
      '<NextContinuationToken>tok/1=</NextContinuationToken></ListBucketResult>';
    const fetch = mockFetch([{ method: 'GET', url: /\/agent-files\?/, body: xml }]);
    const result = await s3Plugin.execute(contextOf(fetch), TOOL.listObjects, {
      bucket: 'agent-files',
      prefix: 'exports/',
      max_keys: 10,
    });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
      objects: [{ key: 'exports/a&b.pdf', size: 12, last_modified: '2026-12-25T08:00:00.000Z' }],
      next_continuation_token: 'tok/1=',
    });
    expect(fetch.calls[0]!.url).toBe(
      `${ENDPOINT}/agent-files?list-type=2&max-keys=10&prefix=exports%2F`,
    );
  });

  test('delete_object deletes one key', async () => {
    const fetch = mockFetch([
      { method: 'DELETE', url: `${ENDPOINT}/agent-files/tmp/old.mp4`, status: 204 },
    ]);
    const result = await s3Plugin.execute(contextOf(fetch), TOOL.deleteObject, {
      bucket: 'agent-files',
      key: 'tmp/old.mp4',
    });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
      bucket: 'agent-files',
      deleted: 'tmp/old.mp4',
    });
  });

  test('a refused signature is an UpstreamAuthError naming the S3 code, not the body', async () => {
    const fetch = mockFetch([
      {
        method: 'DELETE',
        url: /agent-files/,
        status: 403,
        body: '<Error><Code>SignatureDoesNotMatch</Code><Message>long text</Message></Error>',
      },
    ]);
    const failure = s3Plugin.execute(contextOf(fetch), TOOL.deleteObject, {
      bucket: 'agent-files',
      key: 'a',
    });
    await expect(failure).rejects.toBeInstanceOf(UpstreamAuthError);
    await expect(failure).rejects.toThrow(/\(SignatureDoesNotMatch\)$/);
  });

  test('a bucket outside the mission is refused by execute too, nothing sent', async () => {
    const fetch = mockFetch([]);
    const result = await s3Plugin.execute(contextOf(fetch, [EXAMPLE_FILES]), TOOL.deleteObject, {
      bucket: 'db-backups',
      key: 'a',
    });
    expect(result.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('s3Account', () => {
  const withEndpoint = (endpoint: string): CredentialSecret => ({
    ...credential,
    fields: {
      ...(credential as { fields: Record<string, string> }).fields,
      [FIELD.endpoint]: endpoint,
    },
  });

  test('an endpoint is an https host, with or without a base path, no query or user', () => {
    expect(s3Account(credential)).toMatchObject({ origin: ENDPOINT, basePath: '' });
    expect(s3Account(withEndpoint(`${ENDPOINT}/`)).basePath).toBe('');
    expect(s3Account(withEndpoint(SUPABASE))).toMatchObject({
      origin: 'https://proj.supabase.co',
      host: 'proj.supabase.co',
      basePath: '/storage/v1/s3',
    });
    expect(s3Account(withEndpoint(`${SUPABASE}/`)).basePath).toBe('/storage/v1/s3');
    for (const bad of [
      'http://acct.example',
      'https://u:p@acct.example',
      'https://acct.example/?x=1',
      'https://acct.example/#x',
      'https://acct.example/a%2Fb',
      'https://acct.example/.hidden',
      'https://acct.example/a//b',
    ]) {
      expect(() => s3Account(withEndpoint(bad))).toThrow(/endpoint/);
    }
  });
});

describe('an endpoint with a base path (Supabase /storage/v1/s3)', () => {
  const supabase: CredentialSecret = {
    ...credential,
    fields: {
      ...(credential as { fields: Record<string, string> }).fields,
      [FIELD.endpoint]: SUPABASE,
    },
  };
  const SUPABASE_ROOT: Resource = {
    ...ROOT,
    ref: 'proj.supabase.co',
    displayName: 'proj.supabase.co',
  };
  const supabaseContext = (fetch: typeof globalThis.fetch): ExecuteContext =>
    executeContextOf(s3Plugin, {
      credential: supabase,
      fetch,
      resources: [SUPABASE_ROOT, { ...EXAMPLE_FILES, parent: 'proj.supabase.co' }],
    });
  const presign = async (ctx: ExecuteContext): Promise<URL> => {
    const result = await s3Plugin.execute(ctx, TOOL.presignGet, {
      bucket: 'agent-files',
      key: 'clips/a.mp4',
      expires_in: 300,
    });
    return new URL(
      (JSON.parse((result.content[0] as { text: string }).text) as { url: string }).url,
    );
  };

  test('put_object goes under the base path, signed over it', async () => {
    const fetch = mockFetch([
      { method: 'PUT', url: `${SUPABASE}/agent-files/clips/a.mp4`, body: '' },
    ]);
    await s3Plugin.execute(supabaseContext(fetch), TOOL.putObject, {
      bucket: 'agent-files',
      key: 'clips/a.mp4',
      content_base64: 'aGVsbG8=',
    });
    expect(fetch.calls[0]!.url).toBe(`${SUPABASE}/agent-files/clips/a.mp4`);
    expect(fetch.calls[0]!.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /);
  });

  test('the read link carries the base path, and its signature covers it', async () => {
    const withBase = await presign(
      supabaseContext(
        mockFetch([{ method: 'HEAD', url: /\/storage\/v1\/s3\/agent-files\//, body: '' }]),
      ),
    );
    expect(withBase.origin + withBase.pathname).toBe(`${SUPABASE}/agent-files/clips/a.mp4`);
    expect(withBase.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(withBase.href).not.toContain('not-a-real-secret');

    // Same key, same instant, same host without the base path: another signature, so the path
    // is in the canonical request (sigv4.test.ts holds the AWS vector for the signer itself).
    const hostOnly: CredentialSecret = {
      ...credential,
      fields: {
        ...(credential as { fields: Record<string, string> }).fields,
        [FIELD.endpoint]: 'https://proj.supabase.co',
      },
    };
    const withoutBase = await presign(
      executeContextOf(s3Plugin, {
        credential: hostOnly,
        fetch: mockFetch([{ method: 'HEAD', url: /agent-files/, body: '' }]),
        resources: [SUPABASE_ROOT, { ...EXAMPLE_FILES, parent: 'proj.supabase.co' }],
      }),
    );
    expect(withoutBase.pathname).toBe('/agent-files/clips/a.mp4');
    expect(withoutBase.searchParams.get('X-Amz-Signature')).not.toBe(
      withBase.searchParams.get('X-Amz-Signature'),
    );
  });
});

describe('a file larger than a call goes up the gateway upload link', () => {
  const linkArgs = { bucket: 'agent-files', key: 'videos/launch.mp4', size: 8_388_608 };

  test('create_upload_link asks the gateway for a link to that object and answers a curl command', async () => {
    const asked: unknown[] = [];
    const ctx: ExecuteContext = {
      ...contextOf(mockFetch([])),
      openUploadLink: async (request) => {
        asked.push(request);
        return {
          url: 'https://gw.example/upload/s3/SECRET',
          expiresAt: '2026-12-26T10:15:00.000Z',
          size: request.size,
        };
      },
    };
    const result = await s3Plugin.execute(ctx, TOOL.createUploadLink, {
      ...linkArgs,
      content_type: 'video/mp4',
    });
    expect(asked).toEqual([
      {
        resource: 'agent-files',
        target: { bucket: 'agent-files', key: 'videos/launch.mp4', content_type: 'video/mp4' },
        size: 8_388_608,
      },
    ]);
    const answer = JSON.parse((result.content[0] as { text: string }).text) as Record<
      string,
      string
    >;
    expect(answer.command).toBe(
      "curl --fail-with-body -sS -T <file> 'https://gw.example/upload/s3/SECRET'",
    );
    expect(answer.expires_at).toBe('2026-12-26T10:15:00.000Z');
    expect(JSON.stringify(answer)).not.toContain('not-a-real-secret');
  });

  test('on a gateway without upload links, the tool says so and makes nothing', async () => {
    const result = await s3Plugin.execute(
      contextOf(mockFetch([])),
      TOOL.createUploadLink,
      linkArgs,
    );
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain(NO_UPLOAD_LINK);
  });

  test('a size beyond one S3 PUT, or not a whole number of bytes, is declined', () => {
    for (const size of [0, 1.5, 5 * 1024 ** 3 + 1, '10']) {
      const outcome = s3Plugin.parts(TOOL.createUploadLink, { ...linkArgs, size }, [EXAMPLE_FILES]);
      expect('declined' in outcome ? outcome.declined : outcome).toMatch(/^size:/);
    }
    expect(s3Plugin.parts(TOOL.createUploadLink, linkArgs, [EXAMPLE_FILES])).toEqual({
      parts: [{ type: BUCKET_TYPE, resource: 'agent-files', action: ACTION.write }],
    });
  });

  test('put streams the body to PutObject, signed UNSIGNED-PAYLOAD, with its length', async () => {
    let sent: { url: string; init: RequestInit & { duplex?: string } } | null = null;
    const fetch = (async (url: string, init: RequestInit & { duplex?: string }) => {
      sent = { url, init };
      const bytes = await new Response(init.body).arrayBuffer();
      expect(bytes.byteLength).toBe(6);
      return new Response('', { status: 200, headers: { etag: '"e1"' } });
    }) as unknown as typeof globalThis.fetch;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('abc'));
        controller.enqueue(new TextEncoder().encode('def'));
        controller.close();
      },
    });
    const answer = await s3Plugin.objectUpload.put(contextOf(fetch), {
      target: { bucket: 'agent-files', key: 'videos/launch.mp4', content_type: 'video/mp4' },
      size: 6,
      body,
    });
    expect(answer).toEqual({
      bucket: 'agent-files',
      key: 'videos/launch.mp4',
      size: 6,
      etag: '"e1"',
    });
    const { url, init } = sent!;
    expect(url).toBe(`${ENDPOINT}/agent-files/videos/launch.mp4`);
    expect(init.method).toBe('PUT');
    expect(init.body).toBeInstanceOf(ReadableStream);
    expect(init.duplex).toBe('half');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-amz-content-sha256']).toBe('UNSIGNED-PAYLOAD');
    expect(headers['content-length']).toBe('6');
    expect(headers['content-type']).toBe('video/mp4');
    expect(headers.authorization).toMatch(
      /SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date,/,
    );
    expect(JSON.stringify(headers)).not.toContain('not-a-real-secret');
  });

  test('a refused PUT is the typed failure, naming the S3 code only', async () => {
    const fetch = mockFetch([
      {
        method: 'PUT',
        url: /agent-files/,
        status: 403,
        body: '<Error><Code>AccessDenied</Code></Error>',
      },
    ]);
    await expect(
      s3Plugin.objectUpload.put(contextOf(fetch), {
        target: { bucket: 'agent-files', key: 'a.mp4' },
        size: 1,
        body: new Blob(['x']).stream(),
      }),
    ).rejects.toThrow(/s3 PUT \/agent-files\/a\.mp4 failed with HTTP 403 \(AccessDenied\)/);
  });
});

describe('base64 in put_object', () => {
  test('is checked in linear time: 16 MiB of base64 passes, a misplaced pad or a stray byte does not', () => {
    expect(isStandardBase64('q'.repeat(16 * 1024 * 1024))).toBe(true);
    expect(isStandardBase64('aGVsbG8=')).toBe(true);
    expect(isStandardBase64('aGVsbA==')).toBe(true);
    expect(isStandardBase64('')).toBe(true);
    expect(isStandardBase64('aGVsbG8')).toBe(false);
    expect(isStandardBase64('aG=sbG8=')).toBe(false);
    expect(isStandardBase64('aGVs\nbG8=')).toBe(false);
    expect(isStandardBase64('aGVsb===')).toBe(false);
    expect(isStandardBase64('aGVs-G8_')).toBe(false);
  });
});
