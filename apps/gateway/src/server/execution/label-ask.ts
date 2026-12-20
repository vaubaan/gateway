/**
 * The resource of a call outside the mission (risk model §8, spec §3.3 bis, §3.4): the resource
 * stage answers `label-not-in-mission` for a resource of an account of the mission the mission
 * does not reach; this reads where the cited resource is now and raises the request of the
 * condition that failed.
 *
 *   in Unsorted          no rule of its account sorts it: `resource-unsorted`, raising "sort
 *                        this resource"; a yes writes a rule putting it in a label the
 *                        answering user picks;
 *   in another label     a label of the account the mission does not hold:
 *                        `label-not-in-mission`, raising "add this label"; a yes adds the
 *                        label to the mission.
 *
 * A stale resource (the last discovery no longer returned it) keeps its placement and is judged
 * on its label like any other: the service says it no longer exists. One the account does not
 * list yet (a branch made since the last discovery) is placed by the account's rules as
 * discovery would list it (its name, its level): in a label the mission does not hold, "add
 * this label" is raised; in Unsorted, an SDK 6 plugin's part gives its type and fields, so the
 * resource is written to the account's resources at that call and "sort this resource" is
 * raised for it like any other (spec §3.1); an SDK 5.x slice gives no such reading, so it is
 * `resource-unsorted` with no request until discovery records it. One of the instance's own resources is `call-declined`, nothing asked
 * (spec §3.3 bis). A resource placed in no label at all, or in a label the mission holds that
 * the stage still refused, is an incoherence of the reads: the stage throws, and the pipeline
 * refuses the call fail closed (risk model §8), naming the stage and the error class.
 *
 * A resource of an account the mission does not hold is asked for the same way, by calling on
 * it (`outsideAsk`): when the mission's accounts know nothing the call names and the call would
 * be refused anyway, the accounts of the tool's own service outside the mission are read; when
 * exactly one of them holds the cited resource, in one of its users' labels, "add this label" is
 * raised for that label, whose yes brings the account with it. Otherwise nothing is raised and
 * the answer is the one the call got before, word for word: the agent learns nothing of an
 * account it does not reach.
 *
 * Either goes to the users of that account, and the refusal carries its URL. An open one for
 * the same resource (sort) or label (add) is reused; past the daily cap none is raised and the
 * refusal says so.
 *
 * Wraps the resource stage (inside the plugin's ceiling, `ceiling.ts`: a call over it raises
 * nothing): the stage decides, this raises the request. The place is the server's reading of
 * the cited resource now (`resourcesByLabel`), never the agent's word.
 */
import {
  REACHER_MAY_ADD,
  fingerprintArguments,
  refuse,
  refusalDocUrl,
  requestCappedSentence,
  requestRaisedSentence,
  splitCall,
  splitsIntoParts,
  unsortedSentence,
  type CallRequest,
  type LabelNotInMissionRefusal,
  type MissionContext,
  type Refusal,
  type ResourceResolution,
  type ResourceStage,
} from '@vaubaan/gateway-core';

