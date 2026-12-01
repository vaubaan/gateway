/**
 * Every mutating handler goes through the one guard (spec §6 "every mutation
 * requires a valid session and an origin check"; `server/auth/guard.ts`).
 *
 * Two structural tests keep the table of `support.ts` complete: a handler
 * added to a module must be classified (a mutation with its role, a read with
 * the reason, or an OAuth protocol endpoint that reads no session at all), and
 * a route file that exports a mutating HTTP method may only delegate to a
 * handler classified as a mutation, to a protocol endpoint or to an MCP door.
 * The other suites of this folder drive each mutation.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  BEARER_DOORS,
  buildRig,
  DELEGATION,
  GUARDED,
  MUTATING_ROUTES,
  MUTATIONS,
  READS,
  SETUP_ROUTE_PRESENT,
  SURFACES,
  type Rig,
} from './support';

describe('the mutation guard covers every mutating handler', () => {
  // Read only: the names of the handlers the composition root exposes.
  let rig: Rig;
  beforeAll(async () => {
    rig = await buildRig();
  });
  afterAll(async () => {
    await rig.root.close();
  });

  it('classifies every handler of the human surfaces', () => {
    const handlers = SURFACES.flatMap((surface) =>
      Object.keys(rig.root[surface].handlers).map((name) => `${surface}.handlers.${name}`),
    );
    const classified = [...Object.keys(MUTATIONS), ...Object.keys(READS)];
    expect(handlers.sort()).toEqual(classified.sort());
  });

  it('finds the mutating routes of the app, the setup route among them', () => {
    expect(MUTATING_ROUTES.length).toBeGreaterThanOrEqual(GUARDED.length);
    expect(SETUP_ROUTE_PRESENT).toBe(true);
  });

  /**
   * Setup mode has no store, so no session: the route is authenticated by the
   * bootstrap token of the configuration, origin-checked, throttled
   * (`server/setup/handlers.ts`; `tests/integration/compose/setup-mode-restore.test.ts`).
   */
  const SETUP_ROUTES = ['api/setup/master-key/route.ts'];

  it.each(MUTATING_ROUTES.filter((route) => !SETUP_ROUTES.includes(route.name)))(
    '$name delegates to a guarded mutation only',
    ({ source }) => {
      const delegations = [...source.matchAll(DELEGATION)]
        .map((match) => match[1] ?? '')
        .filter((delegation) => !BEARER_DOORS.test(delegation));
      for (const delegation of delegations) expect(Object.keys(MUTATIONS)).toContain(delegation);
      if (delegations.length === 0) {
        // A bearer door, or the retired management door, which answers 404 to anyone.
        expect(source).toMatch(
          /\.(?:execution|accountImport)\.handlers\.|retiredManagementDoorResponse\(/,
        );
      }
    },
  );
});
