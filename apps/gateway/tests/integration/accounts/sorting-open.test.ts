/**
 * One label opened at a trust level (`POST /api/accounts/<id>/sorting/open`): the platform
 * mission form's one-line offer when the Vaubaan account's root label allows nothing yet
 * (spec §4.2; risk model §4.6), over the real composition root.
 *
 * What is proven here:
 *
 *   - an owner opens a label with no right: every macro-action of its level at the trust level
 *     (risk model §4.7, as its preview shows them), the other labels' rights kept; audited as
 *     `account-sorting-changed`, the label and level named;
 *   - a label that already has rights is refused (`label-already-open`), nothing written: an
 *     owner's lines are never overwritten;
 *   - the write is the save's, on the revision read with the sorting: another user's save
 *     landing before it is refused "preview again", their lines kept;
 *   - "a user" is `AccountBells.isUser`: a user added later opens; a stranger
 *     reads "not found", nothing written;
 *   - the integration path of `prefillOfTrustLevels` (risk model §4.6): the lines stored are
 *     exactly those the mission form's prefill writes at that trust level, and a mission
 *     picking the label is governed by them at its next call: what runs freely runs, what the
 *     trust level leaves out is refused.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { rightsAtTrustLevels } from '../../../src/lib/labels/rights';
import { catalogInScope, scopeOfLabel } from '../../../src/lib/labels/rights-groups';
import type { TrustLevel } from '../../../src/lib/missions/macro-actions';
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
/** A root action: the built-in root offers the actions of the root type only (risk model §4.7). */
const PROFILE = 'depot.profile';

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
  const accountId = () => sortingNow().labels.find((l) => l.builtin === 'root')!.id;
  const rightsOf = (labelId: string) => sortingNow().rights.filter((r) => r.labelId === labelId);

  it('opens a label with no right on every macro-action, the rest kept; audited, the label named', async () => {
    const stagingBefore = rightsOf(ids.staging!);
    const response = await open({ label: '*root', level: 'careful' });
    expect(response.status).toBe(200);
    const view = (await response.json()) as SortingView;
    expect(view.rights.filter((r) => r.label === '*root').length).toBeGreaterThan(0);
    expect(rightsOf(accountId()).length).toBeGreaterThan(0);
    expect(rightsOf(ids.staging!)).toEqual(stagingBefore);
    const [entry] = await rig.adminEntries('account-sorting-changed');
    expect(entry).toMatchObject({
      user_id: rig.ada.id,
      object: { type: 'account', id: rig.account.id },
      after: { opened: { label: '*root', level: 'careful' } },
    });
  });

  it("stores exactly the prefill's lines at that trust level, and a mission picking the label runs by them", async () => {
    // A label of the scratch space with no right yet, opened at Careful.
    const sorted = sortInto(rig.root, rig.account, {
      staging: { when: ['identifier app-staging'], with: { policy: [line(READ, 3)] } },
      scratch: { when: ['identifier scratch'] },
    });
    const response = await open({ label: 'scratch', level: 'careful' });
    expect(response.status).toBe(200);
    const view = (await response.json()) as SortingView;
    const careful: Record<string, TrustLevel> = Object.fromEntries(
      view.catalog.macro_actions.map((a) => [a.id, 'careful' as const]),
    );
    const byRisk = <T extends { riskId: string }>(lines: readonly T[]) =>
      [...lines].sort((a, b) => a.riskId.localeCompare(b.riskId));
    // Only the actions of the label's level, as its preview shows them (risk model §4.7).
    const level = view.labels.find((l) => l.name === 'scratch')?.level ?? null;
    const scoped = catalogInScope(view.catalog, scopeOfLabel(view.catalog, level));
    expect(scoped.risks.length).toBeLessThan(view.catalog.risks.length);
    const prefilled = rightsAtTrustLevels(scoped, careful, 'scratch');
    expect(prefilled.length).toBeGreaterThan(0);
    expect(byRisk(view.rights.filter((r) => r.label === 'scratch'))).toEqual(byRisk(prefilled));
    const stored = rightsOf(sorted.scratch!);
    const essentials = (lines: readonly { riskId: string; gate: string; quota: number }[]) =>
      byRisk(lines).map(({ riskId, gate, quota }) => ({ riskId, gate, quota }));
    expect(essentials(stored)).toEqual(essentials(prefilled));
    // Careful leaves purging out: no line, so a mission picking the label is refused it.
    expect(stored.some((r) => r.riskId === 'depot.purge')).toBe(false);

    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Scratch',
      accounts: [{ account_id: rig.account.id, labels: ['scratch'] }],
    });
    if (!issued.ok) throw new Error(JSON.stringify(issued));
    const mission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    // Issuance reads the label back per macro-action at the level it was opened at.
    const issuing = async () =>
      (await rig.root.missions.service.issuanceContext(rig.ada))
        .find((a) => a.id === rig.account.id)!
        .labels.find((l) => l.name === 'scratch')!.actions;
    const read = await issuing();
    expect(read.length).toBeGreaterThan(0);
    expect(read.every((action) => action.trust_level === 'careful')).toBe(true);
    expect((await rig.read(mission)).error).toBeUndefined();
    expect((await rig.call(mission, 'depot__purge', { space: 'scratch' })).error?.data?.code).toBe(
      'action-not-granted',
    );

    // An owner changes one line by hand: its action reads "by hand" (null), the others Careful.
    // A line the label's card shows: a space's read, the level "scratch" decides.
    const ada = await rig.actor(rig.ada);
    const now = await rig.root.accounts.sorting.view(ada, rig.account.id);
    if (!now.ok) throw new Error(JSON.stringify(now));
    const first = now.value.rights.find((r) => r.label === 'scratch' && r.riskId === READ)!;
    const saved = await rig.root.accounts.sorting.save(ada, rig.account.id, {
      revision: now.value.revision,
      labels: now.value.labels
        .filter((l) => l.builtin === null)
        .map((l) => ({ id: l.id, name: l.name })),
      rules: now.value.rules.map(({ label, operator, conditions }) => ({
        label,
        operator,
        conditions,
      })),
      rights: now.value.rights.map((r) => (r === first ? { ...r, quota: r.quota + 1 } : r)),
    });
    expect(saved).toMatchObject({ ok: true });
    const after = await issuing();
    expect(after.filter((action) => action.trust_level === null)).toHaveLength(1);
    expect(after.filter((action) => action.trust_level === 'careful')).toHaveLength(
      read.length - 1,
    );
  });

  it("refuses a label that already has rights, nothing written: an owner's lines are kept", async () => {
    const before = sortingNow();
    const revision = rig.root.store.accountSorting.revisionOf(rig.account.id);
    const refused = await open({ label: 'staging', level: 'autonomous' });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: string }).error).toBe('label-already-open');
    expect(sortingNow()).toEqual(before);
    expect(rig.root.store.accountSorting.revisionOf(rig.account.id)).toBe(revision);

    // Opened once, root is not opened again over the owner's lines.
    expect((await open({ label: '*root', level: 'careful' })).status).toBe(200);
    const opened = rightsOf(accountId());
    expect((await open({ label: '*root', level: 'autonomous' })).status).toBe(409);
    expect(rightsOf(accountId())).toEqual(opened);
    expect(await rig.adminEntries('account-sorting-changed')).toHaveLength(1);
  });

  it('writes on the revision read with the sorting: another owner saving first is refused "preview again"', async () => {
    const store = rig.root.store;
    const theirs = {
      riskId: PROFILE,
      gate: 'approval' as const,
      quota: 1,
      periodSeconds: 3600,
    };
    // Another owner's save lands between the read and the write.
    const accountSorting = Object.create(store.accountSorting) as typeof store.accountSorting;
    accountSorting.replaceSorting = (id, input) => {
      const now = store.accountSorting.sortingOf(id);
      store.accountSorting.replaceSorting(id, {
        labels: now.labels
          .filter((l) => l.builtin === null)
          .map((l) => ({ id: l.id, name: l.name, level: l.level })),
        rules: input.rules,
        rights: [...input.rights.filter((r) => r.label !== '*root'), { label: '*root', ...theirs }],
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
      '*root',
      'careful',
    );
    expect(outcome).toMatchObject({ ok: false, reason: 'stale' });
    expect(rightsOf(accountId())).toEqual([expect.objectContaining({ riskId: PROFILE, quota: 1 })]);
  });

  it('is an owner\'s act, as setBell reads it: a co-owner through a share opens, a stranger reads "not found"', async () => {
    const dan = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|dan',
      email: 'dan@example.com',
    });
    const before = sortingNow();
    expect((await open({ label: '*root', level: 'careful' }, dan)).status).toBe(404);
    expect((await open({ label: '*root', level: 'careful' }, rig.bob)).status).toBe(404);
    expect(sortingNow()).toEqual(before);

    await rig.root.accounts.service.addUser(
      await rig.actor(rig.ada),
      rig.account.id,
      'bob@example.com',
    );
    expect((await open({ label: '*root', level: 'careful' }, rig.bob)).status).toBe(200);
    expect((await rig.adminEntries('account-sorting-changed'))[0]?.user_id).toBe(rig.bob.id);
  });

  it('refuses a malformed body', async () => {
    expect((await open({ label: '*root', level: 'reckless' })).status).toBe(400);
    expect((await open({ level: 'careful' })).status).toBe(400);
    expect((await open({ label: 'nope', level: 'careful' })).status).toBe(400);
  });
});
