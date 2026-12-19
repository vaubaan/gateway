/**
 * Test fixtures for the execution door. Not for production.
 *
 * `depotPlugin()` is a small service with every shape the pipeline must
 * handle — a resource ref the classifier requires, an account-level tool, an
 * env-scoped risk, a risk meant to be gated — and an `execute` the test
 * scripts. `executionInstance()` builds the real composition root on the
 * `:memory:` store with that plugin (and any other), then seeds a user, an
 * account with its resources and a mission through the repositories and the
 * mission service, the way an operator would.
 */
import {
  createRegistry,
  definePlugin,
  jsonObjectsOf,
  UpstreamAuthError,
  type CredentialSecret,
  type ExecuteContext,
  type McpToolResult,
  type ServicePlugin,
  type Resource,
} from '@vaubaan/plugin-sdk';
import { apiKeyCredentialFixture } from '@vaubaan/plugin-sdk/testing';
import { parseSlice } from '@vaubaan/policy-engine';
import type { MissionPolicyEntry, RiskEntry } from '@vaubaan/shared';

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

const VECTOR = {
  reversibility: 'reversible',
  blast: 'single',
  data: 'data',
  cost: 'free',
  visibility: 'internal',
} as const;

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
   * Makes the classifier throw what `fault` returns for a call (a classifier is total
   * by contract; this is the bug the pipeline must survive). `null` restores it.
   */
  breakClassifier(
    fault: ((tool: string, args: Readonly<Record<string, unknown>>) => Error) | null,
  ): void;
}

/**
 * Tools: `depot__read_item {space?, item?}`, `depot__write_item {space?}`,
 * `depot__purge {space?}`, `depot__whoami {}`, `depot__create_space {space}`,
 * `depot__regions {space?}` (marked as touching no account data: the label "open").
 * A space is a resource ref; it defaults to the mission's single resource and
 * must be one of them — except for `create_space`, an account-level write that
 * creates one (declared in `resourceCreatingTools`).
 */
/** `singleResource`: the plugin declares an account of one space (`paths.singleResource`). */
/** The plugin's rate ceiling of `depot.profile`, per account, per minute. */
export const DEPOT_PROFILE_CEILING = 12;