import {
  NAME_FIELD,
  qualifiedItemsOnSlice,
  type PluginRegistry,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';

import { placementUndecided } from '../../lib/labels/sorting';
import {
  partFieldReader,
  resourcesByLabel,
  rulesOf,
  undecidedRuleOf,
} from '../accounts/label-placement';
import { labelledRootTypeOf } from '../accounts/level-scope';
import { accountPublicFields } from '../accounts/mapping';
import { isSelfResource, type InstanceConfig, type SelfResource } from '../config';
import { NO_NOTIFICATIONS, type NotificationEvents } from '../notifications/events';
import { requestUrl } from '../requests/url';
import type { Store } from '../store';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { Clock } from '../store/clock';
import { DAILY_CAP, type RaisedRequest } from '../store/repositories/request-raise';
import type { CreateRequestInput } from '../store/repositories/requests';
import type { AccountRecord, AccountResourceRecord, RequestSort } from '../store/types';
import { missionResourceOf } from './mission-context';
import {
  citedRefs,
  classifyAccountOf,
  classifySafely,
  doorMismatch,
  partsAccountOf,
  withRoot,
} from './resource-stage';

export interface LabelAskDeps {
  readonly store: Pick<Store, 'accounts' | 'accountSorting' | 'requests'>;
  readonly selfResources: readonly Pick<SelfResource, 'service' | 'ref'>[];
  /** The plugins: where a service reads its resources' rule fields, which reads a call. */
  readonly registry: Pick<PluginRegistry, 'get' | 'serviceForTool'>;
  /** Where a request's URL points, and how long a request stays open. */
  readonly config: Pick<InstanceConfig, 'publicUrl' | 'requests'>;
  readonly clock: Clock;
  /** Rings the lit bells of the account when a request is opened; default: nobody. */
  readonly notifications?: Pick<NotificationEvents, 'requestOpened'>;
  /**
   * Whether a creating call recorded the resource and the discovery that reads its facts has
   * not run yet (`DiscoveryAfterCall.awaits`); default: never.
   */
  readonly awaitingDiscovery?: (accountId: string, ref: string) => boolean;
}

/** The last sentence of a refusal on a resource just created, before discovery has read it. */
export const JUST_CREATED_SENTENCE =
  'This resource was just created and the account is reading its facts at the service (discovery in progress): it is held where they are known to put it only once that is done. Retry in a few seconds; nothing was asked.';

type Refused = ResourceResolution & { refusal: Refusal };

/**
 * Two reads of one call disagree on where a resource is: placed in no label (never after
 * migration 0078), or in a label the mission holds while the stage found it outside the mission.
 * Thrown so the pipeline refuses the call fail closed (risk model §8).
 */
export class PlacementIncoherentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlacementIncoherentError';
  }
}

