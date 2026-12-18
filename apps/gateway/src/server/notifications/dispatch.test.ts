/**
 * Who each event reaches (spec §4.2 bis "each to the one person concerned"), with the store's
 * reads faked: the validators of a request's account (spec §3.6), the creator, each user of
 * the account, every administrator; never a deactivated person; never
 * the creator who revoked their own mission, nor the validator who answered.
 */
import { describe, expect, it } from 'vitest';

import { createLogger } from '../logging';
import type { AccountRecord, MissionRecord, RequestRecord, UserRecord } from '../store/types';
import { createBackgroundRunner } from './background';
import { createNotificationDispatch } from './dispatch';
import type { Notification } from './notification';

const logger = createLogger({ level: 'error', redact: (text) => text, write: () => undefined });

function user(id: string, status: UserRecord['status'] = 'active'): UserRecord {
  return {
    id,
    issuer: 'http://idp.test',
    subject: id,
    email: `${id}@example.com`,
    displayName: id,
    status,
    createdAt: '2026-11-01T00:00:00.000Z',
    lastLoginAt: null,
  } as UserRecord;
}

function setup() {
  const sent: Array<{ userId: string; notification: Notification }> = [];
  const users = new Map(
    ['ada', 'bob', 'cyd', 'gone'].map((id) => [id, user(id, id === 'gone' ? 'removed' : 'active')]),
  );
  const missions = new Map<string, Pick<MissionRecord, 'id' | 'name' | 'creatorUserId'>>([
    ['m1', { id: 'm1', name: 'Release train', creatorUserId: 'ada' }],
    ['m2', { id: 'm2', name: 'Old one', creatorUserId: 'gone' }],
  ]);
  const accounts = new Map<string, Pick<AccountRecord, 'id' | 'displayName'>>([
    ['c1', { id: 'c1', displayName: 'acme-org' }],
    ['c2', { id: 'c2', displayName: 'team account' }],
  ]);
  const accountUsers = new Map<string, string[]>([
    ['c1', ['ada']],
    ['c2', ['bob', 'cyd', 'gone']],
  ]);
  // r1 waits, r2 was answered by Bob; r0 is of the old model and touches no account.
  // ra asks for one more account and reaches both accounts; rn reaches none.
  const requests = new Map<
    string,
    Pick<RequestRecord, 'id' | 'kind' | 'accountId' | 'decidedByUserId'>
  >([
    ['r1', { id: 'r1', kind: 'approval', accountId: 'c2', decidedByUserId: null }],
    ['r2', { id: 'r2', kind: 'approval', accountId: 'c2', decidedByUserId: 'bob' }],
    ['r0', { id: 'r0', kind: 'approval', accountId: null, decidedByUserId: null }],
    ['ra', { id: 'ra', kind: 'account', accountId: null, decidedByUserId: null }],
    ['rn', { id: 'rn', kind: 'account', accountId: null, decidedByUserId: null }],
  ]);
  const holds = new Map<string, { state: string }>([
    ['h1', { state: 'asked' }],
    ['h2', { state: 'refused' }],
  ]);
  const runner = createBackgroundRunner(logger);
  const events = createNotificationDispatch({
    notifier: {
      async notify(userId, notification) {
        sent.push({ userId, notification });
      },
    },
    runner,
    missions: { getById: async (id) => (missions.get(id) as MissionRecord | undefined) ?? null },
    accounts: {
      getById: async (id) => (accounts.get(id) as AccountRecord | undefined) ?? null,
    },
    users: { getById: async (id) => users.get(id) ?? null },
    accountUsers: {
      usersOf: async (id) => (accountUsers.get(id) ?? []).map((userId) => ({ userId })),
    },
    requests: { getById: async (id) => (requests.get(id) as RequestRecord | undefined) ?? null },
    // A rule's "ask a validator" held h1 (asked) and h2 (already refused); h0 was never held.
    holds: { get: (id) => holds.get(id) ?? null },
    // The team account's validators: its users. Ada created the missions.
    validatorsOf: async (account) => (account.id === 'c2' ? ['bob', 'cyd', 'gone'] : ['ada']),
    accountsAsked: async (request) =>
      request.id === 'ra'
        ? [accounts.get('c1'), accounts.get('c2')].map((a) => a as AccountRecord)
        : [],
    administrators: async () => ['cyd', 'gone'],
    instanceName: async () => 'Acme',
    toolTitle: (tool) => (tool === 'github__merge_pull_request' ? 'Merge a pull request' : null),
    logger,
  });
  const recipients = async () => {
    await runner.idle();
    return sent.map((s) => s.userId).sort();
  };
  return { events, sent, recipients, runner };
}

