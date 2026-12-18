/**
 * The counts of the instance (spec §4.3 bis), each one SQL `COUNT` of the store. One
 * definition serves the ceilings, the administrator's view, the counters endpoint and
 * the telemetry's instance profile, so that none of them disagrees with another:
 *
 *   users            people not removed (`users.status = 'active'`), signed in or not;
 *                    never an agent or a mission token
 *   accounts      connected accounts not revoked, every user together; an expired
 *                    one, or one left without user, counts until it is revoked
 *   active missions  not revoked (a mission has no end)
 */
import type { Store } from '../store';

export interface AccountCounts {
  readonly total: number;
  /** Not revoked, by service id; a service with none is absent. */
  readonly byService: Readonly<Record<string, number>>;
}

export interface InstanceCounts {
  users(): Promise<number>;
  accounts(): Promise<AccountCounts>;
  activeMissions(now: Date): Promise<number>;
}

export type CountedStore = Pick<Store, 'users' | 'accounts' | 'missions'>;

export function storeCounts(store: CountedStore): InstanceCounts {
  return {
    users: () => store.users.countActive(),
    async accounts() {
      const byService = await store.accounts.countByService();
      const total = Object.values(byService).reduce((sum, n) => sum + n, 0);
      return { total, byService };
    },
    activeMissions: () => store.missions.countActive(),
  };
}
