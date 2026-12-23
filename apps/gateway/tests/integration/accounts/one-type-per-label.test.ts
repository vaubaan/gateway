/**
 * Each label holds one resource type (intent "Keep each label to one resource type"; risk
 * model §4.7, "Two-level grants"). On a Brevo account, whose types are its sending domains,
 * lists and recipients (an SDK 6 label's level is the resource type): a
 * label is saved only with its type, a rule catches only resources of its label's type (on
 * the page, in the preview and at the call).
 * The real Brevo plugin and its real discovery over the real root, a mocked upstream.
 */
import brevoPlugin from '@vaubaan/plugin-brevo';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { unsortedLevelsOf } from '../../../src/server/accounts/label-placement';
import { labelPathsOf } from '../../../src/server/accounts/level-scope';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';

const SEND_FROM = {
  riskId: 'brevo.send-from',
  gate: 'auto' as const,
  quota: 100,
  periodSeconds: 86_400,
};
const EVERY_NAME = [{ field: 'name', glob: '*', negated: false }];

describe('one resource type per label', () => {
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
        body: { domains: [{ domain_name: 'acme.com' }] },
      },
      {
        method: 'GET',
        url: /\/contacts\/lists\?limit=50&offset=0$/,
        body: { lists: [{ id: 12, name: 'newsletter-fr' }] },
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
    expect(await rig.root.accounts.service.discover(ada, account.id)).toMatchObject({ ok: true });
    return { account, ada };
  }

  async function labelsOfResources(ada: unknown, accountId: string) {
    const view = await rig!.root.accounts.sorting.view(ada as never, accountId);
    if (!view.ok) throw new Error(JSON.stringify(view));
    return Object.fromEntries(view.value.resources.map((r) => [r.name, r.label]));
  }

  it('refuses a label saved without its type on an account with two', async () => {
    const { account, ada } = await brevoAccount();
    const sorting = rig!.root.accounts.sorting;
    const view = await sorting.view(ada, account.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    const draft = {
      revision: view.value.revision,
      labels: [{ name: 'all' }],
      rules: [
        { label: 'all', operator: 'or' as const, future: 'auto' as const, conditions: EVERY_NAME },
      ],
    };
    for (const result of [
      await sorting.preview(ada, account.id, draft),
      await sorting.save(ada, account.id, draft),
    ]) {
      expect(result).toMatchObject({ ok: false, reason: 'invalid' });
      if (!result.ok && result.reason === 'invalid') {
        expect(result.message).toBe(
          'all: say which it holds, domain or list or recipient; a label holds one type',
        );
      }
    }
  });

  it('sends with a rule into Unsorted only the resources of the type it names, and refuses one naming none', async () => {
    const { account, ada } = await brevoAccount();
    const sorting = rig!.root.accounts.sorting;
    const view = await sorting.view(ada, account.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    const rule = (label: string | null, level?: string) => ({
      label,
      ...(level === undefined ? {} : { level }),
      operator: 'or' as const,
      conditions: EVERY_NAME,
    });
    const draft = (first: ReturnType<typeof rule>) => ({
      revision: view.value.revision,
      labels: [
        { name: 'lists', level: 'list' },
        { name: 'domains', level: 'sending-domain' },
      ],
      rules: [first, rule('lists'), rule('domains')],
    });
    const refused = await sorting.save(ada, account.id, draft(rule(null)));
    expect(refused).toMatchObject({
      ok: false,
      reason: 'invalid',
      message: 'a rule into Unsorted says which it holds, domain or list or recipient',
    });
    expect((await sorting.save(ada, account.id, draft(rule(null, 'list')))).ok).toBe(true);
    expect(await labelsOfResources(ada, account.id)).toEqual({
      'Brevo account': '*root',
      'acme.com': 'domains',
      'newsletter-fr': null,
    });
    const saved = await sorting.view(ada, account.id);
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    expect(saved.value.rules[0]).toMatchObject({ label: null, level: 'list' });
  });

  it('catches with a rule only the resources of its label type, on the page, the preview and the call', async () => {
    const { account, ada } = await brevoAccount();
    const sorting = rig!.root.accounts.sorting;
    const view = await sorting.view(ada, account.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    const draft = {
      revision: view.value.revision,
      labels: [{ name: 'domains', level: 'sending-domain' }],
      rules: [
        {
          label: 'domains',
          operator: 'or' as const,
          conditions: EVERY_NAME,
        },
      ],
      // A label offers the actions of its type (risk model §4.7): a domain's sending.
      rights: [{ label: 'domains', ...SEND_FROM }],
    };
    const preview = await sorting.preview(ada, account.id, draft);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    expect(preview.value.moves.map((m) => [m.name, m.to])).toEqual([['acme.com', 'domains']]);
    expect((await sorting.save(ada, account.id, draft)).ok).toBe(true);
    expect(await labelsOfResources(ada, account.id)).toEqual({
      'Brevo account': '*root',
      'acme.com': 'domains',
      'newsletter-fr': null,
    });
    const saved = await sorting.view(ada, account.id);
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    expect(saved.value.labels.find((l) => l.name === 'domains')?.level).toBe('sending-domain');
    // Opening a label at a trust level keeps every label's type.
    expect((await sorting.openLabel(ada, account.id, '*root', 'careful')).ok).toBe(true);
    expect(
      rig!.root.store.accountSorting.sortingOf(account.id).labels.find((l) => l.name === 'domains')
        ?.level,
    ).toBe('sending-domain');

    const issued = await rig!.root.missions.service.issue(rig!.ada, {
      name: 'Domains',
      accounts: [{ account_id: account.id, labels: ['domains'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const list = await rig!.call(mission, 'brevo__get_list_contacts', { list_id: 12 });
    expect(list.error?.data?.code).toBe('label-not-in-mission');
  });

  it("reads in the preview of a rule edit each resource's type, and the account's types in their words", async () => {
    const { account, ada } = await brevoAccount();
    const sorting = rig!.root.accounts.sorting;
    const view = await sorting.view(ada, account.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    expect(view.value.account.levels).toEqual([
      { name: 'sending-domain', word: 'domain', other: 'domains' },
      { name: 'list', word: 'list', other: 'lists' },
      { name: 'recipient', word: 'recipient', other: 'recipients' },
    ]);
    const preview = await sorting.preview(ada, account.id, {
      revision: view.value.revision,
      labels: [{ name: 'lists', level: 'list' }],
      rules: [
        {
          label: 'lists',
          operator: 'or' as const,
          conditions: EVERY_NAME,
        },
      ],
      rights: [],
    });
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    expect(preview.value.moves.map((m) => [m.name, m.level, m.to])).toEqual([
      ['newsletter-fr', 'list', 'lists'],
    ]);
  });
});