describe('notification dispatch', () => {
  it('tells every active validator of the account a request touches, naming the tool by its title', async () => {
    const { events, sent, recipients } = setup();
    events.requestOpened({
      requestId: 'r1',
      missionId: 'm1',
      request: 'approval',
      tool: 'github__merge_pull_request',
    });
    expect(sent).toEqual([]); // nothing in the caller's turn
    // Not Ada, who created the mission: she is not a validator of the team account.
    expect(await recipients()).toEqual(['bob', 'cyd']);
    expect(sent[0]?.notification).toEqual({
      kind: 'request-opened',
      instance: 'Acme',
      request: 'approval',
      requestId: 'r1',
      mission: 'Release train',
      tool: 'Merge a pull request',
      path: '/r/r1',
    });
  });

  it('tells a request for one more account to the validators of every account it reaches, and to nobody when it reaches none', async () => {
    const { events, recipients } = setup();
    events.requestOpened({ requestId: 'rn', missionId: 'm1', request: 'account', tool: null });
    expect(await recipients()).toEqual([]);
    events.requestOpened({ requestId: 'ra', missionId: 'm1', request: 'account', tool: null });
    expect(await recipients()).toEqual(['ada', 'bob', 'cyd']);
  });

  it('tells the other validators that another one answered a request, by its id and state; never the one who did', async () => {
    const { events, sent, recipients } = setup();
    events.requestAnswered({
      requestId: 'r2',
      missionId: 'm1',
      request: 'approval',
      state: 'granted',
    });
    expect(sent).toEqual([]);
    expect(await recipients()).toEqual(['cyd']);
    expect(sent[0]?.notification).toEqual({
      kind: 'request-answered',
      instance: 'Acme',
      request: 'approval',
      requestId: 'r2',
      state: 'granted',
      byAnotherValidator: true,
      mission: 'Release train',
      path: '/r/r2',
    });
  });

  it('tells every validator of a request that expired: nobody answered it', async () => {
    const { events, sent, recipients } = setup();
    events.requestAnswered({
      requestId: 'r1',
      missionId: 'm1',
      request: 'claim',
      state: 'expired',
    });
    expect(await recipients()).toEqual(['bob', 'cyd']);
    expect(sent[0]?.notification).toMatchObject({ state: 'expired', byAnotherValidator: false });
  });

  it('tells nobody of a request of the old model, which touches no account', async () => {
    const { events, recipients } = setup();
    events.requestOpened({ requestId: 'r0', missionId: 'm1', request: 'claim', tool: null });
    events.requestAnswered({
      requestId: 'r0',
      missionId: 'm1',
      request: 'claim',
      state: 'expired',
    });
    expect(await recipients()).toEqual([]);
  });

  it('tells every active validator of the account that a rule asks about a new resource, naming no resource; nobody once the hold is no longer asked', async () => {
    const { events, sent, recipients } = setup();
    events.placementAsked({ accountId: 'c2', resourceId: 'h1' });
    expect(sent).toEqual([]); // nothing in the caller's turn
    expect(await recipients()).toEqual(['bob', 'cyd']);
    expect(sent[0]?.notification).toEqual({
      kind: 'placement-asked',
      instance: 'Acme',
      account: 'team account',
      path: '/accounts/c2#labels',
    });
    sent.length = 0;
    events.placementAsked({ accountId: 'c2', resourceId: 'h2' });
    events.placementAsked({ accountId: 'c2', resourceId: 'h0' });
    events.placementAsked({ accountId: 'no-such-account', resourceId: 'h1' });
    expect(await recipients()).toEqual([]);
  });

  it('tells each active user of an account that needs reconnecting', async () => {
    const { events, recipients, sent } = setup();
    events.accountNeedsReconnecting('c1');
    expect(await recipients()).toEqual(['ada']);
    sent.length = 0;
    events.accountNeedsReconnecting('c2');
    expect(await recipients()).toEqual(['bob', 'cyd']);
    expect(sent[0]?.notification.path).toBe('/accounts/c2');
  });

  it('tells the creator of a mission revoked or orphaned by someone else, never by themselves', async () => {
    const { events, recipients, sent } = setup();
    events.missionRevoked('m1', 'ada');
    expect(await recipients()).toEqual([]);
    events.missionRevoked('m1', 'bob');
    expect(await recipients()).toEqual(['ada']);
    sent.length = 0;
    events.missionOrphaned('m1', 'ada');
    expect(await recipients()).toEqual([]);
    events.missionOrphaned('m1', 'bob');
    expect(await recipients()).toEqual(['ada']);
  });

  it('tells the creator of a mission that lost an account through someone else, never through themselves', async () => {
    const { events, recipients, sent } = setup();
    events.missionAccountLost('m1', 'ada');
    expect(await recipients()).toEqual([]);
    events.missionAccountLost('m1', 'bob');
    expect(await recipients()).toEqual(['ada']);
    expect(sent[0]?.notification).toMatchObject({
      kind: 'mission-account-lost',
      path: '/missions/m1',
    });
  });

  it('tells every active administrator of a failed backup and of a recovery', async () => {
    const { events, recipients, sent } = setup();
    events.backupFailed();
    events.masterKeyRecovered();
    expect(await recipients()).toEqual(['cyd', 'cyd']);
    expect(sent.map((s) => s.notification.kind).sort()).toEqual([
      'backup-failed',
      'master-key-recovery',
    ]);
  });

  it('tells a deactivated person nothing, and survives what is not there', async () => {
    const { events, recipients } = setup();
    events.missionOrphaned('m2', 'bob');
    events.missionOrphaned('no-such-mission', 'bob');
    events.accountNeedsReconnecting('no-such-account');
    expect(await recipients()).toEqual([]);
  });
});
