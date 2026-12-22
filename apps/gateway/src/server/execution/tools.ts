/**
 * Tool discovery and the catalog document (spec §4.1 "Discovery", "Catalog").
 *
 * `tools/list` shows the tools a mission can potentially call: every tool of
 * a plugin for which the mission holds an account AND accepts at
 * least one risk. The filter is per service, not per tool: a plugin does not
 * declare which risks a tool can touch (that depends on the arguments —
 * the branch, the path, the environment), so a finer static filter would
 * either hide callable tools or need a contract the plugins do not have. A
 * listed tool can therefore still be refused `action-not-granted` at call time.
 * Every registered plugin lists its tools (docs/handbook/plugin-sdk.md). An
 * account whose part of the mission is lost (`MissionAccount.lost`) lists
 * nothing either: every call through it is refused `label-not-in-mission`.
 *
 * `GET /mcp/catalog` is the agent's source of discovery for upstream refs: the
 * whole tool surface of the instance with a `callable` flag (false also for an SDK 6 tool
 * none of whose actions a picked label grants: listed, never passing), the accounts
 * and resources the mission may touch with their labels, what
 * is left of the budget per accepted risk in the current period, and which
 * token the caller is using (`token`): an agent can then say "I am using the
 * key CI runner on mission X" (spec §0 "Mission token": the name is
 * authenticated).
 */
import {
  ACCOUNT_ARGUMENT,
  CONFIRM_CREATE_ARGUMENT,
  type AccountLoss,
  type CatalogLabelsOfType,
  type MissionAccount,
  type MissionContext,
} from '@vaubaan/gateway-core';
import { topRefOf, type PluginRegistry } from '@vaubaan/plugin-sdk';

import { unavailableReason } from './resource-stage';
import type { AccountStatus, Gate, McpToolDeclaration, RiskId } from '@vaubaan/shared';
import { lineKeyOf } from '@vaubaan/shared/domain';
import { parseRiskId } from '@vaubaan/shared/risk-id';

import type { CurrentPeriod, MissionState } from '../budget';

/**
 * Services for which the mission holds an account that still serves it (not lost: revoked)
 * and accepts at least one risk.
 */
export function callableServices(ctx: MissionContext): Set<string> {
  const accepted = new Set<string>();
  for (const entry of ctx.policy) {
    const parsed = parseRiskId(entry.risk_id);
    if (parsed) accepted.add(parsed.service);
  }
  return new Set(
    ctx.accounts
      .filter((c) => !c.lost)
      .map((c) => c.service)
      .filter((p) => accepted.has(p)),
  );
}

/** What `tools/list` returns for the mission. */
export function callableTools(ctx: MissionContext, registry: PluginRegistry): McpToolDeclaration[] {
  const services = callableServices(ctx);
  const tools: McpToolDeclaration[] = [];
  for (const { plugin } of registry.all()) {
    if (!services.has(plugin.id)) continue;
    // Listed once per service, whatever the number of its accounts (spec §4.1):
    // a tool is listed when one account of the service that still serves the
    // mission can run it (the resource stage refuses it on the others).
    const accounts = ctx.accounts.filter((c) => c.service === plugin.id && !c.lost);
    const listed = plugin.tools.filter((t) =>
      accounts.some((account) => unavailableReason(plugin, account, t.name) === null),
    );
    // SDK 6: a creating tool takes the confirmation of a creation outside the mission.
    const creating = new Set(plugin.creatingTools ?? []);
    const offered = listed.map((t) => (creating.has(t.name) ? withConfirmCreate(t) : t));
    tools.push(...(accounts.length > 1 ? offered.map(withAccountArgument(accounts)) : offered));
  }
  return tools;
}

/**
 * With several accounts of the service, each tool takes `ACCOUNT_ARGUMENT`: the
 * way to name the account of a call that names no resource of one of them (a
 * list, a search, a creation). Optional: a call naming a resource needs none.
 */