export function withLabelAsk(stage: ResourceStage, deps: LabelAskDeps): ResourceStage {
  return {
    async resolve(ctx, call) {
      const resolution = await stage.resolve(ctx, call);
      if (resolution.ok || !('refusal' in resolution)) {
        return (await outsideAsk(deps, ctx, call, resolution)) ?? resolution;
      }
      const { refusal } = resolution;
      if (refusal.code !== 'label-not-in-mission') return resolution;
      if (refusal.account === undefined) return resolution;
      const account = await deps.store.accounts.getById(refusal.account.id);
      if (!account) return resolution;
      const cited = refusal.cited_ref;
      const name = refusal.account.name;
      const isSelf = (ref: string): boolean =>
        isSelfResource(deps.selfResources, account.service, ref);
      // First: the instance's own resources. No mission reaches them, nothing is asked.
      if (isSelf(cited)) {
        return {
          ok: false,
          refusal: refuse.callDeclined({
            tool: call.tool,
            account: refusal.account,
            reason: `'${cited}' is a resource of this instance: it hosts this gateway itself, so no mission reaches it and nothing can be asked for it.`,
            hint: 'Do not retry, and do not look for another way to it.',
          }),
        };
      }
      const discovered = await deps.store.accounts.listResources(account.id);
      const sources = deps.registry.get(account.service)?.plugin ?? null;
      const known =
        discovered.find((r) => r.ref === cited) ??
        notListedYet(sources, ctx, call, account, discovered, cited);
      if (!known) {
        // Not listed, and not an item of the call the rules could place: in Unsorted.
        return { ok: false, refusal: notListedRefusal(refusal, refusal.account, cited) };
      }
      const sorting = deps.store.accountSorting.sortingOf(account.id);
      const listed = known.id !== NOT_LISTED_ID;
      // Recorded by the call that created it, strictest until discovery reads its facts
      // (risk model §6): a refusal that may lift by itself, so it says so and asks nothing.
      const justCreated = listed && deps.awaitingDiscovery?.(account.id, cited) === true;
      // SDK 6: a rule reads a field the call does not give, before the rule that would catch
      // it: placed nowhere until discovery lists it; nothing to sort, nothing written (§6).
      if (
        !listed &&
        placementUndecided(
          rulesOf(sorting, sources?.paths ?? null),
          partFieldReader({ type: known.level ?? '', resource: cited, fields: known.fields }),
        )
      ) {
        return { ok: false, refusal: undecidedRefusal(refusal, refusal.account, cited) };
      }
      const placed = resourcesByLabel(
        sources?.paths ?? null,
        sorting,
        listed ? discovered : [known],
        (r) => isSelf(r.ref),
        labelledRootTypeOf(sources),
      );
      // Where the cited resource is now: the server's reading, never the agent's word.
      const holderId = [...placed].find(([, resources]) =>
        resources.some((r) => r.id === known.id),
      )?.[0];
      if (holderId === undefined) {
        throw new PlacementIncoherentError('a resource of the account is placed in no label');
      }
      let resourceId = listed ? known.id : null;
      const raise = (
        sort: RequestSort,
        input: Pick<CreateRequestInput, 'labelId' | 'arguments'>,
      ): Promise<RaisedRequest> =>
        raiseFor(deps, ctx, call, {
          sort,
          accountId: account.id,
          ...(resourceId !== null ? { resourceId } : {}),
          ...input,
        });

      if (sorting.unsorted.some((u) => u.id === holderId) && !listed) {
        if (sources === null || !splitsIntoParts(sources)) {
          return { ok: false, refusal: notListedRefusal(refusal, refusal.account, cited) };
        }
        // SDK 6: a resource first met in a call is written at that call, in Unsorted where
        // the rules leave it, so "sort this resource" has a resource to name.
        const [row] = await deps.store.accounts.upsertDiscoveredResources(account.id, [
          {
            ref: known.ref,
            displayName: known.displayName,
            level: known.level,
            ...(known.fields !== null ? { fields: known.fields } : {}),
          },
        ]);
        if (!row) throw new PlacementIncoherentError('a first-met resource was not written');
        resourceId = row.id;
      }
      if (sorting.unsorted.some((u) => u.id === holderId)) {
        // In Unsorted: "sort this resource"; a rule that cannot decide it is named (§6).
        const where = `${unsortedSentence(cited, name)}${undecidableSentence(sorting, sources, known)}`;
        if (justCreated) {
          return {
            ok: false,
            refusal: refuse.resourceUnsorted({
              cited_ref: cited,
              account: refusal.account,
              allowed_resources: refusal.allowed_resources,
              request: null,
              hint: withLastSentence(refusal, `${where} ${JUST_CREATED_SENTENCE}`).refusal.hint,
            }),
          };
        }
        const raised = await raise('sort-resource', {});
        const request =
          raised.status === 'capped'
            ? null
            : { id: raised.record.id, url: requestUrl(deps.config.publicUrl, raised.record.id) };
        const sentence =
          request === null
            ? requestCappedSentence(DAILY_CAP)
            : requestRaisedSentence({
                asked: 'A request to sort it',
                yes: 'a user of the account may put it in a label of its type, which may still not be one this mission holds (your next call then says so)',
                url: request.url,
              });
        return {
          ok: false,
          refusal: refuse.resourceUnsorted({
            cited_ref: cited,
            account: refusal.account,
            allowed_resources: refusal.allowed_resources,
            request,
            hint: withLastSentence(refusal, `${where} ${sentence}`).refusal.hint,
          }),
        };
      }
      const label = sorting.labels.find((l) => l.builtin === null && l.id === holderId);
      const picked = new Set(deps.store.accountSorting.pickedLabels(ctx.mission.id, account.id));
      if (!label || picked.has(label.id)) {
        throw new PlacementIncoherentError(
          label
            ? 'a resource in a label the mission holds was found outside the mission'
            : 'a resource of the account is placed in a built-in label',
        );
      }
      // In a label the mission does not hold: "add this label".
      const where = `Resource '${cited}' is in the label "${label.name}" of account '${name}', which this mission does not hold.`;
      if (justCreated) {
        const hint = withLastSentence(refusal, `${where} ${JUST_CREATED_SENTENCE}`).refusal.hint;
        return { ok: false, refusal: { ...refusal, label: label.name, hint } };
      }
      const raised = await raise('add-label', { labelId: label.id, arguments: call.args });
      return labelAsked(deps, refusal, where, raised, label.name, ADD_LABEL_YES);
    },
  };
}

/** The id of a resource the account does not list yet, placed as discovery would list it. */
const NOT_LISTED_ID = '(not listed yet)';

/**
 * The cited item as discovery would list it, when the account does not list it yet: an item
 * of a level its parent qualifies (a branch made since the last discovery), named on the
 * call's own parts with its name and level. `undefined` otherwise.
 */
