/**
 * `get_function_body` (intent "Read back the source files a function runs, file by file"): it
 * asks Supabase for the deployed sources in multipart, as `supabase functions download --use-api`
 * does, and answers each file's path, size and SHA-256, never its content. `SOURCES` has the shape
 * Supabase answered on 2027-01-01 (P1070, a throwaway function on vaubaan-website): a `metadata`
 * field, then each file named by its `filename`, prefixed `source/`, no `Supabase-Path`. The CLI's
 * other spellings (supabase/cli apps/cli/src/shared/functions/download.ts) are read too.
 */
import { createHash } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import type { CredentialSecret, ExecuteContext, Resource } from '@vaubaan/plugin-sdk';
import { executeContextOf, mockFetch } from '@vaubaan/plugin-sdk/testing';

import underTest, { SUPABASE_API_BASE } from '../../src/index.ts';
import { describeSources } from '../../src/function-sources.ts';
import { supabasePlugin } from './naming-project.ts';
import { resultJson, resultText } from './support.ts';

const REF = 'tlqgxnezmthbpzhdwxgi';
const BODY_URL = `${SUPABASE_API_BASE}/projects/${REF}/functions/studio/body`;
const project: Resource = { service: 'supabase', ref: REF, displayName: 'Acme / app' };
const credential: CredentialSecret = {
  kind: 'api-key',
  fields: { access_token: 'sbp_access' },
  metadata: {},
};
const ctx = (fetch: typeof globalThis.fetch): ExecuteContext =>
  executeContextOf(underTest, { credential, fetch, resources: [project] });

const B = 'X-BOUNDARY-42';
const MULTIPART = `multipart/form-data; boundary=${B}`;
const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

/** A multipart answer : each part its header lines and its body, closed by the final boundary. */
function multipart(parts: { headers: string[]; body: string }[]): string {
  return (
    parts.map((p) => `--${B}\r\n${p.headers.join('\r\n')}\r\n\r\n${p.body}\r\n`).join('') +
    `--${B}--\r\n`
  );
}

const INDEX = 'import { x } from "./lib/util.ts";\nDeno.serve(() => new Response("—é"));\n';
const UTIL = `export const x = "--${B}-not-a-boundary";\n`;
const SOURCES = multipart([
  {
    headers: ['Content-Disposition: form-data; name="metadata"', 'Content-Type: application/json'],
    body: JSON.stringify({
      deployment_id: 'x_1',
      module_count: 2,
      deno2_entrypoint_path: 'source/index.ts',
    }),
  },
  {
    headers: [
      'Content-Disposition: form-data; name="file"; filename="source/index.ts"',
      'Content-Type: text/plain',
    ],
    body: INDEX,
  },
  {
    headers: [
      'Content-Disposition: form-data; name="file"; filename="source/lib/util.ts"',
      'Content-Type: text/plain',
    ],
    body: UTIL,
  },
]);

describe('get_function_body — the deployed source files, file by file', () => {
  test('asks in multipart and answers each file path, size and SHA-256, never the content', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: BODY_URL,
        headers: { 'content-type': MULTIPART },
        body: SOURCES,
        times: 1,
      },
    ]);
    const result = await supabasePlugin.execute(ctx(fetch), 'supabase__get_function_body', {
      project_ref: REF,
      function_slug: 'studio',
    });
    expect(result.isError).toBeFalsy();
    expect(fetch.calls[0]!.headers.accept).toBe('multipart/form-data');
    const text = resultText(result);
    expect(text).not.toContain('Deno.serve');
    expect(text).not.toContain('not-a-boundary');
    expect(resultJson(result)).toEqual({
      entrypoint_path: 'source/index.ts',
      files: [
        { name: 'source/index.ts', size_bytes: Buffer.byteLength(INDEX), sha256: sha(INDEX) },
        { name: 'source/lib/util.ts', size_bytes: Buffer.byteLength(UTIL), sha256: sha(UTIL) },
      ],
    });
  });

  test('when Supabase cannot unbundle, answers the bundle size and SHA-256 with its reason', async () => {
    const bundle = 'ESZIP2.3\u0000\u0001binary';
    const fetch = mockFetch([
      {
        method: 'GET',
        url: BODY_URL,
        status: 400,
        respond: (call) => {
          expect(call.headers.accept).toBe('multipart/form-data');
          return { message: 'Failed to unbundle function' };
        },
        times: 1,
      },
      {
        method: 'GET',
        url: BODY_URL,
        headers: { 'content-type': 'application/octet-stream' },
        body: bundle,
        times: 1,
      },
    ]);
    const result = await supabasePlugin.execute(ctx(fetch), 'supabase__get_function_body', {
      project_ref: REF,
      function_slug: 'studio',
    });
    expect(result.isError).toBeFalsy();
    expect(fetch.calls[1]!.headers.accept).toBe('*/*');
    const answer = resultJson(result) as { files: unknown; reason: string; bundle: unknown };
    expect(answer.files).toBeNull();
    expect(answer.reason).toContain('HTTP 400');
    expect(answer.reason).toContain('Failed to unbundle function');
    expect(answer.bundle).toEqual({
      size_bytes: Buffer.byteLength(bundle),
      sha256: sha(bundle),
      content_type: 'application/octet-stream',
    });
    expect(resultText(result)).not.toContain('ESZIP');
  });

  test('a 200 that is not multipart is described as the bundle, with the media type Supabase gave', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: BODY_URL,
        headers: { 'content-type': 'application/octet-stream' },
        body: 'EZBR…',
        times: 1,
      },
    ]);
    const result = await supabasePlugin.execute(ctx(fetch), 'supabase__get_function_body', {
      project_ref: REF,
      function_slug: 'studio',
    });
    expect(fetch.calls).toHaveLength(1);
    expect(resultJson(result)).toEqual({
      files: null,
      reason: 'Supabase answered application/octet-stream, not the source files.',
      bundle: {
        size_bytes: Buffer.byteLength('EZBR…'),
        sha256: sha('EZBR…'),
        content_type: 'application/octet-stream',
      },
    });
  });

  test('a missing function is an error, with no second request', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: BODY_URL, status: 404, body: { message: 'Function not found' } },
    ]);
    await expect(
      supabasePlugin.execute(ctx(fetch), 'supabase__get_function_body', {
        project_ref: REF,
        function_slug: 'studio',
      }),
    ).rejects.toThrow(/HTTP 404/);
    expect(fetch.calls).toHaveLength(1);
  });
});

