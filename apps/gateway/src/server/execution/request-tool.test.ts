/**
 * `vaubaan__request` with a fake store and watch and a manual clock: the read, the reason
 * (stored while open, refused once closed, bounded), the wait (heartbeat, cap, wake, expiry no
 * act announced, abort), the request of another mission, and how a request is named.
 */
import type { MissionContext } from '@vaubaan/gateway-core';
import { describe, expect, it } from 'vitest';

import { ManualClock } from '../store/clock';
import type { RequestRecord } from '../store/types';
import type { RequestWatch } from '../requests/watch';
import { REASON_MAX_LENGTH, RequestTool, requestIdOf, WAIT_HEARTBEAT_MS } from './request-tool';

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
    cited: null,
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

/**
 * A store holding one request, whose `setReason` records each reason and the audit line it
 * writes; a watch whose sleep advances the clock by the delay, or is woken by `onSleep`.
 */
function rig(initial: RequestRecord, onSleep?: (n: number) => RequestRecord | void) {
  const clock = new ManualClock(START);
  let current = initial;
  const sleeps: number[] = [];
  const audit: { act: string; requestId: string; missionId: string }[] = [];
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
  const tool = new RequestTool({
    store: {
      requests: {
        getById: (id: string) => Promise.resolve(id === current.id ? current : null),
        setReason: (missionId: string, requestId: string, reason: string) => {
          if (missionId !== current.missionId || requestId !== current.id) {
            return Promise.resolve(null);
          }
          current = { ...current, reason };
          audit.push({ act: 'request-reason-added', requestId, missionId });
          return Promise.resolve(current);
        },
      },
      approvals: { getByRequest: () => Promise.resolve(null) },
    } as never,
    publicUrl: new URL('https://gateway.example.com'),
    clock,
    watch,
    waitMaxSeconds: 60,
  });
  return { tool, sleeps, clock, audit, current: () => current };
}

const json = (r: { content: unknown }) =>
  JSON.parse((r.content as { text: string }[])[0]!.text) as Record<string, unknown>;

describe('vaubaan__request: read and reason', () => {
  it('reads the state at once without a delay, and says how to wait or give a reason', async () => {
    const { tool, sleeps } = rig(request());
    const out = json(await tool.run(ctx, { request: 'https://gateway.example.com/r/r1' }));
    expect(out).toMatchObject({
      request_id: 'r1',
      state: 'open',
      request_url: 'https://gateway.example.com/r/r1',
    });
    expect(out).not.toHaveProperty('reason_added');
    expect(out).not.toHaveProperty('waited_seconds');
    expect(String(out.hint)).toContain('vaubaan__request with timeout_seconds');
    expect(String(out.hint)).toContain('reason');
    expect(sleeps).toEqual([]);
  });

  it('stores a reason on an open request, trimmed, the last replacing the one before', async () => {
    const { tool, audit, current } = rig(request());
    const first = json(await tool.run(ctx, { request: 'r1', reason: '  The notes say which.  ' }));
    expect(first).toMatchObject({ state: 'open', reason_added: true });
    expect(current().reason).toBe('The notes say which.');
    await tool.run(ctx, { request: 'r1', reason: 'Second thought.' });
    expect(current().reason).toBe('Second thought.');
    expect(audit).toEqual([
      { act: 'request-reason-added', requestId: 'r1', missionId: 'm1' },
      { act: 'request-reason-added', requestId: 'r1', missionId: 'm1' },
    ]);
  });

  it('does not add a reason to an answered or expired request, and says so', async () => {
    const answered = rig(request({ state: 'granted', decidedAt: START }));
    const out = json(await answered.tool.run(ctx, { request: 'r1', reason: 'Too late.' }));
    expect(out).toMatchObject({ state: 'granted', reason_added: false });
    expect(String(out.hint)).toMatch(
      /^The reason was not added: the request is already answered\./,
    );
    expect(answered.current().reason).toBeNull();
    expect(answered.audit).toEqual([]);

    const expired = rig(request({ expiresAt: '2026-12-13T08:00:00.000Z' }));
    const late = json(await expired.tool.run(ctx, { request: 'r1', reason: 'Too late.' }));
    expect(late).toMatchObject({ state: 'expired', reason_added: false });
    expect(String(late.hint)).toMatch(/^The reason was not added: the request already expired\./);
    expect(expired.audit).toEqual([]);
  });

  it('refuses a reason too long or empty, and stores nothing', async () => {
    const { tool, audit } = rig(request());
    const long = await tool.run(ctx, { request: 'r1', reason: 'x'.repeat(REASON_MAX_LENGTH + 1) });
    expect(long.isError).toBe(true);
    expect(json(long).error).toBe('invalid-request');
    const blank = await tool.run(ctx, { request: 'r1', reason: '   ' });
    expect(json(blank).error).toBe('invalid-request');
    expect(audit).toEqual([]);
    const most = await tool.run(ctx, { request: 'r1', reason: 'x'.repeat(REASON_MAX_LENGTH) });
    expect(json(most).reason_added).toBe(true);
  });

  it('refuses an argument it does not know', async () => {
    const { tool } = rig(request());
    expect(json(await tool.run(ctx, { request: 'r1', wait: true })).error).toBe('invalid-request');
  });

  it('reads a request of another mission as unknown, and stores no reason on it', async () => {
    const { tool, audit, current } = rig(request({ missionId: 'm2' }));
    const other = await tool.run(ctx, { request: 'r1', reason: 'Mine now.' });
    expect(other.isError).toBe(true);
    expect(json(other).error).toBe('unknown-request');
    expect(current().reason).toBeNull();
    expect(audit).toEqual([]);
  });
});

