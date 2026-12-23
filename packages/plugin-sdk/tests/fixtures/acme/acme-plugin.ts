/**
 * Fixture plugin `acme` — a tiny, valid SDK 6 plugin used by the SDK's own tests: an account
 * holding spaces, each holding things. Mirrors the shape of `plugins/_template` without being it.
 */

import {
  UpstreamAuthError,
  type McpToolDeclaration,
  type McpToolResult,
  type Resource,
} from '@vaubaan/shared';

import { loadActionsYaml } from '../../../src/actions.ts';
import { catalogPathNextTo } from '../../../src/catalog-path.ts';
import { expectCredentialKind } from '../../../src/credential.ts';
import { definePlugin } from '../../../src/define-plugin.ts';
import type { PartsOutcome } from '../../../src/parts.ts';
import type { ResourceType } from '../../../src/resource-types.ts';
import { apiKeyCredentialFixture } from '../../../src/testing/guide.ts';
import type { AccountContext, ExecuteContext, ServicePlugin } from '../../../src/plugin.ts';

export const ACME_API = 'https://api.acme.test/v1';

/** The tree: the account, its spaces, the things of a space (named under their space). */
export const acmeResourceTypes: readonly ResourceType[] = [
  { id: 'account', word: { one: 'acme account', other: 'acme accounts' } },
  {
    id: 'space',
    word: { one: 'space', other: 'spaces' },
    parent: 'account',
    example: 'prod-*',
  },
  { id: 'thing', word: { one: 'thing', other: 'things' }, parent: 'space', refUnderParent: true },
];

export const acmeActions = loadActionsYaml(
  catalogPathNextTo(import.meta.url, 'actions.yaml'),
  acmeResourceTypes,
);

export const acmeToolActions: Readonly<Record<string, readonly string[]>> = {
  acme__list_things: ['acme.read-things'],
  acme__update_thing: ['acme.thing-write'],
};

export const acmeTools: readonly McpToolDeclaration[] = [
  {
    name: 'acme__list_things',
    description: 'List the things of a space.',
    inputSchema: { type: 'object', properties: { space: { type: 'string' } }, required: ['space'] },
  },
  {
    name: 'acme__update_thing',
    description: 'Rename a thing.',
    inputSchema: {
      type: 'object',
      properties: {
        space: { type: 'string' },
        thing_id: { type: 'string' },
        name: { type: 'string' },
      },
      required: ['space', 'thing_id', 'name'],
    },
  },
];

/** The space a call names, or the account's one space; then its part. Pure. */
export function partsOfAcme(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const spaces = resources.filter((r) => r.type === 'space');
  const space =
    typeof args.space === 'string' ? args.space : spaces.length === 1 ? spaces[0]!.ref : null;
  if (!space) return { declined: 'space: argument missing and the account holds several spaces' };
  switch (tool) {
    case 'acme__list_things':
      return { parts: [{ type: 'space', resource: space, action: 'acme.read-things' }] };
    case 'acme__update_thing': {
      if (typeof args.thing_id !== 'string' || args.thing_id === '') {
        return { declined: 'thing_id: expected a thing id' };
      }
      return {
        parts: [
          { type: 'thing', resource: `${space}:${args.thing_id}`, action: 'acme.thing-write' },
        ],
      };
    }
    default:
      return { declined: `unknown tool '${tool}'` };
  }
}

async function acmeRequest(
  ctx: AccountContext,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const secret = expectCredentialKind('acme', ctx.credential, 'api-key');
  const res = await ctx.fetch(`${ACME_API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${secret.fields.api_key}`,
      'content-type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  if (res.status === 401 || res.status === 403)
    throw new UpstreamAuthError(`acme rejected the credential (${res.status})`, res.status);
  if (!res.ok) throw new Error(`acme ${method} ${path} failed: ${res.status}`);
  return await res.json();
}

export const acmePlugin: ServicePlugin = definePlugin({
  id: 'acme',
  displayName: 'Acme',
  version: '1.2.3',
  description: 'Fixture service.',
  tools: acmeTools,
  credential: apiKeyCredentialFixture([{ name: 'api_key', label: 'API key', secret: true }]),
  resourceTypes: acmeResourceTypes,
  actions: acmeActions,
  toolActions: acmeToolActions,
  parts: partsOfAcme,
  async execute(ctx: ExecuteContext, tool, args): Promise<McpToolResult> {
    const space = String(args.space);
    const result =
      tool === 'acme__list_things'
        ? await acmeRequest(ctx, 'GET', `/spaces/${space}/things`)
        : await acmeRequest(ctx, 'PATCH', `/spaces/${space}/things/${String(args.thing_id)}`, {
            name: args.name,
          });
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  },
  async discoverResources(ctx) {
    const spaces = (await acmeRequest(ctx, 'GET', '/spaces')) as ReadonlyArray<{
      id: string;
      name: string;
    }>;
    return spaces.map((s) => ({
      service: 'acme',
      ref: s.id,
      displayName: s.name,
      type: 'space',
    }));
  },
});

/** Acme as its service's git remote: a fetch that reads, a push that writes a thing. */
export function acmeWithGitRemote(): ServicePlugin {
  return {
    ...acmePlugin,
    gitRemote: {
      fetchTool: 'acme__git_fetch',
      pushTool: 'acme__git_push',
      pushRisk: 'acme.thing-write',
      repositoryOf: (path) => path,
      upstream: () => Promise.reject(new Error('not called')),
      review: () => Promise.reject(new Error('not called')),
    },
    toolActions: {
      ...acmePlugin.toolActions,
      acme__git_fetch: ['acme.read-things'],
      acme__git_push: ['acme.thing-write'],
    },
  };
}
