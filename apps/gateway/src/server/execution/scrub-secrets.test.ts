/**
 * `scrubSecrets`: the account's secrets replaced in a service's error text before it
 * reaches the agent. The path through the door is
 * `tests/integration/execution/upstream-error-scrub.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import { SCRUBBED, scrubSecrets } from './scrub-secrets';

describe('scrubSecrets', () => {
  it('replaces the longest secret first, and leaves short values alone', () => {
    expect(scrubSecrets('a abcdefgh-ijkl b abcdefgh', ['abcdefgh', 'abcdefgh-ijkl', 'ab'])).toBe(
      `a ${SCRUBBED} b ${SCRUBBED}`,
    );
  });
});
