/**
 * The resource of a call outside the mission (spec §3.3 bis, §3.4): a call refused
 * `resource-not-in-mission` raises one of two requests, by where the cited resource is now.
 *
 *   in Unsorted          no rule of its account sorts it: a "sort this resource" request; a yes
 *                        writes a rule putting it in a label the answering user picks;
 *   in another label     a label of the account the mission does not hold: an "add this label"
 *                        request; a yes adds the label to the mission.
 *
 * Either goes to the users of that account, and the refusal carries its URL. An open one for
 * the same resource (sort) or label (add) is reused; past the daily cap none is raised and the
 * refusal says so.
 *
 * Wraps the resource stage: the stage decides, this raises the request. The place is the
 * server's reading of the cited resource now (`resourcesByLabel`), never the agent's word.
 * Nothing is asked for one of the instance's own resources (in no label, its sentence first),
 * for a stale one, nor for one of a type the account has no Unsorted label of.
 */
import {
  REACHER_MAY_ADD,
  fingerprintArguments,
  requestCappedSentence,
  requestRaisedSentence,
  unsortedSentence,
  type Refusal,
  type ResourceNotInMissionRefusal,
  type ResourceResolution,
  type ResourceStage,
} from '@vaubaan/gateway-core';

import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import { resourcesByLabel } from '../accounts/label-placement';
import { isSelfResource, type InstanceConfig, type SelfResource } from '../config';
import { NO_NOTIFICATIONS, type NotificationEvents } from '../notifications/events';
import { requestUrl } from '../requests/url';
import type { Store } from '../store';
import type { Clock } from '../store/clock';
import { DAILY_CAP, type RaisedRequest } from '../store/repositories/request-raise';
import type { CreateRequestInput } from '../store/repositories/requests';
import type { RequestSort } from '../store/types';

export interface LabelAskDeps {
  readonly store: Pick<Store, 'accounts' | 'accountSorting' | 'requests'>;
  readonly selfResources: readonly Pick<SelfResource, 'service' | 'ref'>[];
  /** The plugins: where a service reads its resources' rule fields. */
  readonly registry: Pick<PluginRegistry, 'get'>;
  /** Where a request's URL points, and how long a request stays open. */
  readonly config: Pick<InstanceConfig, 'publicUrl' | 'requests'>;
  readonly clock: Clock;
  /** Rings the lit bells of the account when a request is opened; default: nobody. */
  readonly notifications?: Pick<NotificationEvents, 'requestOpened'>;
}

type Refused = ResourceResolution & { refusal: Refusal };

export function withLabelAsk(stage: ResourceStage, deps: LabelAskDeps): ResourceStage {
  return {
    async resolve(ctx, call) {
      const resolution = await stage.resolve(ctx, call);
      if (resolution.ok || !('refusal' in resolution)) return resolution;
      const { refusal } = resolution;
      if (refusal.code !== 'resource-not-in-mission') return resolution;
      const account = await deps.store.accounts.getById(refusal.account.id);
      if (!account) return resolution;
      const cited = refusal.cited_ref;
      const name = refusal.account.name;
      const isSelf = (ref: string): boolean =>
        isSelfResource(deps.selfResources, account.service, ref);
      // First: the instance's own resources. No mission reaches them, nothing is asked.
      if (isSelf(cited)) {
        return withHint(
          resolution.refusal,
          `Resource '${cited}' hosts this gateway itself: no mission reaches it, and nothing can be asked for it. Do not retry.`,
        );
      }
      const discovered = await deps.store.accounts.listResources(account.id);
      const known = discovered.find((r) => r.ref === cited && r.staleSince === null);
      if (!known) return resolution;
      const sorting = deps.store.accountSorting.sortingOf(account.id);
      const placed = resourcesByLabel(
        deps.registry.get(account.service)?.plugin.paths ?? null,
        sorting,
        discovered,
        (r) => isSelf(r.ref),
      );
      // Where the cited resource is now: the server's reading, never the agent's word.
      const holderId = [...placed].find(([, resources]) =>
        resources.some((r) => r.id === known.id),
      )?.[0];
      const raise = async (
        sort: RequestSort,
        input: Pick<CreateRequestInput, 'labelId' | 'arguments'>,
      ): Promise<RaisedRequest> => {
        const now = deps.clock.now();
        const raised = await deps.store.requests.raise({
          missionId: ctx.mission.id,
          sort,
          accountId: account.id,
          resourceId: known.id,
          tool: call.tool,
          fingerprint: fingerprintArguments(call.args),
          ...input,
          expiresAt: new Date(
            now.getTime() + deps.config.requests.expirySeconds * 1000,
          ).toISOString(),
        });
        // After the request is written; the users its bells ring hear of a new one only.
        if (raised.status === 'raised' && raised.opened) {
          (deps.notifications ?? NO_NOTIFICATIONS).requestOpened({
            requestId: raised.record.id,
            missionId: ctx.mission.id,
            request: sort,
            tool: call.tool,
          });
        }
        return raised;
      };

      if (holderId !== undefined && sorting.unsorted.some((u) => u.id === holderId)) {
        // In Unsorted: "sort this resource".
        const where = unsortedSentence(cited, name);
        const raised = await raise('sort-resource', {});
        if (raised.status === 'capped') return asked(refusal, where, null);
        const url = requestUrl(deps.config.publicUrl, raised.record.id);
        return asked(refusal, where, {
          id: raised.record.id,
          url,
          sentence: requestRaisedSentence({
            asked: 'A request to sort it',
            yes: 'a user of the account may put it in a label of its type, which may still not be one this mission holds (your next call then says so)',
            url,
          }),
        });
      }
      const label = sorting.labels.find((l) => l.builtin === null && l.id === holderId);
      if (!label) {
        return withLastSentence(
          refusal,
          `Resource '${cited}' is in no label of account '${name}', so no mission reaches it and nothing can be asked for it. If your task needs it, tell the human: a user of the account sorts it into a label, then the mission can be given that label.`,
        );
      }
      const picked = new Set(deps.store.accountSorting.pickedLabels(ctx.mission.id, account.id));
      if (picked.has(label.id)) return resolution;
      // In a label the mission does not hold: "add this label".
      const where = `Resource '${cited}' is in the label "${label.name}" of account '${name}', which this mission does not hold.`;
      const raised = await raise('add-label', { labelId: label.id, arguments: call.args });
      if (raised.status === 'capped') return asked(refusal, where, null, label.name);
      const url = requestUrl(deps.config.publicUrl, raised.record.id);
      return asked(
        refusal,
        where,
        {
          id: raised.record.id,
          url,
          sentence: requestRaisedSentence({
            asked: 'A request to add that label',
            yes: 'a user of the account may add the label to the mission',
            url,
          }),
        },
        label.name,
      );
    },
  };
}

/**
 * The refusal of a call that raised a request (`raised`), or that the daily cap kept from raising
 * one (`null`): its id and URL, the label when the resource is in one, and a hint saying where
 * the resource is and what to do.
 */
function asked(
  refusal: ResourceNotInMissionRefusal,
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
