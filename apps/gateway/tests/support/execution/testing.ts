/**
 * The Depot, the SDK 6 fixture service of the execution door tests (step 17a of lot 7: every
 * plugin is SDK 6, so is the fixture the door is tested through). Its tree: the account (root)
 * holds spaces, each with the rule field `env` (`staging`, `prod`) discovery gives. Its calls
 * are split into parts (`partsOfDepot`), each part judged by the label holding its resource
 * (risk model §3, §7, §8): no classifier, no catalog of its own.
 *
 *   depot__read_item {space?, item?}   depot.read      on the space
 *   depot__write_item {space?}         depot.write     on the space
 *   depot__purge {space?}              depot.purge     on the space
 *   depot__regions {space}             depot.read      on the space
 *   depot__regions {}                  depot.regions   on the root (the service's own list)
 *   depot__whoami {}                   depot.profile   on the root
 *   depot__create_space {space}        depot.space-create on the root (a creating tool)
 *
 * A space defaults to the account's one space; a call naming none on an account of several is
 * declined, as is a ref the service could not hold. A space the account does not list yet is
 * still a part: the label its rules place it in decides (`places_part`), never the plugin.
 */
import {
  ACCOUNT_ROOT_REF,
  createRegistry,
  definePlugin,
  jsonObjectsOf,
  UpstreamAuthError,
  type ActionDeclaration,
  type CredentialSecret,
  type ExecuteContext,
  type PartsOutcome,
  type Resource,
  type ResourceType,
  type ServicePlugin,
  type McpToolResult,
} from '@vaubaan/plugin-sdk';
import { apiKeyCredentialFixture } from '@vaubaan/plugin-sdk/testing';
import type { MissionPolicyEntry } from '@vaubaan/shared';

import { buildRoot, type GatewayRoot, type RootDeps } from '../../../src/server/compose/root';
import { memoryStoreDeps } from '../compose/testing';
import { loadInstanceConfig } from '../../../src/server/config';
import { validEnv } from '../config/testing';
import { serializeSecret } from '../../../src/server/accounts';
import { conditionHolds } from '../../../src/lib/labels/sorting';
import { fieldsOfResource, unsortedLevelsOf } from '../../../src/server/accounts/label-placement';
import { conditionOf, levelOfService, sortAccount, type LabelSpec } from '../store/labels';
import type {
  AccountRecord,
  AccountResourceRecord,
  MissionRecord,
  UserRecord,
} from '../../../src/server/store/types';

export const DEPOT = 'depot';
export const DEPOT_API_KEY = 'sk-depot-never-returned';

export const ACCOUNT_TYPE = 'account';
export const SPACE_TYPE = 'space';

/** The actions of the Depot, by what they do. */
export const DEPOT_ACTION = {
  read: `${DEPOT}.read`,
  write: `${DEPOT}.write`,
  purge: `${DEPOT}.purge`,
  profile: `${DEPOT}.profile`,
  regions: `${DEPOT}.regions`,
  createSpace: `${DEPOT}.space-create`,
} as const;

/** The Depot's API takes twelve profile reads a minute per account, whatever the mission. */
export const DEPOT_PROFILE_CEILING = 12;

const TOOL = {
  readItem: `${DEPOT}__read_item`,
  writeItem: `${DEPOT}__write_item`,
  purge: `${DEPOT}__purge`,
  whoami: `${DEPOT}__whoami`,
  regions: `${DEPOT}__regions`,
  createSpace: `${DEPOT}__create_space`,
} as const;

const SPACE_REF = /^[a-z0-9-]+$/;

export const depotResourceTypes: readonly ResourceType[] = [
  { id: ACCOUNT_TYPE, word: { one: 'account', other: 'accounts' } },
  {
    id: SPACE_TYPE,
    word: { one: 'space', other: 'spaces' },
    parent: ACCOUNT_TYPE,
    fields: [{ name: 'env', word: 'environment', values: ['staging', 'prod'] }],
  },
];

const FACTS = {
  reversibility: 'reversible',
  blast: 'single',
  data: 'data',
  cost: 'free',
  visibility: 'internal',
} as const;

