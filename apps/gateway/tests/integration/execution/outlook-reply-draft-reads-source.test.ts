/**
 * An Outlook reply draft reads the message it quotes (risk model §2.1, "the source of a copy is
 * read", decided 2026-12-23): `create_reply_draft` copies `message_id` under the body, so it is
 * the parts `outlook.read-mailbox` and `outlook.read-any-sender` on the mailbox too, as
 * `get_message` reading the same message (its sender is known only once it is read), beside
 * `outlook.draft-write` and one `outlook.draft-to` per recipient.
 *
 * Through the real execution door, the real Outlook plugin and a mocked Microsoft Graph (never
 * Graph itself). The account lists its root and its mailbox; the label `partners` holds the
 * correspondents of `partner.example` with `outlook.draft-to`; the label `mail` holds the mailbox
 * with `outlook.draft-write`, and with the two reads or without one of them:
 *
 *   1. without one: the reply draft is refused, naming it, and no request at all reaches Graph;
 *   2. with both: the reply draft passes, `createReply` then the PATCH of its recipients.
 */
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
const REPLY = 'outlook__create_reply_draft';
const PARTNER = 'dan@partner.example';
const MESSAGE = 'AAMkADJmYWJjZjYtZTA0MS00YzUzMessage';
const DRAFT = 'AAMkADJmYWJjZjYtZTA0MS00YzUzDraft';

describe('an Outlook reply draft reads the message it quotes', () => {
  let rig: ExecutionInstance | undefined;
  afterEach(async () => {
    await rig?.close();
    rig = undefined;
  });

  /** The account, its labels (`mail` with `mailRights`) and a mission picking `mail` and `partners`. */
  async function replyingMission(mailRights: Readonly<Record<string, 'auto'>>): Promise<{
    readonly graph: MockFetch;
    readonly reply: () => Promise<RpcBody>;
  }> {
    const graph = mockFetch([
      {
        method: 'POST',
        url: `https://graph.microsoft.com/v1.0/me/messages/${MESSAGE}/createReply`,
        body: { id: DRAFT },
      },
      {
        method: 'PATCH',
        url: `https://graph.microsoft.com/v1.0/me/messages/${DRAFT}`,
        body: { id: DRAFT },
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
        mail: { level: MAILBOX_TYPE, when: ['name *'], rights: mailRights },
        partners: {
          level: CORRESPONDENT_TYPE,
          when: ['domain partner.example'],
          rights: { 'outlook.draft-to': 'auto' },
        },
      },
    });
    const issued = await rig.root.missions.service.issue(rig.ada, {
      name: 'Reply to partners',
      accounts: [{ account_id: account.id, labels: ['mail', 'partners'] }],
    });
    if (!issued.ok) throw new Error(`issue refused: ${JSON.stringify(issued)}`);
    const mission: IssuedMission = {
      mission: issued.mission,
      token: issued.token.secret,
      prefix: issued.token.prefix,
    };
    const reply = (): Promise<RpcBody> =>
      rig!.call(mission, REPLY, { message_id: MESSAGE, body: 'Thanks', to: [PARTNER] });
    return { graph, reply };
  }

  it.each([
    ['read-any-sender', 'outlook.read-mailbox', 'outlook.read-any-sender'],
    ['read-mailbox', 'outlook.read-any-sender', 'outlook.read-mailbox'],
  ])(
    'a mission holding draft-write and draft-to but not %s is refused, and nothing reaches Graph',
    async (_missing, held, missing) => {
      const { graph, reply } = await replyingMission({
        'outlook.draft-write': 'auto',
        [held]: 'auto',
      });
      const body = await reply();
      expect(body.error?.data, JSON.stringify(body)).toBeDefined();
      expect(body.error?.data?.code).toBe('action-not-granted');
      expect(body.error?.data?.missing_risks).toEqual([missing]);
      expect(graph.calls).toEqual([]);
    },
  );

  it('with both reads on the mailbox the reply draft passes: createReply, then its recipients', async () => {
    const { graph, reply } = await replyingMission({
      'outlook.draft-write': 'auto',
      'outlook.read-mailbox': 'auto',
      'outlook.read-any-sender': 'auto',
    });
    const body = await reply();
    expect(body.error, JSON.stringify(body)).toBeUndefined();
    expect(graph.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `POST https://graph.microsoft.com/v1.0/me/messages/${MESSAGE}/createReply`,
      `PATCH https://graph.microsoft.com/v1.0/me/messages/${DRAFT}`,
    ]);
    expect(graph.calls[1]?.json).toMatchObject({
      toRecipients: [{ emailAddress: { address: PARTNER } }],
    });
  });
});
