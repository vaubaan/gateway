/**
 * One more label (spec §3.3 bis, §3.4): a call refused `resource-not-in-mission` because the
 * resource it cites is, right now, in a label of the account the mission does not hold raises
 * an "add this label" request, whose URL the refusal carries. The request goes to the users of
 * that account; a yes adds the label to the mission. An open one for the same label is reused;
 * past the daily cap none is raised and the refusal says so.
 *
 * Wraps the resource stage: the stage decides, this raises the request. Nothing can be asked
 * for a resource in "no label" (no rule of the account places it), for one of the instance's
 * own resources (in no label, `resourcesByLabel`), for a stale one, for one a rule's choice
 * holds in no label (its sentence names the rule and whether a user of the account was asked), nor for the built-in
 * labels (root holds no resource).
 */
import {
  REACHER_MAY_ADD,
  fingerprintArguments,
  type Refusal,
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
import { DAILY_CAP } from '../store/repositories/request-raise';
import type { HoldState } from '../store/repositories/resource-holds';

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
      // The label is the server's reading of the cited resource now: never the agent's word.
      const label = sorting.labels.find(
        (l) => l.builtin === null && (placed.get(l.id) ?? []).some((r) => r.ref === cited),
      );
      const hold = sorting.holds.find((h) => h.resourceId === known.id);
      if (!label && hold) {
        const target = sorting.labels.find((l) => l.id === hold.labelId)?.name ?? hold.labelId;
        return withLastSentence(refusal, heldSentence(cited, name, target, hold));
      }
      if (!label) {
        return withLastSentence(
          refusal,
          `Resource '${cited}' is in no label of account '${name}': no rule of the account sorts it, so no mission reaches it and nothing can be asked for it. If your task needs it, tell the human: a user of the account sorts it into a label, then the mission can be given that label.`,
        );
      }
      const picked = new Set(deps.store.accountSorting.pickedLabels(ctx.mission.id, account.id));
      if (picked.has(label.id)) return resolution;
      const now = deps.clock.now();
      const raised = await deps.store.requests.raise({
        missionId: ctx.mission.id,
        sort: 'add-label',
        accountId: account.id,
        labelId: label.id,
        resourceId: known.id,
        tool: call.tool,
        fingerprint: fingerprintArguments(call.args),
        arguments: call.args,
        expiresAt: new Date(
          now.getTime() + deps.config.requests.expirySeconds * 1000,
        ).toISOString(),
      });
      const where = `Resource '${cited}' is in the label "${label.name}" of account '${name}', which this mission does not hold.`;
      if (raised.status === 'capped') {
        return {
          ok: false,
          refusal: {
            ...refusal,
            request_id: null,
            request_url: null,
            label: label.name,
            hint: withLastSentence(
              refusal,
              `${where} No request was raised: this mission already raised ${DAILY_CAP} requests to sort a resource, add a label or grant an action in the last 24 hours. Tell the human; do not retry in a loop.`,
            ).refusal.hint,
          },
        };
      }
      const { record } = raised;
      // After the request is written; the users its bells ring hear of a new one only.
      if (raised.opened) {
        (deps.notifications ?? NO_NOTIFICATIONS).requestOpened({
          requestId: record.id,
          missionId: ctx.mission.id,
          request: 'add-label',
          tool: call.tool,
        });
      }
      const url = requestUrl(deps.config.publicUrl, record.id);
      return {
        ok: false,
        refusal: {
          ...refusal,
          request_id: record.id,
          request_url: url,
          label: label.name,
          hint: withLastSentence(
            refusal,
            `${where} A request to add that label was raised: give ${url} to the human; a user of the account may add the label to the mission. To learn the answer, call \`vaubaan__request\` with this URL and a \`timeout_seconds\` (add a \`reason\` to tell the person why you need the label). Send the call again after a yes; do not retry before.`,
          ).refusal.hint,
        },
      };
    },
  };
}

/**
 * The sentence of a resource a rule's choice holds in no label (risk model §4.7 "Future
 * resources"): which rule, and whether a user of the account was asked. Nothing is asked by the agent:
 * an `asked` hold is already the request.
 */
function heldSentence(
  cited: string,
  account: string,
  label: string,
  hold: { readonly state: HoldState; readonly ruleSentence: string },
): string {
  const why = `the rule "${hold.ruleSentence}" kept it out of the label "${label}" when it first appeared`;
  if (hold.state === 'asked') {
    return `Resource '${cited}' of account '${account}' is in no label: ${why}, and it is waiting for a user of the account to put it in. Tell the human; call again once a user of the account said yes. Do not retry before.`;
  }
  if (hold.state === 'refused') {
    return `Resource '${cited}' of account '${account}' is in no label: ${why}, and a user of the account said no. Do not retry; tell the human if your task needs it.`;
  }
  return `Resource '${cited}' of account '${account}' is in no label: ${why}, as it keeps new ones out. Do not retry; if your task needs it, tell the human: a user of the account may put it in a label by hand.`;
}

function withHint(refusal: Refusal, hint: string): ResourceResolution & { refusal: Refusal } {
  return { ok: false, refusal: { ...refusal, hint } };
}

/** The stage's hint, its context kept, its last sentence (`REACHER_MAY_ADD`) replaced. */
function withLastSentence(refusal: Refusal, sentence: string) {
  const kept = refusal.hint.includes(REACHER_MAY_ADD)
    ? refusal.hint.replace(REACHER_MAY_ADD, sentence)
    : `${refusal.hint} ${sentence}`;
  return withHint(refusal, kept);
}
