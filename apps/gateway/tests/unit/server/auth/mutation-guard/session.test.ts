/**
 * Each mutation of the table (`support.ts`) that reads a session refuses a
 * caller with none, a session of the wrong role and a bootstrap session whose
 * token was revoked, and writes nothing: every table of the store is compared
 * before and after.
 *
 * A refusal writes nothing, so the first two refusals share one rig; each
 * still starts from the state the rig was built in: after every test, the
 * store is compared with it, the sessions the tests sign in with left out
 * (each test creates its own, and no verdict reads another's).
 *
 * The revoked bootstrap session is a property of the authenticator every
 * handler goes through (`guardMutation`, then `authorize()`,
 * `src/server/auth/guard.ts`): it is proved once per role, a user endpoint and
 * an operator endpoint, each on a fresh rig since revoking the token writes. The
 * per-handler tests above show each handler takes that path (it refuses no
 * session and the wrong role through it); the page guards prove the same for
 * their session helpers (`tests/unit/app/*-guard.test.ts`).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  bootstrapCookie,
  buildRig,
  contentOf,
  headersOf,
  PUBLIC_URL,
  refusalOf,
  SESSION_GUARDED,
  userCookie,
  type Rig,
} from './support';

describe('the mutation guard refuses a missing or wrong session', () => {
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

  describe.each(SESSION_GUARDED)('%s', (_name, mutation) => {
    it('refuses a caller with no session, and writes nothing', async () => {
      const before = contentOf(rig.root);
      const response = await mutation.run(rig, headersOf(mutation, { origin: PUBLIC_URL }));
      expect(await refusalOf(response)).toEqual({ status: 401, error: 'unauthenticated' });
      expect(contentOf(rig.root)).toBe(before);
    });

    it('refuses a session of the wrong role, and writes nothing', async () => {
      // An operator endpoint: a plain user. A user endpoint: the bootstrap operator.
      const cookie =
        mutation.role === 'operator'
          ? await userCookie(rig.root, rig.seeded.ada)
          : await bootstrapCookie(rig.root);
      const before = contentOf(rig.root);
      const response = await mutation.run(rig, headersOf(mutation, { origin: PUBLIC_URL, cookie }));
      expect(await refusalOf(response)).toEqual({ status: 403, error: 'forbidden' });
      expect(contentOf(rig.root)).toBe(before);
    });
  });
});

/** The first mutation of each role that reads a session. */
const ONE_PER_ROLE = (['user', 'operator'] as const).map((role) => {
  const entry = SESSION_GUARDED.find(([, mutation]) => mutation.role === role);
  if (!entry) throw new Error(`no mutation of the role ${role}`);
  return entry;
});

describe('the mutation guard refuses a revoked bootstrap session', () => {
  let rig: Rig;
  beforeEach(async () => {
    rig = await buildRig();
  });
  afterEach(async () => {
    await rig.root.close();
  });

  describe.each(ONE_PER_ROLE)('%s', (_name, mutation) => {
    it('refuses a bootstrap session once the token is revoked, and writes nothing', async () => {
      const cookie = await bootstrapCookie(rig.root);
      await rig.root.auth.bootstrap.revoke();
      // The revoked session itself is destroyed; nothing else changes.
      const before = contentOf(rig.root, ['web_sessions']);
      const response = await mutation.run(rig, headersOf(mutation, { origin: PUBLIC_URL, cookie }));
      expect(await refusalOf(response)).toEqual({ status: 401, error: 'unauthenticated' });
      expect(contentOf(rig.root, ['web_sessions'])).toBe(before);
      expect(await rig.root.auth.authenticator.authenticate(new Headers({ cookie }))).toBeNull();
    });
  });
});
