/**
 * The deploy link (intent "Deploy an edge function from a file on the agent's disk, its bytes
 * never through the model"): `create_deploy_link` asks the host for a one-time upload link,
 * decided as `deploy_function`; the link's one `PUT` reaches `putSupabaseDeploy`, which streams
 * the file inside the multipart body of `POST /functions/deploy` and answers Supabase's answer
 * with the size and SHA-256 of what it received. The door itself (one use, the size, the
 * mission, the audit) is the host's: apps/gateway/tests/integration/upload/upload-link.test.ts.
 */
import { createHash } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import type {
  CredentialSecret,
  ExecuteContext,
  ObjectUpload,
  Resource,
  UploadLinkRequest,
} from '@vaubaan/plugin-sdk';
import { executeContextOf, mockFetch } from '@vaubaan/plugin-sdk/testing';

import underTest, { DEPLOY_UPLOAD_TOOL, SUPABASE_API_BASE, TOOL } from '../../src/index.ts';
import { NO_UPLOAD_LINK } from '../../src/execute.ts';
import { putSupabaseDeploy } from '../../src/functions.ts';
import { supabasePlugin } from './naming-project.ts';
import { resultText } from './support.ts';

const REF = 'tlqgxnezmthbpzhdwxgi';
const project: Resource = { service: 'supabase', ref: REF, displayName: 'Acme / app' };
const credential: CredentialSecret = {
  kind: 'api-key',
  fields: { access_token: 'sbp_access' },
  metadata: {},
};
const LINK_URL = 'https://gw.example/upload/supabase/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const EXPIRES = '2026-12-31T20:15:00.000Z';

/** A context whose host makes links, recording each request. */
function linkCtx(fetch: typeof globalThis.fetch, asked: UploadLinkRequest[]): ExecuteContext {
  return {
    ...executeContextOf(underTest, { credential, fetch, resources: [project] }),
    openUploadLink: async (request) => {
      asked.push(request);
      return { url: LINK_URL, expiresAt: EXPIRES, size: request.size };
    },
  };
}

/** A body that arrives in several chunks, as a PUT does. */
function streamOf(bytes: Uint8Array, chunk = 7): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.byteLength) return controller.close();
      controller.enqueue(bytes.slice(at, at + chunk));
      at += chunk;
    },
  });
}

describe('create_deploy_link', () => {
  test('asks the host for a link to the function, of the announced size, and answers the curl command', async () => {
    const fetch = mockFetch([]);
    const asked: UploadLinkRequest[] = [];
    const result = await supabasePlugin.execute(linkCtx(fetch, asked), TOOL.createDeployLink, {
      project_ref: REF,
      slug: 'studio',
      entrypoint_path: 'index.ts',
      verify_jwt: false,
      size: 164982,
    });
    expect(result.isError).toBeFalsy();
    expect(asked).toEqual([
      {
        resource: REF,
        target: {
          project_ref: REF,
          slug: 'studio',
          entrypoint_path: 'index.ts',
          verify_jwt: 'false',
        },
        size: 164982,
      },
    ]);
    const answer = JSON.parse(resultText(result)) as Record<string, unknown>;
    expect(answer.command).toBe(`curl --fail-with-body -sS -T <file> '${LINK_URL}'`);
    expect(answer).toMatchObject({ slug: 'studio', size: 164982, expires_at: EXPIRES });
    expect(fetch.calls).toEqual([]);
  });

  test('on a gateway without upload links, says so and names deploy_function', async () => {
    const fetch = mockFetch([]);
    const ctx = executeContextOf(underTest, { credential, fetch, resources: [project] });
    const result = await supabasePlugin.execute(ctx, TOOL.createDeployLink, {
      project_ref: REF,
      slug: 'studio',
      entrypoint_path: 'index.ts',
      size: 10,
    });
    expect(result.isError).toBe(true);
    expect(resultText(result)).toBe(NO_UPLOAD_LINK);
  });

  test.each<[string, Record<string, unknown>, string]>([
    [
      'a path leaving the function',
      { entrypoint_path: '../index.ts', size: 10 },
      'entrypoint_path',
    ],
    ['a quote in the path', { entrypoint_path: 'a".ts', size: 10 }, 'entrypoint_path'],
    ['no size', { entrypoint_path: 'index.ts' }, 'size'],
    ['a size past 20 MiB', { entrypoint_path: 'index.ts', size: 20 * 1024 * 1024 + 1 }, 'size'],
    [
      'verify_jwt not a boolean',
      { entrypoint_path: 'index.ts', size: 10, verify_jwt: 'no' },
      'verify_jwt',
    ],
  ])('refuses %s, and makes no link', async (_what, args, field) => {
    const asked: UploadLinkRequest[] = [];
    const result = await supabasePlugin.execute(
      linkCtx(mockFetch([]), asked),
      TOOL.createDeployLink,
      { project_ref: REF, slug: 'studio', ...args },
    );
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain(`${field}:`);
    expect(asked).toEqual([]);
  });

  test('declares the link and its audited upload to the host', () => {
    expect(underTest.objectUpload?.linkTool).toBe(TOOL.createDeployLink);
    expect(underTest.objectUpload?.uploadTool).toBe(DEPLOY_UPLOAD_TOOL);
  });
});

