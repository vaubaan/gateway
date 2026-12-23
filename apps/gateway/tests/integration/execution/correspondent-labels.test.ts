/**
 * The correspondent labels of an SDK 6 mailbox, through the account service (intent "Sort my
 * correspondents into labels on an SDK 6 account"; `correspondents.ts`,
 * `correspondents-sorted.ts`), on the real Gmail plugin: its correspondents are a resource type
 * marked `correspondent`, never listed, sorted by the owner's rules on their address into
 * labels a mission picks. What is proven here is the labels' own surface, which no call
 * decision crosses:
 *
 *   - the account page and a share offer the correspondent labels, and only on an account whose
 *     plugin marks a correspondent type;
 *   - the issuance offers them to pick, and the authority words no permission per label;
 *   - a label a running mission picks keeps its picks when renamed and is not deleted;
 *   - a name, an address or a pattern the section cannot write is refused.
 *
 * The call decisions on a correspondent are in gmail `sdk6.test.ts`, `one-type-per-label.test.ts`
 * and `outlook-draft-to-unsorted.test.ts`. A plugin of SDK 5.x (Gmail's former shape among
 * them) never loads: the loader refuses a build without resource types (`loader.test.ts`).
 */
import { CORRESPONDENT_TYPE, gmailPlugin } from '@vaubaan/plugin-gmail';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret, type Actor } from '../../../src/server/accounts';
import type { AccountRecord } from '../../../src/server/store/types';
import {
  depotSecret,
  executionInstance,
  type ExecutionInstance,
} from '../../support/execution/testing';

const MAILBOX = 'me@myorg.com';

