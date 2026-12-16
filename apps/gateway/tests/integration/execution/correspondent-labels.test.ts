/**
 * Labels of a level that qualifies permissions, through the execution door (risk model
 * §4.4; ADR a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment
 * "Gmail's correspondents qualify its permissions").
 *
 * The fixture service `post` has Gmail's shape: a mailbox granted whole, its
 * correspondents labelled by the owner (by address pattern or by hand) and never listed,
 * and a `send` whose permission is written per label (`post[partners].send-to`):
 *
 *   - the classifier reads the owner's labels at the call, and the host resolves the label
 *     a slice names against the account's own labels;
 *   - a call to recipients of two labels needs the permission of each;
 *   - an address no label is given to is "not labelled", a permission of its own;
 *   - a change of the labels applies from the next call; a label the mission's
 *     permissions name cannot be renamed or deleted while they do;
 *   - the executor reads the same labels the classifier read;
 *   - the creator's authority and the issuance catalog enumerate the account's labels.
 */
import {
  createRegistry,
  definePlugin,
  labelsOfIdentifier,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import { apiKeyCredentialFixture } from '@vaubaan/plugin-sdk/testing';
import { parseSlice } from '@vaubaan/policy-engine';
import type { MissionPolicyEntry } from '@vaubaan/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { serializeSecret, type Actor } from '../../../src/server/accounts';
import type { MissionDraft } from '../../../src/server/missions';
import type { AccountRecord } from '../../../src/server/store/types';
import {
  depotSecret,
  executionInstance,
  line,
  type ExecutionInstance,
  type IssuedMission,
} from '../../support/execution/testing';
import { heldBy, rightsOfLines } from '../../support/store/labels';

const POST = 'post';
const LEVEL = 'correspondent';
const SEND = `${POST}.send-to`;
const READ = `${POST}.read-mailbox`;

const VECTOR = {
  reversibility: 'reversible',
  blast: 'single',
  data: 'data',
  cost: 'free',
  visibility: 'internal',
} as const;

const RATE = { max: 60, window_seconds: 60 };

function postPlugin(): ServicePlugin {
  return definePlugin({
    id: POST,
    displayName: 'Post',
    version: '0.0.1',
    description: 'Fixture mail service of the correspondent labels tests.',
    tools: [
      {
        name: `${POST}__send`,
        description: 'Send a mail.',
        inputSchema: {
          type: 'object' as const,
          properties: { to: { type: 'array', items: { type: 'string' } } },
        },
      },
      {
        name: `${POST}__search`,
        description: 'Search the mailbox.',
        inputSchema: { type: 'object' as const, properties: {} },
      },
    ],
    paths: {
      root: { word: { one: 'account', other: 'accounts' } },
      levels: [
        { entity: 'mailbox', word: { one: 'mailbox', other: 'mailboxes' } },
        { entity: LEVEL, word: { one: 'correspondent', other: 'correspondents' } },
      ],
      grant: ['mailbox'],
      userLabels: [
        {
          level: LEVEL,
          pattern: { on: 'identifier', example: '*@acme.com' },
          byHand: true,
          qualifies: true,
        },
      ],
      ruleCanName: [],
    },
    dataModel: {
      service: POST,
      planes: [
        {
          slug: 'mail',
          entities: [
            { name: 'mailbox', parent: null, cardinalities: ['one'], description: 'A mailbox.' },
            {
              name: LEVEL,
              parent: 'mailbox',
              cardinalities: ['one', 'unbounded'],
              description: 'Someone mail goes to.',
            },
            {
              name: 'thread',
              parent: 'mailbox',
              cardinalities: ['one', 'unbounded'],
              description: 'A thread.',
            },
            {
              name: 'send-to',
              parent: LEVEL,
              cardinalities: ['one'],
              description: 'A mail sent to them.',
            },
          ],
        },
      ],
    },
    catalog: {
      service: POST,
      risks: [
        {
          id: READ,
          label: 'Read the mailbox',
          reason: 'Reads.',
          matches: `${POST}.mailbox.**.R`,
          vector: VECTOR,
        },
        {
          id: SEND,
          label: 'Send to correspondents',
          reason: 'A mail leaves.',
          matches: `${POST}.mailbox.${LEVEL}[*].send-to.W`,
          qualified_by: LEVEL,
          vector: { ...VECTOR, reversibility: 'irreversible' },
        },
        {
          id: `${POST}.uncategorized-write`,
          label: 'Uncategorized write',
          reason: 'Catch-all.',
          matches: `${POST}.**.W`,
          fallback: true,
          levels: ['mailbox'],
          vector: { ...VECTOR, reversibility: 'costly', blast: 'env' },
        },
      ],
      macro_actions: [
        {
          id: 'search',
          label: 'Search',
          level: 'mailbox',
          description: 'Read the mailbox.',
          entries: [{ risk_id: READ, quota: 100, rate_limit: RATE }],
        },
        {
          id: 'send',
          label: 'Send',
          level: 'mailbox',
          per_label: 'Send to {label}',
          description: 'Send mail.',
          entries: [{ risk_id: SEND, quota: 100, rate_limit: RATE }],
        },
      ],
    },
    credential: apiKeyCredentialFixture([{ name: 'token', label: 'Token', secret: true }]),
    classify(name, args, resources, account) {
      if (!resources.some((r) => r.service === POST)) return { denied: 'no mailbox' };
      if (name === `${POST}__search`)
        return { slices: [parseSlice(`${POST}.mailbox.thread[*].R`)] };
      const to = Array.isArray(args.to) ? args.to.map(String) : [];
      if (to.length === 0) return { denied: 'no recipient' };
      const labels = [
        ...new Set(
          to.flatMap((address) => labelsOfIdentifier(account?.labels ?? [], LEVEL, address)),
        ),
      ];
      return {
        slices: labels.map((label) => parseSlice(`${POST}.mailbox.${LEVEL}[${label}].send-to.W`)),
      };
    },
    async execute(ctx, name) {
      const labels = (ctx.labels ?? []).map((label) => label.name);
      return { content: [{ type: 'text', text: JSON.stringify({ tool: name, labels }) }] };
    },
    async discoverResources() {
      return [];
    },
  });
}

describe('labels of the correspondents qualify the permissions of a call', () => {
  let instance: ExecutionInstance;
  let post: AccountRecord;
  let owner: Actor;
  let partners: string;

  beforeEach(async () => {
    instance = await executionInstance({
      deps: { buildRegistry: async () => createRegistry([postPlugin()]) },
    });
    const { root, ada } = instance;
    owner = { user: ada, groups: [] };
    post = await root.store.accounts.create({
      service: POST,
      owner: { kind: 'user', id: ada.id },
      displayName: 'Post main',
      credential: serializeSecret(depotSecret()),
    });
    await root.store.accounts.syncDiscoveredResources(post.id, [
      { ref: 'me@myorg.com', displayName: 'me@myorg.com' },
    ]);
    const labels = root.accounts.service.correspondents;
    await labels.create(owner, post.id, { name: 'internal', pattern: '*@myorg.com' });
    await labels.create(owner, post.id, {
      name: 'partners',
      pattern: '*@vendor.com, *@vendor.fr',
      identifiers: ['CEO@partner.example'],
    });
    partners = root.store.labels.labelIdOf(post.id, 'partners') ?? '';
  });
  afterEach(() => instance.close());

  async function issue(policy: readonly MissionPolicyEntry[]): Promise<IssuedMission> {
    // The mailbox in a label of the account's sorting, carrying the permissions.
    const draft: MissionDraft = {
      name: 'Mail',
      accounts: [heldBy(instance.root.store, post.id, ['me@myorg.com'], rightsOfLines(policy))],
      expires_at: null,
    };
    const result = await instance.root.missions.service.issue(instance.ada, draft);
    if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
    return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
  }

  const send = (issued: IssuedMission, ...to: string[]) =>
    instance.call(issued, 'post__send', { to });

  it('the account page offers its correspondent labels, and only on such an account', async () => {
    const labels = instance.root.accounts.service.correspondents;
    const shown = await labels.view(owner, post.id);
    expect(shown?.word.other).toBe('correspondents');
    expect(shown?.labels.map((l) => l.name)).toEqual(['internal', 'partners']);
    expect(shown?.labels.find((l) => l.name === 'partners')).toMatchObject({
      pattern: '*@vendor.com, *@vendor.fr',
      identifiers: ['ceo@partner.example'],
    });
    // The Depot declares no level that qualifies: no section.
    expect(await labels.view(owner, instance.account.id)).toBeNull();
    // Someone who may not read the account reads "not found".
    const stranger = await instance.root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|stranger',
      email: 'stranger@example.com',
    });
    await expect(labels.view({ user: stranger, groups: [] }, post.id)).rejects.toMatchObject({
      code: 'not-found',
    });
  });

  it('a co-owner through a share sees the correspondent labels and saves one there, as on the account page', async () => {
    const { root } = instance;
    const bob = await root.store.users.upsertFromIdp({
      issuer: 'http://idp.test',
      subject: 'idp|bob-coowner',
      email: 'bob-coowner@example.com',
    });
    await root.shares.service.share(owner, post.id, {
      target: { kind: 'user', email: 'bob-coowner@example.com' },
    });
    const coOwner = { user: bob, groups: [] };
    // The same predicate as the account page: a co-owner opens both.
    await expect(root.accounts.service.get(coOwner, post.id)).resolves.toBeTruthy();
    const labels = root.accounts.service.correspondents;
    const shown = await labels.view(coOwner, post.id);
    expect(shown?.labels.map((l) => l.name)).toEqual(['internal', 'partners']);
    await labels.create(coOwner, post.id, { name: 'press', pattern: '*@press.example' });
    expect((await labels.view(coOwner, post.id))?.labels.map((l) => l.name)).toContain('press');
  });

  it('enumerates the account labels, and "not labelled", in the authority and the issuance', async () => {
    const authority = await instance.root.authority.service.authorityOf(instance.ada, post);
    expect(authority.riskIds).toEqual([
      READ,
      'post[internal].send-to',
      'post[partners].send-to',
      'post[unlabelled].send-to',
      'post.uncategorized-write',
    ]);
    const context = (await instance.root.missions.service.issuanceContext(instance.ada)).find(
      (account) => account.id === post.id,
    );
    // The issuance words the labels' rights with the same ids, the qualified ones included.
    expect(context?.risks.map((risk) => risk.risk_id)).toEqual(authority.riskIds);
    // A label of the correspondents is never picked: its permissions name it.
    expect(context?.labels.map((label) => label.name)).not.toContain('partners');
    expect(context?.labels.map((label) => label.name)).not.toContain('internal');
  });

  it("a call to a labelled recipient needs that label's permission, by pattern or by hand", async () => {
    const issued = await issue([line('post[partners].send-to')]);
    expect((await send(issued, 'bob@vendor.fr')).error).toBeUndefined();
    expect((await send(issued, 'ceo@partner.example')).error).toBeUndefined();
    const refused = await send(issued, 'ann@myorg.com');
    expect(refused.error?.data).toMatchObject({
      code: 'risk-not-accepted',
      missing_risks: ['post[internal].send-to'],
    });
  });

  it('a call to recipients of two labels needs the permission of each', async () => {
    const issued = await issue([line('post[partners].send-to')]);
    const refused = await send(issued, 'bob@vendor.com', 'stranger@example.org');
    expect(refused.error?.data).toMatchObject({
      code: 'risk-not-accepted',
      missing_risks: ['post[unlabelled].send-to'],
    });
    const both = await issue([line('post[partners].send-to'), line('post[unlabelled].send-to')]);
    expect((await send(both, 'bob@vendor.com', 'stranger@example.org')).error).toBeUndefined();
  });

  it('hands the executor the labels the classifier read', async () => {
    const issued = await issue([line('post[internal].send-to')]);
    const answer = await send(issued, 'ann@myorg.com');
    const text = (answer.result?.content as { text: string }[] | undefined)?.[0]?.text ?? '';
    expect(JSON.parse(text)).toEqual({ tool: 'post__send', labels: ['internal', 'partners'] });
  });

  it('a change of the labels applies from the next call', async () => {
    const issued = await issue([line('post[partners].send-to')]);
    expect((await send(issued, 'new@client.example')).error?.data).toMatchObject({
      code: 'risk-not-accepted',
    });
    await instance.root.accounts.service.correspondents.update(owner, post.id, partners, {
      identifiers: ['ceo@partner.example', 'new@client.example'],
    });
    expect((await send(issued, 'new@client.example')).error).toBeUndefined();
  });

  it('keeps the name of a label the permissions of a running mission name', async () => {
    await issue([line('post[partners].send-to')]);
    const labels = instance.root.accounts.service.correspondents;
    await expect(labels.update(owner, post.id, partners, { name: 'vendors' })).rejects.toThrow(
      /written with "partners": to rename the label would rewrite what that mission may do, not only what it reaches\. Edit that mission to drop the permissions on "partners" first, then rename the label\./,
    );
    await expect(labels.remove(owner, post.id, partners)).rejects.toThrow(
      /Edit that mission to drop the permissions on "partners" first, then delete the label\./,
    );
    // Its pattern and its list may change: the permissions keep their meaning.
    await labels.update(owner, post.id, partners, { pattern: '*@vendor.com' });
    expect((await labels.view(owner, post.id))?.labels[1]).toMatchObject({
      name: 'partners',
      pattern: '*@vendor.com',
    });
  });

  it('refuses a label name a permission cannot carry, and an address that is not one', async () => {
    const labels = instance.root.accounts.service.correspondents;
    await expect(
      labels.create(owner, post.id, { name: 'unlabelled', pattern: '*@x.com' }),
    ).rejects.toThrow(/never "unlabelled"/);
    await expect(
      labels.create(owner, post.id, { name: 'my_team', pattern: '*@x.com' }),
    ).rejects.toThrow(/lowercase letters, digits and dashes/);
    await expect(
      labels.create(owner, post.id, { name: 'board', identifiers: ['two words@x.com'] }),
    ).rejects.toThrow(/is not one identifier/);
  });

  it('refuses a pattern leaving names out with "!": the classifier matches it, not the gateway', async () => {
    const labels = instance.root.accounts.service.correspondents;
    await expect(
      labels.create(owner, post.id, { name: 'others', pattern: '*, !*@x.com' }),
    ).rejects.toThrow(/leaving names out with "!" is not offered/);
    await expect(
      labels.update(owner, post.id, partners, { pattern: '*@vendor.com, !boss@vendor.com' }),
    ).rejects.toThrow(/leaving names out with "!" is not offered/);
  });
});