function depotActions(ceilings: Readonly<Record<string, number>>): readonly ActionDeclaration[] {
  const action = (
    id: string,
    type: string,
    label: string,
    facts: ActionDeclaration['facts'] = FACTS,
  ): ActionDeclaration => {
    const calls = ceilings[id];
    return {
      id,
      type,
      label,
      reason: `${label}: a fixture action of the Depot.`,
      facts,
      defaultLimit: { limit: 100, periodSeconds: 86_400 },
      ...(calls === undefined ? {} : { rateCeiling: { calls, windowSeconds: 60 } }),
    };
  };
  return [
    action(DEPOT_ACTION.read, SPACE_TYPE, 'Read items'),
    action(DEPOT_ACTION.write, SPACE_TYPE, 'Write an item'),
    action(DEPOT_ACTION.purge, SPACE_TYPE, 'Purge a space', {
      ...FACTS,
      reversibility: 'irreversible',
      blast: 'bulk',
    }),
    action(DEPOT_ACTION.profile, ACCOUNT_TYPE, 'Read the account profile'),
    action(DEPOT_ACTION.regions, ACCOUNT_TYPE, 'List the regions'),
    action(DEPOT_ACTION.createSpace, ACCOUNT_TYPE, 'Create a space', {
      ...FACTS,
      reversibility: 'costly',
    }),
  ];
}

const TOOL_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  [TOOL.readItem]: [DEPOT_ACTION.read],
  [TOOL.writeItem]: [DEPOT_ACTION.write],
  [TOOL.purge]: [DEPOT_ACTION.purge],
  [TOOL.whoami]: [DEPOT_ACTION.profile],
  [TOOL.regions]: [DEPOT_ACTION.read, DEPOT_ACTION.regions],
  [TOOL.createSpace]: [DEPOT_ACTION.createSpace],
};

const SPACE_ACTION: Readonly<Record<string, string>> = {
  [TOOL.readItem]: DEPOT_ACTION.read,
  [TOOL.regions]: DEPOT_ACTION.read,
  [TOOL.writeItem]: DEPOT_ACTION.write,
  [TOOL.purge]: DEPOT_ACTION.purge,
};

/** The Depot's split of a call. Pure. */
export function partsOfDepot(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const onRoot = (action: string): PartsOutcome => ({
    parts: [{ type: ACCOUNT_TYPE, resource: ACCOUNT_ROOT_REF, action }],
  });
  if (tool === TOOL.whoami) return onRoot(DEPOT_ACTION.profile);
  // Naming no space, it reads the service's own list, at root; naming one, that space.
  if (tool === TOOL.regions && typeof args.space !== 'string') return onRoot(DEPOT_ACTION.regions);
  if (tool === TOOL.createSpace) {
    if (typeof args.space !== 'string' || !SPACE_REF.test(args.space)) {
      return { declined: `${tool} requires a valid 'space'.` };
    }
    return {
      ...onRoot(DEPOT_ACTION.createSpace),
      creates: { type: SPACE_TYPE, parent: ACCOUNT_ROOT_REF, name: args.space },
    };
  }
  const action = SPACE_ACTION[tool];
  if (action === undefined) return { declined: `unknown tool ${tool}` };
  const spaces = resources.filter((r) => r.service === DEPOT && r.type !== ACCOUNT_TYPE);
  const space =
    typeof args.space === 'string' ? args.space : spaces.length === 1 ? spaces[0]!.ref : undefined;
  if (space === undefined) return { declined: `${tool} requires 'space'.` };
  if (!SPACE_REF.test(space)) return { declined: `${tool}: 'space' is not a valid ref.` };
  return { parts: [{ type: SPACE_TYPE, resource: space, action }] };
}

export type DepotExecute = (
  ctx: ExecuteContext,
  tool: string,
  args: Readonly<Record<string, unknown>>,
) => Promise<McpToolResult>;

