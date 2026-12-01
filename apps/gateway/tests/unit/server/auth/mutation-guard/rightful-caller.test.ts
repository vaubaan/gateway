/**
 * Each mutation of the table (`support.ts`) lets its rightful caller through:
 * the request reaches the handler's own work, on a fresh rig per test (the
 * handler writes).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildRig, GUARDED, headersOf, PUBLIC_URL, rightfulCookie, type Rig } from './support';

describe('the mutation guard lets the rightful caller through', () => {
  let rig: Rig;
  beforeEach(async () => {
    rig = await buildRig();
  });
  afterEach(async () => {
    await rig.root.close();
  });

  describe.each(GUARDED)('%s', (_name, mutation) => {
    it('lets the rightful caller through', async () => {
      const cookie = await rightfulCookie(rig, mutation.role);
      const response = await mutation.run(rig, headersOf(mutation, { origin: PUBLIC_URL, cookie }));
      expect(response.status).toBe(mutation.passes);
    });
  });
});
