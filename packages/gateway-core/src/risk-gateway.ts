/**
 * Decision core (pure): the verdicts the risk stage returns and the refusals they become.
 *
 * Spec: docs/spec/gateway-risk-model.md §8 (strict-fail runtime). The decision itself is on
 * parts (`parts-gateway.ts`); the SDK 5.x classifier's path left at step 17a of lot 7.
 */

import type { RefusalCode, RiskId, Slice } from '@vaubaan/shared';
import type { AuditPart } from './audit.ts';
import {
  LABEL_USERS_GRANT,
  REACHER_MAY_ADD,
  refuse,
  type CreationOutsideMissionRefusal,
  type RaisedRequestFields,
  type Refusal,
} from './errors.ts';

/** What the verdict of a call judged against holdings adds (risk model §4.7). */
interface HoldingsJudged {
  /** SDK 6: the call's parts, each with the label it was placed in (risk model §12). */
  parts?: readonly AuditPart[];
  /** The candidate sets the call was judged against, in position order. Absent: no set. */
  holding_ids?: readonly string[];
  /** The risks every candidate set accepts: what the call was judged against, for the
   *  audit's accepted snapshot. Absent: the mission's whole accepted list. */
  accepted_risks?: readonly RiskId[];
  /** The risks each holding was judged on, by holding id, which the budget gates and
   *  charges in it (risk model §4.7). Absent: every risk in every holding. */
  holding_risks?: Readonly<Record<string, readonly RiskId[]>>;
}

export type CallVerdict =
  | ({
      kind: 'allow';
      risks_touched: readonly RiskId[];
      executed_slices: readonly Slice[];
    } & HoldingsJudged)
  | ({
      kind: 'deny';
      /**
       * The condition that failed: a part's label is not in the mission (the call reaches
       * root, the one resource or a label the mission does not hold), or its action is not
       * in the label's rights (risk model §8).
       */
      code: Extract<RefusalCode, 'label-not-in-mission' | 'action-not-granted'>;
      missing_risks: readonly RiskId[];
      /** Every risk the call touched, accepted (covered) or not (missing),
       *  for the audit entry. */
      risks_touched: readonly RiskId[];
      executed_slices: readonly Slice[];
      hint: string;
      /**
       * The call acts on the account as a whole and the mission does not hold its built-in
       * label root: the label the host may ask to add ("add this label").
       */
      missing_root?: true;
      /**
       * The missing risks of each label the call was refused in, in the order of the mission's
       * holdings: one entry per label whose rights lack an action its parts need (spec §3.3 bis).
       */
      missing_by_set?: readonly { holding_id: string; missing_risks: readonly RiskId[] }[];
      /**
       * The "grant this action" request the host raised for the refusal (spec §3.3 bis), its
       * sentence already in `hint`. Absent: none was asked.
       */
      request?: RaisedRequestFields;
    } & HoldingsJudged)
  /**
   * SDK 6: the plugin declined to split the call (not on a value no resource carries), or split
   * it into no part: answered `call-declined` with its reason (risk model §8; spec §4.1).
   */
  | {
      kind: 'parts-declined';
      /** What the agent reads. */
      reason: string;
      /** What the record keeps: the reason, but the full text of a split that threw. */
      audited: string;
    }
  | ({
      kind: 'creation-outside-mission';
      /** The refusal, as the agent reads it: what would be created and where it lands. */
      refusal: CreationOutsideMissionRefusal;
      risks_touched: readonly RiskId[];
    } & Pick<HoldingsJudged, 'parts'>)
  | { kind: 'no-catalog'; service: string };

/** One holding of the account a call targets, with what it accepts. */
export interface HoldingToJudge {
  readonly id: string;
  /** Its place among the holdings of the account, from 1. */
  readonly position: number;
  /** The refs of the mission resources it reaches now. */
  readonly refs: readonly string[];
  /** The built-in label root of an account sorted by labels (`MissionHolding.root`). */
  readonly root?: boolean;
  /** The risks its lines accept. */
  readonly accepted_risks: readonly RiskId[];
}

/** "holding 2", or "holdings 1 and 2". */
export function holdingsLabel(holdings: readonly Pick<HoldingToJudge, 'position'>[]): string {
  const positions = holdings.map((h) => String(h.position));
  if (positions.length === 1) return `holding ${positions[0]}`;
  const last = positions.pop();
  return `holdings ${positions.join(', ')} and ${last}`;
}

/**
 * The refusal of a denied call: `label-not-in-mission` when it reaches a label the mission does
 * not hold (root, the account's one resource, or a part's label), with the "add this label"
 * request the host raised; else `action-not-granted`, with "grant this action" when raised and
 * said in the hint, or the sentence that a user of the label grants it.
 */
export function refusalOfDeny(
  verdict: Extract<CallVerdict, { kind: 'deny' }>,
  on: { readonly id: string; readonly display_name: string },
): Refusal {
  const { request } = verdict;
  const account = { id: on.id, name: on.display_name };
  if (verdict.code === 'label-not-in-mission') {
    return refuse.labelNotInMission({
      account,
      allowed_resources: [],
      ...(request ? { request } : {}),
      hint: request ? verdict.hint : `${verdict.hint} ${REACHER_MAY_ADD}`,
    });
  }
  const unasked = request === undefined && verdict.missing_risks.length > 0;
  return refuse.actionNotGranted({
    missing_risks: verdict.missing_risks,
    executed_slices: verdict.executed_slices,
    hint: unasked ? `${verdict.hint} ${LABEL_USERS_GRANT}` : verdict.hint,
    request,
  });
}

/**
 * The refusal of a call an SDK 6 plugin declined to split, or split into no part (risk model
 * §8; spec §4.1): `call-declined`, the plugin's reason as it wrote it, the host's default hint.
 * The record keeps the hint `told: 'record'` gives, the full text of a split that threw, its
 * argument values removed, as for any text a plugin wrote.
 */
export function refusalOfDeclined(
  verdict: Extract<CallVerdict, { kind: 'parts-declined' }>,
  tool: string,
  on: { readonly id: string; readonly display_name: string },
  told: 'agent' | 'record',
): Refusal {
  return refuse.callDeclined({
    tool,
    account: { id: on.id, name: on.display_name },
    reason: told === 'agent' ? verdict.reason : verdict.audited,
  });
}