export interface DepotPlugin {
  readonly plugin: ServicePlugin;
  /** Every `execute` call, in order. */
  readonly calls: { tool: string; args: Readonly<Record<string, unknown>>; ctx: ExecuteContext }[];
  /** Replace what `execute` does; `null` restores the echo. */
  script(execute: DepotExecute | null): void;
  /** Replace what `discoverResources` returns (default: nothing); `null` restores it. */
  scriptDiscovery(discover: (() => Promise<readonly Resource[]>) | null): void;
  /** How many times `discoverResources` ran. */
  readonly discoveries: () => number;
  /** Replace what the plugin's `refresh` hook does (default: rejects — an api key cannot refresh). */
  scriptRefresh(refresh: (() => Promise<CredentialSecret>) | null): void;
  /**
   * Makes `parts` throw what `fault` returns for a call (a split is total by contract; this is
   * the bug the pipeline must survive). `null` restores it.
   */
  breakParts(
    fault: ((tool: string, args: Readonly<Record<string, unknown>>) => Error) | null,
  ): void;
}

export function depotPlugin(
  options: {
    /** The plugin's rate ceilings, calls a minute per account, by action id. */
    readonly ceilings?: Readonly<Record<string, number>>;
  } = {},
): DepotPlugin {
  const ceilings: Readonly<Record<string, number>> = {
    [DEPOT_ACTION.profile]: DEPOT_PROFILE_CEILING,
    ...options.ceilings,
  };
  const calls: DepotPlugin['calls'] = [];
  let scripted: DepotExecute | null = null;
  let scriptedRefresh: (() => Promise<CredentialSecret>) | null = null;
  let scriptedDiscovery: (() => Promise<readonly Resource[]>) | null = null;
  let discoveries = 0;
  let partsFault: Parameters<DepotPlugin['breakParts']>[0] = null;

  const tool = (name: string, description: string) => ({
    name,
    description,
    inputSchema: {
      type: 'object' as const,
      properties: { space: { type: 'string' }, item: { type: 'string' } },
    },
  });

  const plugin = definePlugin({
    id: DEPOT,
    displayName: 'Depot',
    version: '0.0.1',
    description: 'Fixture service of the execution door tests.',
    tools: [
      tool(TOOL.readItem, 'Read an item of a space.'),
      tool(TOOL.writeItem, 'Write an item of a space.'),
      tool(TOOL.purge, 'Delete every item of a space.'),
      tool(TOOL.whoami, 'The account behind the account.'),
      tool(TOOL.regions, 'The regions the service runs in: no data of the account.'),
      tool(TOOL.createSpace, 'Create a space.'),
    ],
    creatingTools: [TOOL.createSpace],
    // The 5.x members the contract still requires until step 17b: read by nothing.
    paths: {
      root: { word: { one: 'account', other: 'accounts' } },
      levels: [{ entity: SPACE_TYPE, word: { one: 'space', other: 'spaces' } }],
      grant: [SPACE_TYPE],
      userLabels: [{ level: SPACE_TYPE, byHand: true }],
      ruleCanName: [SPACE_TYPE],
    },
    dataModel: {
      service: DEPOT,
      planes: [
        {
          slug: SPACE_TYPE,
          entities: [
            { name: SPACE_TYPE, parent: null, cardinalities: ['one'], description: 'A space.' },
          ],
        },
      ],
    },
    catalog: {
      service: DEPOT,
      risks: [
        {
          id: DEPOT_ACTION.read,
          label: 'Read items',
          reason: 'Read by nothing since SDK 6.',
          matches: `${DEPOT}.space[**].R`,
          vector: FACTS,
        },
        {
          id: `${DEPOT}.uncategorized-write`,
          label: 'Uncategorized write',
          reason: 'Read by nothing since SDK 6.',
          matches: `${DEPOT}.**.W`,
          fallback: true,
          levels: ['root', SPACE_TYPE],
          vector: { ...FACTS, reversibility: 'costly', blast: 'env' },
        },
      ],
      macro_actions: [
        {
          id: 'read',
          label: 'Read',
          level: SPACE_TYPE,
          description: 'Read items.',
          entries: [
            {
              risk_id: DEPOT_ACTION.read,
              quota: 100,
              rate_limit: { max: 60, window_seconds: 60 },
            },
          ],
        },
      ],
    },
    classify: () => ({ denied: 'SDK 6: the Depot is split into parts.' }),
    resourceTypes: depotResourceTypes,
    actions: depotActions(ceilings),
    toolActions: TOOL_ACTIONS,
    parts(name, args, resources) {
      if (partsFault) throw partsFault(name, args);
      return partsOfDepot(name, args, resources);
    },
    credential: apiKeyCredentialFixture([{ name: 'token', label: 'Token', secret: true }]),
    examples: { [TOOL.regions]: [{ args: {} }] },
    async execute(ctx, name, args) {
      calls.push({ tool: name, args, ctx });
      if (scripted) return scripted(ctx, name, args);
      return { content: [{ type: 'text', text: JSON.stringify({ tool: name, args }) }] };
    },
    async discoverResources() {
      discoveries += 1;
      return scriptedDiscovery ? scriptedDiscovery() : [];
    },
    // A scripted `create_space` answers `{ "created": { "ref", "name"? } }`; the default
    // answer (the call echoed) names nothing it created.
    createdResources(name, _args, result) {
      if (name !== TOOL.createSpace) return [];
      return jsonObjectsOf(result).flatMap((answer) => {
        const created = answer.created as { ref?: unknown; name?: unknown } | undefined;
        const ref = created?.ref;
        if (typeof ref !== 'string' || !SPACE_REF.test(ref)) return [];
        return [
          {
            service: DEPOT,
            ref,
            type: SPACE_TYPE,
            displayName: typeof created?.name === 'string' ? created.name : ref,
            metadata: { created_by_call: true },
          },
        ];
      });
    },
    async refresh() {
      if (scriptedRefresh) return scriptedRefresh();
      throw new UpstreamAuthError('the key was revoked at the service', 401);
    },
  });

  return {
    plugin,
    calls,
    script: (execute) => {
      scripted = execute;
    },
    scriptDiscovery: (discover) => {
      scriptedDiscovery = discover;
    },
    discoveries: () => discoveries,
    scriptRefresh: (refresh) => {
      scriptedRefresh = refresh;
    },
    breakParts: (fault) => {
      partsFault = fault;
    },
  };
}

