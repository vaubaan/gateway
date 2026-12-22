/**
 * A call refused because an account's items are not listed yet, said as such (handbook
 * services/github, "After the update to github 6.0.0"). Migration 0050 cleared the
 * repository rows of GitHub accounts; the start reads their branches again in the
 * background (`accounts/items-at-start.ts`). Until it did, a call that defaults to a
 * branch (a read with no `ref`, a merge with no `base`) cannot be checked: the refusal
 * then says that the branches are still being read, or why they could not be, and what
 * to do — at once, never waiting for the discovery. A call the mission allows anyway (a
 * branch named and reached by a label held now and later) is served as usual.
 */
import type {
  CallRequest,
  MissionAccount,
  MissionContext,
  ResourceResolution,
} from '@vaubaan/gateway-core';
import type { PartsOutcome, PluginRegistry } from '@vaubaan/plugin-sdk';

/** The sentence of an account whose items are not listed yet, or `null` (`ItemsAtStart`). */
export type ItemsPending = (accountId: string) => Promise<string | null>;

export interface PendingItemsInput {
  readonly registry: Pick<PluginRegistry, 'serviceForTool'>;
  readonly pending: ItemsPending;
  readonly ctx: MissionContext;
  readonly call: CallRequest;
  readonly resolution: ResourceResolution;
  /**
   * The plugin's split of the call on one account, over every resource it lists (`splitCall`);
   * `null` for a plugin that does not split its calls into parts.
   */
  readonly split: (account: MissionAccount) => Promise<PartsOutcome | null>;
}

/** The refusal's own words, after the sentence that says why it came. */
function joined(sentence: string, refused: string): string {
  return `${sentence} Until then: ${refused}`;
}

/** The refusals of the resource stage that an item not listed yet can cause. */
const ITEM_REFUSALS: ReadonlySet<string> = new Set(['label-not-in-mission', 'account-ambiguous']);

/**
 * `resolution`, or a refusal that leads with why the account's items are not listed: when the
 * resource stage refused a call on an account whose items are pending for want of an item, or
 * passed one the plugin declines there (the default branch it cannot name). Any other refusal
 * is left as it is.
 */
export async function explainPendingItems(input: PendingItemsInput): Promise<ResourceResolution> {
  const { resolution } = input;
  if (resolution.ok) {
    const { account } = resolution.target;
    const sentence = await input.pending(account.id);
    if (sentence === null) return resolution;
    const outcome = await input.split(account);
    return outcome !== null && 'declined' in outcome
      ? { ok: false, reason: joined(sentence, outcome.declined) }
      : resolution;
  }
  if (!('refusal' in resolution) || !ITEM_REFUSALS.has(resolution.refusal.code)) return resolution;
  const plugin = input.registry.serviceForTool(input.call.tool)?.plugin;
  if (plugin === undefined) return resolution;
  for (const account of input.ctx.accounts.filter((a) => a.service === plugin.id)) {
    const sentence = await input.pending(account.id);
    if (sentence === null) continue;
    return { ok: false, reason: joined(sentence, resolution.refusal.hint) };
  }
  return resolution;
}
