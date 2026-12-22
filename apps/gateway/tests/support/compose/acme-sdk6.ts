/**
 * Acme, a second SDK 6 fixture service beside the Depot (`../execution/testing.ts`): the
 * tests that hold two services on one mission. A root `account` and its `space`s, each with an
 * `env` rule field (staging or prod) set at discovery; reading the things of a space is the
 * action `acme.read-things`, on that space. `acme__list_things` names its space, or the one
 * space the account lists. No catalog path: until step 17b the contract still asks for the 5.x
 * members, which nothing reads.
 */
import {
  definePlugin,
  type ActionDeclaration,
  type PartsOutcome,
  type Resource,
  type ResourceType,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import { apiKeyCredentialFixture } from '@vaubaan/plugin-sdk/testing';

export const ACME = 'acme';
export const ACME_SPACE_TYPE = 'space';
const ACME_ACCOUNT_TYPE = 'account';

export const ACME_ACTION = {
  readThings: `${ACME}.read-things`,
} as const;

const LIST_THINGS = `${ACME}__list_things`;
const SPACE_REF = /^[a-z0-9-]+$/;

const acmeResourceTypes: readonly ResourceType[] = [
  { id: ACME_ACCOUNT_TYPE, word: { one: 'account', other: 'accounts' } },
  {
    id: ACME_SPACE_TYPE,
    word: { one: 'space', other: 'spaces' },
    parent: ACME_ACCOUNT_TYPE,
    fields: [{ name: 'env', word: 'environment', values: ['staging', 'prod'] }],
  },
];

const FACTS = {
  reversibility: 'reversible',
  blast: 'single',
  data: 'data',
  cost: 'free',
  visibility: 'team',
} as const;

const acmeActions: readonly ActionDeclaration[] = [
  {
    id: ACME_ACTION.readThings,
    type: ACME_SPACE_TYPE,
    label: 'Read things',
    reason: 'Read things: a fixture action of Acme.',
    facts: FACTS,
    defaultLimit: { limit: 100, periodSeconds: 86_400 },
  },
];

/** Acme's split of a call: its space, named or the account's one. Pure. */
export function partsOfAcme(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  if (tool !== LIST_THINGS) return { declined: `unknown tool ${tool}` };
  const spaces = resources.filter((r) => r.service === ACME && r.type !== ACME_ACCOUNT_TYPE);
  const space =
    typeof args.space === 'string' ? args.space : spaces.length === 1 ? spaces[0]!.ref : undefined;
  if (space === undefined) return { declined: `${tool} requires 'space'.` };
  if (!SPACE_REF.test(space)) return { declined: `${tool}: 'space' is not a valid ref.` };
  return { parts: [{ type: ACME_SPACE_TYPE, resource: space, action: ACME_ACTION.readThings }] };
}

/** A valid SDK 6 plugin with service id `acme`: one tool, reading a space's things. */
export function acmePlugin(): ServicePlugin {
  return definePlugin({
    id: ACME,
    displayName: 'Acme',
    version: '0.0.1',
    tools: [
      {
        name: LIST_THINGS,
        description: 'List the things of a space.',
        inputSchema: { type: 'object', properties: { space: { type: 'string' } } },
      },
    ],
    // The 5.x members the contract still requires until step 17b: read by nothing.
    paths: {
      root: { word: { one: 'account', other: 'accounts' } },
      levels: [{ entity: ACME_SPACE_TYPE, word: { one: 'space', other: 'spaces' } }],
      grant: [ACME_SPACE_TYPE],
      userLabels: [{ level: ACME_SPACE_TYPE, byHand: true }],
      ruleCanName: [ACME_SPACE_TYPE],
    },
    dataModel: {
      service: ACME,
      planes: [
        {
          slug: ACME_SPACE_TYPE,
          entities: [
            {
              name: ACME_SPACE_TYPE,
              parent: null,
              cardinalities: ['one'],
              description: 'A space.',
            },
          ],
        },
      ],
    },
    catalog: {
      service: ACME,
      risks: [
        {
          id: ACME_ACTION.readThings,
          label: 'Read things',
          reason: 'Read by nothing since SDK 6.',
          matches: `${ACME}.space[**].R`,
          vector: FACTS,
        },
        {
          id: `${ACME}.uncategorized-write`,
          label: 'Uncategorized write',
          reason: 'Read by nothing since SDK 6.',
          matches: `${ACME}.**.W`,
          fallback: true,
          levels: ['root', ACME_SPACE_TYPE],
          vector: { ...FACTS, reversibility: 'costly', blast: 'env', visibility: 'internal' },
        },
      ],
      macro_actions: [
        {
          id: 'read',
          label: 'Read',
          level: ACME_SPACE_TYPE,
          description: 'Read things.',
          entries: [
            {
              risk_id: ACME_ACTION.readThings,
              quota: 100,
              rate_limit: { max: 60, window_seconds: 60 },
            },
          ],
        },
      ],
    },
    classify: () => ({ denied: 'SDK 6: Acme is split into parts.' }),
    resourceTypes: acmeResourceTypes,
    actions: acmeActions,
    toolActions: { [LIST_THINGS]: [ACME_ACTION.readThings] },
    parts: partsOfAcme,
    credential: apiKeyCredentialFixture([{ name: 'api_key', label: 'API key', secret: true }]),
    async execute() {
      return { content: [{ type: 'text', text: '[]' }] };
    },
    async discoverResources() {
      return [];
    },
  });
}