describe('putSupabaseDeploy — the PUT of a deploy link', () => {
  const content = 'export default () => "--x — é";\n';
  const bytes = new TextEncoder().encode(content);
  const upload = (target: Record<string, string>, body = streamOf(bytes)): ObjectUpload => ({
    target,
    size: bytes.byteLength,
    body,
  });
  const target = {
    project_ref: REF,
    slug: 'studio',
    entrypoint_path: 'index.ts',
    verify_jwt: 'false',
  };

  test('streams the file as the entrypoint of a multipart deploy, and answers what it received', async () => {
    let sent: { url: string; headers: Record<string, string>; body: Uint8Array } | null = null;
    const fetch = (async (url: string, init: RequestInit) => {
      const body = new Uint8Array(await new Response(init.body).arrayBuffer());
      sent = { url, headers: init.headers as Record<string, string>, body };
      return new Response(JSON.stringify({ version: 12, status: 'ACTIVE' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;
    const answer = await putSupabaseDeploy({ credential, fetch }, upload(target));

    const request = sent!;
    expect(request.url).toBe(`${SUPABASE_API_BASE}/projects/${REF}/functions/deploy?slug=studio`);
    expect(request.headers.authorization).toBe('Bearer sbp_access');
    expect(Number(request.headers['content-length'])).toBe(request.body.byteLength);
    const form = await new Response(request.body, {
      headers: { 'content-type': request.headers['content-type']! },
    }).formData();
    expect(JSON.parse(String(form.get('metadata')))).toEqual({
      entrypoint_path: 'index.ts',
      verify_jwt: false,
    });
    const file = form.get('file') as File;
    expect(file.name).toBe('index.ts');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);

    expect(answer).toEqual({
      version: 12,
      status: 'ACTIVE',
      received_file: {
        name: 'index.ts',
        size_bytes: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      },
    });
  });

  test("a Supabase refusal fails the upload with Supabase's words", async () => {
    const fetch = (async (_url: string, init: RequestInit) => {
      await new Response(init.body).arrayBuffer();
      return new Response('{"message":"Function size exceeds limit"}', { status: 400 });
    }) as typeof globalThis.fetch;
    await expect(putSupabaseDeploy({ credential, fetch }, upload(target))).rejects.toThrow(
      /HTTP 400: \{"message":"Function size exceeds limit"\}/,
    );
  });

  test('a target that names no valid function sends nothing', async () => {
    const fetch = mockFetch([]);
    await expect(
      putSupabaseDeploy({ credential, fetch }, upload({ ...target, slug: '../x' })),
    ).rejects.toThrow(/names no valid function/);
    expect(fetch.calls).toEqual([]);
  });
});
