/**
 * The decision on parts (SDK 6; pure functions).
 *
 * Spec: docs/spec/gateway-risk-model.md §1 (the decision), §3 (parts), §4.3 (no catch-all),
 * §8 (the decision table). ADR: fallback-risk-only-when-uncategorized ("No fallback").
 *
 * A plugin that declares `parts` splits a call into its parts, one resource and one action
 * each; the host judges each part in the label its resource is in, against that label's
 * rights, whose keys are action ids. A plugin's own refusal, a split that throws and a split
 * into no part are all `call-declined`: no part is ever sent to a catch-all action, which no
 * plugin has. Parts land in the same holdings and verdict as the SDK 5.x slices did, the
 * action id where the risk id was, so the budget, the requests and the audit read them as
 * they are.
 */
import type { RiskId } from '@vaubaan/shared';
import {
  QUALIFIED_REF_SEPARATOR,
  rootTypeOf,
  type Part,
  type PartsAccount,
  type PartsOutcome,
  type Resource,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';

import type { AuditPart } from './audit.ts';
import { NOT_REACHED, refuse, type CreationOutsideMissionRefusal } from './errors.ts';
import { holdingsLabel, type CallVerdict, type HoldingToJudge } from './risk-gateway.ts';

/** What of a plugin the decision on parts reads. */
export type PartsSplitter = Required<Pick<ServicePlugin, 'parts' | 'resourceTypes'>> &
  Pick<ServicePlugin, 'creatingTools'>;

/** Whether a plugin decides its calls on parts (SDK 6): it declares `parts` and its tree. */
/** The last sentence of an `action-not-granted` refusal's hint: what the agent may do. */
export const GRANT_ADVICE =
  'Restrict the operation, or ask a user of the account to grant the action to the label.';

export function splitsIntoParts(
  plugin: Pick<ServicePlugin, 'parts' | 'resourceTypes'>,
): plugin is PartsSplitter {
  return typeof plugin.parts === 'function' && plugin.resourceTypes !== undefined;
}

/** Why a creation from a tool the plugin does not list in `creatingTools` is declined. */
export function unlistedCreationReason(tool: string): string {
  return `the plugin says ${tool} creates a resource, but does not list it in creatingTools: a gap of the plugin, nothing was created`;
}

/** The reason of `call-declined` for a call the plugin split into no part (risk model §8). */
export const NO_PART_REASON =
  'the plugin split this call into no part, so nothing on the account can allow it: a gap of the plugin, never sent to a catch-all action';

/**
 * The reason of `call-declined` for a call to a plugin that does not split its calls into parts
 * (no `parts`, no resource types: an SDK 5.x shape). The same for every such plugin and every
 * call, naming no resource (P852). Transitional: the contract loses `classify` at step 17b of
 * lot 7, and with it this case.
 */
export const NO_PARTS_PLUGIN_REASON =
  'this plugin does not split its calls into parts, so nothing on the account can allow them: a gap of the plugin, never sent';

/**
 * The reason the agent reads when the plugin's split threw: fixed, since an exception's text is
 * not written for the agent and may carry an internal detail or a fact of a resource. The full
 * text goes to the record only (`SplitOutcome.failed`), the thrown value to the operator's log
 * (`SplitOutcome.thrown`).
 */
export const SPLIT_FAILED_REASON = 'the plugin could not read this call';

/**
 * The plugin's split, or its refusal; `failed`: the split threw, its full text for the record;
 * `thrown`: what it threw, for the host's log (the risk stage's `onSplitError`).
 */
export type SplitOutcome =
  | Exclude<PartsOutcome, { readonly declined: string }>
  | (Extract<PartsOutcome, { readonly declined: string }> & {
      readonly failed?: string;
      readonly thrown?: unknown;
    });

/**
 * The plugin's split of a call: its parts, or its refusal. A split that throws is the
 * plugin's refusal, never trusted (`parts` is pure and total by contract), answered with
 * `SPLIT_FAILED_REASON`; a split into no part is declined with `NO_PART_REASON`.
 */
export function splitCall(
  plugin: PartsSplitter,
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
  account?: PartsAccount,
): SplitOutcome {
  let outcome: PartsOutcome;
  try {
    outcome = plugin.parts(tool, args, resources, account);
  } catch (err) {
    const failed = `the plugin failed to split the call: ${errorText(err)}`;
    return { declined: SPLIT_FAILED_REASON, failed, thrown: err };
  }
  if ('declined' in outcome) return outcome;
  if (outcome.parts.length === 0) return { declined: NO_PART_REASON };
  if (outcome.creates && !(plugin.creatingTools ?? []).includes(tool)) {
    return { declined: unlistedCreationReason(tool) };
  }
  return { ...outcome, parts: outcome.parts.map((part) => namedPart(part, plugin.resourceTypes)) };
}

/**
 * A part with its `name` field: as the plugin gave it, else its identifier, the ref past its
 * parent's for a type whose ref is under the parent (`acme/web:feat/x` → `feat/x`,
 * `refUnderParent`), the ref itself otherwise. A rule on `name` then reads a resource the
 * account does not list yet as it reads a listed one (risk model §6).
 */
function namedPart(part: Part, types: PartsSplitter['resourceTypes']): Part {
  if (part.fields?.['name'] !== undefined) return part;
  const underParent = types.find((t) => t.id === part.type)?.refUnderParent === true;
  const at = underParent ? part.resource.lastIndexOf(QUALIFIED_REF_SEPARATOR) : -1;
  const name = at >= 0 ? part.resource.slice(at + 1) : part.resource;
  return { ...part, fields: { ...part.fields, name } };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** One holding of the account, as the decision on parts reads it. */
export type PartHolding = Pick<
  HoldingToJudge,
  'id' | 'position' | 'refs' | 'root' | 'accepted_risks'
> & {
  /** The label it holds, by name, for the hints. Absent: the holding's position is said. */
  readonly label?: string;
  /**
   * Whether its label holds a resource the account does not list yet, placed by the rules of
   * its type on the fields the call gives (risk model §3.1, §6). Absent: none.
   */
  readonly reaches_part?: (part: Part) => boolean;
};

/**
 * The verdict of a call split into parts, judged against the holdings of its account
 * (risk model §8, in order, over every part):
 *
 *   - declined by the plugin on a value no resource of the account carries
 *     (`unknownResource`): `label-not-in-mission`, as for a resource outside the mission;
 *   - declined otherwise, or split into no part: `parts-declined`, answered
 *     `call-declined` with the reason;
 *   - a part on the root goes to the built-in label root; the mission not holding it is
 *     `label-not-in-mission` (`missing_root`);
 *   - a part on a resource goes to the holding whose label holds it (the account lists it,
 *     or the rules of its type place it, `reaches_part`); none is `label-not-in-mission`;
 *   - a holding whose label's rights lack the action of a part placed there is
 *     `action-not-granted`, listing every missing action;
 *   - a creating call (`creates`) whose new name the account's rules put in no label the
 *     mission holds is `creation-outside-mission`, unless the agent confirmed it
 *     (`confirmCreate`): no request, nothing counted, and the flag grants nothing more
 *     (risk model §4.7); the limit and the approval come after, as for any call;
 *   - else allowed: each holding is charged once per action of its parts (§10).
 *
 * Unsorted is the resource stage's answer, before this one: a part reaching it here was
 * already refused there.
 */
/**
 * A resource the mission does not reach, listed outside it or listed nowhere: the same answer,
 * which names neither the ref nor its type (P852, option B).
 */
function notReached(actions: readonly RiskId[]): Extract<CallVerdict, { kind: 'deny' }> {
  return {
    kind: 'deny',
    code: 'label-not-in-mission',
    missing_risks: [],
    risks_touched: actions,
    executed_slices: [],
    hint: NOT_REACHED,
    holding_ids: [],
    accepted_risks: [],
  };
}

export function evaluatePartsForHoldings(input: {
  readonly outcome: SplitOutcome;
  readonly holdings: readonly PartHolding[];
  readonly resourceTypes: PartsSplitter['resourceTypes'];
  /** The agent sent `vaubaan_confirm_create: true`: a creation outside the mission goes on. */
  readonly confirmCreate?: boolean;
  /**
   * The label of the account the rules put a resource not listed yet in, by name; `null`:
   * Unsorted; `undefined`: undecidable (risk model §6), no warning. Absent (a host that gives
   * none): said Unsorted.
   */
  readonly placeOnAccount?: (part: Part) => string | null | undefined;
}): CallVerdict {
  const { outcome, holdings } = input;
  if ('declined' in outcome) {
    // A value no resource of the account carries: answered as a resource outside the mission.
    if (outcome.unknown !== undefined) return notReached([]);
    return {
      kind: 'parts-declined',
      reason: outcome.declined,
      audited: outcome.failed ?? outcome.declined,
    };
  }
  if (outcome.parts.length === 0) {
    return { kind: 'parts-declined', reason: NO_PART_REASON, audited: NO_PART_REASON };
  }
  const rootType = rootTypeOf(input.resourceTypes)?.id;
  const actions = unique(outcome.parts.map((part) => part.action));
  const placements = outcome.parts.map((part) => holdingsOf(part, holdings, rootType));
  const parts: AuditPart[] = outcome.parts.map((part, i) => ({
    resource: part.resource,
    type: part.type,
    action: part.action,
    label: placements[i]?.[0]?.label ?? null,
  }));
  const byHolding = new Map<PartHolding, RiskId[]>();
  for (const [i, part] of outcome.parts.entries()) {
    const placed = placements[i] ?? [];
    if (placed.length === 0) {
      if (part.type !== rootType) return { ...notReached(actions), parts };
      return {
        kind: 'deny',
        code: 'label-not-in-mission',
        missing_risks: [],
        risks_touched: actions,
        executed_slices: [],
        parts,
        hint: 'This call acts on the account as a whole, which only the root label of the account allows, and this mission does not hold it.',
        missing_root: true,
        holding_ids: [],
        accepted_risks: [],
      };
    }
    for (const holding of placed) {
      const list = byHolding.get(holding) ?? [];
      if (!list.includes(part.action)) list.push(part.action);
      byHolding.set(holding, list);
    }
  }
  const judged = holdings.filter((h) => byHolding.has(h));
  const holding_ids = judged.map((h) => h.id);
  const holding_risks: Record<string, readonly RiskId[]> = {};
  for (const h of judged) holding_risks[h.id] = byHolding.get(h) ?? [];
  const accepted_risks = actions.filter((action) =>
    judged.every(
      (h) => !holding_risks[h.id]?.includes(action) || h.accepted_risks.includes(action),
    ),
  );
  const refused = judged.flatMap((h) => {
    const missing = (holding_risks[h.id] ?? []).filter((a) => !h.accepted_risks.includes(a));
    return missing.length > 0 ? [{ holding: h, missing }] : [];
  });
  if (refused.length === 0) {
    const outside = creationOutside(input, holdings);
    if (outside !== null) return { ...outside, risks_touched: actions, parts };
    return {
      kind: 'allow',
      risks_touched: actions,
      executed_slices: [],
      parts,
      holding_ids,
      accepted_risks,
      holding_risks,
    };
  }
  const missing_risks = unique(refused.flatMap((r) => r.missing));
  // The 5.x wording (policy-engine `denied`), with parts where it named slices.
  const where = refused
    .map(({ holding, missing }) => `${missing.join(', ')} in ${labelOf(holding)}`)
    .join('; ');
  const hint =
    `this mission does not accept [${missing_risks.join(', ')}] (${where}). ` +
    `Parts: ${outcome.parts.map((p) => `${p.action} on ${p.resource}`).join(' ; ')}. ` +
    GRANT_ADVICE;
  return {
    kind: 'deny',
    code: 'action-not-granted',
    missing_risks,
    risks_touched: actions,
    executed_slices: [],
    parts,
    hint,
    holding_ids,
    accepted_risks,
    holding_risks,
    ...(refused.length > 1
      ? {
          missing_by_set: refused.map(({ holding, missing }) => ({
            holding_id: holding.id,
            missing_risks: missing,
          })),
        }
      : {}),
  };
}

/**
 * The refusal of a creation whose name lands outside the mission, or `null`: nothing created,
 * a name the service picks, a name a holding of the mission reaches, or a confirmed call.
 */
function creationOutside(
  input: Parameters<typeof evaluatePartsForHoldings>[0],
  holdings: readonly PartHolding[],
): { kind: 'creation-outside-mission'; refusal: CreationOutsideMissionRefusal } | null {
  const { outcome } = input;
  if ('declined' in outcome || outcome.creates === undefined || input.confirmCreate === true) {
    return null;
  }
  const created = outcome.creates;
  const type = input.resourceTypes.find((t) => t.id === created.type);
  const ref =
    type?.refUnderParent === true
      ? `${created.parent}${QUALIFIED_REF_SEPARATOR}${created.name}`
      : created.name;
  const part: Part = {
    type: created.type,
    resource: ref,
    action: '',
    fields: { name: created.name },
  };
  if (holdingsOf(part, holdings, rootTypeOf(input.resourceTypes)?.id).length > 0) return null;
  // The rules cannot place the name without a fact only discovery reads (risk model §6): the
  // warning is a hint, it grants and blocks nothing, so it stays silent; the record of the new
  // resource is judged strictly from the next call.
  const label = input.placeOnAccount?.(part);
  if (input.placeOnAccount !== undefined && label === undefined) return null;
  return {
    kind: 'creation-outside-mission',
    refusal: refuse.creationOutsideMission({
      created: {
        type: created.type,
        type_word: type?.word.one ?? created.type,
        parent: created.parent,
        name: created.name,
      },
      label: label ?? null,
    }),
  };
}

/** The holdings a part lands in: root for the root, else the label holding its resource. */
function holdingsOf(
  part: Part,
  holdings: readonly PartHolding[],
  rootType: string | undefined,
): PartHolding[] {
  if (part.type === rootType) return holdings.filter((h) => h.root === true);
  const listed = holdings.filter((h) => h.root !== true && h.refs.includes(part.resource));
  if (listed.length > 0) return listed;
  return holdings.filter((h) => h.root !== true && h.reaches_part?.(part) === true);
}

function labelOf(holding: PartHolding): string {
  return holding.label !== undefined ? `the label "${holding.label}"` : holdingsLabel([holding]);
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
