/**
 * The upload link door (spec §4.1 quinquies; ADR an-upload-link-is-a-door-of-the-host): a link
 * made for one call takes one PUT of exactly its size within 15 minutes, streamed to the s3
 * plugin's `put`, and each upload is one audit entry. The store is the real one (migration
 * 0086); the service is a `fetch` that reads the body as S3 would.
 */
import v8 from 'node:v8';
import vm from 'node:vm';

import { MemoryAuditWriter, type CallRequest, type MissionContext } from '@vaubaan/gateway-core';
import { PluginRegistry, type CredentialSecret } from '@vaubaan/plugin-sdk';
import s3Plugin, { FIELD, UPLOAD_TOOL } from '@vaubaan/plugin-s3';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ResolvedCredential } from '../../../src/server/accounts/credentials.ts';
import { silentLogger } from '../../../src/server/logging/index.ts';
import type { Store } from '../../../src/server/store/index.ts';
import { ManualClock } from '../../../src/server/store/clock.ts';
import {
  createUploadLinkMaker,
  secretHashOf,
  UploadDoor,
  type UploadLinkMaker,
} from '../../../src/server/upload/index.ts';
import { openTestStore } from '../../support/store/testing.ts';

const PUBLIC_URL = new URL('https://gw.example/');
const ENDPOINT = 'https://acct.r2.cloudflarestorage.com';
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

/** What the service received: one entry per PUT that reached it, with the bytes it read. */
interface Received {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly bytes: number;
}

const mission = { id: 'mis_1', status: 'active' as string };
const ctx = {
  mission: { id: 'mis_1' },
  token: { id: 'tok_1', prefix: 'vbn_x', name: 'laptop' },
} as unknown as MissionContext;
const call = { tool: 's3__create_upload_link', agent_label: 'cli' } as unknown as CallRequest;

