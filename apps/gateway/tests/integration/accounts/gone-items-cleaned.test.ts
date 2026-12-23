/**
 * The start's cleaning of items no longer found (`accounts/unlabelled-at-start.ts`) on the
 * plugins it reaches beside GitHub: github-org, cleaned before SDK 6 and kept so
 * (`CLEANED_BEFORE_SDK_6`), and Vercel, whose environments sit under their project
 * (`refUnderParent`). A row goes only once a complete discovery found it gone (the guards are
 * `unlabelled-at-start.test.ts` › "a GitHub outage never cleans an item nor touches a holding"
 * and `truncated-discovery.test.ts`); the account's root row stays. A hand placement is an exact
 * rule on its label, not a mark on the row: a resource made again under the same name is placed
 * by the same rule. The real composition root with the shipped plugins; no service is called.
 */
import { githubOrgPlugin } from '@vaubaan/plugin-github-org';
import { vercelPlugin } from '@vaubaan/plugin-vercel';
import type { ServicePlugin } from '@vaubaan/plugin-sdk';
import { afterEach, describe, expect, it } from 'vitest';

import { labelOfResource, resourceFields } from '../../../src/lib/labels/sorting';
import { serializeSecret } from '../../../src/server/accounts';
import type { DiscoveredResource } from '../../../src/server/store/types';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';
import { agePastStaleGrace } from '../../support/store/testing';

let rig: ExecutionInstance | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

/** An account whose `all` rows were listed long ago, then a discovery listing `kept` only. */
async function goneAfterDiscovery(
  plugin: ServicePlugin,
  top: { readonly word: string; readonly name: string },
  all: readonly DiscoveredResource[],
  kept: readonly string[],
) {
  rig = await executionInstance({ plugins: [plugin] });
  const { store } = rig.root;
  const account = await store.accounts.create({
    service: plugin.id,
    firstUserId: rig.ada.id,
    displayName: top.name,
    credential: serializeSecret({ kind: 'api-key', fields: { token: 'k' }, metadata: {} }),
    metadata: { top },
  });
  await store.accounts.syncDiscoveredResources(account.id, all);
  agePastStaleGrace(store, account.id);
  await store.accounts.syncDiscoveredResources(
    account.id,
    all.filter((r) => kept.includes(r.ref)),
  );
  return { store, account };
}

const refsOf = async (accountId: string) =>
  (await rig!.root.store.accounts.listResources(accountId)).map((r) => r.ref).sort();

describe('github-org, cleaned as before SDK 6', () => {
  it('deletes the secret and the variable no longer found at the start, and keeps the organization', async () => {
    const row = (ref: string, displayName: string, level: string): DiscoveredResource => ({
      ref,
      displayName,
      serviceLabel: null,
      metadata: {},
      level,
    });
    const { account } = await goneAfterDiscovery(
      githubOrgPlugin,
      { word: 'organization', name: 'acme' },
      [
        row('acme', 'acme', 'organization'),
        row('secrets:NPM_TOKEN', 'NPM_TOKEN', 'secret'),
        row('secrets:OLD_TOKEN', 'OLD_TOKEN', 'secret'),
        row('variables:REGION', 'REGION', 'variable'),
        row('variables:OLD_REGION', 'OLD_REGION', 'variable'),
      ],
      ['acme', 'secrets:NPM_TOKEN', 'variables:REGION'],
    );

    await rig!.root.accounts.unlabelledAtStart.runAll();

    expect(await refsOf(account.id)).toEqual(['acme', 'secrets:NPM_TOKEN', 'variables:REGION']);
  });
});

describe('Vercel, newly cleaned by its environments under their project', () => {
  it('deletes a hand-placed project no longer found; made again under its name, the same exact rule places it', async () => {
    const project = (ref: string, displayName: string): DiscoveredResource => ({
      ref,
      displayName,
      serviceLabel: null,
      metadata: {},
      level: 'project',
      parentRef: 'team_acme',
    });
    const { store, account } = await goneAfterDiscovery(
      vercelPlugin,
      { word: 'team', name: 'acme' },
      [
        {
          ref: 'team_acme',
          displayName: 'acme',
          serviceLabel: null,
          metadata: {},
          level: 'team',
        },
        project('prj_live', 'shop'),
        project('prj_gone', 'prod-app'),
      ],
      ['team_acme', 'prj_live'],
    );
    // Ticked by hand: an exact rule on the project's name (`exactConditionOf`).
    const ids = sortAccount(store, account.id, {
      level: 'project',
      labels: { protected: { when: ['name prod-app'] } },
    });
    const labelOf = (r: { readonly ref: string; readonly displayName: string }) =>
      labelOfResource(store.accountSorting.sortingOf(account.id).rules, resourceFields(r));
    expect(labelOf({ ref: 'prj_gone', displayName: 'prod-app' })).toBe(ids.protected);

    await rig!.root.accounts.unlabelledAtStart.runAll();
    expect(await refsOf(account.id)).toEqual(['prj_live', 'team_acme']);

    // Made again at Vercel: a new id, the same name.
    await store.accounts.syncDiscoveredResources(account.id, [
      { ref: 'team_acme', displayName: 'acme', serviceLabel: null, metadata: {}, level: 'team' },
      project('prj_live', 'shop'),
      project('prj_again', 'prod-app'),
    ]);
    const again = (await store.accounts.listResources(account.id)).find(
      (r) => r.ref === 'prj_again',
    );
    expect(again).toBeDefined();
    expect(labelOf(again!)).toBe(ids.protected);
  });
});
