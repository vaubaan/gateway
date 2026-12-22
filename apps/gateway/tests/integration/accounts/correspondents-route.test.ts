/**
 * The correspondent labels of a Gmail mailbox edited over HTTP (intent "Sort my correspondents
 * into labels on an SDK 6 account"; `correspondents.ts`, `correspondents-sorted.ts`): `GET` /
 * `POST /api/accounts/<id>/correspondents`, `PATCH` / `DELETE …/<labelId>`, over the real
 * composition root and the real Gmail plugin, whose correspondents are one resource type marked
 * `correspondent` under the mailbox. The shapes no repository plugin has (two correspondent
 * types, a rule only the Labels page writes, a label with rights) are in
 * `correspondents-sorted-route.test.ts`.
 *
 * What is proven here:
 *
 *   - a label is created with its patterns and its addresses by hand, listed, updated, and
 *     deleted; each write answers the list after it, is audited as a sorting edit, and writes
 *     nothing to the account labels;
 *   - a label a running mission picks is listed with that mission, keeps its picks when
 *     renamed, and is not deleted while picked; its patterns may change;
 *   - a pattern leaving addresses out and a name starting with `*` are refused, nothing written;
 *   - an account whose plugin has no correspondent type, and a caller who owns nothing, read
 *     404, and nothing is written.
 */
import { CORRESPONDENT_TYPE, gmailPlugin } from '@vaubaan/plugin-gmail';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CorrespondentsView } from '../../../src/server/accounts/correspondents';
import { labelLink } from '../../../src/server/accounts/correspondents-sorted';
import type { GatewayRoot } from '../../../src/server/compose/root';
import type { UserRecord } from '../../../src/server/store/types';
import { buildRoot } from '../../../src/server/compose/root';
import { seedAccount } from '../../support/missions/testing';
import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';
import {
  seedInstance,
  sessionHeaders,
  testRootDeps,
  type SeededInstance,
} from '../missions/support';

describe("a Gmail mailbox's correspondent labels over HTTP", () => {
  let root: GatewayRoot;
  let seeded: SeededInstance;
  let gmailId: string;

  beforeEach(async () => {
    root = await buildRoot({ ...testRootDeps(), bundled: REPOSITORY_PLUGINS });
    seeded = await seedInstance(root);
    const gmail = await seedAccount(root.store, {
      service: gmailPlugin.id,
      firstUserId: seeded.ada.id,
      displayName: 'Gmail main',
      resources: [{ ref: 'ada@example.com', displayName: 'ada@example.com' }],
    });
    gmailId = gmail.account.id;
  });
  afterEach(async () => {
    await root.close();
  });

  const url = (accountId: string, labelId?: string) =>
    `${root.config.publicUrl.origin}/api/accounts/${accountId}/correspondents${labelId ? `/${labelId}` : ''}`;

  async function call(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    body?: unknown,
    { labelId, accountId = gmailId, user = seeded.ada } = {} as {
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

  const sortingEdits = async () =>
    (await root.store.audit.list({ kind: 'admin' })).filter(
      (entry) => entry.kind === 'admin' && entry.act === 'account-sorting-changed',
    ).length;
  const accountLabels = (id: string) =>
    root.store.db
      .prepare<[string], { n: number }>(
        "SELECT COUNT(*) AS n FROM account_labels WHERE account_id = ? AND kind = 'user'",
      )
      .get(id)?.n;

  it("creates, lists, updates and deletes a label of Gmail's correspondents, each write audited as a sorting edit", async () => {
    const created = await call('POST', {
      type: CORRESPONDENT_TYPE,
      name: 'partners',
      pattern: '*@vendor.com, *@vendor.fr',
      identifiers: ['CEO@partner.example', ''],
    });
    expect(created.status).toBe(201);
    expect(created.body.sorted).toBe(true);
    expect(created.body.parts[0]!.word).toEqual({ one: 'correspondent', other: 'correspondents' });
    const id = created.body.parts[0]!.labels[0]!.id;
    expect(created.body.parts[0]!.labels).toEqual([
      {
        id,
        name: 'partners',
        pattern: '*@vendor.com, *@vendor.fr',
        identifiers: ['ceo@partner.example'],
        named_by: [],
        editable: true,
        rights_link: labelLink(gmailId, id),
      },
    ]);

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
    expect(await sortingEdits()).toBe(3);
    expect(accountLabels(gmailId)).toBe(0);
  });

  it('keeps the picks of a label a running mission picks when renamed, refuses its delete, and lets its patterns change', async () => {
    const created = await call('POST', {
      type: CORRESPONDENT_TYPE,
      name: 'partners',
      pattern: '*@vendor.com',
    });
    const id = created.body.parts[0]!.labels[0]!.id;
    const issued = await root.missions.service.issue(seeded.ada, {
      name: 'Mail to partners',
      accounts: [{ account_id: gmailId, labels: ['partners'] }],
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const mission = { id: issued.mission.id, name: 'Mail to partners' };

    expect((await call('GET')).body.parts[0]!.labels[0]?.named_by).toEqual([mission]);
    const renamed = await call('PATCH', { name: 'vendors' }, { labelId: id });
    expect(renamed.status).toBe(200);
    expect(renamed.body.parts[0]!.labels[0]).toMatchObject({
      id,
      name: 'vendors',
      named_by: [mission],
    });
    const deleted = await call('DELETE', undefined, { labelId: id });
    expect(deleted.status).toBe(400);
    expect(deleted.body.message).toBe(
      '"Mail to partners" picks this label: to delete it, take it out of them on the Labels page.',
    );

    const widened = await call('PATCH', { pattern: '*@vendor.com, *@vendor.fr' }, { labelId: id });
    expect(widened.status).toBe(200);
    expect(widened.body.parts[0]!.labels[0]).toMatchObject({
      name: 'vendors',
      pattern: '*@vendor.com, *@vendor.fr',
      named_by: [mission],
    });
  });

  it('refuses a pattern leaving addresses out with "!", and a name starting with *', async () => {
    const excluded = await call('POST', {
      type: CORRESPONDENT_TYPE,
      name: 'others',
      pattern: '*, !boss@x.com',
    });
    expect(excluded.status).toBe(400);
    expect(excluded.body.message).toMatch(/leaving addresses out with "!" is not offered here/);
    const starred = await call('POST', {
      type: CORRESPONDENT_TYPE,
      name: '*root',
      pattern: '*@x.com',
    });
    expect(starred.status).toBe(400);
    expect(starred.body.message).toBe('a label needs a name, never starting with *');
    expect((await call('GET')).body.parts[0]!.labels).toEqual([]);
    expect(await sortingEdits()).toBe(0);
  });

  it('reads 404 on an account with no correspondent type, and for a caller who owns nothing', async () => {
    const github = await call(
      'POST',
      { type: CORRESPONDENT_TYPE, name: 'web' },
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
    expect(
      (await call('POST', { type: CORRESPONDENT_TYPE, name: 'partners' }, { user: stranger }))
        .status,
    ).toBe(404);
    expect((await call('GET')).body.parts[0]!.labels).toEqual([]);
    expect(await sortingEdits()).toBe(0);
  });
});
