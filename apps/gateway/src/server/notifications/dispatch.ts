/**
 * From an event to the people it concerns (spec §4.2 bis "What notifies, each to the one
 * person concerned"): who, and what to say, read from the store when the event happened.
 * Every method returns at once; the reads and the deliveries run in the background
 * runner, and nothing they do reaches the caller.
 *
 *   request opened                → every user of the account it touches
 *   request answered              → the other users, "by another user"
 *                                   (generic addresses only)
 *   account needs reconnecting    → each of its active users
 *   account lost by another       → the mission's creator
 *   mission revoked by another    → its creator
 *   backup failed                 → every administrator
 *   master-key recovery           → every administrator
 *
 * A person who was deactivated is told nothing.
 */
import type { Logger } from '../logging';
import { requestPath } from '../requests/url';
import type { AccountRecord, MissionRecord, RequestRecord, UserRecord } from '../store/types';
import type { BackgroundRunner } from './background';
import type { NotificationEvents } from './events';
import type { Notification, NotificationBody } from './notification';
import type { Notifier } from './notifier';

/** Where a notification leads, other than a request: the pages of the interface. */
export const NOTIFICATION_PATHS = {
  mission: (id: string) => `/missions/${encodeURIComponent(id)}`,
  account: (id: string) => `/accounts/${encodeURIComponent(id)}`,
  backup: '/admin/encryption',
  administrators: '/admin/users',
  plugins: '/admin/plugins',
} as const;

export interface DispatchDeps {
  readonly notifier: Notifier;
  readonly runner: BackgroundRunner;
  readonly missions: { getById(id: string): Promise<MissionRecord | null> };
  readonly accounts: { getById(id: string): Promise<AccountRecord | null> };
  readonly users: { getById(id: string): Promise<UserRecord | null> };
  readonly accountUsers: { usersOf(accountId: string): Promise<{ readonly userId: string }[]> };
  readonly requests: { getById(id: string): Promise<RequestRecord | null> };
  /**
   * The accounts whose users answer a request (`requests/answerers.ts`): its own, or the
   * mission's accounts of the tool's service for "reach this resource".
   */
  readonly answeringAccounts: (
    request: RequestRecord,
    mission: MissionRecord,
  ) => Promise<readonly AccountRecord[]>;
  /** Who answers the account's requests now (spec §3.6): `AccountBells.rungOf`. */
  readonly rungOf: (account: AccountRecord) => Promise<readonly string[]>;
  /** Every administrator's user id. */
  readonly administrators: () => Promise<readonly string[]>;
  /** The instance's name, or the host of its public URL. */
  readonly instanceName: () => Promise<string>;
  /** The tool's title from its plugin, `null` when it gives none. */
  readonly toolTitle: (tool: string) => string | null;
  readonly logger: Logger;
}

