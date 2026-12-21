/**
 * The correspondent labels of an SDK 6 account over HTTP (intent "Sort my correspondents into
 * labels on an SDK 6 account"; `correspondents-sorted.ts`): `GET` / `POST
 * /api/accounts/<id>/correspondents`, `PATCH` / `DELETE …/<labelId>`, over the real
 * composition root. The plugin is a test one: Fly with a correspondent type made by
 * `correspondentType` under its root, and no 5.x qualifying level, in place of Fly; Resend, on
 * main with its recipients, shows a label that carries rights.
 *
 * What is proven here:
 *
 *   - a label is a label of the account's sorting at the correspondent type, with one rule on
 *     the address (patterns as globs, addresses by hand as exact ones), shown on the sorting
 *     too; nothing is written to the 5.x account labels; each write is audited as a sorting
 *     edit;
 *   - a label carrying no right links to its line on the Labels page; one with rights does not;
 *   - a label whose rule the Labels page wrote in a form the section cannot write is shown
 *     read-only, and a write to it is refused, the rule untouched;
 *   - the missions that pick a label are listed; renamed, it stays picked; deleted, it is
 *     refused while one picks it, the refusal naming the mission;
 *   - an account whose plugin declares no correspondent type, and a stranger, read 404.
 */
import resendPlugin from '@vaubaan/plugin-resend';
import flyPlugin, { ORGANIZATION_TYPE } from '@vaubaan/plugin-fly';
import { correspondentType, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CorrespondentsView } from '../../../src/server/accounts/correspondents';
import { labelLink } from '../../../src/server/accounts/correspondents-sorted';
import { buildRoot, type GatewayRoot } from '../../../src/server/compose/root';
import type { UserRecord } from '../../../src/server/store/types';
import { REPOSITORY_PLUGINS } from '../../support/plugins/repository';
import { seedAccount } from '../../support/missions/testing';
import { sortAccount } from '../../support/store/labels';
import { ADA, sessionHeaders, testRootDeps } from '../missions/support';

const CORRESPONDENT = 'correspondent';

/** An SDK 6 plugin with the people its calls name: a correspondent type, no qualifying level. */
const post: ServicePlugin = {
  ...flyPlugin,
  resourceTypes: [
    ...(flyPlugin.resourceTypes ?? []),
    correspondentType({ parent: ORGANIZATION_TYPE }),
  ],
};

