/**
 * The built-in `level` rule field reads the level discovery listed a resource at
 * (`Resource.level`, ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths,
 * amendment 2026-12-14). On a Brevo account, whose levels are its resource types under the root
 * (sending-domain, list, recipient: an SDK 6 label's level is the type), the rules page offers
 * the field with them; a
 * rule `level` = list AND `newsletter-*` catches the list `newsletter-fr` and leaves the domain
 * `newsletter-acme.com`, matched by the same name, in "no label", on the page and at the call.
 * The real Brevo plugin and its real discovery over the real root, a mocked upstream.
 */
import brevoPlugin from '@vaubaan/plugin-brevo';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { unsortedLevelsOf } from '../../../src/server/accounts/label-placement';
import { labelPathsOf } from '../../../src/server/accounts/level-scope';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';

describe('the level field on an account of several types', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  async function brevoAccount() {
    const upstream = mockFetch([
      {
        method: 'GET',
        url: /\/senders\/domains$/,
        body: { domains: [{ domain_name: 'newsletter-acme.com' }] },
      },
      {
        method: 'GET',
        url: /\/contacts\/lists\?limit=50&offset=0$/,
        body: {
          lists: [
            { id: 12, name: 'newsletter-fr' },
            { id: 13, name: 'partners' },
          ],
        },
      },
      { method: 'GET', url: /\/contacts\/lists\/12\/contacts/, body: { contacts: [], count: 0 } },
    ]);
    rig = await executionInstance({ plugins: [brevoPlugin], deps: { serviceFetch: upstream } });
    const account = await rig.root.store.accounts.create({
      service: 'brevo',
      firstUserId: rig.ada.id,
      displayName: 'newsletters',
      credential: serializeSecret({
        kind: 'api-key',
        fields: { api_key: 'xkeysib-test' },
        metadata: {},
      }),
      metadata: {},
    });
    // As connecting an account does: the Unsorted label of each type the plugin grants.
    rig.root.store.accountSorting.ensureUnsortedLabels(
      account.id,
      unsortedLevelsOf(labelPathsOf(brevoPlugin)),
    );
    const ada = { user: rig.ada, groups: await rig.root.store.groups.groupsOf(rig.ada.id) };
    const found = await rig.root.accounts.service.discover(ada, account.id);
    expect(found).toMatchObject({ ok: true });
    return { upstream, account, ada };
  }

  it("is offered with the account's types", async () => {
    const { account, ada } = await brevoAccount();
    const view = await rig!.root.accounts.sorting.view(ada, account.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    expect(view.value.fields.find((f) => f.name === 'level')).toEqual({
      name: 'level',
      word: 'level',
      values: ['sending-domain', 'list', 'recipient'],
    });
    // Its default rules are written at connection: an SDK 6 plugin offers no preset (§2.3).
    expect(view.value.presets).toEqual([]);
  });

  it('catches the lists alone, on the page and at the call', async () => {
    const { upstream, account, ada } = await brevoAccount();
    const sorting = rig!.root.accounts.sorting;
    const view = await sorting.view(ada, account.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    const draft = {
      revision: view.value.revision,
      labels: [{ name: 'lists', level: 'list' }],
      rules: [
        {
          label: 'lists',
          operator: 'and' as const,
          future: 'auto' as const,
          conditions: [
            { field: 'level', glob: 'list', negated: false },
            { field: 'name', glob: 'newsletter-*', negated: false },
          ],
        },
      ],
      rights: [
        {
          label: 'lists',
          riskId: 'brevo.read-lists',
          gate: 'auto' as const,
          quota: 100,
          periodSeconds: 86_400,
        },
      ],
    };
    const preview = await sorting.preview(ada, account.id, draft);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    expect(preview.value.moves.map((m) => [m.name, m.to])).toEqual([['newsletter-fr', 'lists']]);
    expect((await sorting.save(ada, account.id, draft)).ok).toBe(true);

    const saved = await sorting.view(ada, account.id);
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    const labelOf = Object.fromEntries(saved.value.resources.map((r) => [r.name, r.label]));
    // The account's root (SDK 6 discovery lists it first) sits in the built-in root label.
    expect(labelOf).toEqual({
      'Brevo account': '*root',
      'newsletter-acme.com': null,
      'newsletter-fr': 'lists',
      partners: null,
    });

    const issued = await rig!.root.missions.service.issue(rig!.ada, {
      name: 'Newsletter',
      accounts: [{ account_id: account.id, labels: ['lists'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const reached = await rig!.call(mission, 'brevo__get_list_contacts', { list_id: 12 });
    expect(reached.error).toBeUndefined();
    expect(upstream.calls.some((c) => /\/contacts\/lists\/12\/contacts/.test(c.url))).toBe(true);
    const other = await rig!.call(mission, 'brevo__get_list_contacts', { list_id: 13 });
    expect(other.error?.data?.code).toBe('label-not-in-mission');
  });
});
