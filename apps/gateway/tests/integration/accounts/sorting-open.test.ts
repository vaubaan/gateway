/**
 * One label opened at a trust level (`POST /api/accounts/<id>/sorting/open`): the platform
 * mission form's one-line offer when the Vaubaan account's "account" label allows nothing yet
 * (spec §4.2; risk model §4.6), over the real composition root.
 *
 * What is proven here:
 *
 *   - an owner opens a label with no right: every macro-action at the trust level, the other
 *     labels' rights kept; audited as `account-sorting-changed`, the label and level named;
 *   - a label that already has rights is refused (`label-already-open`), nothing written: an
 *     owner's lines are never overwritten;
 *   - the write is the save's, on the revision read with the sorting: another owner's save
 *     landing before it is refused "preview again", their lines kept;
 *   - "an owner" is `AccountValidators.isOwner`: a co-owner through a share opens; a stranger
 *     reads "not found", nothing written.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { line } from '../../support/execution/testing';
import { authorityRig, type AuthorityRig } from '../authority/support';
import { sortInto } from '../missions/labelled';
import { sessionHeaders } from '../missions/support';
import {
  AccountSortingService,
  type SortingView,
} from '../../../src/server/accounts/sorting-service';
import type { UserRecord } from '../../../src/server/store/types';

const READ = 'depot.read';

describe('one label of an account opened at a trust level', () => {
  let rig: AuthorityRig;
  let ids: Record<string, string>;

  beforeEach(async () => {
    rig = await authorityRig();
    ids = sortInto(rig.root, rig.account, {
      staging: { when: ['identifier app-staging'], with: { policy: [line(READ, 3)] } },
    });
  });
  afterEach(async () => {
    await rig.close();
  });

  async function open(body: unknown, user: UserRecord = rig.ada): Promise<Response> {
    const headers = await sessionHeaders(rig.root, user, { 'content-type': 'application/json' });
    return rig.root.accounts.handlers.openLabel(
      new Request(
        `${rig.root.config.publicUrl.origin}/api/accounts/${rig.account.id}/sorting/open`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        },
      ),
      rig.account.id,
    );
  }
  const sortingNow = () => rig.root.store.accountSorting.sortingOf(rig.account.id);
  const accountId = () => sortingNow().labels.find((l) => l.builtin === 'account')!.id;
  const rightsOf = (labelId: string) => sortingNow().rights.filter((r) => r.labelId === labelId);

  it('opens a label with no right on every macro-action, the rest kept; audited, the label named', async () => {
    const stagingBefore = rightsOf(ids.staging!);
    const response = await open({ label: '*account', level: 'careful' });
    expect(response.status).toBe(200);
    const view = (await response.json()) as SortingView;
    expect(view.rights.filter((r) => r.label === '*account').length).toBeGreaterThan(0);
    expect(rightsOf(accountId()).length).toBeGreaterThan(0);
    expect(rightsOf(ids.staging!)).toEqual(stagingBefore);
    const [entry] = await rig.adminEntries('account-sorting-changed');
    expect(entry).toMatchObject({
      user_id: rig.ada.id,
      object: { type: 'account', id: rig.account.id },
      after: { opened: { label: '*account', level: 'careful' } },
    });
  });

  it("refuses a label that already has rights, nothing written: an owner's lines are kept", async () => {
    const before = sortingNow();
    const revision = rig.root.store.accountSorting.revisionOf(rig.account.id);
    const refused = await open({ label: 'staging', level: 'autonomous' });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toBe('label-already-open');
    expect(sortingNow()).toEqual(before);
    expect(rig.root.store.accountSorting.revisionOf(rig.account.id)).toBe(revision);

    // Opened once, "account" is not opened again over the owner's lines.
    expect((await open({ label: '*account', level: 'careful' })).status).toBe(200);
    const opened = rightsOf(accountId());
    expect((await open({ label: '*account', level: 'autonomous' })).status).toBe(409);
    expect(rightsOf(accountId())).toEqual(opened);
    expect(await rig.adminEntries('account-sorting-changed')).toHaveLength(1);
  });

  it('writes on the revision read with the sorting: another owner saving first is refused "preview again"', async () => {
    const store = rig.root.store;
    const theirs = {
      riskId: READ,
      gate: 'approval' as const,
      quota: 1,
      periodSeconds: 3600,
      rateLimit: 1,
      rateWindowSeconds: 60,
    };
    // Another owner's save lands between the read and the write.
    const accountSorting = Object.create(store.accountSorting) as typeof store.accountSorting;
    accountSorting.replaceSorting = (id, input) => {
      const now = store.accountSorting.sortingOf(id);
      store.accountSorting.replaceSorting(id, {
        labels: now.labels
          .filter((l) => l.builtin === null)
          .map((l) => ({ id: l.id, name: l.name })),
        rules: input.rules,
        rights: [
          ...input.rights.filter((r) => r.label !== '*account'),
          { label: '*account', ...theirs },
        ],
      });
      return store.accountSorting.replaceSorting(id, input);
    };
    const service = new AccountSortingService({
      store: { ...store, accountSorting },
      registry: rig.root.registry,
      audit: store.auditWriter,
      clock: { now: () => new Date() },
      selfResources: [],
      owned: async (_actor, id) => store.accounts.getById(id),
    });
    const outcome = await service.openLabel(
      await rig.actor(rig.ada),
      rig.account.id,
      '*account',
      'careful',
    );
    expect(outcome).toMatchObject({ ok: false, reason: 'stale' });
    expect(rightsOf(accountId())).toEqual([expect.objectContaining({ riskId: READ, quota: 1 })]);
  });

  it('is an owner\'s act, as setValidators reads it: a co-owner through a share opens, a stranger reads "not found"', async () => {
    const dan = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|dan',
      email: 'dan@example.com',
    });
    const before = sortingNow();
    expect((await open({ label: '*account', level: 'careful' }, dan)).status).toBe(404);
    expect((await open({ label: '*account', level: 'careful' }, rig.bob)).status).toBe(404);
    expect(sortingNow()).toEqual(before);

    await rig.root.shares.service.share(await rig.actor(rig.ada), rig.account.id, {
      target: { kind: 'user', email: 'bob@example.com' },
    });
    expect((await open({ label: '*account', level: 'careful' }, rig.bob)).status).toBe(200);
    expect((await rig.adminEntries('account-sorting-changed'))[0]?.user_id).toBe(rig.bob.id);
  });

  it('refuses a malformed body', async () => {
    expect((await open({ label: '*account', level: 'reckless' })).status).toBe(400);
    expect((await open({ level: 'careful' })).status).toBe(400);
    expect((await open({ label: 'nope', level: 'careful' })).status).toBe(400);
  });
});