export function depotPlugin(
  options: {
    readonly singleResource?: boolean;
    /** The plugin's rate ceilings, calls a minute per account, by risk id. */
    readonly ceilings?: Readonly<Record<string, number>>;
  } = {},
): DepotPlugin {
  // The Depot's API takes twelve profile reads a minute per account, whatever the mission.
  const ceilings: Readonly<Record<string, number>> = {
    [`${DEPOT}.profile`]: DEPOT_PROFILE_CEILING,
    ...options.ceilings,
  };
  const withCeiling = (risk: RiskEntry): RiskEntry => {
    const max = ceilings[risk.id];
    return max === undefined ? risk : { ...risk, infra_limits: { calls_per_minute_max: max } };
  };
  const calls: DepotPlugin['calls'] = [];
  let scripted: DepotExecute | null = null;
  let scriptedRefresh: (() => Promise<CredentialSecret>) | null = null;
  let scriptedDiscovery: (() => Promise<readonly Resource[]>) | null = null;
  let discoveries = 0;
  let classifierFault: Parameters<DepotPlugin['breakClassifier']>[0] = null;

  const tool = (name: string, description: string) => ({
    name: `${DEPOT}__${name}`,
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
      tool('read_item', 'Read an item of a space.'),
      tool('write_item', 'Write an item of a space.'),
      tool('purge', 'Delete every item of a space.'),
      tool('whoami', 'The account behind the account.'),
      tool('regions', 'The regions the service runs in: no data of the account.'),
      tool('create_space', 'Create a space.'),
    ],
    resourceCreatingTools: [`${DEPOT}__create_space`],
    paths: {
      root: { word: { one: 'account', other: 'accounts' } },
      levels: [{ entity: 'space', word: { one: 'space', other: 'spaces' } }],
      grant: ['space'],
      ...(options.singleResource === true ? { singleResource: true } : {}),
      // The words the qualified risk names: labels of the service, given at discovery.
      serviceLabels: ['staging', 'prod'].map((name) => ({
        name,
        level: 'space',
        readFrom: 'discovery' as const,
        effect: `The service runs the space as ${name}.`,
      })),
      userLabels: [{ level: 'space', byHand: true }],
      ruleCanName: ['space'],
      // The field a label's rule tests (`env staging`), read from that service label.
      ruleFields: [
        {
          name: 'env',
          word: 'environment',
          values: ['staging', 'prod'],
          from: { serviceLabelLevel: 'space' },
        },
      ],
    },
    dataModel: {
      service: DEPOT,
      planes: [
        {
          slug: 'space',
          entities: [
            {
              name: 'space',
              parent: null,
              cardinalities: ['one'],
              description: 'A space.',
            },
            {
              name: 'item',
              parent: 'space',
              cardinalities: ['one', 'unbounded'],
              description: 'An item.',
            },
            {
              name: 'account',
              parent: null,
              cardinalities: ['one'],
              description: 'The account behind the account: its profile, its spaces.',
            },
          ],
        },
      ],
    },
    catalog: {
      service: DEPOT,
      risks: (
        [
          {
            id: `${DEPOT}.read`,
            label: 'Read items',
            reason: 'Reads leak nothing but the item itself.',
            matches: `${DEPOT}.space[**].item[**].R`,
            vector: VECTOR,
          },
          {
            id: `${DEPOT}.write`,
            label: 'Write an item',
            reason: 'Reversible edit of one item.',
            matches: `${DEPOT}.space[**].item[**].W`,
            acceptable_in_envs: ['staging', 'prod'],
            vector: { ...VECTOR },
          },
          {
            id: `${DEPOT}.purge`,
            label: 'Purge a space',
            reason: 'No undo.',
            matches: `${DEPOT}.space[**].purge.W`,
            vector: { ...VECTOR, reversibility: 'irreversible', blast: 'bulk' },
          },
          {
            id: `${DEPOT}.profile`,
            label: 'Read the account profile',
            reason: 'Account-level read.',
            matches: `${DEPOT}.account.profile.R`,
            vector: VECTOR,
          },
          {
            id: `${DEPOT}.regions`,
            label: 'List the regions',
            reason: "The service's own list: no data of the account.",
            matches: `${DEPOT}.account.regions.R`,
            vector: VECTOR,
          },
          {
            id: `${DEPOT}.uncategorized-write`,
            label: 'Uncategorized write',
            reason: 'Catch-all for writes the catalog does not name.',
            matches: `${DEPOT}.**.W`,
            fallback: true,
            levels: ['root', 'space'],
            vector: { ...VECTOR, reversibility: 'costly', blast: 'env' },
          },
        ] satisfies RiskEntry[]
      ).map(withCeiling),
      macro_actions: [
        {
          id: 'read',
          label: 'Read',
          level: 'space',
          description: 'Read items.',
          entries: [
            { risk_id: `${DEPOT}.read`, quota: 100, rate_limit: { max: 60, window_seconds: 60 } },
          ],
        },
        {
          id: 'change',
          label: 'Change',
          level: 'space',
          description: 'Write items and purge spaces.',
          entries: [
            { risk_id: `${DEPOT}.write`, quota: 100, rate_limit: { max: 60, window_seconds: 60 } },
            { risk_id: `${DEPOT}.purge`, quota: 5, rate_limit: { max: 1, window_seconds: 60 } },
          ],
        },
        {
          id: 'look',
          label: 'Look up',
          level: 'root',
          description: 'Read the account profile; list the regions.',
          entries: [
            {
              risk_id: `${DEPOT}.profile`,
              quota: 100,
              rate_limit: { max: 60, window_seconds: 60 },
            },
            {
              risk_id: `${DEPOT}.regions`,
              quota: 100,
              rate_limit: { max: 60, window_seconds: 60 },
            },
          ],
        },
      ],
    },
    credential: apiKeyCredentialFixture([{ name: 'token', label: 'Token', secret: true }]),
    examples: { [`${DEPOT}__regions`]: [{ args: {} }] },
    classify(name, args, resources) {
      if (classifierFault) throw classifierFault(name, args);
      if (name === `${DEPOT}__whoami`)
        return { slices: [parseSlice(`${DEPOT}.account.profile.R`)] };
      // Naming no space, it reads the service's own list, at root; naming one, that space.
      if (name === `${DEPOT}__regions` && typeof args.space !== 'string')
        return { slices: [parseSlice(`${DEPOT}.account.regions.R`)] };
      // No risk of its own: the catalog's fallback write covers it (the shares
      // tests pin the catalog's explicit ids).
      if (name === `${DEPOT}__create_space`)
        return { slices: [parseSlice(`${DEPOT}.account.spaces.W`)] };
      const refs = resources.filter((r) => r.service === DEPOT).map((r) => r.ref);
      const space =
        typeof args.space === 'string' ? args.space : refs.length === 1 ? refs[0] : undefined;
      if (space === undefined) return { denied: `${name} requires 'space'.` };
      if (!/^[a-z0-9-]+$/.test(space)) return { denied: `space '${space}' is not a valid ref.` };
      if (!refs.includes(space)) return { denied: `space '${space}' is not part of this mission.` };
      switch (name) {
        case `${DEPOT}__read_item`:
        case `${DEPOT}__regions`:
          return { slices: [parseSlice(`${DEPOT}.space[${space}].item[*].R`)] };
        case `${DEPOT}__write_item`:
          return { slices: [parseSlice(`${DEPOT}.space[${space}].item[*].W`)] };
        case `${DEPOT}__purge`:
          return { slices: [parseSlice(`${DEPOT}.space[${space}].purge.W`)] };
        default:
          return { denied: `unknown tool ${name}` };
      }
    },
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
      if (name !== `${DEPOT}__create_space`) return [];
      return jsonObjectsOf(result).flatMap((answer) => {
        const created = answer.created as { ref?: unknown; name?: unknown } | undefined;
        const ref = created?.ref;
        if (typeof ref !== 'string' || !/^[a-z0-9-]+$/.test(ref)) return [];
        return [
          {
            service: DEPOT,
            ref,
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
    breakClassifier: (fault) => {
      classifierFault = fault;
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
  readonly env?: string | null;
}

/**
 * The Depot spaces of every execution test. `scratch` carries `staging`: Depot's catalog
 * has env-qualified risks, so an unlabelled space could not enter a mission (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths). A default mission
 * (`all`) is therefore two holdings: staging (`app-staging`, `scratch`) and prod.
 */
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

/** The owner's label every space of the Depot carries (`wholeAccount`). */
export const WHOLE_ACCOUNT_LABEL = 'everything';

export interface ExecutionInstance {
  readonly root: GatewayRoot;
  readonly depot: DepotPlugin;
  readonly ada: UserRecord;
  readonly account: AccountRecord;
  readonly resources: readonly AccountResourceRecord[];
  /** Issues a mission on the Depot account for Ada. */
  issue(input: {
    readonly policy: readonly MissionPolicyEntry[];
    /** Resource refs; default: every seeded space. */
    readonly spaces?: readonly string[];
    /**
     * Hold the label `everything` (a pattern `*` of the owner's): every space, found now or
     * later; `spaces` is then ignored.
     */
    readonly wholeAccount?: boolean;
    /** Hold this label now and later (a service label, or one of the owner's); `spaces` is then ignored. */
    readonly holds?: string;
    /** Also pick the built-in "account" with the same rights: the calls naming no space. */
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
  /** The Depot plugin declares an account of one space (`paths.singleResource`). */
  readonly singleResource?: boolean;
  /** The Depot plugin's rate ceilings, calls a minute per account, by risk id. */
  readonly ceilings?: Readonly<Record<string, number>>;
}

export async function executionInstance(
  options: ExecutionInstanceOptions = {},
): Promise<ExecutionInstance> {
  const depot = depotPlugin({
    ...(options.singleResource === true ? { singleResource: true } : {}),
    ...(options.ceilings ? { ceilings: options.ceilings } : {}),
  });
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
  await root.store.labels.ensureServiceLabels(account.id, [
    { name: 'staging', level: 'space', word: null, readFrom: 'discovery' },
    { name: 'prod', level: 'space', word: null, readFrom: 'discovery' },
  ]);
  // "The whole account": a label of the owner's every space carries, now and later.
  await root.store.labels.createUserLabel({
    accountId: account.id,
    level: 'space',
    name: WHOLE_ACCOUNT_LABEL,
    pattern: { glob: '*', on: 'identifier' },
    itemIds: [],
  });
  const resources = await root.store.accounts.syncDiscoveredResources(
    account.id,
    (options.spaces ?? DEFAULT_SPACES).map((s) => ({
      ref: s.ref,
      displayName: s.ref,
      serviceLabel: s.env ?? null,
    })),
  );

  let nextId = 1;
  let nextLabel = 1;
  /** The labels the issues wrote on the Depot account, in order (first match wins). */
  const labels: Record<string, LabelSpec> = {};
  /** The rights the built-in "account" carries, as the first issue gave them. */
  let accountRights: string | undefined;
  const instance: ExecutionInstance = {
    root,
    depot,
    ada,
    account,
    resources,
    async issue(input) {
      // A mission picks labels (ADR each-label-carries-its-rights-a-mission-picks-labels):
      // each issue writes the account a label catching the spaces asked for, with the policy
      // as its rights, then picks it. Two issues asking the same spaces with the same rights
      // share one label; spaces another label already holds are a test error.
      const seconds =
        input.period?.kind === 'one-off'
          ? ONE_OFF_SECONDS
          : (input.period?.length_seconds ?? 86_400);
      const when = input.wholeAccount
        ? ['name *']
        : input.holds !== undefined
          ? [`env ${input.holds}`]
          : (input.spaces ?? resources.map((r) => r.ref)).map((ref) => `identifier ${ref}`);
      const rights = Object.fromEntries(
        input.policy.map((line) => [
          line.risk_id,
          {
            gate: line.gate,
            quota: line.quota,
            periodSeconds: seconds,
          },
        ]),
      );
      const spec: LabelSpec = { when, rights };
      const same = Object.entries(labels).find(
        ([, other]) => JSON.stringify(other) === JSON.stringify(spec),
      );
      const name =
        same?.[0] ??
        (input.wholeAccount ? WHOLE_ACCOUNT_LABEL : (input.holds ?? `mission-${nextLabel++}`));
      if (!same) {
        const caught = (label: LabelSpec, r: AccountResourceRecord) =>
          (label.when ?? []).some((c) =>
            conditionHolds(
              conditionOf(c),
              fieldsOfResource(root.registry.get(account.service)?.plugin.paths ?? null, r),
            ),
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
      // `accountWide`: the calls naming no space go to the built-in "account", with the same
      // rights; other rights there would widen an earlier mission, a test error.
      if (input.accountWide) {
        const key = JSON.stringify(rights);
        if (accountRights !== undefined && accountRights !== key) {
          throw new Error('issue: "account" already carries other rights');
        }
        accountRights = key;
      }
      sortAccount(root.store, account.id, {
        ...levelOfService(root.registry, account.service),
        labels,
        ...(accountRights !== undefined
          ? { account: JSON.parse(accountRights) as typeof rights }
          : {}),
      });
      const result = await root.missions.service.issue(ada, {
        name: input.name ?? 'Test mission',
        accounts: [
          { account_id: account.id, labels: input.accountWide ? [name, '*root'] : [name] },
        ],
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
