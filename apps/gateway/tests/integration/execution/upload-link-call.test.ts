/**
 * An upload link through the real execution door (spec §4.1 quinquies; ADR
 * an-upload-link-is-a-door-of-the-host): the s3 plugin's `create_upload_link` is decided like a
 * write of the bucket, gets `openUploadLink` (no other tool does), and answers a `curl` command
 * whose URL the instance's upload door takes once. The plugin's `put` is replaced by one that
 * reads the body and reaches nothing; the real one is tested in `upload/upload-link.test.ts`.
 */
import type { ExecuteContext, ServicePlugin } from '@vaubaan/plugin-sdk';
import s3Plugin, { BUCKET_TYPE, FIELD, TOOL, UPLOAD_TOOL } from '@vaubaan/plugin-s3';
import { afterEach, describe, expect, it } from 'vitest';

import { catalogOfPlugin } from '../../../src/server/accounts/actions-catalog';
import { serializeSecret } from '../../../src/server/accounts';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { rightsAtTrustLevels, rightsOfType, sortAccount } from '../../support/store/labels';

const HOST = 'acct.r2.cloudflarestorage.com';

describe('an upload link, made by a decided call and taken by the upload door', () => {
  let instance: ExecutionInstance;
  let accountId: string;
  let handed: { tool: string; link: boolean }[];
  let uploaded: { target: Readonly<Record<string, string>>; bytes: number }[];

  async function setup(writeTrust: 'autonomous' | 'careful'): Promise<void> {
    handed = [];
    uploaded = [];
    const recording: ServicePlugin = {
      ...s3Plugin,
      async execute(ctx: ExecuteContext, tool, args) {
        handed.push({ tool, link: ctx.openUploadLink !== undefined });
        if (tool === TOOL.createUploadLink) return s3Plugin.execute(ctx, tool, args);
        return { content: [{ type: 'text', text: `ran ${tool}` }] };
      },
      objectUpload: {
        ...s3Plugin.objectUpload,
        async put(_ctx, upload) {
          const bytes = (await new Response(upload.body).arrayBuffer()).byteLength;
          uploaded.push({ target: upload.target, bytes });
          return { key: upload.target.key, size: bytes };
        },
      },
    };
    instance = await executionInstance({ plugins: [recording] });
    const account = await instance.root.store.accounts.create({
      service: 's3',
      firstUserId: instance.ada.id,
      displayName: 'R2 acct',
      credential: serializeSecret({
        kind: 'api-key',
        fields: {
          [FIELD.endpoint]: `https://${HOST}`,
          [FIELD.region]: 'auto',
          [FIELD.accessKeyId]: 'AKIDEXAMPLE',
          [FIELD.secretAccessKey]: 'not-a-real-secret',
        },
        metadata: {},
      }),
    });
    accountId = account.id;
    await instance.root.store.accounts.syncDiscoveredResources(accountId, [
      { ref: HOST, displayName: HOST, level: 'account', parentRef: null },
      { ref: 'agent-files', displayName: 'agent-files', level: BUCKET_TYPE, parentRef: HOST },
    ]);
    const rights = rightsAtTrustLevels(catalogOfPlugin(instance.root.registry.get('s3')!.plugin), {
      's3.object-list': 'autonomous',
      's3.object-write': writeTrust,
      's3.read-link': 'autonomous',
      's3.object-delete': 'autonomous',
    });
    sortAccount(instance.root.store, accountId, {
      labels: {
        files: {
          when: ['name *'],
          rights: rightsOfType(rights, s3Plugin, BUCKET_TYPE),
          level: BUCKET_TYPE,
        },
      },
    });
  }
  afterEach(async () => {
    await instance.close();
  });

  async function mission(): Promise<IssuedMission> {
    const issued = await instance.root.missions.service.issue(instance.ada, {
      name: 'Sends videos',
      accounts: [{ account_id: accountId, labels: ['files'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    return { mission: issued.mission, token: issued.token.secret, prefix: issued.token.prefix };
  }

  it('gives openUploadLink to the link tool only, and the door takes the curl once', async () => {
    await setup('autonomous');
    const issued = await mission();
    await instance.call(issued, TOOL.listObjects, { bucket: 'agent-files' });
    const answer = await instance.call(issued, TOOL.createUploadLink, {
      bucket: 'agent-files',
      key: 'videos/launch.mp4',
      size: 5,
      content_type: 'video/mp4',
    });
    expect(answer.error).toBeUndefined();
    expect(handed).toEqual([
      { tool: TOOL.listObjects, link: false },
      { tool: TOOL.createUploadLink, link: true },
    ]);
    const text = (answer.result as { content: { text: string }[] }).content[0]!.text;
    const { command } = JSON.parse(text) as { command: string };
    const url = /'(https:\/\/[^']+)'/.exec(command)![1]!;
    expect(url.startsWith(`${new URL('/upload/s3/', url).href}`)).toBe(true);

    const put = () =>
      instance.root.upload.handle(
        new Request(url, { method: 'PUT', body: 'hello', headers: { 'content-length': '5' } }),
      );
    const first = await put();
    expect(first.status).toBe(200);
    expect(uploaded).toEqual([
      {
        target: { bucket: 'agent-files', key: 'videos/launch.mp4', content_type: 'video/mp4' },
        bytes: 5,
      },
    ]);
    expect((await put()).status).toBe(410);

    const entries = await instance.root.store.audit.list({ kind: 'call' });
    const tools = entries.map((e) => (e.kind === 'call' ? e.tool : null));
    expect(tools).toEqual(expect.arrayContaining([TOOL.createUploadLink, UPLOAD_TOOL]));
  });

  it('asks the person first when the right says so: no link is made before the yes', async () => {
    await setup('careful');
    const issued = await mission();
    const answer = await instance.call(issued, TOOL.createUploadLink, {
      bucket: 'agent-files',
      key: 'videos/launch.mp4',
      size: 5,
    });
    expect(answer.error?.data).toMatchObject({ code: 'approval-required' });
    expect(handed).toEqual([]);
  });
});