describe('upload link door', () => {
  let store: Store;
  let clock: ManualClock;
  let audit: MemoryAuditWriter;
  let received: Received[];
  let accountActive: boolean;
  let door: UploadDoor;
  let makeLink: UploadLinkMaker;
  /** The service's answer to a PUT (a 403 to try a refusal). */
  let serviceStatus: number;
  /** Called at each chunk the service reads (the memory measure). */
  let onChunk: (() => void) | null;

  const serviceFetch = (async (url: string, init: RequestInit) => {
    let bytes = 0;
    const reader = (init.body as ReadableStream<Uint8Array>).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      onChunk?.();
    }
    received.push({ url, headers: init.headers as Record<string, string>, bytes });
    return serviceStatus === 200
      ? new Response('', { status: 200, headers: { etag: '"etag-1"' } })
      : new Response('<Error><Code>AccessDenied</Code></Error>', { status: serviceStatus });
  }) as unknown as typeof fetch;

  beforeEach(() => {
    clock = new ManualClock('2026-12-29T10:00:00.000Z');
    store = openTestStore({ clock }).store;
    audit = new MemoryAuditWriter();
    received = [];
    accountActive = true;
    serviceStatus = 200;
    onChunk = null;
    mission.status = 'active';
    makeLink = createUploadLinkMaker({ links: store.uploadLinks, publicUrl: PUBLIC_URL, clock });
    door = new UploadDoor({
      registry: new PluginRegistry([s3Plugin]),
      links: store.uploadLinks,
      missions: { getById: async (id) => (id === mission.id ? (mission as never) : null) },
      credentials: {
        resolve: async () => {
          if (!accountActive) throw new Error('account revoked');
          return { plugin: s3Plugin, credential } as unknown as ResolvedCredential;
        },
        contextOf: (_resolved, signal) => ({ credential, fetch: serviceFetch, signal }),
      },
      admission: { clientOf: () => ({ ip: '203.0.113.9', user_agent: 'curl/8.5.0' }) },
      audit,
      clock,
      logger: silentLogger,
    });
  });
  afterEach(() => store.close());

  const link = (size: number) =>
    makeLink(
      ctx,
      call,
      'acc_1',
      's3',
    )({
      resource: 'agent-files',
      target: { bucket: 'agent-files', key: 'videos/launch.mp4', content_type: 'video/mp4' },
      size,
    });

  const put = (url: string, body: Uint8Array<ArrayBuffer>, length = String(body.byteLength)) =>
    door.handle(new Request(url, { method: 'PUT', body, headers: { 'content-length': length } }));

  it('makes a link of the instance, one object, 15 minutes, its secret kept as a hash only', async () => {
    const made = await link(6);
    expect(made.url).toMatch(/^https:\/\/gw\.example\/upload\/s3\/[A-Za-z0-9_-]{43}$/);
    expect(made.expiresAt).toBe('2026-12-29T10:15:00.000Z');
    const secret = made.url.split('/').at(-1)!;
    const row = await store.uploadLinks.find('s3', secretHashOf(secret));
    expect(row).toMatchObject({
      missionId: 'mis_1',
      accountId: 'acc_1',
      resourceRef: 'agent-files',
      size: 6,
      tokenId: 'tok_1',
      usedAt: null,
    });
    expect(JSON.stringify(row)).not.toContain(secret);
  });

  it('puts the object with a PUT of the announced size, streamed, and audits the upload', async () => {
    const made = await link(6);
    const answer = await put(made.url, new TextEncoder().encode('abcdef'));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({
      bucket: 'agent-files',
      key: 'videos/launch.mp4',
      size: 6,
      etag: '"etag-1"',
    });
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      url: `${ENDPOINT}/agent-files/videos/launch.mp4`,
      bytes: 6,
    });
    expect(received[0]!.headers['x-amz-content-sha256']).toBe('UNSIGNED-PAYLOAD');
    expect(audit.calls).toHaveLength(1);
    expect(audit.calls[0]).toMatchObject({
      mission_id: 'mis_1',
      token_id: 'tok_1',
      token_holder: 'laptop',
      account_id: 'acc_1',
      resource_ref: 'agent-files',
      tool: UPLOAD_TOOL,
      decision: 'allowed',
      request_bytes: 6,
      upstream_error: null,
      agent_label: 'cli',
      client_ip: '203.0.113.9',
    });
  });

  it('refuses a second PUT on the same link, and nothing reaches the bucket', async () => {
    const made = await link(3);
    expect((await put(made.url, new Uint8Array(3))).status).toBe(200);
    const second = await put(made.url, new Uint8Array(3));
    expect(second.status).toBe(410);
    expect(await second.text()).toContain('already used');
    expect(received).toHaveLength(1);
  });

  it('refuses a PUT after 15 minutes, and nothing reaches the bucket', async () => {
    const made = await link(3);
    clock.advance(15 * 60 * 1000);
    const late = await put(made.url, new Uint8Array(3));
    expect(late.status).toBe(410);
    expect(await late.text()).toContain('expired at 2026-12-29T10:15:00.000Z');
    expect(received).toHaveLength(0);
    expect(audit.calls).toHaveLength(0);
  });

  it('refuses an unknown secret, and nothing reaches the bucket', async () => {
    await link(3);
    const unknown = await put(`https://gw.example/upload/s3/${'A'.repeat(43)}`, new Uint8Array(3));
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toContain('unknown');
    expect(received).toHaveLength(0);
  });

  it('refuses a body larger or smaller than announced before reading it, and the link stays usable', async () => {
    const made = await link(3);
    const larger = await put(made.url, new Uint8Array(4));
    expect(larger.status).toBe(400);
    expect(await larger.text()).toBe(
      'This link takes exactly 3 bytes; this body declares 4. Nothing was sent.\n',
    );
    expect((await put(made.url, new Uint8Array(2))).status).toBe(400);
    expect(received).toHaveLength(0);
    expect((await put(made.url, new Uint8Array(3))).status).toBe(200);
  });

  it('stops a stream that carries more bytes than its declared length, and the service stores nothing', async () => {
    const made = await link(3);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(2));
        controller.enqueue(new Uint8Array(2));
        controller.close();
      },
    });
    const answer = await door.handle(
      new Request(made.url, {
        method: 'PUT',
        body,
        headers: { 'content-length': '3' },
        duplex: 'half',
      } as RequestInit),
    );
    expect(answer.status).toBe(400);
    expect(await answer.text()).toContain('larger than the 3 bytes announced');
    expect(received).toHaveLength(0);
    expect(audit.calls[0]).toMatchObject({ upstream_error: 'UploadBodyError' });
  });

  it('refuses a mission or an account no longer active', async () => {
    const made = await link(3);
    mission.status = 'revoked';
    expect((await put(made.url, new Uint8Array(3))).status).toBe(403);
    mission.status = 'active';
    accountActive = false;
    expect((await put(made.url, new Uint8Array(3))).status).toBe(403);
    expect(received).toHaveLength(0);
  });

  it('answers the service refusal in words, audits it, and the link is spent', async () => {
    serviceStatus = 403;
    const made = await link(3);
    const refused = await put(made.url, new Uint8Array(3));
    expect(refused.status).toBe(502);
    expect(await refused.text()).toContain('HTTP 403 (AccessDenied)');
    expect(audit.calls[0]).toMatchObject({ upstream_error: 'UpstreamAuthError (HTTP 403)' });
    expect((await put(made.url, new Uint8Array(3))).status).toBe(410);
  });

  it('streams an upload of 100 MiB with memory flat: the body is never held whole', async () => {
    const size = 100 * 1024 * 1024;
    const chunk = 1024 * 1024;
    const made = await link(size);
    let sent = 0;
    // Pulled one MiB at a time, as a socket delivers it: the source holds no more than a chunk.
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= size) {
          controller.close();
          return;
        }
        controller.enqueue(new Uint8Array(chunk).fill(0xab));
        sent += chunk;
      },
    });
    // What stays reachable, not garbage waiting for a collection: collect before each sample.
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc') as () => void;
    gc();
    const before = process.memoryUsage();
    let peakRss = before.rss;
    let peakBuffers = before.arrayBuffers;
    let chunks = 0;
    onChunk = () => {
      if (++chunks % 8 !== 0) return;
      gc();
      const now = process.memoryUsage();
      peakRss = Math.max(peakRss, now.rss);
      peakBuffers = Math.max(peakBuffers, now.arrayBuffers);
    };
    const answer = await door.handle(
      new Request(made.url, {
        method: 'PUT',
        body,
        headers: { 'content-length': String(size) },
        duplex: 'half',
      } as RequestInit),
    );
    expect(answer.status).toBe(200);
    expect(received[0]!.bytes).toBe(size);
    // Holding the body whole would keep 100 MiB reachable; streamed, a few chunks at most.
    expect(chunks).toBe(100);
    expect(peakBuffers - before.arrayBuffers).toBeLessThan(16 * 1024 * 1024);
  });

  it('takes PUT only and serves no other path', async () => {
    const made = await link(3);
    const get = await door.handle(new Request(made.url));
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toBe('PUT');
    expect((await door.handle(new Request('https://gw.example/upload/github/x'))).status).toBe(404);
  });
});
