/**
 * Each mutation of the table (`support.ts`) refuses a request from another
 * origin, whoever sends it, and writes nothing: every table of the store is
 * compared before and after.
 *
 * One foreign origin per mutation: what each handler must prove is that it calls the
 * guard before anything else. The ways a request can be foreign (another origin, no
 * Origin and no Referer, a foreign Referer, an opaque `null` Origin) are the guard's
 * own rules, tested once in `src/server/auth/origin.test.ts`.
 *
 * A refusal writes nothing, so the tests share one rig instead of building
 * 400 of them; each still starts from the state the rig was built in: after
 * every test, the store is compared with it, the sessions the tests sign in
 * with left out (each test creates its own, and no verdict reads another's).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  buildRig,
  contentOf,
  FOREIGN_ORIGIN,
  GUARDED,
  headersOf,
  refusalOf,
  rightfulCookie,
  type Rig,
} from './support';

describe('the mutation guard refuses another origin', () => {
  let rig: Rig;
  let pristine: string;
  beforeAll(async () => {
    rig = await buildRig();
    pristine = contentOf(rig.root, ['web_sessions']);
  });
  afterEach(() => {
    expect(contentOf(rig.root, ['web_sessions']), 'the shared rig was written').toBe(pristine);
  });
  afterAll(async () => {
    await rig.root.close();
  });

  describe.each(GUARDED)('%s', (_name, mutation) => {
    it('refuses another origin, and writes nothing', async () => {
      const cookie = await rightfulCookie(rig, mutation.role);
      const before = contentOf(rig.root);
      const response = await mutation.run(
        rig,
        headersOf(mutation, { origin: FOREIGN_ORIGIN, cookie }),
      );
      expect(await refusalOf(response)).toEqual({ status: 403, error: 'origin-mismatch' });
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(contentOf(rig.root)).toBe(before);
    });
  });
});