export function createNotificationDispatch(deps: DispatchDeps): NotificationEvents {
  const { runner } = deps;

  async function active(userIds: readonly string[]): Promise<string[]> {
    const out: string[] = [];
    for (const id of new Set(userIds)) {
      if ((await deps.users.getById(id))?.status === 'active') out.push(id);
    }
    return out;
  }

  async function usersOf(account: AccountRecord): Promise<string[]> {
    return (await deps.accountUsers.usersOf(account.id)).map((u) => u.userId);
  }

  /** Resolves who and what in the background, then one delivery per person. */
  function send(
    name: string,
    resolve: () => Promise<{ to: string[]; draft: NotificationBody } | null>,
  ): void {
    runner.run(name, async () => {
      const resolved = await resolve();
      if (!resolved) return;
      const recipients = await active(resolved.to);
      if (recipients.length === 0) return;
      const notification: Notification = {
        ...resolved.draft,
        instance: await deps.instanceName(),
      };
      for (const userId of recipients) {
        runner.run(`${name}:deliver`, () => deps.notifier.notify(userId, notification));
      }
    });
  }

  /** The creator of the mission, unless the act was theirs: they know it already. */
  async function missionNotice(
    missionId: string,
    kind: 'mission-account-lost' | 'mission-revoked',
    actorId: string,
  ): Promise<{ to: string[]; draft: NotificationBody } | null> {
    const mission = await deps.missions.getById(missionId);
    if (!mission || mission.creatorUserId === actorId) return null;
    return {
      to: [mission.creatorUserId],
      draft: { kind, mission: mission.name, path: NOTIFICATION_PATHS.mission(mission.id) },
    };
  }

  /**
   * The request, its mission, and whose bells ring: the users of the accounts that answer it,
   * and for "reach this resource" the mission's creator, who always answers it, when they use
   * none of those accounts (and so have no bell to mute there). `null` when
   * no one answers it (an account or the mission gone, a request of the old model).
   */
  async function addressed(requestId: string, missionId: string) {
    const request = await deps.requests.getById(requestId);
    const mission = request ? await deps.missions.getById(missionId) : null;
    if (!request || !mission) return null;
    const accounts = await deps.answeringAccounts(request, mission);
    const reach = request.sort === 'reach-resource';
    if (accounts.length === 0 && !reach) return null;
    const rung = new Set<string>();
    const users = new Set<string>();
    for (const account of accounts) {
      for (const id of await deps.rungOf(account)) rung.add(id);
      for (const user of await deps.accountUsers.usersOf(account.id)) users.add(user.userId);
    }
    // The creator answers it always; one who uses an answering account hears it by its bell.
    if (reach && !users.has(mission.creatorUserId)) rung.add(mission.creatorUserId);
    return { request, mission, rung: [...rung] };
  }

  return {
    requestOpened(event) {
      send('request-opened', async () => {
        const found = await addressed(event.requestId, event.missionId);
        if (!found) return null;
        const { mission } = found;
        const tool = event.tool === null ? null : (deps.toolTitle(event.tool) ?? event.tool);
        return {
          to: [...found.rung],
          draft: {
            kind: 'request-opened',
            request: event.request,
            requestId: event.requestId,
            mission: mission.name,
            tool,
            path: requestPath(event.requestId),
          },
        };
      });
    },
    requestAnswered(event) {
      // Closed as moot: nobody's answer and nothing changed, so it rings nobody.
      if (event.moot) return;
      send('request-answered', async () => {
        const found = await addressed(event.requestId, event.missionId);
        if (!found) return null;
        // The one who answered knows it; the others hear once that another user did.
        // An expiry, or a change of the mission that closed it, was nobody's answer.
        const answerer = found.request.decidedByUserId;
        return {
          to: found.rung.filter((id) => id !== answerer),
          draft: {
            kind: 'request-answered',
            request: event.request,
            requestId: event.requestId,
            state: event.state,
            byAnotherUser: answerer !== null,
            mission: found.mission.name,
            path: requestPath(event.requestId),
          },
        };
      });
    },
    accountNeedsReconnecting(accountId) {
      send('account-needs-reconnecting', async () => {
        const account = await deps.accounts.getById(accountId);
        if (!account) return null;
        return {
          to: await usersOf(account),
          draft: {
            kind: 'account-needs-reconnecting',
            account: account.displayName,
            path: NOTIFICATION_PATHS.account(account.id),
          },
        };
      });
    },
    missionAccountLost(missionId, actorId) {
      send('mission-account-lost', () => missionNotice(missionId, 'mission-account-lost', actorId));
    },
    missionRevoked(missionId, actorId) {
      send('mission-revoked', () => missionNotice(missionId, 'mission-revoked', actorId));
    },
    backupFailed() {
      send('backup-failed', async () => ({
        to: [...(await deps.administrators())],
        draft: { kind: 'backup-failed', path: NOTIFICATION_PATHS.backup },
      }));
    },
    masterKeyRecovered() {
      send('master-key-recovery', async () => ({
        to: [...(await deps.administrators())],
        draft: { kind: 'master-key-recovery', path: NOTIFICATION_PATHS.administrators },
      }));
    },
    pluginSignerAdded(signer) {
      send('plugin-signer-added', async () => ({
        to: [...(await deps.administrators())],
        draft: { kind: 'plugin-signer-added', signer, path: NOTIFICATION_PATHS.plugins },
      }));
    },
  };
}
