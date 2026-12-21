/**
 * The fixture service `post` (SDK 5.x), Gmail's former shape: a mailbox granted whole, its
 * correspondents labelled by the owner (by address pattern or by hand) at a level that
 * qualifies permissions, never listed, and a `send` whose permission is written per label
 * (`post[partners].send-to`). The 5.x tests of the correspondent labels run on it
 * (`correspondent-labels.test.ts`, `correspondents-route.test.ts`): Gmail is SDK 6 since lot 8.
 * It leaves with the 5.x removal, with the 5.x code of `correspondents.ts`.
 */
import { definePlugin, labelsOfIdentifier, type ServicePlugin } from '@vaubaan/plugin-sdk';
import { apiKeyCredentialFixture } from '@vaubaan/plugin-sdk/testing';
import { parseSlice } from '@vaubaan/policy-engine';

export const POST = 'post';
export const LEVEL = 'correspondent';
const SEND = `${POST}.send-to`;
export const READ = `${POST}.read-mailbox`;

const VECTOR = {
  reversibility: 'reversible',
  blast: 'single',
  data: 'data',
  cost: 'free',
  visibility: 'internal',
} as const;

const RATE = { max: 60, window_seconds: 60 };

export function postPlugin(): ServicePlugin {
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
