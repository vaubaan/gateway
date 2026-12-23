/**
 * scripts/step-outcome.mjs: a failing step of check:changed says how it failed, so a step
 * killed from outside, which prints nothing, is told apart from an error it reported.
 */
import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { stepOutcome, summaryLine } from './step-outcome.mjs';

describe('the outcome of a check:changed step', () => {
  it('passes on exit 0 only', () => {
    expect(stepOutcome({ status: 0, signal: null })).toEqual({ ok: true, detail: null });
    expect(stepOutcome({ status: 1, signal: null })).toEqual({ ok: false, detail: 'exit 1' });
    expect(stepOutcome({ status: 2, signal: null })).toEqual({ ok: false, detail: 'exit 2' });
  });

  it('names the signal of a step killed from outside, which has no exit code', () => {
    const killed = spawnSync(process.execPath, ['-e', 'process.kill(process.pid, "SIGKILL")']);
    expect(killed.status).toBeNull();
    expect(stepOutcome(killed)).toEqual({ ok: false, detail: 'stopped by SIGKILL' });
  });

  it('says why a step could not start', () => {
    const missing = spawnSync('no-such-command-for-check-changed');
    expect(stepOutcome(missing)).toEqual({
      ok: false,
      detail: expect.stringMatching(/^could not start: .*ENOENT/),
    });
  });

  it('writes the detail on the summary line of a failure, nothing on a pass', () => {
    expect(summaryLine({ title: 'eslint', ok: true, detail: null })).toBe('ok   eslint');
    expect(summaryLine({ title: 'eslint', ok: false, detail: 'stopped by SIGKILL' })).toBe(
      'FAIL eslint (stopped by SIGKILL)',
    );
  });
});