export const depotSecret = (token: string = DEPOT_API_KEY): CredentialSecret => ({
  kind: 'api-key',
  fields: { token },
  metadata: {},
});

export interface SeedSpace {
  readonly ref: string;
  /** The space's rule field `env`, as discovery gives it; none: unknown. */
  readonly env?: string | null;
}

/** The Depot spaces of every execution test: two staging spaces and one prod. */
export const DEFAULT_SPACES: readonly SeedSpace[] = [
  { ref: 'app-staging', env: 'staging' },
  { ref: 'app-prod', env: 'prod' },
  { ref: 'scratch', env: 'staging' },
];

export const line = (
  riskId: string,
  quota = 100,
  overrides: Partial<Pick<MissionPolicyEntry, 'gate'>> = {},
): MissionPolicyEntry => ({
  risk_id: riskId,
  quota,
  gate: 'auto',
  ...overrides,
});

export interface IssuedMission {
  readonly mission: MissionRecord;
  /** The bearer. */
  readonly token: string;
  readonly prefix: string;
}

/** A one-off mission's period: longer than any test runs. */
const ONE_OFF_SECONDS = 10 * 365 * 86_400;

/** The label catching every space, now and later (`wholeAccount`). */
export const WHOLE_ACCOUNT_LABEL = 'everything';

