/**
 * A draft to a correspondent no rule sorts is refused on SDK 6 (risk model §3.1, §8; P852,
 * option B; handbook services/outlook, "Correspondents"): each recipient of `create_draft` is a
 * part `outlook.draft-to` on a `correspondent` under the mailbox, placed by the owner's rules on
 * its address and domain. A recipient no rule places is Unsorted, and nothing may reach it.
 * What the 5.x classifier refused from the mailbox's allowlists (`expectDenied` on
 * `eve@elsewhere.example` in `examples.ts`) is decided here by the label alone.
 *
 * Through the real execution door, the real Outlook plugin and a mocked Microsoft Graph (never
 * Graph itself). The account lists its root (the Microsoft account) and its mailbox under it;
 * the label `mail` holds the mailbox with `outlook.draft-write`, the label `partners` the
 * correspondents of `partner.example` with `outlook.draft-to`. A mission picking both:
 *
 *   1. drafts to dan@partner.example: passes, one POST /me/messages reaches Graph;
 *   2. drafts to eve@elsewhere.example (no rule: Unsorted): refused `label-not-in-mission`,
 *      naming neither the address nor a label, and no request at all reaches Graph.
 */
import { NOT_REACHED } from '@vaubaan/gateway-core';
import {
  ACCOUNT_TYPE,
  CORRESPONDENT_TYPE,
  MAILBOX_TYPE,
  outlookPlugin,
  REQUIRED_PERMISSIONS,
} from '@vaubaan/plugin-outlook';
import { mockFetch, type MockFetch } from '@vaubaan/plugin-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { serializeSecret } from '../../../src/server/accounts';
import { unsortedLevelsOf } from '../../../src/server/accounts/label-placement';
import { labelPathsOf } from '../../../src/server/accounts/level-scope';
import {
  executionInstance,
  type ExecutionInstance,
  type IssuedMission,
  type RpcBody,
} from '../../support/execution/testing';
import { sortAccount } from '../../support/store/labels';

const ADDRESS = 'alice@contoso.example';
const ACCOUNT_ID = '48d31887-5fad-4d73-a9f5-3c356e68a038';
const MAILBOX = 'alice~contoso.example';
const ACCESS_TOKEN = 'EwBwA8l6BAAU-outlook-test-access-token';
const DRAFT = 'outlook__create_draft';
const PARTNER = 'dan@partner.example';
const STRANGER = 'eve@elsewhere.example';

describe('an Outlook draft to a correspondent, decided on its label', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  /** The account, its labels and a mission picking `mail` and `partners`. */
  async function draftingMission(): Promise<{
    readonly graph: MockFetch;
    readonly draft: (to: string) => Promise<RpcBody>;
  }> {
    const graph = mockFetch([
      {
        method: 'POST',
        url: 'https://graph.microsoft.com/v1.0/me/messages',
        body: { id: 'AAMkADJmYWJjZjYtZTA0MS00YzUz' },
      },
    ]);
    rig = await executionInstance({ plugins: [outlookPlugin], deps: { serviceFetch: graph } });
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
        mail: {
          level: MAILBOX_TYPE,
          when: ['name *'],
          rights: { 'outlook.draft-write': 'auto' },
        },
        partners: {
          level: CORRESPONDENT_TYPE,
          when: ['domain partner.example'],
          rights: { 'outlook.draft-to': 'auto' },
        },
      },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Draft to partners',
      accounts: [{ account_id: account.id, labels: ['mail', 'partners'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission: IssuedMission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const draft = (to: string): Promise<RpcBody> =>
      rig!.call(mission, DRAFT, { to: [to], subject: 'Offer', body: 'draft' });
    return { graph, draft };
  }

  it('a draft to a correspondent a held label sorts passes, and exactly one draft reaches Graph', async () => {
    const { graph, draft } = await draftingMission();
    const body = await draft(PARTNER);
    expect(body.error).toBeUndefined();
    expect(graph.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST https://graph.microsoft.com/v1.0/me/messages',
    ]);
    expect(graph.calls[0]?.json).toMatchObject({
      toRecipients: [{ emailAddress: { address: PARTNER } }],
    });
  });

  it('a draft to a correspondent no rule sorts lands in Unsorted, and a mission without Unsorted refuses it, sending nothing', async () => {
    const { graph, draft } = await draftingMission();
    const body = await draft(STRANGER);
    const data = body.error?.data;
    expect(data?.code).toBe('label-not-in-mission');
    expect(String(data?.hint).startsWith(NOT_REACHED)).toBe(true);
    // The refusal names neither the address, nor its domain, nor a label (P852, option B).
    const said = JSON.stringify(body.error);
    for (const word of [STRANGER, 'elsewhere.example', 'partners', '"mail"', 'unsorted']) {
      expect(said).not.toContain(word);
    }
    expect(data).not.toHaveProperty('label');
    expect(data).not.toHaveProperty('cited_ref');
    // The one "reach this resource" request it raised cites the correspondent, for the human.
    const request = await rig!.root.store.requests.getById(String(data?.request_id));
    expect(request).toMatchObject({
      sort: 'reach-resource',
      cited: { type: CORRESPONDENT_TYPE, ref: `${MAILBOX}:${STRANGER}` },
    });
    expect(graph.calls).toEqual([]);
  });
});
