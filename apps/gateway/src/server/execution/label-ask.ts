/**
 * One more label (spec §3.3 bis): a call refused `resource-not-in-mission` because the
 * resource it cites is, right now, in a label of the account the mission did not pick carries
 * a reference the agent asks for that label with (`vaubaan__request_permission`). The
 * request goes to the validators of that account; a yes adds the label to the mission.
 *
 * Wraps the resource stage: the stage decides, this adds the reference. Nothing can be asked
 * for a resource in "no label" (no rule of the account places it), for one of the instance's
 * own resources (in no label, `resourcesByLabel`), for a stale one, for one a rule's choice
 * holds in no label (its sentence names the rule and whether a validator was asked), nor for the built-in
 * labels ("account" holds no resource; "open" waits for the batch that marks its tools).
 */
import {
  CREATOR_MAY_ADD,
  fingerprintArguments,
  tokenAttributionOf,
  type Refusal,
  type ResourceResolution,
  type ResourceStage,
} from '@vaubaan/gateway-core';

import type { PluginRegistry } from '@vaubaan/plugin-sdk';

import { resourcesByLabel } from '../accounts/label-placement';
import { isSelfResource, type SelfResource } from '../config';
import type { Store } from '../store';
import { holderKeyOf } from '../store/repositories/approvals';
import type { HoldState } from '../store/repositories/resource-holds';

export interface LabelAskDeps {
  readonly store: Pick<Store, 'accounts' | 'accountSorting' | 'requests'>;
  readonly selfResources: readonly Pick<SelfResource, 'service' | 'ref'>[];
  /** The plugins: where a service reads its resources' rule fields. */
  readonly registry: Pick<PluginRegistry, 'get'>;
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
          `Resource '${cited}' is in no label of account '${name}': no rule of the account sorts it, so no mission reaches it and nothing can be asked for it. If your task needs it, tell the human: an owner of the account sorts it into a label, then the mission can be given that label.`,
        );
      }
      const picked = new Set(deps.store.accountSorting.pickedLabels(ctx.mission.id, account.id));
      if (picked.has(label.id)) return resolution;
      const reference = await deps.store.requests.recordPermissionRefusal({
        missionId: ctx.mission.id,
        tokenId: ctx.token.id,
        holder: holderKeyOf(tokenAttributionOf(ctx.token)),
        tool: call.tool,
        fingerprint: fingerprintArguments(call.args),
        riskIds: [],
        lines: [],
        arguments: call.args,
        labelId: label.id,
      });
      return {
        ok: false,
        refusal: {
          ...refusal,
          refusal_id: reference,
          label: label.name,
          hint: withLastSentence(
            refusal,
            `Resource '${cited}' is in the label "${label.name}" of account '${name}', which this mission does not hold. Only if your assigned task requires it, call vaubaan__request_permission with refusal_id=${reference} and a reason, then give its URL to the human: a validator of the account may add that label to the mission. Do not retry without their answer.`,
          ).refusal.hint,
        },
      };
    },
  };
}

/**
 * The sentence of a resource a rule's choice holds in no label (risk model §4.7 "Future
 * resources"): which rule, and whether a validator was asked. Nothing is asked by the agent:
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
    return `Resource '${cited}' of account '${account}' is in no label: ${why}, and it is waiting for a validator of the account to put it in. Tell the human; call again once a validator said yes. Do not retry before.`;
  }
  if (hold.state === 'refused') {
    return `Resource '${cited}' of account '${account}' is in no label: ${why}, and a validator of the account said no. Do not retry; tell the human if your task needs it.`;
  }
  return `Resource '${cited}' of account '${account}' is in no label: ${why}, as it keeps new ones out. Do not retry; if your task needs it, tell the human: an owner of the account may put it in a label by hand.`;
}

function withHint(refusal: Refusal, hint: string): ResourceResolution & { refusal: Refusal } {
  return { ok: false, refusal: { ...refusal, hint } };
}

/** The stage's hint, its context kept, its last sentence (`CREATOR_MAY_ADD`) replaced. */
function withLastSentence(refusal: Refusal, sentence: string) {
  const kept = refusal.hint.includes(CREATOR_MAY_ADD)
    ? refusal.hint.replace(CREATOR_MAY_ADD, sentence)
    : `${refusal.hint} ${sentence}`;
  return withHint(refusal, kept);
}
