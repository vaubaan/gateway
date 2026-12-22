/**
 * An SDK 6 plugin's discovery stores only the resources naming one of its types (spec risk
 * model §4.7: a rule catches only resources of its label's type, so a resource of no declared
 * type could sit in no label). The gateway leaves out the others with a warning, whatever the
 * plugin. The real discovery over the real root, the Acme fixture (SDK 6, one type: `space`).
 */
import type { Resource, ServicePlugin } from '@vaubaan/plugin-sdk';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { ACME, ACME_SPACE_TYPE, acmePlugin } from '../../support/compose/acme-sdk6';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';

describe('an SDK 6 resource without one of its plugin’s types', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  it('is left out of the discovery with a warning; the typed ones are stored at their type', async () => {
    const listed: Resource[] = [
      { service: ACME, ref: 'main', displayName: 'main', type: ACME_SPACE_TYPE },
      // No type, on a plugin declaring a single one: SDK 6 names it all the same.
      { service: ACME, ref: 'untyped', displayName: 'untyped' },
      // A type Acme does not declare.
      { service: ACME, ref: 'odd', displayName: 'odd', type: 'region' },
      // The 5.x field, which an SDK 6 plugin's resource is not read by.
      { service: ACME, ref: 'old', displayName: 'old', level: ACME_SPACE_TYPE },
    ];
    const plugin: ServicePlugin = { ...acmePlugin(), discoverResources: async () => listed };
    const warnings: string[] = [];
    rig = await executionInstance({
      plugins: [plugin],
      deps: {
        logWrite: (level, line) => {
          if (level === 'warn') warnings.push(line);
        },
      },
    });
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
    });
    const stored = await rig.root.store.accounts.listResources(account.id);
    expect(stored.map((r) => [r.ref, r.level])).toEqual([['main', ACME_SPACE_TYPE]]);
    const ignored = warnings.filter((w) => w.includes('plugin returned an unusable resource'));
    expect(ignored).toHaveLength(3);
    expect(ignored.every((w) => w.includes(account.id))).toBe(true);
  });
});
