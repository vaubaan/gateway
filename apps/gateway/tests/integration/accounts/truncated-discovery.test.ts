/**
 * A discovery whose list is cut (a page limit of the service, `DiscoveredResources` with
 * `truncated`) adds and updates what it saw but marks nothing as gone: a resource missing
 * from a cut list may sit on a page the plugin did not read, and a gone row is the one
 * `cleanGoneItems` deletes. A complete list marks what it misses as before. The real
 * discovery over the real root, the Acme fixture (SDK 6, one type: `space`).
 */
import type { DiscoveredResources, Resource, ServicePlugin } from '@vaubaan/plugin-sdk';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { ACME, ACME_SPACE_TYPE, acmePlugin } from '../../support/compose/acme-sdk6';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { agePastStaleGrace } from '../../support/store/testing';

const space = (ref: string, displayName = ref): Resource => ({
  service: ACME,
  ref,
  displayName,
  type: ACME_SPACE_TYPE,
});

describe('a discovery whose list is cut', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  /** An account whose spaces `main` and `docs` were listed long ago; then `answer` is listed. */
  async function rediscovered(answer: readonly Resource[] | DiscoveredResources) {
    let listed: readonly Resource[] | DiscoveredResources = [space('main'), space('docs')];
    const plugin: ServicePlugin = { ...acmePlugin(), discoverResources: async () => listed };
    rig = await executionInstance({ plugins: [plugin] });
    const account = await rig.root.store.accounts.create({
      service: ACME,
      firstUserId: rig.ada.id,
      displayName: 'Acme main',
      credential: serializeSecret({ kind: 'api-key', fields: { api_key: 'k' }, metadata: {} }),
    });
    const ada = { user: rig.ada, groups: await rig.root.store.groups.groupsOf(rig.ada.id) };
    expect(await rig.root.accounts.service.discover(ada, account.id)).toMatchObject({ ok: true });
    agePastStaleGrace(rig.root.store, account.id);
    listed = answer;
    expect(await rig.root.accounts.service.discover(ada, account.id)).toMatchObject({ ok: true });
    const rows = await rig.root.store.accounts.listResources(account.id);
    return rows.map((r) => [r.ref, r.displayName, r.staleSince !== null]);
  }

  it('adds and updates what it lists, and marks nothing it misses as gone', async () => {
    const rows = await rediscovered({
      resources: [space('main', 'Main (renamed)'), space('web')],
      truncated: true,
    });
    expect(rows).toEqual([
      ['docs', 'docs', false],
      ['main', 'Main (renamed)', false],
      ['web', 'web', false],
    ]);
  });

  it('a complete list still marks what it misses as gone', async () => {
    const rows = await rediscovered([space('main', 'Main (renamed)'), space('web')]);
    expect(rows).toEqual([
      ['docs', 'docs', true],
      ['main', 'Main (renamed)', false],
      ['web', 'web', false],
    ]);
  });
});
