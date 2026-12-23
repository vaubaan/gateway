/**
 * The start step giving every account the Unsorted label of each type its plugin grants (risk
 * model §4.7; handbook labels-migration, "Unsorted, the label of what no rule places"): a type
 * no label or resource held yet gets one, root never does, and a second start writes nothing.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { unsortedAtStart } from '../../../src/server/compose/unsorted-at-start.ts';
import type { Store } from '../../../src/server/store/index.ts';
import { openTestStore } from '../../support/store/testing.ts';

const word = (one: string) => ({ one, other: `${one}s` });
/** Each plugin's resource types (SDK 6); `plain` declares none (SDK 5.x): root alone. */
const TYPES: Record<string, readonly ResourceType[] | undefined> = {
  brevo: [
    { id: 'account', word: word('account') },
    { id: 'sending-domain', parent: 'account', word: word('domain') },
    { id: 'list', parent: 'account', word: word('list') },
  ],
  github: [
    { id: 'repository', word: word('repository') },
    { id: 'branch', parent: 'repository', word: word('branch') },
  ],
  plain: undefined,
};
const registry = {
  get: (service: string) =>
    service in TYPES ? { plugin: { resourceTypes: TYPES[service] } } : undefined,
} as never;

describe('Unsorted labels at start', () => {
  let store: Store;
  const logged: unknown[] = [];
  const logger = { info: (...args: unknown[]) => logged.push(args) } as never;

  beforeEach(() => {
    store = openTestStore().store;
    logged.length = 0;
  });
  afterEach(() => store.close());

  const account = async (service: string) => {
    const owner = (
      await store.users.upsertFromIdp({ issuer: 'http://idp.test', subject: 'o', email: 'o@x' })
    ).id;
    return (
      await store.accounts.create({
        service,
        firstUserId: owner,
        displayName: service,
        credential: null,
      })
    ).id;
  };
  const unsortedOf = (id: string) =>
    store.accountSorting.sortingOf(id).unsorted.map((u) => u.level);

  it('makes one per granted type, root left out, and writes nothing the second time', async () => {
    const [brevo, github, plain, gone] = [
      await account('brevo'),
      await account('github'),
      await account('plain'),
      await account('unloaded'),
    ];
    store.accountSorting.ensureUnsortedLabels(brevo, ['list']);
    expect(await unsortedAtStart({ store, registry, logger })).toBe(2);
    expect(unsortedOf(brevo)).toEqual(['list', 'sending-domain']);
    expect(unsortedOf(github)).toEqual(['branch']);
    expect(unsortedOf(plain)).toEqual([]);
    expect(unsortedOf(gone)).toEqual([]);
    expect(logged).toEqual([['unsorted labels made at start', { labels: 2 }]]);
    expect(await unsortedAtStart({ store, registry, logger })).toBe(0);
    expect(logged).toHaveLength(1);
  });
});
