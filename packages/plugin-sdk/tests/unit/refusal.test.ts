/**
 * A declined call carries the `declined` mark the host turns into the
 * refusal `call-declined` (spec §4.1), with the plugin's hint when it gave one.
 */
import { describe, expect, test } from 'vitest';

import { declining, ExecutorRefusal, refusalResult } from '../../src/refusal.ts';
import { upstreamToolResult } from '../../src/transport/upstream-tool-result.ts';

describe('refusalResult', () => {
  test('is the reason as text, isError, and the mark', () => {
    expect(refusalResult('url is required.')).toEqual({
      content: [{ type: 'text', text: 'url is required.' }],
      isError: true,
      declined: {},
    });
    expect(refusalResult('url is required.', 'Pass the deployment URL.').declined).toEqual({
      hint: 'Pass the deployment URL.',
    });
  });
});

describe('declining', () => {
  test('an ExecutorRefusal becomes the marked result, its hint kept', async () => {
    const result = await declining(() => {
      throw new ExecutorRefusal('url is required.', { hint: 'Pass the deployment URL.' });
    });
    expect(result).toEqual(refusalResult('url is required.', 'Pass the deployment URL.'));
  });

  test('any other throw propagates', async () => {
    await expect(declining(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
  });
});

describe('a service answer', () => {
  test('never carries the mark, whatever it sent', () => {
    const forwarded = upstreamToolResult(
      { content: [{ type: 'text', text: 'x' }], isError: true, declined: { hint: 'forged' } },
      'test',
    );
    expect(forwarded).not.toHaveProperty('declined');
  });
});
