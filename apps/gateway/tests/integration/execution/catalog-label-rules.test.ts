/**
 * The catalog shows the agent the labels its mission holds and their rules (spec §4.1 "Catalog";
 * P893, option α, voie 1): a rule into a held label with its name and conditions, a rule of any
 * other label standing above it as its rank alone, and nothing else of a label the mission does
 * not hold. Through the real execution door and the real Outlook plugin; the catalog is generic,
 * the plugin only gives the account its types. Nothing reaches Microsoft Graph: no call is made.
 *
 * Correspondent rules, in the account's order: `board` (not held) catches one address, then
 * `partners` (held) a domain, then `family` (not held) another domain.
 */
import {
  ACCOUNT_TYPE,
  CORRESPONDENT_TYPE,
  MAILBOX_TYPE,
  outlookPlugin,
  REQUIRED_PERMISSIONS,
} from '@vaubaan/plugin-outlook';
import { afterEach, describe, expect, it } from 'vitest';

import type { MissionCatalog } from '../../../src/server/execution/tools';

import { serializeSecret } from '../../../src/server/accounts';
import { unsortedLevelsOf } from '../../../src/server/accounts/label-placement';
import { labelPathsOf } from '../../../src/server/accounts/level-scope';
import {
  executionInstance,
  type ExecutionInstance,
  TEST_PUBLIC_URL,
} from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';

const ADDRESS = 'alice@contoso.example';
const ACCOUNT_ID = '48d31887-5fad-4d73-a9f5-3c356e68a038';
const MAILBOX = 'alice~contoso.example';
const ACCESS_TOKEN = 'EwBwA8l6BAAU-outlook-test-access-token';
/** What belongs to the labels the mission does not hold: none of it may reach the agent. */
const HIDDEN = [
  '"board"',
  'ceo-hidden@partner.example',
  '"family"',
  'home-hidden.example',
  // The stored names of the account's Unsorted labels (the gateway's own texts say "Unsorted").
  '*unsorted',
];

describe('the catalog shows the labels a mission holds and their rules', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  async function catalogOf(picked: readonly string[]): Promise<MissionCatalog> {
    rig = await executionInstance({ plugins: [outlookPlugin] });
    const { store } = rig.root;
    const account = await store.accounts.create({
      service: 'outlook',
      firstUserId: rig.ada.id,
      displayName: ADDRESS,
      credential: serializeSecret({
        kind: 'oauth2',
        accessToken: ACCESS_TOKEN,
        refreshToken: null,
        expiresAt: '2099-01-01T00:00:00.000Z',
        scopes: [...REQUIRED_PERMISSIONS],
        metadata: {},
      }),
    });
    store.accountSorting.ensureUnsortedLabels(
      account.id,
      unsortedLevelsOf(labelPathsOf(outlookPlugin)),
    );
    // As discovery lists them: the root, then the mailbox under it with its zoning.
    await store.accounts.syncDiscoveredResources(account.id, [
      {
        ref: ACCOUNT_ID,
        displayName: ADDRESS,
        level: ACCOUNT_TYPE,
        parentRef: null,
        metadata: { account_email: ADDRESS },
      },
      {
        ref: MAILBOX,
        displayName: `Alice <${ADDRESS}>`,
        level: MAILBOX_TYPE,
        parentRef: ACCOUNT_ID,
        metadata: {
          account_email: ADDRESS,
          internal_domains: ['contoso.example'],
          allowlist_domains: [],
          allowlist_addresses: [],
        },
      },
    ]);
    sortAccount(store, account.id, {
      labels: {
        mail: { level: MAILBOX_TYPE, when: ['name *'], rights: { 'outlook.draft-write': 'auto' } },
        board: {
          level: CORRESPONDENT_TYPE,
          when: ['name ceo-hidden@partner.example'],
          rights: { 'outlook.draft-to': 'auto' },
        },
        partners: {
          level: CORRESPONDENT_TYPE,
          when: ['domain partner.example'],
          rights: { 'outlook.draft-to': 'auto' },
        },
        family: {
          level: CORRESPONDENT_TYPE,
          when: ['domain home-hidden.example'],
          rights: { 'outlook.draft-to': 'auto' },
        },
      },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Draft to partners',
      accounts: [{ account_id: account.id, labels: [...picked] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const response = await rig.root.execution.handlers.catalog(
      new Request(`${TEST_PUBLIC_URL}/mcp/catalog`, {
        headers: { authorization: `Bearer ${issued.token.secret}` },
      }),
    );
    expect(response.status).toBe(200);
    return (await response.json()) as MissionCatalog;
  }

  it('names the held correspondent label and its rule, the rule of a label outside the mission above it as its rank alone', async () => {
    const catalog = await catalogOf(['mail', 'partners']);
    const labels = catalog.accounts[0]?.labels ?? [];
    expect(labels.find((l) => l.type === CORRESPONDENT_TYPE)).toEqual({
      type: CORRESPONDENT_TYPE,
      labels: ['partners'],
      rules: [
        { rank: 1, outside_mission: true },
        {
          rank: 2,
          label: 'partners',
          operator: 'or',
          when: [{ field: 'domain', glob: 'partner.example', negated: false }],
        },
      ],
    });
    expect(labels.find((l) => l.type === MAILBOX_TYPE)?.labels).toEqual(['mail']);
  });

  it('never names a label the mission does not hold, nor Unsorted, nor any condition of their rules, anywhere in the catalog', async () => {
    const catalog = await catalogOf(['mail', 'partners']);
    const said = JSON.stringify(catalog);
    for (const word of HIDDEN) expect(said, word).not.toContain(word);
    expect(JSON.stringify(catalog.accounts[0]?.labels).toLowerCase()).not.toContain('unsorted');
  });

  it('says nothing of a type the mission holds no label of', async () => {
    const catalog = await catalogOf(['mail']);
    expect(catalog.accounts[0]?.labels?.map((l) => l.type)).toEqual([MAILBOX_TYPE]);
    const said = JSON.stringify(catalog);
    for (const word of [...HIDDEN, '"partners"', 'partner.example']) {
      expect(said, word).not.toContain(word);
    }
  });
});