export interface ExecutionInstance {
  readonly root: GatewayRoot;
  readonly depot: DepotPlugin;
  readonly ada: UserRecord;
  readonly account: AccountRecord;
  readonly resources: readonly AccountResourceRecord[];
  /**
   * Issues a mission on the Depot account for Ada: it picks a label holding the spaces asked
   * for, carrying the policy's space actions; its root actions go on the built-in root label,
   * which the mission picks when the policy has any (an SDK 6 label offers the actions of its
   * type only, risk model §4.7).
   */
  issue(input: {
    readonly policy: readonly MissionPolicyEntry[];
    /** Resource refs; default: every seeded space. */
    readonly spaces?: readonly string[];
    /** The label `everything` (`name *`): every space, found now or later; `spaces` ignored. */
    readonly wholeAccount?: boolean;
    /** A label of the spaces whose `env` is this, now and later; `spaces` ignored. */
    readonly holds?: string;
    /** Also pick the built-in root, even with no root action in the policy. */
    readonly accountWide?: boolean;
    /** The length of every right's period; `one-off`: a period longer than any test. */
    readonly period?:
      | { readonly kind: 'recurring'; readonly length_seconds: number }
      | {
          readonly kind: 'one-off';
        };
    readonly name?: string;
  }): Promise<IssuedMission>;
  /** A JSON-RPC POST to the door; `token` null sends no Authorization header. */
  rpc(
    token: string | null,
    body: unknown,
    headers?: Record<string, string>,
  ): Promise<{ status: number; headers: Headers; body: RpcBody }>;
  call(
    mission: IssuedMission,
    tool: string,
    args?: Record<string, unknown>,
    headers?: Record<string, string>,
  ): Promise<RpcBody>;
  close(): Promise<void>;
}

export interface RpcBody {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly result?: Record<string, unknown>;
  readonly error?: { code: number; message: string; data?: Record<string, unknown> };
}

export const TEST_PUBLIC_URL = 'https://gateway.example.com';

export interface ExecutionInstanceOptions {
  readonly plugins?: readonly ServicePlugin[];
  readonly spaces?: readonly SeedSpace[];
  readonly env?: Record<string, string | undefined>;
  readonly deps?: RootDeps;
  /** The Depot plugin's rate ceilings, calls a minute per account, by action id. */
  readonly ceilings?: Readonly<Record<string, number>>;
}

const ROOT_ACTIONS: ReadonlySet<string> = new Set([
  DEPOT_ACTION.profile,
  DEPOT_ACTION.regions,
  DEPOT_ACTION.createSpace,
]);

