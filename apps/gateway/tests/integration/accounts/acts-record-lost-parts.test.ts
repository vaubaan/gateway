/**
 * The missions a revocation takes a part from are recorded even when the act's own audit entry
 * cannot be written (spec §2.3, §7.8): the act is committed, and `watch.settle` runs in a
 * `finally`, so the entries that say which missions lost an account never depend on it. A user
 * removed takes nothing from any mission: there is nothing to record then.
 */
import type { AuditEntry } from '@vaubaan/gateway-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authorityRig, READ, type AuthorityRig } from '../authority/support';

describe('the missions an act takes a part from are recorded whatever happens to the entry of the act', () => {
  let rig: AuthorityRig;

  beforeEach(async () => {
    rig = await authorityRig();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rig.close();
  });

  /** The audit store refuses the entries of `act`, and only those. */
  function refuse(act: string): void {
    const writer = rig.root.store.auditWriter;
    const write = writer.write.bind(writer);
    vi.spyOn(writer, 'write').mockImplementation(async (entry: AuditEntry) => {
      if (entry.kind === 'admin' && entry.act === act) {
        throw new Error('the audit store refused the write');
      }
      return write(entry);
    });
  }

  it('a revocation whose own audit entry fails still writes `mission-account-lost`', async () => {
    const mission = await rig.issueFor(rig.ada, [READ]);
    refuse('account-revoked');

    await expect(
      rig.root.accounts.service.revoke(await rig.actor(rig.ada), rig.account.id),
    ).rejects.toThrow(/refused the write/);

    // The revocation is committed, and the audit says which mission lost the account.
    expect((await rig.root.store.accounts.getById(rig.account.id))?.status).toBe('revoked');
    expect(await rig.adminEntries('mission-account-lost')).toMatchObject([
      { object: { type: 'mission', id: mission.mission.id } },
    ]);
    expect(await rig.adminEntries('mission-orphaned')).toEqual([]);
    // The mission itself is not stopped: it only lost that part.
    expect(await rig.statusOf(mission)).toBe('active');
  });

  it('a user removed whose entry fails is removed, and their mission, untouched, records nothing', async () => {
    const ada = await rig.actor(rig.ada);
    await rig.root.accounts.service.addUser(ada, rig.account.id, 'bob@example.com');
    const mission = await rig.issueFor(rig.bob, [READ]);
    refuse('account-user-removed');

    await expect(
      rig.root.accounts.service.removeUser(ada, rig.account.id, rig.bob.id),
    ).rejects.toThrow(/refused the write/);

    expect(await rig.root.store.accountUsers.isUser(rig.account.id, rig.bob.id)).toBe(false);
    expect(await rig.adminEntries('mission-account-lost')).toEqual([]);
    expect(await rig.adminEntries('mission-orphaned')).toEqual([]);
    expect(await rig.statusOf(mission)).toBe('active');
    expect((await rig.read(mission)).result).toBeDefined();
  });
});
