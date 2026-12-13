import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  authorityRig,
  PROFILE,
  PURGE,
  READ,
  WRITE_PROD,
  WRITE_STAGING,
  type AuthorityRig,
} from '../../../tests/integration/authority/support';
import type { Actor } from '../accounts';
import type { ShareInput } from './service';

const toBob: ShareInput = { target: { kind: 'user', email: 'bob@example.com' } };

describe('ShareService', () => {
  let rig: AuthorityRig;
  let ada: Actor;

  beforeEach(async () => {
    rig = await authorityRig();
    ada = await rig.actor(rig.ada);
  });
  afterEach(async () => {
    await rig.close();
  });

  const share = (input: ShareInput) => rig.root.shares.service.share(ada, rig.account.id, input);
  const stored = () => rig.root.store.shares.listForAccount(rig.account.id);

  describe('share', () => {
    it('stores the account and the target, nothing else, and audits it', async () => {
      const outcome = await share(toBob);
      expect(outcome.share).toEqual({
        id: outcome.share.id,
        accountId: rig.account.id,
        target: { kind: 'user', id: rig.bob.id },
        status: 'active',
        createdByUserId: rig.ada.id,
        createdAt: outcome.share.createdAt,
        revokedAt: null,
      });
      expect(outcome).toMatchObject({ created: true, restored: 0, targetLabel: 'bob@example.com' });
      expect(await rig.adminEntries('share-created')).toEqual([
        expect.objectContaining({
          user_id: rig.ada.id,
          object: { type: 'share', id: outcome.share.id },
          before: null,
          after: { account_id: rig.account.id, target: { kind: 'user', id: rig.bob.id } },
        }),
      ]);
    });

    it('gives the whole catalog: Bob may accept what the owner may', async () => {
      await share(toBob);
      const [context] = await rig.root.missions.service.issuanceContext(rig.bob);
      const [own] = await rig.root.missions.service.issuanceContext(rig.ada);
      // The same labels with the same rights, and the whole catalog, as the owner.
      expect(context?.basis).toBe('share');
      expect(context?.labels).toEqual(own?.labels);
      expect(context?.risks).toEqual(own?.risks);
      expect(context?.risks.map((r) => r.risk_id)).toEqual(
        expect.arrayContaining([READ, WRITE_STAGING, WRITE_PROD, PURGE, PROFILE]),
      );
    });

    it('finds the target whatever the case of the email', async () => {
      const outcome = await share({ target: { kind: 'user', email: '  Bob@Example.COM ' } });
      expect(outcome.share.target).toEqual({ kind: 'user', id: rig.bob.id });
    });

    it('shares to a group: every current member receives it', async () => {
      const team = await rig.root.groups.service.create(rig.operator.id, 'team');
      const outcome = await share({ target: { kind: 'group', groupId: team.id } });
      expect(outcome.targetLabel).toBe('group team');
      expect(await rig.root.shares.service.received(await rig.actor(rig.bob))).toEqual([]);
      await rig.root.groups.service.addMember(rig.operator.id, team.id, 'bob@example.com');
      const received = await rig.root.shares.service.received(await rig.actor(rig.bob));
      expect(received.map((r) => [r.via, r.account.id])).toEqual([['group team', rig.account.id]]);
    });

    it('refuses a target nobody knows, and a share to the owner itself', async () => {
      await expect(
        share({ target: { kind: 'user', email: 'ghost@example.com' } }),
      ).rejects.toMatchObject({ code: 'target-unknown' });
      await expect(share({ target: { kind: 'user', email: '' } })).rejects.toMatchObject({
        code: 'target-unknown',
      });
      await expect(
        share({ target: { kind: 'group', groupId: 'no-such-group' } }),
      ).rejects.toMatchObject({ code: 'target-unknown' });
      await expect(
        share({ target: { kind: 'user', email: 'ada@example.com' } }),
      ).rejects.toMatchObject({ code: 'target-is-owner' });
      expect(await stored()).toEqual([]);
    });

    it('refuses a user the IdP removed and an email two users carry', async () => {
      await rig.root.store.users.upsertFromIdp({
        issuer: 'http://idp.test',
        subject: 'idp|bob-2',
        email: 'bob@example.com',
      });
      await expect(share(toBob)).rejects.toMatchObject({ code: 'target-ambiguous' });
      await rig.root.store.users.markRemoved(rig.operator.id);
      await expect(
        share({ target: { kind: 'user', email: 'ops@example.com' } }),
      ).rejects.toMatchObject({ code: 'target-unknown' });
    });

    it('shares once: sharing again with a target that holds it changes nothing', async () => {
      const first = await share(toBob);
      const again = await share(toBob);
      expect(again).toMatchObject({ created: false, restored: 0 });
      expect(again.share.id).toBe(first.share.id);
      expect((await stored()).map((s) => [s.id, s.status])).toEqual([[first.share.id, 'active']]);
      expect(await rig.adminEntries('share-created')).toHaveLength(1);
      expect(await rig.adminEntries('share-revoked')).toEqual([]);
    });

    it('shares on: someone it is shared with shares it as the owner does, named as its giver', async () => {
      const toOps: ShareInput = { target: { kind: 'user', email: 'ops@example.com' } };
      await share(toBob);
      const bob = await rig.actor(rig.bob);
      const service = rig.root.shares.service;
      expect(await service.contextFor(bob, rig.account.id)).toMatchObject({ basis: 'share' });
      const outcome = await service.share(bob, rig.account.id, toOps);
      expect(outcome).toMatchObject({ created: true, basis: 'share' });
      expect(outcome.share.createdByUserId).toBe(rig.bob.id);
      // The target holds the account exactly as through the owner: the whole catalog.
      const [context] = await rig.root.missions.service.issuanceContext(rig.operator);
      const [own] = await rig.root.missions.service.issuanceContext(rig.ada);
      expect(context?.labels).toEqual(own?.labels);
      expect(context?.risks).toEqual(own?.risks);
      const { shares } = await service.holders(ada, rig.account.id);
      expect(shares.map((held) => [held.holder.name, held.givenBy])).toEqual(
        expect.arrayContaining([[expect.stringMatching(/ops/i), expect.any(String)]]),
      );
      expect(shares).toHaveLength(2);
      expect(await rig.adminEntries('share-created')).toHaveLength(2);
    });

    it('answers not-found to someone who holds the account neither as owner nor through a share', async () => {
      const bob = await rig.actor(rig.bob);
      await expect(
        rig.root.shares.service.share(bob, rig.account.id, {
          target: { kind: 'user', email: 'ops@example.com' },
        }),
      ).rejects.toMatchObject({ code: 'not-found' });
      await expect(rig.root.shares.service.contextFor(bob, rig.account.id)).rejects.toMatchObject({
        code: 'not-found',
      });
      expect(await stored()).toEqual([]);
    });

    it('keeps the shares a person made when theirs is revoked: each share stands on its own', async () => {
      const { share: toBobShare } = await share(toBob);
      const bob = await rig.actor(rig.bob);
      const service = rig.root.shares.service;
      const { share: toOpsShare } = await service.share(bob, rig.account.id, {
        target: { kind: 'user', email: 'ops@example.com' },
      });
      await service.revoke(ada, toBobShare.id, rig.account.id);
      const byId = new Map((await stored()).map((s) => [s.id, s.status]));
      expect(byId.get(toBobShare.id)).toBe('revoked');
      expect(byId.get(toOpsShare.id)).toBe('active');
      // Bob holds the account no more: he shares nothing further, and removes nothing.
      await expect(service.contextFor(bob, rig.account.id)).rejects.toMatchObject({
        code: 'not-found',
      });
      await expect(service.revoke(bob, toOpsShare.id, rig.account.id)).rejects.toMatchObject({
        code: 'not-found',
      });
    });

    it('refuses to share a revoked account', async () => {
      await rig.root.accounts.service.revoke(ada, rig.account.id);
      await expect(share(toBob)).rejects.toMatchObject({ code: 'account-revoked' });
    });

    it('refuses to share an unowned account, even for a member who joined the emptied owner group again', async () => {
      const admins = await rig.root.groups.service.create(rig.operator.id, 'depot-admins');
      await rig.root.groups.service.addMember(rig.operator.id, admins.id, 'ada@example.com');
      await rig.root.accounts.service.transfer(await rig.actor(rig.ada), rig.account.id, admins.id);
      await rig.root.groups.service.removeMember(rig.operator.id, admins.id, rig.ada.id);
      await rig.root.groups.service.addMember(rig.operator.id, admins.id, 'ada@example.com');
      // Ada is a member of the owner group again; the account stays `unowned`
      // until the operator reassigns it (spec §2.3).
      expect((await rig.root.store.accounts.getById(rig.account.id))?.status).toBe('unowned');
      await expect(
        rig.root.shares.service.share(await rig.actor(rig.ada), rig.account.id, toBob),
      ).rejects.toMatchObject({ code: 'account-unowned', status: 409 });
      expect(await stored()).toEqual([]);
    });

    it('refuses an account whose service has no registered plugin', async () => {
      // A plugin removed from the build after the account was made: simulated in the registry.
      const get = vi.spyOn(rig.root.registry, 'get').mockImplementation(() => undefined);
      try {
        await expect(share(toBob)).rejects.toMatchObject({ code: 'service-unknown' });
      } finally {
        get.mockRestore();
      }
      expect(await stored()).toEqual([]);
    });

    it('settles a share even when its own entry cannot be written', async () => {
      const { share: granted } = await share(toBob);
      const mission = await rig.issueFor(rig.bob, [READ]);
      await rig.root.shares.service.revoke(ada, granted.id, granted.accountId);
      expect(await rig.statusOf(mission)).toBe('orphaned');

      vi.spyOn(rig.root.store.auditWriter, 'write').mockRejectedValueOnce(new Error('audit down'));
      await expect(share(toBob)).rejects.toThrow('audit down');
      // The share is stored and the mission it grounds again has its entry.
      expect(await rig.statusOf(mission)).toBe('active');
      expect(await rig.adminEntries('share-created')).toHaveLength(1);
      expect(await rig.adminEntries('mission-restored')).toMatchObject([
        { user_id: rig.ada.id, object: { id: mission.mission.id } },
      ]);
    });
  });

  describe('revoke', () => {
    it('is terminal, audited, and idempotent', async () => {
      const { share: granted } = await share(toBob);
      const first = await rig.root.shares.service.revoke(ada, granted.id, granted.accountId);
      expect(first).toMatchObject({
        share: { status: 'revoked' },
        targetLabel: 'bob@example.com',
        orphaned: 0,
      });
      expect(first.share.revokedAt).not.toBeNull();
      const again = await rig.root.shares.service.revoke(ada, granted.id, granted.accountId);
      expect(again).toMatchObject({ share: { status: 'revoked' }, orphaned: 0 });
      expect(await rig.adminEntries('share-revoked')).toHaveLength(1);
      await expect(
        rig.root.shares.service.revoke(ada, 'nope', granted.accountId),
      ).rejects.toMatchObject({ code: 'not-found' });
      // Named with another account, a share is not there either.
      await expect(
        rig.root.shares.service.revoke(ada, granted.id, 'another-account'),
      ).rejects.toMatchObject({ code: 'not-found' });
    });

    it('is open to someone who holds the account through a share, as to its owner', async () => {
      await share(toBob);
      const bob = await rig.actor(rig.bob);
      const { share: toOps } = await rig.root.shares.service.share(bob, rig.account.id, {
        target: { kind: 'user', email: 'ops@example.com' },
      });
      const outcome = await rig.root.shares.service.revoke(bob, toOps.id, rig.account.id);
      expect(outcome).toMatchObject({ share: { status: 'revoked' }, basis: 'share' });
      expect(await rig.adminEntries('share-revoked')).toHaveLength(1);
    });

    it('answers not-found for a share that is not of the account the route names', async () => {
      const { share: granted } = await share(toBob);
      await expect(
        rig.root.shares.service.revoke(ada, granted.id, 'another-account'),
      ).rejects.toMatchObject({ code: 'not-found' });
      expect((await stored())[0]?.status).toBe('active');
      const revoked = await rig.root.shares.service.revoke(ada, granted.id, rig.account.id);
      expect(revoked.share.status).toBe('revoked');
    });

    it('answers like a repeat when another revocation won between the read and the write', async () => {
      const { share: granted } = await share(toBob);
      const { shares } = rig.root.store;
      const get = vi.spyOn(shares, 'get');
      // The first read still sees the share active; the other revocation lands right after.
      get.mockImplementationOnce(async (key) => {
        get.mockRestore();
        const seen = await shares.get(key);
        await shares.revoke(key);
        return seen;
      });
      const outcome = await rig.root.shares.service.revoke(ada, granted.id, granted.accountId);
      expect(outcome).toMatchObject({ share: { status: 'revoked' }, orphaned: 0 });
      // The entry belongs to the act that revoked; this one wrote none.
      expect(await rig.adminEntries('share-revoked')).toEqual([]);
    });

    it('settles a revocation even when its own entry cannot be written', async () => {
      const { share: granted } = await share(toBob);
      const mission = await rig.issueFor(rig.bob, [READ]);
      vi.spyOn(rig.root.store.auditWriter, 'write').mockRejectedValueOnce(new Error('audit down'));
      await expect(
        rig.root.shares.service.revoke(ada, granted.id, granted.accountId),
      ).rejects.toThrow('audit down');
      expect((await stored())[0]?.status).toBe('revoked');
      expect(await rig.adminEntries('mission-orphaned')).toMatchObject([
        { user_id: rig.ada.id, object: { id: mission.mission.id } },
      ]);
    });
  });

  describe('contextFor — the Share dialog', () => {
    it('gives the groups and the active shares', async () => {
      const team = await rig.root.groups.service.create(rig.operator.id, 'team');
      const { share: granted } = await share(toBob);
      const revoked = await share({ target: { kind: 'group', groupId: team.id } });
      await rig.root.shares.service.revoke(ada, revoked.share.id, revoked.share.accountId);

      const context = await rig.root.shares.service.contextFor(ada, rig.account.id);
      expect(context.serviceLabel).toBe('Depot');
      expect(context.groups.map((g) => g.name)).toEqual(['team']);
      expect(context.shares.map((v) => [v.share.id, v.targetLabel])).toEqual([
        [granted.id, 'bob@example.com'],
      ]);
      expect(context.unshareable).toBeNull();
    });
  });

  describe('received', () => {
    it('lists the shared account with its owner, and skips revoked shares', async () => {
      const { share: granted } = await share(toBob);
      const received = await rig.root.shares.service.received(await rig.actor(rig.bob));
      expect(received).toMatchObject([
        { account: { id: rig.account.id }, ownerLabel: 'ada@example.com', via: 'you' },
      ]);

      await rig.root.shares.service.revoke(ada, granted.id, granted.accountId);
      expect(await rig.root.shares.service.received(await rig.actor(rig.bob))).toEqual([]);
    });
  });
});