describe("an SDK 6 mailbox's correspondent labels", () => {
  let instance: ExecutionInstance | undefined;
  afterEach(async () => {
    await instance?.close();
    instance = undefined;
  });

  /** Ada's Gmail mailbox, with the labels `internal` and `partners` of its correspondents. */
  async function mailbox(): Promise<{
    readonly rig: ExecutionInstance;
    readonly owner: Actor;
    readonly gmail: AccountRecord;
    readonly partners: string;
  }> {
    const rig = await executionInstance({ plugins: [gmailPlugin] });
    instance = rig;
    const { root, ada } = rig;
    const owner = { user: ada };
    const gmail = await root.store.accounts.create({
      service: gmailPlugin.id,
      firstUserId: ada.id,
      displayName: 'Gmail main',
      credential: serializeSecret(depotSecret()),
    });
    await root.store.accounts.syncDiscoveredResources(gmail.id, [
      { ref: MAILBOX, displayName: MAILBOX },
    ]);
    const labels = root.accounts.correspondents;
    await labels.create(owner, gmail.id, {
      type: CORRESPONDENT_TYPE,
      name: 'internal',
      pattern: '*@myorg.com',
    });
    await labels.create(owner, gmail.id, {
      type: CORRESPONDENT_TYPE,
      name: 'partners',
      pattern: '*@vendor.com, *@vendor.fr',
      identifiers: ['CEO@partner.example'],
    });
    const partners =
      root.store.accountSorting.sortingOf(gmail.id).labels.find((l) => l.name === 'partners')?.id ??
      '';
    return { rig, owner, gmail, partners };
  }

  it('the account page offers an SDK 6 mailbox its correspondent labels, and only such an account', async () => {
    const { rig, owner, gmail } = await mailbox();
    const labels = rig.root.accounts.correspondents;
    const shown = await labels.view(owner, gmail.id);
    expect(shown?.sorted).toBe(true);
    expect(shown?.parts.map((part) => part.type)).toEqual([CORRESPONDENT_TYPE]);
    expect(shown?.parts[0]?.word.other).toBe('correspondents');
    expect(shown?.parts[0]?.labels.map((l) => l.name)).toEqual(['internal', 'partners']);
    expect(shown?.parts[0]?.labels.find((l) => l.name === 'partners')).toMatchObject({
      pattern: '*@vendor.com, *@vendor.fr',
      identifiers: ['ceo@partner.example'],
    });
    // The Depot marks no correspondent type: no section.
    expect(await labels.view(owner, rig.account.id)).toBeNull();
    // Someone who may not read the account reads "not found".
    const stranger = await rig.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|stranger',
      email: 'stranger@example.com',
    });
    await expect(labels.view({ user: stranger }, gmail.id)).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('a co-owner through a share sees the correspondent labels of an SDK 6 mailbox and saves one there, as on the account page', async () => {
    const { rig, owner, gmail } = await mailbox();
    const { root } = rig;
    const bob = await root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|bob-coowner',
      email: 'bob-coowner@example.com',
    });
    await root.accounts.service.addUser(owner, gmail.id, 'bob-coowner@example.com');
    const coOwner = { user: bob, groups: [] };
    // The same predicate as the account page: a co-owner opens both.
    await expect(root.accounts.service.get(coOwner, gmail.id)).resolves.toBeTruthy();
    const labels = root.accounts.correspondents;
    const shown = await labels.view(coOwner, gmail.id);
    expect(shown?.parts[0]?.labels.map((l) => l.name)).toEqual(['internal', 'partners']);
    await labels.create(coOwner, gmail.id, {
      type: CORRESPONDENT_TYPE,
      name: 'press',
      pattern: '*@press.example',
    });
    expect((await labels.view(coOwner, gmail.id))?.parts[0]?.labels.map((l) => l.name)).toContain(
      'press',
    );
  });

  it('the issuance offers the correspondent labels to pick, and words no permission per label', async () => {
    const { rig, gmail } = await mailbox();
    const authority = await rig.root.authority.service.authorityOf(rig.ada, gmail);
    expect(authority.basis).toBe('user');
    const context = (await rig.root.missions.service.issuanceContext(rig.ada)).find(
      (account) => account.id === gmail.id,
    );
    // No permission id carries a label: the labels are picked, never written in a line.
    expect(context?.risks.length).toBeGreaterThan(0);
    expect(context?.risks.filter((risk) => risk.risk_id.includes('['))).toEqual([]);
    expect(context?.labels.map((label) => label.name)).toEqual(
      expect.arrayContaining(['internal', 'partners']),
    );
  });

  it('keeps a label a running mission picks: renamed, it stays picked; deleted, refused; its pattern may change', async () => {
    const { rig, owner, gmail, partners } = await mailbox();
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Mail',
      accounts: [{ account_id: gmail.id, labels: ['partners'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission = { id: issued.mission.id, name: 'Mail' };
    const labels = rig.root.accounts.correspondents;
    const partnersOf = async () =>
      (await labels.view(owner, gmail.id))?.parts[0]?.labels.find((l) => l.id === partners);

    expect((await partnersOf())?.named_by).toEqual([mission]);
    await labels.update(owner, gmail.id, partners, { name: 'vendors' });
    expect(await partnersOf()).toMatchObject({ name: 'vendors', named_by: [mission] });
    await expect(labels.remove(owner, gmail.id, partners)).rejects.toThrow(
      '"Mail" picks this label: to delete it, take it out of them on the Labels page.',
    );
    // Its pattern and its list may change: the mission keeps picking it.
    await labels.update(owner, gmail.id, partners, { pattern: '*@vendor.com' });
    expect(await partnersOf()).toMatchObject({
      name: 'vendors',
      pattern: '*@vendor.com',
      named_by: [mission],
    });
  });

  it('refuses a label with no name or a name starting with *, and an address that is not one', async () => {
    const { rig, owner, gmail } = await mailbox();
    const labels = rig.root.accounts.correspondents;
    await expect(
      labels.create(owner, gmail.id, { type: CORRESPONDENT_TYPE, name: ' ', pattern: '*@x.com' }),
    ).rejects.toThrow(/a label needs a name, never starting with \*/);
    await expect(
      labels.create(owner, gmail.id, {
        type: CORRESPONDENT_TYPE,
        name: '*root',
        pattern: '*@x.com',
      }),
    ).rejects.toThrow(/a label needs a name, never starting with \*/);
    await expect(
      labels.create(owner, gmail.id, {
        type: CORRESPONDENT_TYPE,
        name: 'board',
        identifiers: ['two words@x.com'],
      }),
    ).rejects.toThrow(/is not one identifier/);
    expect((await labels.view(owner, gmail.id))?.parts[0]?.labels.map((l) => l.name)).toEqual([
      'internal',
      'partners',
    ]);
  });

  it('refuses a pattern leaving addresses out with "!": the section writes no negation', async () => {
    const { rig, owner, gmail, partners } = await mailbox();
    const labels = rig.root.accounts.correspondents;
    await expect(
      labels.create(owner, gmail.id, {
        type: CORRESPONDENT_TYPE,
        name: 'others',
        pattern: '*, !*@x.com',
      }),
    ).rejects.toThrow(/leaving addresses out with "!" is not offered here/);
    await expect(
      labels.update(owner, gmail.id, partners, { pattern: '*@vendor.com, !boss@vendor.com' }),
    ).rejects.toThrow(/leaving addresses out with "!" is not offered here/);
  });
});
