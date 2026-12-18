/**
 * The wait for a request's answer with a fake watch and a manual clock: the heartbeat, the
 * cap, the expiry no act announced, the abort, and how a request is named.
 */
import type { MissionContext } from '@vaubaan/gateway-core';
import { describe, expect, it } from 'vitest';

import { ManualClock } from '../store/clock';
import type { RequestRecord } from '../store/types';
import type { RequestWatch } from '../requests/watch';
import { RequestWait, requestIdOf, WAIT_HEARTBEAT_MS } from './request-wait';

const START = '2026-12-13T09:00:00.000Z';
const ctx = { mission: { id: 'm1' } } as unknown as MissionContext;

function request(overrides: Partial<RequestRecord> = {}): RequestRecord {
  return {
    id: 'r1',
    missionId: 'm1',
    accountId: 'a1',
    missionLogId: null,
    sort: 'reset-counter',
    labelId: null,
    resourceId: null,
    reason: null,
    state: 'open',
    riskId: 'depot.write',
    riskIds: ['depot.write'],
    lines: [],
    tool: null,
    fingerprint: null,
    hasArguments: false,
    createdAt: START,
    expiresAt: '2026-12-14T09:00:00.000Z',
    decidedAt: null,
    decidedByUserId: null,
    decision: null,
    ...overrides,
  };
}

/** A watch whose sleep advances the clock by the delay, or is woken by `onSleep`. */
function rig(initial: RequestRecord, onSleep?: (n: number) => RequestRecord | void) {
  const clock = new ManualClock(START);
  let current = initial;
  const sleeps: number[] = [];
  const watch: RequestWatch = {
    sleep(_id, ms, signal) {
      sleeps.push(ms);
      if (signal?.aborted) return Promise.resolve(false);
      const next = onSleep?.(sleeps.length);
      if (next) {
        current = next;
        return Promise.resolve(true);
      }
      clock.advance(ms);
      return Promise.resolve(false);
    },
    answered: () => undefined,
    size: 0,
  };
  const wait = new RequestWait({
    store: {
      requests: { getById: (id: string) => Promise.resolve(id === current.id ? current : null) },
      approvals: { getByRequest: () => Promise.resolve(null) },
    } as never,
    publicUrl: new URL('https://gateway.example.com'),
    clock,
    watch,
    waitMaxSeconds: 60,
  });
  return { wait, sleeps, clock };
}

const json = (r: { content: unknown }) =>
  JSON.parse((r.content as { text: string }[])[0]!.text) as Record<string, unknown>;

describe('vaubaan__wait_for_request', () => {
  it('sends a heartbeat at least every 15 s while the request stays open', async () => {
    const { wait, sleeps } = rig(request());
    const beats: number[] = [];
    const out = await wait.wait(
      ctx,
      { request: 'r1', timeout_seconds: 40 },
      { heartbeat: (s) => Promise.resolve(void beats.push(s)) },
    );
    expect(sleeps).toEqual([WAIT_HEARTBEAT_MS, WAIT_HEARTBEAT_MS, 10_000]);
    expect(beats).toEqual([15, 30]);
    expect(json(out)).toMatchObject({ state: 'open', waited_seconds: 40 });
  });

  it('caps the delay at the instance ceiling and says so', async () => {
    const { wait } = rig(request());
    expect(json(await wait.wait(ctx, { request: 'r1', timeout_seconds: 3600 }))).toMatchObject({
      state: 'open',
      waited_seconds: 60,
      timeout_capped_to: 60,
    });
  });

  it('answers at once when woken by the decision', async () => {
    const { wait, sleeps } = rig(request(), () => request({ state: 'refused', decidedAt: START }));
    expect(json(await wait.wait(ctx, { request: 'r1', timeout_seconds: 60 }))).toMatchObject({
      state: 'refused',
      waited_seconds: 0,
    });
    expect(sleeps).toHaveLength(1);
  });

  it('sees the request expire though no act announced it', async () => {
    const { wait, sleeps } = rig(request({ expiresAt: '2026-12-13T09:00:05.000Z' }));
    expect(json(await wait.wait(ctx, { request: 'r1', timeout_seconds: 60 }))).toMatchObject({
      state: 'expired',
      waited_seconds: 5,
    });
    expect(sleeps).toEqual([5000]);
  });

  it('stops when the caller goes away', async () => {
    const { wait } = rig(request());
    const out = await wait.wait(
      ctx,
      { request: 'r1', timeout_seconds: 60 },
      { signal: AbortSignal.abort() },
    );
    expect(json(out)).toMatchObject({ state: 'open', waited_seconds: 0 });
  });

  it('reads a request of another mission as unknown, and refuses a bad delay', async () => {
    const { wait } = rig(request({ missionId: 'm2' }));
    const other = await wait.wait(ctx, { request: 'r1', timeout_seconds: 5 });
    expect(other.isError).toBe(true);
    expect(json(other).error).toBe('unknown-request');
    const bad = await wait.wait(ctx, { request: 'r1', timeout_seconds: 0 });
    expect(json(bad).error).toBe('invalid-request');
  });
});

describe('requestIdOf', () => {
  it('reads an id, or the last segment of a /r/ URL', () => {
    expect(requestIdOf('abc')).toBe('abc');
    expect(requestIdOf('https://gateway.example.com/r/abc')).toBe('abc');
    expect(requestIdOf('https://gateway.example.com/r/abc?x=1#y')).toBe('abc');
    expect(requestIdOf('/r/%E0')).toBe('%E0');
  });
});