function withAccountArgument(
  accounts: readonly Pick<MissionAccount, 'id' | 'display_name'>[],
): (tool: McpToolDeclaration) => McpToolDeclaration {
  const names = accounts.map((a) => `'${a.display_name}' (${a.id})`).join(', ');
  const property = {
    type: 'string',
    description: `The account of this call, by name or id: ${names}. Needed only when the call names no resource of one of them; otherwise the resource it names says the account.`,
  };
  return (tool) => ({
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties: { ...tool.inputSchema.properties, [ACCOUNT_ARGUMENT]: property },
    },
  });
}

/**
 * A creating tool takes `CONFIRM_CREATE_ARGUMENT` (risk model §4.7): sent again with it after
 * a `creation-outside-mission` answer, the call creates where the rules place it.
 */
function withConfirmCreate(tool: McpToolDeclaration): McpToolDeclaration {
  const property = {
    type: 'boolean',
    description:
      "Only after a refusal 'creation-outside-mission': true creates the resource anyway, though this mission will not reach it. It grants nothing: the call's rights, limit and approval apply as without it.",
  };
  return {
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties: { ...tool.inputSchema.properties, [CONFIRM_CREATE_ARGUMENT]: property },
    },
  };
}

export interface CatalogTool {
  readonly name: string;
  readonly service: string;
  readonly description: string;
  /**
   * True when `tools/list` shows it to this mission and, on an SDK 6 plugin, a label the
   * mission picks (root included) grants one of its tool's actions: false, a call of it can
   * never succeed, every part carrying one of those actions (risk model §16 keeps the finer
   * filter open). `tools/list` still lists it, so a refused call can ask for the right.
   */
  readonly callable: boolean;
}

export interface CatalogResource {
  readonly ref: string;
  readonly env: string | null;
  readonly display_name: string;
  /**
   * The repository's remote on this instance (spec §4.1 ter), for a resource
   * of the service whose git remote the instance is: `git clone` it with the
   * mission key as the password. Absent otherwise.
   */
  readonly git_remote?: string;
  /**
   * "holding 2": the holding of the account the resource is in, when the mission
   * gives the account several (risk model §4.7). Absent with one set.
   */
  readonly holding?: string;
}

/**
 * Where the instance's git remotes live: the remote URL of one repository of a
 * service whose plugin declares one (`<public_url>/git/<service>/<ref>.git`).
 * The git module owns that grammar; the composition root passes it in.
 */
export interface GitRemoteView {
  readonly remoteUrl: (serviceId: string, ref: string) => string;
}

export interface CatalogAccount {
  readonly id: string;
  readonly service: string;
  readonly name: string;
  readonly status: AccountStatus;
  /**
   * Set when the account no longer serves this mission: `account-revoked` (for good). Its
   * tools are not callable. Absent: it serves.
   */
  readonly lost?: AccountLoss;
  readonly resources: readonly CatalogResource[];
  /**
   * The labels the mission holds on the account, by type, with the rules that place a resource
   * not listed yet (spec §4.1 "Catalog", P893): a rule outside the mission is its rank alone.
   */
  readonly labels?: readonly CatalogLabelsOfType[];
}

export interface CatalogBudgetLine {
  readonly risk_id: RiskId;
  /** The set of the line, when its account has several (as `CatalogResource`). */
  readonly holding?: string;
  readonly quota: number;
  readonly consumed: number;
  readonly remaining: number;
  readonly gate: Gate;
  /** When this right's quota reloads: the end of its own current period; `null` when inactive. */
  readonly resets_at: string | null;
}

/** Which token authenticated the request. */
export interface CatalogToken {
  /** The token's name. */
  readonly holder: string;
  /** Public prefix of the token, as the mission log and the audit show it. */
  readonly prefix: string;
}

export interface MissionCatalog {
  readonly mission: {
    readonly id: string;
    readonly name: string;
    /** Email of the mission's creator: the one who answers its requests. `null` if unknown. */
    readonly creator: string | null;
    /** `active`, or why calls are refused. */
    readonly state: MissionState['kind'];
    /**
     * The mission's anchor: where every right's periods start counting; it never ends
     * (`end: null`). Each right reloads on its own period: `budget[].resets_at`.
     */
    readonly period: { readonly start: string; readonly end: string | null } | null;
  };
  /** The token this request presented, and who it belongs to. */
  readonly token: CatalogToken;
  readonly tools: readonly CatalogTool[];
  readonly callable_tools: readonly string[];
  readonly accounts: readonly CatalogAccount[];
  readonly budget: readonly CatalogBudgetLine[];
}

