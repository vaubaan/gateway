/**
 * Resource stage — which account and which resource a call targets, and the
 * refusal of a resource the mission does not reach, before any risk is evaluated:
 * `label-not-in-mission` here, the same wherever the resource is and whether it exists, for
 * which `reach-ask.ts` raises "reach this resource" (risk model §8; P852, option B).
 *
 * The account: a tool belongs to one plugin (`registry.serviceForTool`). With
 * one account of that service in the mission, `(mission, service)` names it.
 * With several (spec §3.1, risk model §4.7 "The account of a call"), each is
 * tried as below, and the call runs with the one whose resources it names; a
 * call naming none, or resources of two accounts, is `account-ambiguous`: the
 * gateway never picks an account for the agent. The agent may name it
 * (`ACCOUNT_ARGUMENT`, taken out of the arguments by the door): a list, a
 * search or a creation names no resource and needs it; a call that names a
 * resource of another account than the one named is refused.
 *
 * The resource: the host does not know which argument of which tool carries a
 * ref; the plugin's split does (`parts`, SDK 6, risk model §8). The stage splits the call on
 * every resource the account lists, the root among them, and reads each part's resource
 * (`readParts`), never guessing from argument names:
 *
 *   1. a part on a resource the mission reaches: the first is the target resource;
 *   2. a part on a resource the account lists but the mission does not reach, or one not listed
 *      yet that the account's rules place in no label the mission picks: `label-not-in-mission`,
 *      the same whether it exists or not (P852, option B);
 *   3. a value no resource of the account carries reads as one outside the mission too; a split
 *      that declines without naming one passes with no resource, and the risk stage refuses it
 *      with the plugin's reason. A tool the plugin does not declare is refused before the plugin
 *      reads it.
 *
 * A plugin that does not split into parts names nothing: the risk stage declines its calls.
 */