describe("an SDK 6 account's correspondent labels over HTTP", () => {
  let root: GatewayRoot;
  let ada: UserRecord;
  let accountId: string;

  beforeEach(async () => {
    root = await buildRoot({
      ...testRootDeps(),
      bundled: REPOSITORY_PLUGINS.map((plugin) => (plugin.id === post.id ? post : plugin)),
    });
    ada = await root.store.users.upsertFromIdp(ADA);
    const seeded = await seedAccount(root.store, {
      service: post.id,
      firstUserId: ada.id,
      displayName: 'Acme',
      resources: [{ ref: 'web', displayName: 'web' }],
    });
    accountId = seeded.account.id;
  });
  afterEach(async () => {
    await root.close();
  });

  const url = (id: string, labelId?: string) =>
    `${root.config.publicUrl.origin}/api/accounts/${id}/correspondents${labelId ? `/${labelId}` : ''}`;

  async function call(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    body?: unknown,
    { labelId, account = accountId, user = ada } = {} as {
      labelId?: string;
      account?: string;
      user?: UserRecord;
    },
  ): Promise<{ status: number; body: CorrespondentsView & { message?: string } }> {
    const headers = await sessionHeaders(root, user, { 'content-type': 'application/json' });
    const request = new Request(url(account, labelId), {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const { handlers } = root.accounts;
    const response =
      method === 'GET'
        ? await handlers.correspondents(request, account)
        : method === 'POST'
          ? await handlers.createCorrespondent(request, account)
          : method === 'PATCH'
            ? await handlers.updateCorrespondent(request, account, labelId ?? '')
            : await handlers.deleteCorrespondent(request, account, labelId ?? '');
    return { status: response.status, body: (await response.json()) as never };
  }

  const sortingOf = (id: string) => root.store.accountSorting.sortingOf(id);
  const sortingEdits = async () =>
    (await root.store.audit.list({ kind: 'admin' })).filter(
      (entry) => entry.kind === 'admin' && entry.act === 'account-sorting-changed',
    ).length;
  const accountLabels = (id: string) =>
    root.store.db
      .prepare<[string], { n: number }>(
        'SELECT COUNT(*) AS n FROM account_labels WHERE account_id = ?',
      )
      .get(id)?.n;

  it('writes a label of the sorting at the correspondent type, one rule on the address; audited', async () => {
    const created = await call('POST', {
      name: 'partners',
      pattern: '*@vendor.com, *@vendor.fr',
      identifiers: ['CEO@partner.example', ''],
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      sorted: true,
      word: { one: CORRESPONDENT, other: `${CORRESPONDENT}s` },
      example: null,
    });
    const id = created.body.labels[0]!.id;
    expect(created.body.labels).toEqual([
      {
        id,
        name: 'partners',
        pattern: '*@vendor.com, *@vendor.fr',
        identifiers: ['ceo@partner.example'],
        named_by: [],
        editable: true,
        rights_link: labelLink(accountId, id),
      },
    ]);
    const sorting = sortingOf(accountId);
    expect(sorting.labels.find((l) => l.id === id)).toMatchObject({ level: CORRESPONDENT });
    expect(sorting.rules.filter((r) => r.labelId === id)).toEqual([
      expect.objectContaining({
        operator: 'or',
        conditions: [
          { field: 'name', glob: '*@vendor.com', negated: false },
          { field: 'name', glob: '*@vendor.fr', negated: false },
          { field: 'name', glob: 'ceo@partner.example', negated: false },
        ],
      }),
    ]);

    const updated = await call('PATCH', { name: 'vendors', pattern: null }, { labelId: id });
    expect(updated.status).toBe(200);
    expect(updated.body.labels).toEqual([
      expect.objectContaining({
        id,
        name: 'vendors',
        pattern: null,
        identifiers: ['ceo@partner.example'],
      }),
    ]);
    const deleted = await call('DELETE', undefined, { labelId: id });
    expect(deleted.status).toBe(200);
    expect(deleted.body.labels).toEqual([]);
    expect(sortingOf(accountId).labels.some((l) => l.id === id)).toBe(false);
    expect(await sortingEdits()).toBe(3);
    expect(accountLabels(accountId)).toBe(0);
  });

  it('shows read-only a label whose rule only the Labels page can write, and refuses to write it', async () => {
    const ids = sortAccount(root.store, accountId, {
      labels: {
        careful: { when: ['name *@acme.example', '!name boss@acme.example'], operator: 'and' },
      },
      level: CORRESPONDENT,
    });
    const before = JSON.stringify(sortingOf(accountId).rules);
    const listed = await call('GET');
    expect(listed.body.labels).toEqual([
      expect.objectContaining({ id: ids.careful, name: 'careful', editable: false }),
    ]);
    const refused = await call('PATCH', { pattern: '*@acme.example' }, { labelId: ids.careful });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(/edit it on the Labels page/);
    expect(JSON.stringify(sortingOf(accountId).rules)).toBe(before);
  });

  it('lists the missions picking a label; renamed, it stays picked; deleted, it is refused', async () => {
    const created = await call('POST', { name: 'partners', pattern: '*@vendor.com' });
    const id = created.body.labels[0]!.id;
    const issued = await root.missions.service.issue(ada, {
      name: 'Mail to partners',
      accounts: [{ account_id: accountId, labels: ['partners'] }],
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const mission = { id: issued.mission.id, name: 'Mail to partners' };

    expect((await call('GET')).body.labels[0]?.named_by).toEqual([mission]);
    const renamed = await call('PATCH', { name: 'vendors' }, { labelId: id });
    expect(renamed.status).toBe(200);
    expect(renamed.body.labels[0]).toMatchObject({ id, name: 'vendors', named_by: [mission] });

    const deleted = await call('DELETE', undefined, { labelId: id });
    expect(deleted.status).toBe(400);
    expect(deleted.body.message).toBe(
      '"Mail to partners" picks this label: to delete it, take it out of them on the Labels page.',
    );
    expect(sortingOf(accountId).labels.some((l) => l.id === id)).toBe(true);

    const widened = await call('PATCH', { pattern: '*@vendor.com, *@vendor.fr' }, { labelId: id });
    expect(widened.status).toBe(200);
    expect(widened.body.labels[0]).toMatchObject({ pattern: '*@vendor.com, *@vendor.fr' });
  });

  it("serves Resend's recipients: a label with rights carries no link, one without does", async () => {
    const resend = await seedAccount(root.store, {
      service: resendPlugin.id,
      firstUserId: ada.id,
      displayName: 'Resend',
      resources: [{ ref: 'acme.example', displayName: 'acme.example' }],
    });
    const recipient = resendPlugin.resourceTypes?.find((t) => t.correspondent === true);
    expect(recipient?.id).toBe('recipient');
    const ids = sortAccount(root.store, resend.account.id, {
      labels: {
        team: { when: ['name *@acme.example'], rights: { 'resend.send-to': 'auto' } },
        others: { when: ['name *@partner.example'] },
      },
      level: recipient!.id,
    });
    const listed = await call('GET', undefined, { account: resend.account.id });
    expect(listed.status).toBe(200);
    expect(listed.body.word).toEqual(recipient!.word);
    expect(listed.body.labels).toEqual([
      expect.objectContaining({ id: ids.team, rights_link: null, editable: true }),
      expect.objectContaining({
        id: ids.others,
        rights_link: labelLink(resend.account.id, ids.others!),
      }),
    ]);
  });

  it('reads 404 on an account with no correspondent type, and for a stranger', async () => {
    const github = await seedAccount(root.store, {
      service: 'github',
      firstUserId: ada.id,
      displayName: 'acme-org',
      resources: [{ ref: 'acme/app', displayName: 'acme/app' }],
    });
    expect((await call('GET', undefined, { account: github.account.id })).status).toBe(404);
    expect((await call('POST', { name: 'x' }, { account: github.account.id })).status).toBe(404);
    const stranger = await root.store.users.upsertFromIdp({
      issuer: ADA.issuer,
      subject: 'idp|stranger',
      email: 'stranger@example.com',
    });
    expect((await call('GET', undefined, { user: stranger })).status).toBe(404);
    expect((await call('POST', { name: 'partners' }, { user: stranger })).status).toBe(404);
    expect(await sortingEdits()).toBe(0);
  });
});
