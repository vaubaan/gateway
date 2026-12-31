/**
 * A deploy link through the real door (intent "Deploy an edge function from a file on the agent's
 * disk, its bytes never through the model"; spec §4.1 quinquies): the Supabase plugin's link takes
 * one PUT of exactly its size within 15 minutes, which deploys the file; each deployment is one
 * audit entry under `supabase__deploy_upload`. The store is the real one; Supabase is a `fetch`
 * that reads the multipart body.
 */
import { createHash } from 'node:crypto';

import { MemoryAuditWriter, type CallRequest, type MissionContext } from '@vaubaan/gateway-core';
import { PluginRegistry, type CredentialSecret } from '@vaubaan/plugin-sdk';
import supabasePlugin, { DEPLOY_UPLOAD_TOOL } from '@vaubaan/plugin-supabase';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ResolvedCredential } from '../../../src/server/accounts/credentials.ts';
import { silentLogger } from '../../../src/server/logging/index.ts';
import type { Store } from '../../../src/server/store/index.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import { createUploadLinkMaker, UploadDoor } from '../../../src/server/upload/index.ts';
import { openTestStore } from '../../support/store/testing.ts';

const REF = 'tlqgxnezmthbpzhdwxgi';
const credential: CredentialSecret = {
  kind: 'api-key',
  fields: { access_token: 'sbp_access' },
  metadata: {},
};
const mission = { id: 'mis_1', status: 'active' };
const ctx = {
  mission: { id: 'mis_1' },
  token: { id: 'tok_1', prefix: 'vbn_x', name: 'laptop' },
} as unknown as MissionContext;
const call = { tool: 'supabase__create_deploy_link', agent_label: 'cli' } as unknown as CallRequest;
const target = {
  project_ref: REF,
  slug: 'studio',
  entrypoint_path: 'index.ts',
  verify_jwt: 'false',
};

describe('a Supabase deploy link through the upload door', () => {
  let store: Store;
  let clock: ManualClock;
  let audit: MemoryAuditWriter;
  /** The multipart files Supabase received, one per deployment. */
  let deployed: { url: string; name: string; bytes: Uint8Array }[];
  let door: UploadDoor;
  let link: (size: number) => Promise<{ url: string }>;

  const supabaseFetch = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const body = await new Response(init.body).arrayBuffer();
    const form = await new Response(body, {
      headers: { 'content-type': headers['content-type']! },
    }).formData();
    const file = form.get('file') as File;
    deployed.push({ url, name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    return new Response(JSON.stringify({ slug: 'studio', version: 12, status: 'ACTIVE' }), {
      status: 201,
    });
  }) as unknown as typeof fetch;

  beforeEach(() => {
    clock = new ManualClock('2026-12-31T19:00:00.000Z');
    store = openTestStore({ clock }).store;
    audit = new MemoryAuditWriter();
    deployed = [];
    const makeLink = createUploadLinkMaker({
      links: store.uploadLinks,
      publicUrl: new URL('https://gw.example/'),
      clock,
    });
    link = (size) => makeLink(ctx, call, 'acc_1', 'supabase')({ resource: REF, target, size });
    door = new UploadDoor({
      registry: new PluginRegistry([supabasePlugin]),
      links: store.uploadLinks,
      missions: { getById: async (id) => (id === mission.id ? (mission as never) : null) },
      credentials: {
        resolve: async () =>
          ({ plugin: supabasePlugin, credential }) as unknown as ResolvedCredential,
        contextOf: (_resolved, signal) => ({ credential, fetch: supabaseFetch, signal }),
      },
      admission: { clientOf: () => ({ ip: '203.0.113.9', user_agent: 'curl/8.5.0' }) },
      audit,
      clock,
      logger: silentLogger,
    });
  });
  afterEach(() => store.close());

  const put = (url: string, body: Uint8Array<ArrayBuffer>, length = String(body.byteLength)) =>
    door.handle(new Request(url, { method: 'PUT', body, headers: { 'content-length': length } }));

  it("deploys the file with one PUT and prints Supabase's answer with the SHA-256 received; one audit entry", async () => {
    const file = new TextEncoder().encode('export default () => new Response("ok");\n');
    const made = await link(file.byteLength);
    expect(made.url).toMatch(/^https:\/\/gw\.example\/upload\/supabase\/[A-Za-z0-9_-]{43}$/);
    const answer = await put(made.url, file);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({
      slug: 'studio',
      version: 12,
      status: 'ACTIVE',
      received_file: {
        name: 'index.ts',
        size_bytes: file.byteLength,
        sha256: createHash('sha256').update(file).digest('hex'),
      },
    });
    expect(deployed).toEqual([
      {
        url: `https://api.supabase.com/v1/projects/${REF}/functions/deploy?slug=studio`,
        name: 'index.ts',
        bytes: file,
      },
    ]);
    expect(audit.calls).toHaveLength(1);
    expect(audit.calls[0]).toMatchObject({
      mission_id: 'mis_1',
      resource_ref: REF,
      tool: DEPLOY_UPLOAD_TOOL,
      decision: 'allowed',
      request_bytes: file.byteLength,
      upstream_error: null,
    });
  });

  it('a second PUT deploys nothing', async () => {
    const made = await link(3);
    expect((await put(made.url, new Uint8Array([97, 98, 99]))).status).toBe(200);
    expect((await put(made.url, new Uint8Array([97, 98, 99]))).status).toBe(410);
    expect(deployed).toHaveLength(1);
    expect(audit.calls).toHaveLength(1);
  });

  it('a PUT after 15 minutes deploys nothing', async () => {
    const made = await link(3);
    clock.advance(15 * 60 * 1000);
    expect((await put(made.url, new Uint8Array(3))).status).toBe(410);
    expect(deployed).toHaveLength(0);
  });

  it('a body of another size deploys nothing', async () => {
    const made = await link(3);
    expect((await put(made.url, new Uint8Array(4))).status).toBe(400);
    expect((await put(made.url, new Uint8Array(2))).status).toBe(400);
    expect(deployed).toHaveLength(0);
  });
});
