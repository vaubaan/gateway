/**
 * What a notification says (spec §4.2 bis): the instance, the kind, the mission's or account's
 * name and the tool; where it leads; nothing else, and one short line per name.
 */
import { describe, expect, it } from 'vitest';

import {
  buildPayload,
  NAME_MAX,
  NOTIFICATION_KINDS,
  reachesEveryChannel,
  serializePayload,
  type Notification,
} from './notification';

const INSTANCE = 'Acme gateway';

describe('notification payload', () => {
  it('words a request with the mission and the tool, and leads to the request page', () => {
    const payload = buildPayload({
      kind: 'request-opened',
      instance: INSTANCE,
      request: 'approval',
      requestId: 'req-1',
      mission: 'Release train',
      tool: 'Merge a pull request',
      path: '/r/req-1',
    });
    expect(payload).toEqual({
      title: INSTANCE,
      body: 'Release train asks for your approval to Merge a pull request. Open it to answer.',
      url: '/r/req-1',
      tag: '/r/req-1',
    });
  });

  it('words every kind', () => {
    const cases: Notification[] = [
      {
        kind: 'request-opened',
        instance: INSTANCE,
        request: 'claim',
        requestId: 'req-1',
        mission: 'M',
        tool: null,
        path: '/r/a',
      },
      {
        kind: 'request-opened',
        instance: INSTANCE,
        request: 'permission',
        requestId: 'req-1',
        mission: 'M',
        tool: 't',
        path: '/r/b',
      },
      {
        kind: 'account-needs-reconnecting',
        instance: INSTANCE,
        account: 'acme-org',
        path: '/accounts/c',
      },
      { kind: 'mission-orphaned', instance: INSTANCE, mission: 'M', path: '/missions/d' },
      { kind: 'mission-account-lost', instance: INSTANCE, mission: 'M', path: '/missions/f' },
      { kind: 'mission-revoked', instance: INSTANCE, mission: 'M', path: '/missions/e' },
      { kind: 'backup-failed', instance: INSTANCE, path: '/admin/encryption' },
      { kind: 'master-key-recovery', instance: INSTANCE, path: '/admin/users' },
      {
        kind: 'request-answered',
        instance: INSTANCE,
        request: 'approval',
        requestId: 'req-1',
        state: 'granted',
        byAnotherValidator: true,
        mission: 'M',
        path: '/r/req-1',
      },
      {
        kind: 'request-answered',
        instance: INSTANCE,
        request: 'claim',
        requestId: 'req-2',
        state: 'expired',
        byAnotherValidator: false,
        mission: 'M',
        path: '/r/req-2',
      },
    ];
    const bodies = cases.map((n) => buildPayload(n).body);
    expect(new Set(bodies).size).toBe(cases.length);
    for (const body of bodies) expect(body.length).toBeGreaterThan(0);
  });

  it('words how a request ended, and who answered it', () => {
    const { body } = buildPayload({
      kind: 'request-answered',
      instance: INSTANCE,
      request: 'approval',
      requestId: 'req-1',
      state: 'refused',
      byAnotherValidator: true,
      mission: 'Release train',
      path: '/r/req-1',
    });
    expect(body).toBe('The approval request of Release train was refused by another validator.');
  });

  it('sends a request answered to the generic addresses only, every other kind everywhere', () => {
    expect(NOTIFICATION_KINDS.filter((kind) => !reachesEveryChannel(kind))).toEqual([
      'request-answered',
    ]);
  });

  it('keeps a name to one short line', () => {
    const long = `Mission\nwith ${'x'.repeat(200)}`;
    const { body } = buildPayload({
      kind: 'mission-orphaned',
      instance: INSTANCE,
      mission: long,
      path: '/missions/a',
    });
    expect(body).not.toContain('\n');
    expect(body.split(' stopped')[0]?.length).toBe(NAME_MAX);
  });

  it('serializes to the four fields the service worker reads, and nothing more', () => {
    const json = JSON.parse(
      serializePayload({ kind: 'backup-failed', instance: INSTANCE, path: '/admin/encryption' }),
    ) as Record<string, unknown>;
    expect(Object.keys(json).sort()).toEqual(['body', 'tag', 'title', 'url']);
  });
});
