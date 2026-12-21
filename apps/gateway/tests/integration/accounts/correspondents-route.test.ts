/**
 * The correspondent labels of an SDK 5.x account edited over HTTP (spec §2.3, §4.4;
 * `correspondents.ts`): `GET` / `POST /api/accounts/<id>/correspondents`, `PATCH` / `DELETE
 * …/<labelId>`, over the real composition root, on the 5.x fixture plugin `post`
 * (`support/accounts/post-plugin.ts`, Gmail's former shape). It leaves with the 5.x removal,
 * with the 5.x code of the route; the SDK 6 path is `correspondents-sorted-route.test.ts`.
 *
 * What is proven here:
 *
 *   - a label is created with its patterns and its addresses by hand, listed, updated, and
 *     deleted; each write answers the list after it and is audited;
 *   - a label a running mission's permission lines name (`post[partners].send-to`) is listed
 *     with that mission, and is neither renamed nor deleted while they name it; its patterns
 *     may change, and the mission still reads it;
 *   - an account whose plugin has no correspondents, and a caller who owns nothing, read 404,
 *     and nothing is written.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CorrespondentsView } from '../../../src/server/accounts/correspondents';
import type { GatewayRoot } from '../../../src/server/compose/root';
import type { UserRecord } from '../../../src/server/store/types';
import { buildRoot } from '../../../src/server/compose/root';
import { LEVEL, POST, postPlugin } from '../../support/accounts/post-plugin';
import { seedAccount } from '../../support/missions/testing';
import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';
import { heldBy } from '../../support/store/labels';
import {
  seedInstance,
  sessionHeaders,
  testRootDeps,
  type SeededInstance,
} from '../missions/support';

describe("a mailbox's correspondent labels over HTTP", () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;
  let postId: string;

  beforeEach(async () => {
    root = await buildRoot({ ...testRootDeps(), bundled: [...REPOSITORY_PLUGINS, postPlugin()] });
    seeded = await seedInstance(root);
    const post = await seedAccount(root.store, {
      service: POST,
      firstUserId: seeded.ada.id,
      displayName: 'Post main',
      resources: [],
    });
    postId = post.account.id;
  });
  afterEach(async () => {
    await root.close();
  });

  const url = (accountId: string, labelId?: string) =>
    `${root.config.publicUrl.origin}/api/accounts/${accountId}/correspondents${labelId ? `/${labelId}` : ''}`;

  async function call(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    body?: unknown,
    { labelId, accountId = postId, user = seeded.ada } = {} as {
      labelId?: string;
      accountId?: string;
      user?: UserRecord;
    },
  ): Promise<{ status: number; body: CorrespondentsView & { message?: string } }> {
    const headers = await sessionHeaders(root, user, { 'content-type': 'application/json' });
    const request = new Request(url(accountId, labelId), {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const { handlers } = root.accounts;
    const response =
      method === 'GET'
        ? await handlers.correspondents(request, accountId)
        : method === 'POST'
          ? await handlers.createCorrespondent(request, accountId)
          : method === 'PATCH'
            ? await handlers.updateCorrespondent(request, accountId, labelId ?? '')
            : await handlers.deleteCorrespondent(request, accountId, labelId ?? '');
    return { status: response.status, body: (await response.json()) as never };
  }

  const labelChanges = async () =>
    (await root.store.audit.list({ kind: 'admin' })).filter(
      (entry) => entry.kind === 'admin' && entry.act === 'account-label-changed',
    ).length;

  it('creates, lists, updates and deletes a label, each write audited', async () => {
    const created = await call('POST', {
      type: LEVEL,
      name: 'Partners',
      pattern: '*@vendor.com, *@vendor.fr',
      identifiers: ['CEO@partner.example', ''],
    });
    expect(created.status).toBe(201);
    expect(created.body.parts[0]!.word).toEqual({ one: 'correspondent', other: 'correspondents' });
    expect(created.body.parts[0]!.labels).toEqual([
      {
        id: expect.any(String) as string,
        name: 'partners',
        pattern: '*@vendor.com, *@vendor.fr',
        identifiers: ['ceo@partner.example'],
        named_by: [],
        editable: true,
        rights_link: null,
      },
    ]);
    const id = created.body.parts[0]!.labels[0]!.id;

    const listed = await call('GET');
    expect(listed.status).toBe(200);
    expect(listed.body.parts[0]!.labels.map((l) => l.name)).toEqual(['partners']);

    const updated = await call('PATCH', { name: 'vendors', pattern: null }, { labelId: id });
    expect(updated.status).toBe(200);
    expect(updated.body.parts[0]!.labels).toEqual([
      expect.objectContaining({ id, name: 'vendors', pattern: null }),
    ]);

    const deleted = await call('DELETE', undefined, { labelId: id });
    expect(deleted.status).toBe(200);
    expect(deleted.body.parts[0]!.labels).toEqual([]);
    expect(await labelChanges()).toBe(3);
  });

  it('keeps the name of a label a running mission names, and lets its patterns change', async () => {
    const created = await call('POST', { type: LEVEL, name: 'partners', pattern: '*@vendor.com' });
    const id = created.body.parts[0]!.labels[0]!.id;
    const issued = await root.missions.service.issue(seeded.ada, {
      name: 'Mail to partners',
      accounts: [heldBy(root.store, postId, 'all', { 'post[partners].send-to': 'auto' })],
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const mission = { id: issued.mission.id, name: 'Mail to partners' };

    expect((await call('GET')).body.parts[0]!.labels[0]?.named_by).toEqual([mission]);
    const renamed = await call('PATCH', { name: 'vendors' }, { labelId: id });
    expect(renamed.status).toBe(400);
    expect(renamed.body.message).toMatch(
      /"Mail to partners" are written with "partners": to rename the label/,
    );
    const deleted = await call('DELETE', undefined, { labelId: id });
    expect(deleted.status).toBe(400);
    expect(deleted.body.message).toMatch(/then delete the label\./);

    const widened = await call('PATCH', { pattern: '*@vendor.com, *@vendor.fr' }, { labelId: id });
    expect(widened.status).toBe(200);
    expect(widened.body.parts[0]!.labels[0]).toMatchObject({
      name: 'partners',
      named_by: [mission],
    });
    const after = await root.store.missions.getById(issued.mission.id);
    expect(after?.lines.map((l) => l.riskId)).toContain('post[partners].send-to');
  });

  it('deletes a label an old holding still points at: the holding lets it go, missions and keys untouched', async () => {
    const created = await call('POST', { type: LEVEL, name: 'partners', pattern: '*@vendor.com' });
    const id = created.body.parts[0]!.labels[0]!.id;
    const issued = await root.missions.service.issue(seeded.ada, {
      name: 'Mail out',
      accounts: [heldBy(root.store, postId, 'all', { 'post.send-to': 'auto' })],
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const { db } = root.store;
    // An old holding (0048) as a gateway before Lot 8 keeps it until the next release (P679).
    db.prepare(
      `INSERT INTO mission_holdings (id, mission_id, account_id, position, label_id, unlabelled)
       VALUES ('old-holding', ?, ?, 1, ?, 0)`,
    ).run(issued.mission.id, postId, id);
    const rows = (table: string) =>
      JSON.stringify(db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
    const before = { missions: rows('missions'), tokens: rows('mission_tokens') };

    const deleted = await call('DELETE', undefined, { labelId: id });
    expect(deleted.status).toBe(200);
    expect(deleted.body.parts[0]!.labels).toEqual([]);
    expect(
      db.prepare(`SELECT label_id FROM mission_holdings WHERE id = 'old-holding'`).get(),
    ).toEqual({ label_id: null });
    expect({ missions: rows('missions'), tokens: rows('mission_tokens') }).toEqual(before);
  });

  it('refuses a pattern leaving addresses out with "!", and a name a permission cannot carry', async () => {
    const excluded = await call('POST', { type: LEVEL, name: 'others', pattern: '*, !boss@x.com' });
    expect(excluded.status).toBe(400);
    expect(excluded.body.message).toMatch(/leaving names out with "!" is not offered/);
    const unlabelled = await call('POST', { type: LEVEL, name: 'unlabelled', pattern: '*@x.com' });
    expect(unlabelled.status).toBe(400);
    expect((await call('GET')).body.parts[0]!.labels).toEqual([]);
  });

  it('reads 404 on an account with no correspondents, and for a caller who owns nothing', async () => {
    const github = await call(
      'POST',
      { type: LEVEL, name: 'web' },
      { accountId: seeded.github.account.id },
    );
    expect(github.status).toBe(404);
    expect((await call('GET', undefined, { accountId: seeded.github.account.id })).status).toBe(
      404,
    );
    const stranger = await root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|stranger',
      email: 'stranger@example.com',
    });
    expect((await call('GET', undefined, { user: stranger })).status).toBe(404);
    expect((await call('POST', { type: LEVEL, name: 'partners' }, { user: stranger })).status).toBe(
      404,
    );
    expect((await call('GET')).body.parts[0]!.labels).toEqual([]);
    expect(await labelChanges()).toBe(0);
  });
});
