/**
 * Lets a user reach a mission (`reaches`): makes them a user of every account it holds.
 * The tests that once added a teammate use it: a mission is reached through its accounts.
 */
import type { Store } from '../../../src/server/store';

export async function letReach(
  store: Pick<Store, 'missions' | 'accountUsers'>,
  missionId: string,
  userId: string,
): Promise<void> {
  const mission = await store.missions.getById(missionId);
  if (!mission) throw new Error(`no mission ${missionId}`);
  for (const { accountId } of mission.accounts) await store.accountUsers.add(accountId, userId);
}

/** The user no longer reaches the mission: removed from every account it holds. */
export async function stopReach(
  store: Pick<Store, 'missions' | 'accountUsers'>,
  missionId: string,
  userId: string,
): Promise<void> {
  const mission = await store.missions.getById(missionId);
  if (!mission) throw new Error(`no mission ${missionId}`);
  for (const { accountId } of mission.accounts) await store.accountUsers.remove(accountId, userId);
}