import {
  ACCOUNT_ARGUMENT,
  refuse,
  splitCall,
  splitsIntoParts,
  type PartsSplitter,
  type CallRequest,
  type CitedResource,
  type MissionAccount,
  type MissionContext,
  type MissionResource,
  type ReachedResourceView,
  type ResourceResolution,
  type ResourceStage,
  type ToolUnavailableRefusal,
} from '@vaubaan/gateway-core';
import {
  ACCOUNT_ROOT_REF,
  declaredToolNames,
  rootTypeOf,
  unavailableOnAccount,
  type PartsAccount,
  type PluginRegistry,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import { splitToolName } from '@vaubaan/shared';

import { isRetiredWay, retiredWayReason } from '../accounts/mapping';
import type { AccountsRepo } from '../store';
import { missionResourceOf } from './mission-context';
import { explainPendingItems, type ItemsPending } from './pending-items';

export interface ResourceStageDeps {
  readonly registry: PluginRegistry;
  readonly accounts: Pick<AccountsRepo, 'listResources'>;
  /**
   * Services whose plugin this start could not load, with why
   * (`compose/outgrown-plugins.ts`): a call of one is refused with that sentence.
   */
  readonly notServed?: ReadonlyMap<string, string>;
  /**
   * Why an account's items are not listed yet, while the start reads them again
   * (`accounts/items-at-start.ts`): a call they make refused says it (`pending-items.ts`).
   */
  readonly itemsPending?: ItemsPending;
}

/**
 * The answer to a call on a service the mission holds no account of: it depends on the mission
 * alone, never on what the call names, and asks nothing (no account outside the mission is read;
 * spec §3.3 bis). The one way on is a person's edit of the mission.
 */
export function noAccountOfService(tool: string, service: string): string {
  return `tool '${tool}' belongs to ${service}, and this mission holds no ${service} account. If your task needs one, tell the human: a person who reaches the mission may add a label of a ${service} account to it (Edit mission), and your next call reaches it.`;
}

/** What an SDK 6 plugin may know of the account: its public fields and its settings. */
export function partsAccountOf(
  account: Pick<MissionAccount, 'public_fields' | 'settings'>,
): PartsAccount {
  return { fields: account.public_fields ?? {}, settings: account.settings ?? {} };
}

/**
 * The resources an SDK 6 plugin splits a call on: the account's, with its root. An account
 * that lists none of the root type (a host account, never discovered; one discovered before
 * SDK 6) is handed the constant root `ACCOUNT_ROOT_REF`, the account itself (ADR
 * a-plugin-declares-its-resource-tree-from-root; the real id from the 5.x removal on).
 */
export function withRoot<R extends { readonly type?: string }>(
  resources: readonly R[],
  plugin: PartsSplitter,
  account: Pick<MissionAccount, 'id' | 'service' | 'display_name'>,
): (R | MissionResource)[] {
  const root = rootTypeOf(plugin.resourceTypes)?.id;
  if (root === undefined || resources.some((r) => r.type === root)) return [...resources];
  return [
    ...resources,
    {
      id: `${account.id}:${ACCOUNT_ROOT_REF}`,
      account_id: account.id,
      service: account.service,
      ref: ACCOUNT_ROOT_REF,
      displayName: account.display_name,
      type: root,
    } as MissionResource,
  ];
}

/**
 * How an SDK 6 call reads against one account (risk model §3.1): the resources its parts
 * name, the root aside. A ref the mission reaches names it; one the account lists outside
 * the mission is `foreign`, as is one it does not list yet whose rules place it in no label
 * the mission holds (the label stage then says where it is). A split the plugin declines
 * names nothing here: the risk stage answers it `call-declined`.
 */
function readParts(
  plugin: PartsSplitter,
  call: CallRequest,
  account: MissionAccount,
  own: { readonly allowed: readonly MissionResource[]; readonly known: readonly MissionResource[] },
  ctx: MissionContext,
): AccountReading {
  const outcome = splitCall(
    plugin,
    call.tool,
    call.args,
    withRoot(own.known, plugin, account),
    partsAccountOf(account),
  );
  // The parts say what the call touches: no "only resource" stands in for a call on the root.
  // A value no resource of the account carries is answered as one outside the mission (P852).
  if ('declined' in outcome) {
    return outcome.unknown === undefined
      ? { kind: 'none', resource: null }
      : { kind: 'unknown', type: outcome.unknown.type, ref: outcome.unknown.ref };
  }
  const rootType = rootTypeOf(plugin.resourceTypes)?.id;
  const knownRefs = new Set(own.known.map((r) => r.ref));
  const onResources = outcome.parts.filter((part) => part.type !== rootType);
  let named: MissionResource | undefined;
  for (const part of onResources) {
    const reached = own.allowed.find((r) => r.ref === part.resource);
    if (reached) {
      named ??= reached;
      continue;
    }
    if (knownRefs.has(part.resource)) {
      return { kind: 'foreign', type: part.type, ref: part.resource };
    }
    // Not listed yet: where the account's rules put it now, on the call's fields. Placed in no
    // label the mission holds, it reads as a value no resource bears, one account or several:
    // with several, `none` would end in account-ambiguous and tell it apart (P852, option B).
    const placed = ctx.holdings.some(
      (h) => h.account_id === account.id && h.places_part?.(part) === true,
    );
    if (!placed) {
      // A git push names a ref the service advertises (P934): one its rules cannot place yet is
      // a resource discovery has not read, not a value no resource bears; refused all the same.
      const undiscovered =
        call.channel === 'git' &&
        account.place_part !== undefined &&
        account.place_part(part) === undefined;
      return {
        kind: 'foreign',
        type: part.type,
        ref: part.resource,
        ...(undiscovered ? { undiscovered: true as const } : {}),
      };
    }
  }
  return named === undefined
    ? { kind: 'none', resource: null }
    : { kind: 'named', resource: named };
}

/**
 * The refusal `tool-unavailable` when this account cannot run the tool, or
 * `null` (spec §4.1): the reason, then what runs the tool, in the plugin's
 * words when it declared them (`unavailableTools` of the key's alternative).
 */
export function toolUnavailableOn(
  plugin: ServicePlugin,
  account: Pick<
    MissionAccount,
    'id' | 'display_name' | 'credential_kind' | 'hosts_instance' | 'public_fields'
  >,
  tool: string,
): ToolUnavailableRefusal | null {
  const found = unavailability(plugin, account, tool);
  if (found === null) return null;
  return refuse.toolUnavailable({
    tool,
    account: { id: account.id, name: account.display_name },
    reason: found.reason,
    ...(found.next !== undefined ? { next: found.next } : {}),
  });
}

/**
 * Why the tool cannot run on this account, or `null`. One rule for the
 * resource stage and `tools/list`.
 */
export function unavailableReason(
  plugin: ServicePlugin,
  account: Pick<MissionAccount, 'credential_kind' | 'hosts_instance' | 'public_fields'> | undefined,
  tool: string,
): string | null {
  return unavailability(plugin, account, tool)?.reason ?? null;
}

/**
 * Why, and what runs the tool instead when known: the way the account was
 * made, a way the plugin no longer declares or one of its key's shapes that
 * cannot run the tool (`unavailableTools`, read from the fields kept in
 * clear), or an account that reaches a resource hosting this gateway and a
 * tool that cannot be bound to one resource (`unboundTools`, SEC 2026-10-15
 * re-check M-1).
 */
function unavailability(
  plugin: ServicePlugin,
  account: Pick<MissionAccount, 'credential_kind' | 'hosts_instance' | 'public_fields'> | undefined,
  tool: string,
): { readonly reason: string; readonly next?: string } | null {
  const kind = account?.credential_kind ?? plugin.credential.kind;
  // An account connected a way the plugin no longer declares (the GitHub App
  // of catalog v8, an OAuth app of Supabase or Railway) runs nothing until it
  // is reconnected the way the service now offers.
  if (isRetiredWay(kind, plugin.credential.kind)) {
    return { reason: retiredWayReason(plugin.displayName, kind) };
  }
  const shape = unavailableOnAccount(plugin.credential, account?.public_fields ?? {}, tool);
  if (shape !== null) return shape;
  const unbound = plugin.unboundTools?.[tool];
  if (account?.hosts_instance === true && unbound !== undefined) {
    return { reason: `this account can reach the resource that hosts this gateway. ${unbound}` };
  }
  return null;
}

/**
 * A tool belongs to one door (spec §4.1 ter): the two tools of a plugin's git
 * remote are decided only for calls that came through `/git/`, whose
 * arguments the host built from the push itself; every other tool only for
 * calls that came over MCP. The reason of the mismatch, or `null`.
 */
export function doorMismatch(plugin: ServicePlugin, call: CallRequest): string | null {
  const remote = plugin.gitRemote;
  const isGitTool =
    remote !== undefined && (call.tool === remote.fetchTool || call.tool === remote.pushTool);
  const channel = call.channel ?? 'mcp';
  if (isGitTool && channel !== 'git') {
    return `tool '${call.tool}' is how the gateway records git itself; it cannot be called over MCP. Use git with the mission's remote (the catalog gives its URL).`;
  }
  if (!isGitTool && channel === 'git') {
    return `tool '${call.tool}' cannot be reached through the git remote.`;
  }
  return null;
}

/** The refusal of a tool no loaded plugin declares, whatever its prefix names. */
function unknownToolReason(tool: string): string {
  return `unknown tool '${tool}': no service of this instance declares it.`;
}

/** An account's resources: those the mission reaches, and every one the account lists. */
interface Pool {
  readonly allowed: readonly MissionResource[];
  readonly known: readonly MissionResource[];
}

/** What one account makes of a call, before an account is chosen. */
type AccountReading =
  /** The call names resources the mission reaches on this account. */
  | { readonly kind: 'named'; readonly resource: MissionResource | null }
  /**
   * The call names a resource this account holds that the mission does not reach, or one it
   * does not list yet that its rules place in no label the mission picks. `undiscovered`: a git
   * push's ref, which the service holds, whose rules cannot place it until discovery reads it.
   */
  | ({ readonly kind: 'foreign'; readonly undiscovered?: true } & CitedResource)
  /** SDK 6: the plugin declined a value no resource of the account carries (`unknownResource`). */
  | ({ readonly kind: 'unknown' } & CitedResource)
  /** The call names nothing of this account; `resource` is its only one, if so. */
  | { readonly kind: 'none'; readonly resource: MissionResource | null };

export function createResourceStage(deps: ResourceStageDeps): ResourceStage {
  const stage = createListedResourceStage(deps);
  const pending = deps.itemsPending;
  if (pending === undefined) return stage;
  return {
    async resolve(ctx, call) {
      const resolution = await stage.resolve(ctx, call);
      return explainPendingItems({
        registry: deps.registry,
        pending,
        ctx,
        call,
        resolution,
        split: async (account) => {
          const plugin = deps.registry.serviceForTool(call.tool)?.plugin;
          if (plugin === undefined || !splitsIntoParts(plugin)) return null;
          const known = (await deps.accounts.listResources(account.id)).map((record) =>
            missionResourceOf(account, record),
          );
          return splitCall(
            plugin,
            call.tool,
            call.args,
            withRoot(known, plugin, account),
            partsAccountOf(account),
          );
        },
      });
    },
  };
}

/** The resource stage over the items the accounts list. */
function createListedResourceStage(deps: ResourceStageDeps): ResourceStage {
  /**
   * `label-not-in-mission` for a resource the account lists outside the mission (`foreign`) or
   * for a value it does not list at all (`unknown`): the same refusal, the type and the ref the
   * call gave kept off it for the request (`reach-ask.ts`) and the record (P852, option B).
   * It names the account the agent named (`vaubaan_account`), and none otherwise.
   */
  function notInMission(
    cited: CitedResource & { readonly undiscovered?: true },
    named: MissionAccount | undefined,
    allowed: readonly MissionResource[],
  ): ResourceResolution {
    return {
      ok: false,
      refusal: refuse.labelNotInMission({
        ...(named ? { account: { id: named.id, name: named.display_name } } : {}),
        ...(named?.holds_labels === true ? { holds_labels: true } : {}),
        allowed_resources: allowed.map(resourceView),
      }),
      cited: { type: cited.type, ref: cited.ref },
      ...(cited.undiscovered === true ? { undiscovered: true as const } : {}),
    };
  }

  /** The resources the mission may touch on an account, and every one the account knows. */
  async function poolOf(account: MissionAccount, ctx: MissionContext): Promise<Pool> {
    const known = (await deps.accounts.listResources(account.id)).map((record) =>
      missionResourceOf(account, record),
    );
    return { allowed: allowedOn(ctx, account), known };
  }

  /**
   * How the call reads against one account: its parts (`readParts`). A plugin that does not
   * split its calls into parts names nothing: the risk stage declines every call of it with one
   * reason (`NO_PARTS_PLUGIN_REASON`), whatever it names (P852; until step 17b of lot 7).
   */
  function read(
    plugin: ServicePlugin,
    call: CallRequest,
    account: MissionAccount,
    own: Pool,
    ctx: MissionContext,
  ): AccountReading {
    if (splitsIntoParts(plugin)) return readParts(plugin, call, account, own, ctx);
    return { kind: 'none', resource: null };
  }

  return {
    async resolve(ctx: MissionContext, call: CallRequest): Promise<ResourceResolution> {
      const registered = deps.registry.serviceForTool(call.tool);
      if (!registered) {
        const service = splitToolName(call.tool)?.serviceId;
        const notServed = service === undefined ? undefined : deps.notServed?.get(service);
        if (notServed !== undefined) return { ok: false, reason: notServed };
        return { ok: false, reason: unknownToolReason(call.tool) };
      }
      const { plugin } = registered;
      // The registry routes a name by its prefix: a tool its plugin does not declare is
      // refused here, as one no service declares, before the plugin reads it.
      if (!declaredToolNames(plugin).has(call.tool)) {
        return { ok: false, reason: unknownToolReason(call.tool) };
      }
      const wrongDoor = doorMismatch(plugin, call);
      if (wrongDoor) return { ok: false, reason: wrongDoor };
      const candidates = ctx.accounts.filter((c) => c.service === plugin.id);
      const first = candidates[0];
      if (first === undefined) {
        return { ok: false, reason: noAccountOfService(call.tool, plugin.displayName) };
      }

      // A tool the account's way of connecting cannot run (a token where the
      // tool needs the company's app) is refused here, before any budget is touched.
      const within = (
        account: MissionAccount,
        resource: MissionResource | null,
      ): ResourceResolution => {
        const unavailable = toolUnavailableOn(plugin, account, call.tool);
        if (unavailable) return { ok: false, refusal: unavailable };
        return { ok: true, target: { account, resource } };
      };

      /** The call on one account, read against that account's resources alone. */
      const on = async (account: MissionAccount): Promise<ResourceResolution> => {
        const unavailable = toolUnavailableOn(plugin, account, call.tool);
        if (unavailable) return { ok: false, refusal: unavailable };
        const pool = await poolOf(account, ctx);
        const reading = read(plugin, call, account, pool, ctx);
        if (reading.kind === 'foreign' || reading.kind === 'unknown') {
          return notInMission(reading, asked, allowedOn(ctx, account));
        }
        return { ok: true, target: { account, resource: reading.resource } };
      };

      // The account the agent named (`vaubaan_account`) is taken as named, once
      // sure that the call names no resource of another account of the service.
      const picked =
        call.account === undefined
          ? undefined
          : pickAccount(candidates, call.account, plugin.displayName);
      if (picked !== undefined && !picked.ok) return { ok: false, reason: picked.reason };
      const asked = picked?.ok === true ? picked.account : undefined;
      if (candidates.length === 1) return on(asked ?? first);

      const pools = await Promise.all(candidates.map((account) => poolOf(account, ctx)));
      const readings = candidates.map((account, index) => ({
        account,
        reading: read(plugin, call, account, pools[index] ?? { allowed: [], known: [] }, ctx),
      }));
      if (asked !== undefined) {
        // Only a resource the mission reaches is told to be another account's: one outside it
        // is answered like a value no account lists (P852, option B).
        const elsewhere = readings.find(
          ({ account, reading }) => account.id !== asked.id && reading.kind === 'named',
        );
        if (elsewhere === undefined) return on(asked);
        const ref =
          elsewhere.reading.kind === 'named' ? (elsewhere.reading.resource?.ref ?? '') : '';
        return {
          ok: false,
          reason: `the call names '${ref}', held by the ${plugin.displayName} account '${elsewhere.account.display_name}', while ${ACCOUNT_ARGUMENT} names '${asked.display_name}'. One call runs with one account: drop ${ACCOUNT_ARGUMENT}, or name the account that holds the resource.`,
        };
      }
      const naming = readings.flatMap(({ account, reading }) =>
        reading.kind === 'named' ? [{ account, resource: reading.resource }] : [],
      );
      // A lost account gives way to a serving one naming the same resource: the
      // account that replaced a disconnected one on a repository takes its calls.
      const servingNaming = naming.filter(({ account }) => account.lost === undefined);
      const named = servingNaming.length > 0 ? servingNaming : naming;
      // A resource outside the mission on one account and a value no account lists read
      // alike (P852, option B): neither names an account, neither stops another from naming.
      const cited = readings.flatMap(({ reading }) =>
        reading.kind === 'foreign' || reading.kind === 'unknown' ? [reading] : [],
      );
      const [chosen] = named;
      if (chosen !== undefined && named.length === 1) {
        return within(chosen.account, chosen.resource);
      }
      const [firstCited] = cited;
      if (firstCited !== undefined && named.length === 0) {
        // Every resource the mission reaches on the service, whichever account holds it.
        const allowed = candidates.flatMap((account) => allowedOn(ctx, account));
        return notInMission(firstCited, undefined, allowed);
      }
      // A call naming nothing goes to the only account that still serves the
      // mission, a lost one being refused by the pipeline anyway.
      const serving = readings.filter(({ account }) => account.lost === undefined);
      const [alone] = serving;
      if (alone !== undefined && named.length === 0 && serving.length === 1) {
        return within(alone.account, alone.reading.kind === 'none' ? alone.reading.resource : null);
      }
      return {
        ok: false,
        refusal: refuse.accountAmbiguous({
          service: plugin.id,
          service_label: plugin.displayName,
          names_several: named.length > 1,
          accounts: (serving.length > 0 ? serving.map((r) => r.account) : candidates).map(
            (account) => ({
              id: account.id,
              name: account.display_name,
              resources: allowedOn(ctx, account).map(resourceView),
            }),
          ),
        }),
      };
    },
  };
}

/**
 * The account `ACCOUNT_ARGUMENT` names among the service's: by id, else by name
 * (case aside). A name two accounts share names neither.
 */
function pickAccount(
  candidates: readonly MissionAccount[],
  named: string,
  serviceLabel: string,
): { ok: true; account: MissionAccount } | { ok: false; reason: string } {
  const byId = candidates.find((a) => a.id === named);
  if (byId !== undefined) return { ok: true, account: byId };
  const lower = named.toLowerCase();
  const byName = candidates.filter((a) => a.display_name.toLowerCase() === lower);
  const [one] = byName;
  if (one !== undefined && byName.length === 1) return { ok: true, account: one };
  const listed = candidates.map((a) => `'${a.display_name}' (${a.id})`).join(', ');
  return {
    ok: false,
    reason:
      byName.length > 1
        ? `${ACCOUNT_ARGUMENT} '${named}' names several ${serviceLabel} accounts of this mission; name one by its id: ${listed}.`
        : `${ACCOUNT_ARGUMENT} '${named}' names no ${serviceLabel} account of this mission; its ${serviceLabel} accounts: ${listed}.`,
  };
}

/** The resources the mission may touch on one account. */
function allowedOn(ctx: MissionContext, account: MissionAccount): MissionResource[] {
  return ctx.resources.filter((r) => r.account_id === account.id);
}

function resourceView(r: MissionResource): ReachedResourceView {
  return { ref: r.ref, labels: r.labels ?? [], display_name: r.displayName };
}