function notListedYet(
  plugin: ServicePlugin | null,
  ctx: MissionContext,
  call: CallRequest,
  account: AccountRecord,
  discovered: readonly AccountResourceRecord[],
  cited: string,
): AccountResourceRecord | undefined {
  const mission = ctx.accounts.find((a) => a.id === account.id);
  if (plugin === null || mission === undefined) return undefined;
  if (splitsIntoParts(plugin)) {
    // SDK 6: the part naming it, read on its type and the fields the call gives (§3.1, §6).
    const split = splitCall(
      plugin,
      call.tool,
      call.args,
      withRoot(
        discovered.map((r) => missionResourceOf(account, r)),
        plugin,
        mission,
      ),
      partsAccountOf(mission),
    );
    if ('declined' in split) return undefined;
    const part = split.parts.find((p) => p.resource === cited);
    if (part === undefined) return undefined;
    return notListedRecord(account, cited, {
      level: part.type,
      displayName: part.fields?.[NAME_FIELD] ?? cited,
      fields: part.fields ?? null,
    });
  }
  const outcome = classifySafely(
    plugin,
    call,
    discovered.map((r) => missionResourceOf(account, r)),
    mission,
  );
  if (!('slices' in outcome)) return undefined;
  const item = outcome.slices
    .flatMap((slice) => qualifiedItemsOnSlice(plugin.paths, slice))
    .find((i) => i.ref === cited && i.ident !== null);
  if (item?.ident == null) return undefined;
  return notListedRecord(account, cited, {
    level: item.level,
    displayName: item.ident,
    fields: null,
  });
}

/** A resource the account does not list yet, as discovery would list it. */
function notListedRecord(
  account: AccountRecord,
  cited: string,
  read: Pick<AccountResourceRecord, 'level' | 'displayName' | 'fields'>,
): AccountResourceRecord {
  return {
    id: NOT_LISTED_ID,
    accountId: account.id,
    ref: cited,
    labels: [],
    serviceLabel: null,
    ...read,
    parentRef: null,
    discoveredAt: new Date(0).toISOString(),
    metadata: null,
    ownerMetadata: null,
    displayNameEdited: false,
    hidden: false,
    hiddenEdited: false,
    staleSince: null,
  };
}

/**
 * A resource the account does not list yet, which a rule cannot place without a field only
 * discovery reads (risk model §6): in Unsorted until the account lists it, then placed by its
 * rules with no one acting. Nothing to sort, no request.
 */
function undecidedRefusal(
  refusal: LabelNotInMissionRefusal,
  account: { readonly id: string; readonly name: string },
  cited: string,
): Refusal {
  const name = account.name;
  return refuse.resourceUnsorted({
    cited_ref: cited,
    account: { id: account.id, name },
    allowed_resources: refusal.allowed_resources,
    request: null,
    hint: `Resource '${cited}' of account '${name}' is not listed by the account yet, and its rules read a fact of it that only the account's listing gives: until then it is in Unsorted and no mission reaches it. No request was raised. Once the account lists it, its rules place it without anyone acting: retry later, or tell the human that a user of the account may refresh it.`,
  });
}

/** A resource in Unsorted the account does not list yet: nothing to sort, no request. */
function notListedRefusal(
  refusal: LabelNotInMissionRefusal,
  account: { readonly id: string; readonly name: string },
  cited: string,
): Refusal {
  const name = account.name;
  return refuse.resourceUnsorted({
    cited_ref: cited,
    account: { id: account.id, name },
    allowed_resources: refusal.allowed_resources,
    request: null,
    hint: `Resource '${cited}' of account '${name}' is not listed by the account yet, and no rule of the account sorts it: it is in Unsorted and no mission reaches it. No request was raised: there is nothing to sort until the account lists it. If your task needs it, tell the human: a user of the account refreshes it, then your next call asks for it.`,
  });
}

/** Who may say yes to "add this label" (spec §3.4), as the refusal tells the agent. */
const ADD_LABEL_YES =
  'a user of the account who reaches the mission may add the label to the mission';
const ADD_ACCOUNT_LABEL_YES =
  'a user of the account holding it who reaches the mission may add that label to the mission, and the account with it';

