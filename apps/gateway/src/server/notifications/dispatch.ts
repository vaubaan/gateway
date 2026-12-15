/**
 * From an event to the people it concerns (spec §4.2 bis "What notifies, each to the one
 * person concerned"): who, and what to say, read from the store when the event happened.
 * Every method returns at once; the reads and the deliveries run in the background
 * runner, and nothing they do reaches the caller.
 *
 *   request opened                → every validator of the account it touches
 *   request answered              → the other validators, "by another validator"
 *                                   (generic addresses only)
 *   account needs reconnecting    → its owner (each member of an owning group)
 *   mission orphaned by another   → its creator
 *   account lost by another       → the mission's creator
 *   mission revoked by another    → its creator
 *   backup failed                 → every administrator
 *   master-key recovery           → every administrator
 *
 * A person who was deactivated is told nothing.
 */
import type { Logger } from '../logging';
import { requestPath } from '../requests/url';
import type {
  AccountRecord,
  MissionRecord,
  Principal,
  RequestRecord,
  UserRecord,
} from '../store/types';
import type { BackgroundRunner } from './background';
import type { NotificationEvents } from './events';
import type { Notification, NotificationBody } from './notification';
import type { Notifier } from './notifier';

/** Where a notification leads, other than a request: the pages of the interface. */
export const NOTIFICATION_PATHS = {
  mission: (id: string) => `/missions/${encodeURIComponent(id)}`,
  account: (id: string) => `/accounts/${encodeURIComponent(id)}`,
  /** The account's rules page, where a held resource is answered. */
  accountRules: (id: string) => `/accounts/${encodeURIComponent(id)}#labels`,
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
  readonly groups: { listMembers(groupId: string): Promise<UserRecord[]> };
  readonly requests: { getById(id: string): Promise<RequestRecord | null> };
  /** The hold a rule's choice wrote (`resource_holds`); absent: no placement is told. */
  readonly holds?: { get(resourceId: string): { readonly state: string } | null };
  /** Who answers the account's requests now (spec §3.6): `AccountValidators.validatorsOf`. */
  readonly validatorsOf: (account: AccountRecord) => Promise<readonly string[]>;
  /**
   * The accounts a request for one more account reaches now (`requests/account-asks.ts`):
   * their validators hear of it; with none, nobody does. Absent: nobody hears of one.
   */
  readonly accountsAsked?: (request: RequestRecord) => Promise<readonly AccountRecord[]>;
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

  async function membersOf(owner: Principal): Promise<string[]> {
    if (owner.kind === 'user') return [owner.id];
    return (await deps.groups.listMembers(owner.id)).map((member) => member.id);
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
    kind: 'mission-orphaned' | 'mission-account-lost' | 'mission-revoked',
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
   * The request, its mission, and the validators of the account it touches; `null` for a
   * request of the old model, which touches none, or one whose account or mission is gone.
   */
  async function addressed(requestId: string, missionId: string) {
    const request = await deps.requests.getById(requestId);
    if (request?.kind === 'account') {
      const reached = (await deps.accountsAsked?.(request)) ?? [];
      const mission = await deps.missions.getById(missionId);
      if (!mission || reached.length === 0) return null;
      const validators = new Set<string>();
      for (const account of reached) {
        for (const id of await deps.validatorsOf(account)) validators.add(id);
      }
      return { request, mission, validators: [...validators] };
    }
    if (!request?.accountId) return null;
    const [mission, account] = await Promise.all([
      deps.missions.getById(missionId),
      deps.accounts.getById(request.accountId),
    ]);
    if (!mission || !account) return null;
    return { request, mission, validators: await deps.validatorsOf(account) };
  }

  return {
    requestOpened(event) {
      send('request-opened', async () => {
        const found = await addressed(event.requestId, event.missionId);
        if (!found) return null;
        const { mission } = found;
        const tool = event.tool === null ? null : (deps.toolTitle(event.tool) ?? event.tool);
        return {
          to: [...found.validators],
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
      send('request-answered', async () => {
        const found = await addressed(event.requestId, event.missionId);
        if (!found) return null;
        // The one who answered knows it; the others hear once that another validator did.
        // An expiry, or a change of the mission that closed it, was nobody's answer.
        const answerer = found.request.decidedByUserId;
        return {
          to: found.validators.filter((id) => id !== answerer),
          draft: {
            kind: 'request-answered',
            request: event.request,
            requestId: event.requestId,
            state: event.state,
            byAnotherValidator: answerer !== null,
            mission: found.mission.name,
            path: requestPath(event.requestId),
          },
        };
      });
    },
    placementAsked(event) {
      send('placement-asked', async () => {
        if (deps.holds?.get(event.resourceId)?.state !== 'asked') return null;
        const account = await deps.accounts.getById(event.accountId);
        if (!account) return null;
        return {
          to: [...(await deps.validatorsOf(account))],
          draft: {
            kind: 'placement-asked',
            account: account.displayName,
            path: NOTIFICATION_PATHS.accountRules(account.id),
          },
        };
      });
    },
    accountNeedsReconnecting(accountId) {
      send('account-needs-reconnecting', async () => {
        const account = await deps.accounts.getById(accountId);
        if (!account) return null;
        return {
          to: await membersOf(account.owner),
          draft: {
            kind: 'account-needs-reconnecting',
            account: account.displayName,
            path: NOTIFICATION_PATHS.account(account.id),
          },
        };
      });
    },
    missionOrphaned(missionId, actorId) {
      send('mission-orphaned', () => missionNotice(missionId, 'mission-orphaned', actorId));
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
