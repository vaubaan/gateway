/**
 * A discovery that names a list the service refused (`DiscoveredResources.unread`) is recorded
 * with the account's last discovery, for its page to say why that type lists nothing (intent
 * scope-a-mission-with-my-own-labels, "Be told why a service listed none of a resource type").
 * The rest of the list is stored as usual; a type the plugin does not declare is not recorded;
 * the next discovery that reads the list clears it. The real discovery over the real root, the
 * Acme fixture (SDK 6, one type: `space`).
 */
import type { DiscoveredResources, Resource, ServicePlugin } from '@vaubaan/plugin-sdk';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { ACME, ACME_SPACE_TYPE, acmePlugin } from '../../support/compose/acme-sdk6';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';

const space = (ref: string): Resource => ({
  service: ACME,
  ref,
  displayName: ref,
  type: ACME_SPACE_TYPE,
});

describe('a discovery that names a list the service refused', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('records the refused type with its reason, keeps the rest, and clears it once read', async () => {
    let listed: readonly Resource[] | DiscoveredResources = {
      resources: [space('main')],
      unread: [
        { type: ACME_SPACE_TYPE, reason: 'Acme refused the list of archived spaces (code 10).' },
        { type: 'ghost', reason: 'A type Acme does not declare.' },
      ],
    };
    const plugin: ServicePlugin = { ...acmePlugin(), discoverResources: async () => listed };
    rig = await executionInstance({ plugins: [plugin] });
    const account = await rig.root.store.accounts.create({
      service: ACME,
      firstUserId: rig.ada.id,
      displayName: 'Acme main',
      credential: serializeSecret({ kind: 'api-key', fields: { api_key: 'k' }, metadata: {} }),
    });
    const ada = { user: rig.ada, groups: await rig.root.store.groups.groupsOf(rig.ada.id) };

    expect(await rig.root.accounts.service.discover(ada, account.id)).toMatchObject({
      ok: true,
      count: 1,
      unread: [
        { type: ACME_SPACE_TYPE, reason: 'Acme refused the list of archived spaces (code 10).' },
      ],
    });
    const detail = await rig.root.accounts.service.get(ada, account.id);
    expect(detail.discovery?.unread).toEqual([
      { type: ACME_SPACE_TYPE, reason: 'Acme refused the list of archived spaces (code 10).' },
    ]);
    expect(detail.resources.map((r) => r.ref)).toEqual(['main']);

    listed = [space('main')];
    await rig.root.accounts.service.discover(ada, account.id);
    expect((await rig.root.accounts.service.get(ada, account.id)).discovery).not.toHaveProperty(
      'unread',
    );
  });
});