/** One request of the refused call, through the one raise path; rings when it was opened. */
async function raiseFor(
  deps: LabelAskDeps,
  ctx: MissionContext,
  call: CallRequest,
  input: Pick<CreateRequestInput, 'sort' | 'accountId' | 'resourceId' | 'labelId' | 'arguments'>,
): Promise<RaisedRequest> {
  const now = deps.clock.now();
  const raised = await deps.store.requests.raise({
    missionId: ctx.mission.id,
    tool: call.tool,
    fingerprint: fingerprintArguments(call.args),
    ...input,
    expiresAt: new Date(now.getTime() + deps.config.requests.expirySeconds * 1000).toISOString(),
  });
  // After the request is written; the users its bells ring hear of a new one only.
  if (raised.status === 'raised' && raised.opened) {
    (deps.notifications ?? NO_NOTIFICATIONS).requestOpened({
      requestId: raised.record.id,
      missionId: ctx.mission.id,
      request: input.sort,
      tool: call.tool,
    });
  }
  return raised;
}

/** The refusal of a call that raised "add this label" (or that the cap kept from it). */
function labelAsked(
  deps: Pick<LabelAskDeps, 'config'>,
  refusal: LabelNotInMissionRefusal,
  where: string,
  raised: RaisedRequest,
  /** The label's name, for a label of an account of the mission; never for one outside it. */
  label: string | undefined,
  yes: string,
): Refused {
  if (raised.status === 'capped') return asked(refusal, where, null, label);
  const url = requestUrl(deps.config.publicUrl, raised.record.id);
  return asked(
    refusal,
    where,
    {
      id: raised.record.id,
      url,
      sentence: requestRaisedSentence({
        asked:
          label === undefined
            ? 'A request to add the label it is in'
            : 'A request to add that label',
        yes,
        url,
      }),
    },
    label,
  );
}

/**
 * "Add this label" for a label of an account the mission does not hold (spec §3.3 bis: asked
 * for by calling on its resource), or `null` when nothing is raised and the answer stays the
 * one the stages gave. Only when the call would be refused anyway: the mission holds no account
 * of the tool's service, or the stage found none of its resources and the classifier refuses
 * the call on the target account as the risk stage will. Only the accounts of that service
 * outside the mission, never the instance's own resources; exactly one of them must hold the
 * cited resource, in a label of its users (never Unsorted nor root).
 */