describe('vaubaan__request: wait', () => {
  it('sends a heartbeat at least every 15 s while the request stays open', async () => {
    const { tool, sleeps } = rig(request());
    const beats: number[] = [];
    const out = await tool.run(
      ctx,
      { request: 'r1', timeout_seconds: 40 },
      { heartbeat: (s) => Promise.resolve(void beats.push(s)) },
    );
    expect(sleeps).toEqual([WAIT_HEARTBEAT_MS, WAIT_HEARTBEAT_MS, 10_000]);
    expect(beats).toEqual([15, 30]);
    expect(json(out)).toMatchObject({ state: 'open', waited_seconds: 40 });
  });

  it('caps the delay at the instance ceiling and says so', async () => {
    const { tool } = rig(request());
    expect(json(await tool.run(ctx, { request: 'r1', timeout_seconds: 3600 }))).toMatchObject({
      state: 'open',
      waited_seconds: 60,
      timeout_capped_to: 60,
    });
  });

  it('answers at once when woken by the decision', async () => {
    const { tool, sleeps } = rig(request(), () => request({ state: 'refused', decidedAt: START }));
    expect(json(await tool.run(ctx, { request: 'r1', timeout_seconds: 60 }))).toMatchObject({
      state: 'refused',
      waited_seconds: 0,
    });
    expect(sleeps).toHaveLength(1);
  });

  it('sees the request expire though no act announced it', async () => {
    const { tool, sleeps } = rig(request({ expiresAt: '2026-12-13T09:00:05.000Z' }));
    expect(json(await tool.run(ctx, { request: 'r1', timeout_seconds: 60 }))).toMatchObject({
      state: 'expired',
      waited_seconds: 5,
    });
    expect(sleeps).toEqual([5000]);
  });

  it('stops when the caller goes away', async () => {
    const { tool } = rig(request());
    const out = await tool.run(
      ctx,
      { request: 'r1', timeout_seconds: 60 },
      { signal: AbortSignal.abort() },
    );
    expect(json(out)).toMatchObject({ state: 'open', waited_seconds: 0 });
  });

  it('stores the reason, then waits, and answers on the grant', async () => {
    const { tool, current } = rig(request(), () =>
      request({ state: 'granted', decidedAt: START, reason: current().reason }),
    );
    const out = json(await tool.run(ctx, { request: 'r1', reason: 'Why.', timeout_seconds: 60 }));
    expect(out).toMatchObject({ state: 'granted', reason_added: true, waited_seconds: 0 });
    expect(current().reason).toBe('Why.');
  });

  it('refuses a bad delay', async () => {
    const { tool } = rig(request());
    const bad = await tool.run(ctx, { request: 'r1', timeout_seconds: 0 });
    expect(json(bad).error).toBe('invalid-request');
    const half = await tool.run(ctx, { request: 'r1', timeout_seconds: 1.5 });
    expect(json(half).error).toBe('invalid-request');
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
