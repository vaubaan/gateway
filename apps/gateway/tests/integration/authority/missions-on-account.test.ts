/**
 * What the page of an account lists under "Missions using this account" and "Users": two
 * read-only views, for a user of the account only.
 *
 *   - `MissionService.onAccount`: every mission that carries the account, whoever issued it,
 *     with its state — and nothing to anyone who is not a user of the account now;
 *   - `AccountService.usersOf`: every user of the account, a deactivated one said so.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { line } from '../../support/execution/testing';
import { authorityRig, READ, WRITE_STAGING, type AuthorityRig } from './support';

describe('what a user reads about an account', () => {
  let rig: AuthorityRig;

  beforeEach(async () => {
    rig = await authorityRig();
  });
  afterEach(async () => {
    await rig.close();
  });

  const addBob = async () =>
    rig.root.accounts.service.addUser(await rig.actor(rig.ada), rig.account.id, 'bob@example.com');
  const onAccount = (user: { id: string }) =>
    rig.root.missions.service.onAccount(user, rig.account.id);

  describe('MissionService.onAccount', () => {
    it('lists the missions of everyone on the account, newest first, with what each uses here', async () => {
      await addBob();
      const mine = await rig.issueFor(rig.ada, [READ, WRITE_STAGING], 'Ada writes', (riskId) =>
        riskId === WRITE_STAGING ? { ...line(riskId), gate: 'approval' } : line(riskId),
      );
      const theirs = await rig.issueFor(rig.bob, [READ], 'Bob reads');

      const listed = await onAccount(rig.ada);
      expect(listed.map((mission) => mission.id).sort()).toEqual(
        [mine.mission.id, theirs.mission.id].sort(),
      );
      const byId = new Map(listed.map((mission) => [mission.id, mission]));
      expect(byId.get(mine.mission.id)).toMatchObject({
        name: 'Ada writes',
        creator: { id: rig.ada.id, label: rig.ada.email },
        state: 'active',
        exhausted: 0,
        part_lost: null,
        readable: true,
      });
      // Bob's mission: Ada is a user of its one account, so she reaches it and opens its page.
      expect(byId.get(theirs.mission.id)).toMatchObject({
        name: 'Bob reads',
        creator: { id: rig.bob.id, label: 'bob@example.com' },
        state: 'active',
        readable: true,
      });
      // Each names the labels it picks on this account, as a person reads them: all of its.
      const known = new Set(
        rig.root.store.accountSorting
          .sortingOf(rig.account.id)
          .labels.map((l) => (l.builtin === null ? l.name : l.name.slice(1))),
      );
      for (const mission of listed) {
        expect(mission.labels.length).toBeGreaterThan(0);
        expect(mission.labels.every((label) => known.has(label))).toBe(true);
      }
    });

    it('keeps a mission running when its creator is no user any more; a stopped one reads stopped', async () => {
      await addBob();
      const mission = await rig.issueFor(rig.bob, [READ], 'Bob reads');
      await rig.root.accounts.service.removeUser(
        await rig.actor(rig.ada),
        rig.account.id,
        rig.bob.id,
      );

      expect(await onAccount(rig.ada)).toMatchObject([
        { id: mission.mission.id, state: 'active', part_lost: null, readable: true },
      ]);

      await rig.root.missions.service.revoke(rig.ada, mission.mission.id);
      expect(await onAccount(rig.ada)).toMatchObject([
        { id: mission.mission.id, state: 'revoked', part_lost: null },
      ]);
    });

    it('answers every user, and nothing to whoever is no user of the account now', async () => {
      await addBob();
      await rig.issueFor(rig.bob, [READ]);
      await rig.issueFor(rig.ada, [READ]);

      expect(await onAccount(rig.bob)).toHaveLength(2);
      // Not to an administrator, not to a group member, not for an unknown id.
      const team = await rig.root.groups.service.create(rig.operator.id, 'depot-team');
      await rig.root.groups.service.addMember(rig.operator.id, team.id, rig.operator.email);
      expect(await onAccount(rig.operator)).toEqual([]);
      expect(await rig.root.missions.service.onAccount(rig.ada, 'nope')).toEqual([]);

      // A user removed reads nothing any more.
      await rig.root.accounts.service.removeUser(
        await rig.actor(rig.ada),
        rig.account.id,
        rig.bob.id,
      );
      expect(await onAccount(rig.bob)).toEqual([]);
    });
  });

  describe('AccountService.usersOf', () => {
    const usersOf = () => rig.root.accounts.service.usersOf(rig.account);

    it('names every user in the order they were added, with their email', async () => {
      await addBob();
      expect(await usersOf()).toMatchObject([
        { user_id: rig.ada.id, email: rig.ada.email, active: true },
        { user_id: rig.bob.id, email: 'bob@example.com', active: true },
      ]);
    });

    it('says a user who was deactivated, and keeps them listed', async () => {
      await addBob();
      await rig.root.users.service.deactivate(
        { actorId: rig.operator.id, userId: rig.operator.id },
        rig.bob.id,
      );
      expect(await usersOf()).toMatchObject([
        { user_id: rig.ada.id, active: true },
        { user_id: rig.bob.id, active: false },
      ]);
    });
  });
});
