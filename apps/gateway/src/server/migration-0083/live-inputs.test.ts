/**
 * The frozen inputs of migration 0083 still equal what the plugins give today (their types,
 * actions, 5.x ids and `porting/*.yaml`): a porting table changed after the freeze would ship a
 * migration that no longer says what the plugins mean. Removed at the release's tag, with
 * `live-inputs.ts` (docs/handbook/gateway-release-and-migration.md, "R3"); after it the frozen
 * copy alone is the migration's source.
 */
import { describe, expect, it } from 'vitest';

import { readFrozenInputs } from './inputs';
import { liveInputs } from './live-inputs';

describe('the frozen inputs of migration 0083', () => {
  it('equal the plugins of the repository today', async () => {
    expect(readFrozenInputs()).toEqual(await liveInputs());
  }, 60_000);
});