async function outsideAsk(
  deps: LabelAskDeps,
  ctx: MissionContext,
  call: CallRequest,
  resolution: ResourceResolution,
): Promise<Refused | null> {
  const plugin = deps.registry.serviceForTool(call.tool)?.plugin;
  if (plugin === undefined || doorMismatch(plugin, call) !== null) return null;
  const held = ctx.accounts.filter((a) => a.service === plugin.id);
  if (resolution.ok) {
    const target = resolution.target;
    if (target.resource !== null) return null;
    const mine = ctx.resources.filter((r) => r.account_id === target.account.id);
    if ('slices' in classifySafely(plugin, call, mine, target.account)) return null;
  } else if ('refusal' in resolution || held.length > 0) {
    return null;
  }
  const inMission = new Set(ctx.accounts.map((a) => a.id));
  const reached = ctx.resources.filter((r) => r.service === plugin.id);
  const outside = (await deps.store.accounts.list({ service: plugin.id }))
    .filter((a) => a.status !== 'revoked' && !inMission.has(a.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  const holders: {
    account: AccountRecord;
    discovered: AccountResourceRecord[];
    known: AccountResourceRecord;
  }[] = [];
  for (const account of outside) {
    const isSelf = (ref: string) => isSelfResource(deps.selfResources, account.service, ref);
    const discovered = await deps.store.accounts.listResources(account.id);
    const live = discovered.filter((r) => r.staleSince === null && !isSelf(r.ref));
    if (live.length === 0) continue;
    const own = live.map((r) => missionResourceOf(account, r));
    // Shown with what the mission reaches: a classifier defaulting to "the only resource" is
    // never read as naming one of this account's when the call names none.
    let outcome;
    try {
      outcome = plugin.classify(
        call.tool,
        call.args,
        [...reached, ...own],
        classifyAccountOf({
          public_fields: accountPublicFields(account),
          settings: account.settings,
        }),
      );
    } catch {
      // expected: a classifier that throws reads nothing here; the stages already answered
      continue;
    }
    if (!('slices' in outcome)) continue;
    const [ref] = citedRefs(outcome.slices, new Set(own.map((r) => r.ref)));
    const known = live.find((r) => r.ref === ref);
    if (known !== undefined) holders.push({ account, discovered, known });
  }
  const [holder] = holders;
  if (holder === undefined || holders.length > 1) return null;
  const { account, discovered, known } = holder;
  const sorting = deps.store.accountSorting.sortingOf(account.id);
  const placed = resourcesByLabel(
    deps.registry.get(account.service)?.plugin.paths ?? null,
    sorting,
    discovered,
    (r) => isSelfResource(deps.selfResources, account.service, r.ref),
    labelledRootTypeOf(deps.registry.get(account.service)?.plugin),
  );
  const holderId = [...placed].find(([, rs]) => rs.some((r) => r.id === known.id))?.[0];
  const label = sorting.labels.find((l) => l.builtin === null && l.id === holderId);
  if (!label) return null;
  const raised = await raiseFor(deps, ctx, call, {
    sort: 'add-label',
    accountId: account.id,
    resourceId: known.id,
    labelId: label.id,
    arguments: call.args,
  });
  // Nothing of the account outside the mission reaches the agent: neither its name nor its id,
  // nor the label's name — the request's page names them to the person (spec §3.3 bis: the
  // refusal carries the request's URL).
  const where = `Resource '${known.ref}' belongs to an account this mission does not hold.`;
  const refusal: LabelNotInMissionRefusal = {
    code: 'label-not-in-mission',
    cited_ref: known.ref,
    request_id: null,
    request_url: null,
    doc_url: refusalDocUrl('label-not-in-mission'),
    allowed_resources: reached.map((r) => ({
      ref: r.ref,
      labels: r.labels ?? [],
      display_name: r.displayName,
    })),
    hint: `${where} ${REACHER_MAY_ADD}`,
  };
  return labelAsked(deps, refusal, where, raised, undefined, ADD_ACCOUNT_LABEL_YES);
}

/**
 * The refusal of a call that raised a request (`raised`), or that the daily cap kept from raising
 * one (`null`): its id and URL, the label when the resource is in one, and a hint saying where
 * the resource is and what to do.
 */
function asked(
  refusal: LabelNotInMissionRefusal,
  where: string,
  raised: { readonly id: string; readonly url: string; readonly sentence: string } | null,
  label?: string,
): Refused {
  const sentence = raised?.sentence ?? requestCappedSentence(DAILY_CAP);
  return {
    ok: false,
    refusal: {
      ...refusal,
      request_id: raised?.id ?? null,
      request_url: raised?.url ?? null,
      ...(label === undefined ? {} : { label }),
      hint: withLastSentence(refusal, `${where} ${sentence}`).refusal.hint,
    },
  };
}

function withHint(refusal: Refusal, hint: string): Refused {
  return { ok: false, refusal: { ...refusal, hint } };
}

/** The stage's hint, its context kept, its last sentence (`REACHER_MAY_ADD`) replaced. */
function withLastSentence(refusal: Refusal, sentence: string): Refused {
  const kept = refusal.hint.includes(REACHER_MAY_ADD)
    ? refusal.hint.replace(REACHER_MAY_ADD, sentence)
    : `${refusal.hint} ${sentence}`;
  return withHint(refusal, kept);
}

/**
 * ` Rule 2, into "protected", tests "repository", which …`: the listed resource is in
 * Unsorted because a rule before the one that would catch it cannot decide (risk model §6:
 * a field neither its row nor its plugin gives, a parent's name the placement does not read
 * yet, §16). Empty when no rule stops it.
 */
function undecidableSentence(
  sorting: Pick<AccountSorting, 'labels' | 'rules'>,
  plugin: ServicePlugin | null,
  resource: AccountResourceRecord,
): string {
  if (resource.id === NOT_LISTED_ID) return '';
  const stop = undecidedRuleOf(sorting, plugin?.paths ?? null, resource);
  if (stop === null) return '';
  const into = stop.label === null ? '' : `, into "${stop.label}",`;
  return ` Rule ${stop.position}${into} tests "${stop.field}", which the gateway cannot read on it, so that rule cannot decide and every later rule waits: a user of the account may change that rule.`;
}