describe('describeSources — the multipart reading, byte for byte', () => {
  test('hashes the exact bytes of a binary part, CR and LF included', () => {
    const head = new TextEncoder().encode(
      `--${B}\r\nContent-Disposition: form-data; name="file"; filename="blob.bin"\r\n\r\n`,
    );
    const data = Uint8Array.from([0, 255, 13, 10, 45, 45, 0x80, 13, 10]);
    const tail = new TextEncoder().encode(`\r\n--${B}--\r\n`);
    const bytes = new Uint8Array([...head, ...data, ...tail]);
    expect(describeSources(bytes, MULTIPART, 'GET body')).toEqual({
      entrypoint_path: null,
      files: [{ name: 'blob.bin', size_bytes: data.byteLength, sha256: sha(data) }],
    });
  });

  test('names a file by Supabase-Path first, else by an RFC 5987 filename*, as the CLI does', () => {
    const body = multipart([
      {
        headers: [
          'Content-Disposition: form-data; name="file"; filename="index.ts"',
          'Supabase-Path: source/index.ts',
        ],
        body: 'a',
      },
      {
        headers: [
          `Content-Disposition: form-data; name="file"; filename*=UTF-8''lib%2F%C3%A9t%C3%A9.ts`,
        ],
        body: 'b',
      },
    ]);
    expect(
      describeSources(new TextEncoder().encode(body), MULTIPART, 'GET body').files.map(
        (f) => f.name,
      ),
    ).toEqual(['source/index.ts', 'lib/été.ts']);
  });

  test('takes entrypoint_path when the metadata has no deno2_entrypoint_path, and a quoted boundary', () => {
    const body = multipart([
      {
        headers: ['Content-Disposition: form-data; name="metadata"'],
        body: '{"entrypoint_path":"index.ts"}',
      },
    ]);
    expect(
      describeSources(
        new TextEncoder().encode(body),
        `multipart/form-data; boundary="${B}"`,
        'GET body',
      ),
    ).toEqual({ entrypoint_path: 'index.ts', files: [] });
  });

  test.each([
    ['no boundary in the media type', 'multipart/form-data', multipart([]), 'names no boundary'],
    ['no opening boundary', MULTIPART, 'garbage', 'no opening boundary'],
    [
      'no closing boundary',
      MULTIPART,
      `--${B}\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\nabc`,
      'no closing boundary',
    ],
    [
      'metadata not JSON',
      MULTIPART,
      multipart([{ headers: ['Content-Disposition: form-data; name="metadata"'], body: '{' }]),
      'not JSON',
    ],
    [
      'a bad filename*',
      MULTIPART,
      multipart([
        {
          headers: [`Content-Disposition: form-data; name="file"; filename*=latin1''a`],
          body: 'x',
        },
      ]),
      'filename* is malformed',
    ],
  ])('refuses %s', (_label, contentType, body, message) => {
    expect(() => describeSources(new TextEncoder().encode(body), contentType, 'GET body')).toThrow(
      message,
    );
  });
});
