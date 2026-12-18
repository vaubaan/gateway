/**
 * Each label holds one resource type (intent "Keep each label to one resource type"; risk
 * model §4.7, "Two-level grants"). On a Brevo account, whose grant holds domains and lists: a
 * label is saved only with its type, a rule catches only resources of its label's type (on
 * the page, in the preview and at the call), and a label saved before without a type gets one
 * at the start, split in two when its rules catch both, so no mission loses or gains a call:
 * what a mission used through the label counts on each twin.
 * The real Brevo plugin and its real discovery over the real root, a mocked upstream.
 */
import brevoPlugin from '@vaubaan/plugin-brevo';
import { mockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { labelTypesAtStart } from '../../../src/server/accounts/label-types-at-start';
import { silentLogger } from '../../../src/server/logging';
import { executionInstance, type ExecutionInstance } from '../../support/execution/testing';

const READ_LISTS = {
  riskId: 'brevo.read-lists',
  gate: 'auto' as const,
  quota: 100,
  periodSeconds: 86_400,
  rateLimit: 60,
  rateWindowSeconds: 60,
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
          'all: say which it holds, domain or list; a label holds one type',
        );
      }
    }
  });

  it('catches with a rule only the resources of its label type, on the page, the preview and the call', async () => {
    const { account, ada } = await brevoAccount();
    const sorting = rig!.root.accounts.sorting;
    const view = await sorting.view(ada, account.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    const draft = {
      revision: view.value.revision,
      labels: [{ name: 'domains', level: 'domain' }],
      rules: [
        {
          label: 'domains',
          operator: 'or' as const,
          future: 'auto' as const,
          conditions: EVERY_NAME,
        },
      ],
      rights: [{ label: 'domains', ...READ_LISTS }],
    };
    const preview = await sorting.preview(ada, account.id, draft);
    if (!preview.ok) throw new Error(JSON.stringify(preview));
    expect(preview.value.moves.map((m) => [m.name, m.to])).toEqual([['acme.com', 'domains']]);
    expect((await sorting.save(ada, account.id, draft)).ok).toBe(true);
    expect(await labelsOfResources(ada, account.id)).toEqual({
      'acme.com': 'domains',
      'newsletter-fr': null,
    });
    const saved = await sorting.view(ada, account.id);
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    expect(saved.value.labels.find((l) => l.name === 'domains')?.level).toBe('domain');
    // Opening a label at a trust level keeps every label's type.
    expect((await sorting.openLabel(ada, account.id, '*root', 'careful')).ok).toBe(true);
    expect(
      rig!.root.store.accountSorting.sortingOf(account.id).labels.find((l) => l.name === 'domains')
        ?.level,
    ).toBe('domain');

    const issued = await rig!.root.missions.service.issue(rig!.ada, {
      name: 'Domains',
      accounts: [{ account_id: account.id, labels: ['domains'] }],
      expires_at: null,
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const list = await rig!.call(mission, 'brevo__get_list_contacts', { list_id: 12 });
    expect(list.error?.data?.code).toBe('resource-not-in-mission');
  });

  it("reads in the preview of a rule edit each resource's type, and the account's types in their words", async () => {
    const { account, ada } = await brevoAccount();
    const sorting = rig!.root.accounts.sorting;
    const view = await sorting.view(ada, account.id);
    if (!view.ok) throw new Error(JSON.stringify(view));
    expect(view.value.account.levels).toEqual([
      { name: 'domain', word: 'domain', other: 'domains' },
      { name: 'list', word: 'list', other: 'lists' },
    ]);
    const preview = await sorting.preview(ada, account.id, {
      revision: view.value.revision,
      labels: [{ name: 'lists', level: 'list' }],
      rules: [
        {
          label: 'lists',
          operator: 'or' as const,
          future: 'auto' as const,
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

  it('types at the start a label saved before without one, split when its rules catch both', async () => {
    const { account, ada } = await brevoAccount();
    // Written as a store before this release holds it: one label, no type, every resource.
    rig!.root.store.accountSorting.replaceSorting(account.id, {
      labels: [{ name: 'all', level: null }],
      rules: [{ label: 'all', operator: 'or', future: 'auto', conditions: EVERY_NAME }],
      rights: [{ label: 'all', ...READ_LISTS }],
    });
    const issued = await rig!.root.missions.service.issue(rig!.ada, {
      name: 'Everything',
      accounts: [{ account_id: account.id, labels: ['all'] }],
      expires_at: null,
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    expect(
      (await rig!.call(mission, 'brevo__get_list_contacts', { list_id: 12 })).error,
    ).toBeUndefined();
    const remaining = async () => {
      const detail = await rig!.root.missions.service.get(rig!.ada, issued.mission.id);
      if (detail?.state.kind !== 'active') throw new Error('the mission is not active');
      const labelIds = new Map(
        rig!.root.store.accountSorting.sortingOf(account.id).labels.map((l) => [l.id, l.name]),
      );
      return Object.fromEntries(
        Object.entries(detail.state.remaining).map(([key, left]) => {
          const [holding, risk] = key.split('::');
          return [`${labelIds.get(holding ?? '') ?? holding}::${risk}`, left];
        }),
      );
    };
    expect(await remaining()).toEqual({ 'all::brevo.read-lists': READ_LISTS.quota - 1 });

    const step = () =>
      labelTypesAtStart({
        store: rig!.root.store,
        registry: rig!.root.registry,
        selfResources: [],
        audit: rig!.root.store.auditWriter,
        logger: silentLogger,
      });
    const done = await step();
    expect(done).toEqual([
      {
        accountId: account.id,
        filled: [],
        typed: [],
        split: [
          {
            labelId: expect.any(String) as string,
            name: 'all',
            level: 'domain',
            twins: [{ name: 'all (lists)', level: 'list' }],
          },
        ],
      },
    ]);
    const sorting = rig!.root.store.accountSorting.sortingOf(account.id);
    const twin = sorting.labels.find((l) => l.name === 'all (lists)');
    expect(twin?.level).toBe('list');
    expect(sorting.rights.filter((r) => r.labelId === twin?.id).map((r) => r.riskId)).toEqual([
      'brevo.read-lists',
    ]);
    expect(
      rig!.root.store.accountSorting.pickedLabels(issued.mission.id, account.id).sort(),
    ).toEqual([sorting.labels.find((l) => l.name === 'all')!.id, twin!.id].sort());
    expect(await labelsOfResources(ada, account.id)).toEqual({
      'acme.com': 'all',
      'newsletter-fr': 'all (lists)',
    });
    // What the mission used counts on each twin: the remaining limit is the same on both.
    expect(await remaining()).toEqual({
      'all::brevo.read-lists': READ_LISTS.quota - 1,
      'all (lists)::brevo.read-lists': READ_LISTS.quota - 1,
    });
    // The mission reaches the list as before, now through the twin.
    expect(
      (await rig!.call(mission, 'brevo__get_list_contacts', { list_id: 12 })).error,
    ).toBeUndefined();
    // A second start finds every label typed and writes nothing.
    expect(await step()).toEqual([]);
  });
});
