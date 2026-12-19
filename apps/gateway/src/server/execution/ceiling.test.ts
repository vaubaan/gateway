/**
 * The plugin's rate ceiling (risk model §4bis): one window per service, account and grain,
 * its limit passed in; judged without recording, recorded only when a call reaches the
 * service. The door's own tests drive it through the stages
 * (tests/integration/execution/plugin-ceiling.test.ts).
 */
import { describe, expect, it } from 'vitest';

import { SlidingWindowRateLimiter } from '../rate-limit';
import { judgeCeiling, recordCeiling, type CeilingKey, type CeilingLimit } from './ceiling';

const T0 = Date.parse('2026-12-18T09:00:00.000Z');
const KEY: CeilingKey = { service: 'depot', accountId: 'acc_1', grain: 'depot.read' };
const LIMIT: CeilingLimit = { calls: 2, windowSeconds: 60 };

describe('judgeCeiling', () => {
  it('passes under the limit and reads the window without recording', () => {
    const windows = new SlidingWindowRateLimiter();
    for (let n = 0; n < 5; n += 1) expect(judgeCeiling(windows, KEY, LIMIT, T0)).toBeNull();
    recordCeiling(windows, KEY, LIMIT, T0);
    expect(judgeCeiling(windows, KEY, LIMIT, T0)).toBeNull();
  });

  it('refuses at the limit, saying how long until one more call fits, at least a second', () => {
    const windows = new SlidingWindowRateLimiter();
    recordCeiling(windows, KEY, LIMIT, T0);
    recordCeiling(windows, KEY, LIMIT, T0 + 20_000);
    expect(judgeCeiling(windows, KEY, LIMIT, T0 + 30_000)).toEqual({ retryAfterSeconds: 30 });
    expect(judgeCeiling(windows, KEY, LIMIT, T0 + 59_999)).toEqual({ retryAfterSeconds: 1 });
    // The first call leaves the window: one more fits.
    expect(judgeCeiling(windows, KEY, LIMIT, T0 + 60_000)).toBeNull();
  });

  it('keeps one window per service, account and grain', () => {
    const windows = new SlidingWindowRateLimiter();
    recordCeiling(windows, KEY, LIMIT, T0);
    recordCeiling(windows, KEY, LIMIT, T0);
    expect(judgeCeiling(windows, KEY, LIMIT, T0)).not.toBeNull();
    for (const other of [
      { ...KEY, accountId: 'acc_2' },
      { ...KEY, grain: 'depot.write' },
      { ...KEY, service: 'other' },
    ]) {
      expect(judgeCeiling(windows, other, LIMIT, T0)).toBeNull();
    }
  });

  it('reads the limit it is given: the same window under a wider limit passes', () => {
    const windows = new SlidingWindowRateLimiter();
    recordCeiling(windows, KEY, LIMIT, T0);
    recordCeiling(windows, KEY, LIMIT, T0);
    expect(judgeCeiling(windows, KEY, { calls: 3, windowSeconds: 60 }, T0)).toBeNull();
    expect(judgeCeiling(windows, KEY, { calls: 2, windowSeconds: 60 }, T0)).not.toBeNull();
  });
});