export function buildCatalog(
  ctx: MissionContext,
  registry: PluginRegistry,
  state: MissionState,
  people: { readonly creator: string | null } = { creator: null },
  gitRemote: GitRemoteView | null = null,
): MissionCatalog {
  const listed = new Set(callableTools(ctx, registry).map((t) => t.name));
  const callable = new Set<string>();
  const tools: CatalogTool[] = [];
  for (const { plugin } of registry.all()) {
    const granted = grantedActionsOf(ctx, plugin.id);
    for (const tool of plugin.tools) {
      const actions = plugin.toolActions?.[tool.name];
      if (listed.has(tool.name) && (actions === undefined || actions.some((a) => granted.has(a)))) {
        callable.add(tool.name);
      }
      tools.push({
        name: tool.name,
        service: plugin.id,
        description: tool.description,
        callable: callable.has(tool.name),
      });
    }
  }

  const period: CurrentPeriod | null = state.kind === 'active' ? state.period : null;
  const remaining = state.kind === 'active' ? state.remaining : null;
  const periods = state.kind === 'active' ? state.periods : null;
  return {
    mission: {
      id: ctx.mission.id,
      name: ctx.mission.name,
      creator: people.creator,
      state: state.kind,
      period: period ? { start: period.start, end: period.end } : null,
    },
    token: {
      holder: ctx.token.name,
      prefix: ctx.token.prefix,
    },
    tools,
    callable_tools: [...callable],
    accounts: ctx.accounts.map((account) => ({
      id: account.id,
      service: account.service,
      name: account.display_name,
      status: account.status,
      ...(account.lost ? { lost: account.lost } : {}),
      resources: ctx.resources
        .filter((r) => r.account_id === account.id)
        .map((r) => ({
          ref: r.ref,
          env: r.env ?? null,
          display_name: r.displayName,
          ...(gitRemote && registry.gitRemoteOf(account.service)
            ? { git_remote: gitRemote.remoteUrl(account.service, topRefOf(r.ref)) }
            : {}),
          ...setLabelOfResource(ctx, r.id),
        })),
      ...(account.catalog_labels ? { labels: account.catalog_labels } : {}),
    })),
    budget: ctx.policy.map((entry) => {
      // An inactive mission has nothing left to spend.
      const left = remaining ? (remaining[lineKeyOf(entry)] ?? entry.quota) : 0;
      return {
        risk_id: entry.risk_id,
        ...setLabelOf(ctx, entry.holding_id),
        quota: entry.quota,
        consumed: Math.max(0, entry.quota - left),
        remaining: left,
        gate: entry.gate,
        resets_at: periods?.get(lineKeyOf(entry))?.end ?? null,
      };
    }),
  };
}

/** `{ holding: "holding 2" }` when the holding's account has several. */
export function setLabelOf(
  ctx: Pick<MissionContext, 'holdings'>,
  holdingId: string | undefined,
): { readonly holding?: string } {
  const set = ctx.holdings.find((s) => s.id === holdingId);
  if (!set) return {};
  const several = ctx.holdings.filter((s) => s.account_id === set.account_id).length > 1;
  return several ? { holding: `holding ${set.position}` } : {};
}

function setLabelOfResource(
  ctx: Pick<MissionContext, 'holdings'>,
  resourceId: string,
): { readonly holding?: string } {
  const set = ctx.holdings.find((s) => s.resource_ids.includes(resourceId));
  return setLabelOf(ctx, set?.id);
}

/**
 * The action ids the mission's lines grant on the service's accounts that still serve it: one
 * line per right of a picked label, root included (a right set to off is no line).
 */
function grantedActionsOf(ctx: MissionContext, service: string): ReadonlySet<string> {
  const accounts = new Set(
    ctx.accounts.filter((a) => a.service === service && !a.lost).map((a) => a.id),
  );
  const holdings = new Set(ctx.holdings.filter((h) => accounts.has(h.account_id)).map((h) => h.id));
  return new Set(
    ctx.policy
      .filter((line) => line.holding_id !== undefined && holdings.has(line.holding_id))
      .map((line) => line.risk_id),
  );
}