export async function executionInstance(
  options: ExecutionInstanceOptions = {},
): Promise<ExecutionInstance> {
  const depot = depotPlugin(options.ceilings ? { ceilings: options.ceilings } : {});
  const root = await buildRoot({
    loadConfig: () =>
      loadInstanceConfig({
        env: validEnv({ VAUBAAN_PUBLIC_URL: TEST_PUBLIC_URL, ...options.env }),
      }),
    logWrite: () => undefined,
    buildRegistry: async () => createRegistry([depot.plugin, ...(options.plugins ?? [])]),
    ...memoryStoreDeps,
    ...options.deps,
  });
  const ada = await root.store.users.upsertFromIdp({
    issuer: 'http://idp.test',
    subject: 'idp|ada',
    email: 'ada@example.com',
    displayName: 'Ada',
  });
  const account = await root.store.accounts.create({
    service: DEPOT,
    firstUserId: ada.id,
    displayName: 'Depot main',
    credential: serializeSecret(depotSecret()),
  });
  // As connecting an account does: the Unsorted label of each type the plugin grants.
  root.store.accountSorting.ensureUnsortedLabels(
    account.id,
    unsortedLevelsOf(root.registry.get(DEPOT)?.plugin.paths),
  );
  const resources = await root.store.accounts.syncDiscoveredResources(
    account.id,
    (options.spaces ?? DEFAULT_SPACES).map((s) => ({
      ref: s.ref,
      displayName: s.ref,
      level: SPACE_TYPE,
      fields: s.env ? { env: s.env } : null,
    })),
  );

  let nextId = 1;
  let nextLabel = 1;
  /** The labels the issues wrote on the Depot account, in order (first match wins). */
  const labels: Record<string, LabelSpec> = {};
  /** The rights the built-in root carries, as the first issue with root actions gave them. */
  let rootRights: string | undefined;
  const instance: ExecutionInstance = {
    root,
    depot,
    ada,
    account,
    resources,
    async issue(input) {
      // A mission picks labels (ADR each-label-carries-its-rights-a-mission-picks-labels):
      // each issue writes the account a label catching the spaces asked for, with the policy's
      // space actions as its rights, then picks it. Two issues asking the same spaces with the
      // same rights share one label; spaces another label already holds are a test error.
      const seconds =
        input.period?.kind === 'one-off'
          ? ONE_OFF_SECONDS
          : (input.period?.length_seconds ?? 86_400);
      const when = input.wholeAccount
        ? ['name *']
        : input.holds !== undefined
          ? [`env ${input.holds}`]
          : (input.spaces ?? resources.map((r) => r.ref)).map((ref) => `identifier ${ref}`);
      const rightOf = (entry: MissionPolicyEntry) =>
        [entry.risk_id, { gate: entry.gate, quota: entry.quota, periodSeconds: seconds }] as const;
      const spaceRights = Object.fromEntries(
        input.policy.filter((e) => !ROOT_ACTIONS.has(e.risk_id)).map(rightOf),
      );
      const ownRootRights = Object.fromEntries(
        input.policy.filter((e) => ROOT_ACTIONS.has(e.risk_id)).map(rightOf),
      );
      const spec: LabelSpec = { when, rights: spaceRights, level: SPACE_TYPE };
      const same = Object.entries(labels).find(
        ([, other]) => JSON.stringify(other) === JSON.stringify(spec),
      );
      const name =
        same?.[0] ??
        (input.wholeAccount ? WHOLE_ACCOUNT_LABEL : (input.holds ?? `mission-${nextLabel++}`));
      if (!same) {
        const paths = root.registry.get(account.service)?.plugin.paths ?? null;
        const caught = (label: LabelSpec, r: AccountResourceRecord) =>
          (label.when ?? []).some((c) =>
            conditionHolds(conditionOf(c), fieldsOfResource(paths, r)),
          );
        const taken = resources.filter(
          (r) => caught(spec, r) && Object.values(labels).some((l) => caught(l, r)),
        );
        if (taken.length > 0) {
          throw new Error(
            `issue: ${taken.map((r) => r.ref).join(', ')} already in another label with other rights`,
          );
        }
        labels[name] = spec;
      }
      // The root actions go to the built-in root; other root rights there would widen an
      // earlier mission, a test error.
      const pickRoot = input.accountWide === true || Object.keys(ownRootRights).length > 0;
      if (Object.keys(ownRootRights).length > 0) {
        const key = JSON.stringify(ownRootRights);
        if (rootRights !== undefined && rootRights !== key) {
          throw new Error('issue: the root already carries other rights');
        }
        rootRights = key;
      }
      sortAccount(root.store, account.id, {
        ...levelOfService(root.registry, account.service),
        labels,
        ...(rootRights !== undefined
          ? { account: JSON.parse(rootRights) as typeof ownRootRights }
          : {}),
      });
      const picked = Object.keys(spaceRights).length > 0 || !pickRoot ? [name] : [];
      const result = await root.missions.service.issue(ada, {
        name: input.name ?? 'Test mission',
        accounts: [{ account_id: account.id, labels: pickRoot ? [...picked, '*root'] : picked }],
      });
      if (!result.ok) throw new Error(`issue refused: ${JSON.stringify(result)}`);
      return { mission: result.mission, token: result.token.secret, prefix: result.token.prefix };
    },
    async rpc(token, body, headers = {}) {
      const response = await root.execution.handlers.mcp(
        new Request(`${TEST_PUBLIC_URL}/mcp`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            ...(token === null ? {} : { authorization: `Bearer ${token}` }),
            ...headers,
          },
          body: JSON.stringify(body),
        }),
      );
      const text = await response.text();
      return {
        status: response.status,
        headers: response.headers,
        body: (text ? JSON.parse(text) : {}) as RpcBody,
      };
    },
    async call(mission, tool, args = {}, headers = {}) {
      const { body } = await instance.rpc(
        mission.token,
        {
          jsonrpc: '2.0',
          id: nextId++,
          method: 'tools/call',
          params: { name: tool, arguments: args },
        },
        headers,
      );
      return body;
    },
    close: () => root.close(),
  };
  return instance;
}
