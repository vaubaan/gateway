/**
 * Decision core (pure functions).
 *
 * Spec: docs/spec/gateway-risk-model.md §8 (strict-fail runtime);
 * docs/spec/vaubaan-gateway.md §4.1 ("check `risks_touched ⊆ accepted_risks`").
 *
 * `evaluateCallForMission` classifies a call into slices, intersects them with
 * the service catalog, and produces an allow/deny verdict. Unchanged by the
 * v5 pivot: v5 adds the budget *after* this decision, it does not change
 * which risks are acceptable. The pipeline (`pipeline.ts`) orchestrates
 * around it; keeping this module pure keeps it trivially unit-testable.
 *
 * Environments are resolved through the policy engine's `EnvResolver`
 * (ADR plugin-contract-and-credential-spec D3, fallback-risk-only-when-
 * uncategorized D4): by default `envResolverFor(resources, labelOnPath(adapter.paths, account labels))`
 * — the service label the call's path names first (Vercel's `env[prod]` segment), the
 * service label discovery gave the matching resource next, unqualified last — so a
 * mission that accepted `stripe[live].refund-create` matches an
 * executed `stripe.refund-create` on the live-mode resource, and one that
 * accepted `vercel[prod].env-var-write` matches a prod env-var write on a
 * project the owner labelled otherwise. A host may still pass another
 * resolver.
 */

import type { RefusalCode, Resource, RiskDecision, RiskId, Slice } from '@vaubaan/shared';
import type { AuditPart } from './audit.ts';
import {
  LABEL_USERS_GRANT,
  REACHER_MAY_ADD,
  refuse,
  type CreationOutsideMissionRefusal,
  type RaisedRequestFields,
  type Refusal,
} from './errors.ts';
import {
  itemRefsOfSlice,
  qualifiedItemsOnSlice,
  labelOnPath,
  qualifyingLevels,
  serviceLabelOnPath,
  type ClassifyAccount,
  type ClassifyOutcome,
  type PathsDeclaration,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';

import {
  envResolverFor,
  evaluateCall,
  NO_SINGLE_ENV,
  type EnvResolver,
  type IndexedRiskCatalog,
  type UNQUALIFIED,
} from '@vaubaan/policy-engine';

export type { ClassifyOutcome } from '@vaubaan/plugin-sdk';

/** What the decision core reads from the mission: the accepted set. */
export interface AcceptedRisksSnapshot {
  readonly id: string;
  readonly accepted_risks: readonly RiskId[];
}

/** Verdict returned by `evaluateCallForMission`. */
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
      /** The missing risks per candidate set, when the call was judged against several. */
      missing_by_set?: readonly { holding_id: string; missing_risks: readonly RiskId[] }[];
      /**
       * The "grant this action" request the host raised for the refusal (spec §3.3 bis), its
       * sentence already in `hint`. Absent: none was asked.
       */
      request?: RaisedRequestFields;
    } & HoldingsJudged)
  /** SDK 5.x: the plugin's classifier denied the call; a structural rejection until step 17. */
  | { kind: 'classify-denied'; reason: string }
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

/**
 * The classification half of the plugin contract: `classify(tool, args,
 * resources)`, and the `paths` declaration whose service labels read on the path
 * qualify the touched risks by environment. A `ServicePlugin` satisfies it as-is;
 * tests pass a stub, without `paths` when no label is read on the path.
 */
export type Classifier = Pick<ServicePlugin, 'classify'> & Partial<Pick<ServicePlugin, 'paths'>>;

/**
 * The default resolver of a call: the service label its path names, then the account's
 * label at a level that qualifies permissions (Gmail's correspondents), else the
 * resource's label.
 */
function defaultEnvResolver(
  resources: readonly Resource[],
  adapter: Classifier,
  account?: ClassifyAccount,
): EnvResolver {
  if (!adapter.paths) return envResolverFor(resources, undefined);
  const levels = new Set(qualifyingLevels(adapter.paths));
  const names = (account?.labels ?? [])
    .filter((label) => levels.has(label.level))
    .map((label) => label.name);
  return envResolverFor(resources, labelOnPath(adapter.paths, names));
}

/**
 * Pure: classify a call into slices, intersect with the service catalog,
 * decide allow/deny. The caller does the resource, budget, upstream and
 * audit work around it and emits the JSON-RPC response.
 *
 * `executed_slices` and `risks_touched` are always present on the verdict
 * (for the audit entry) — even on `deny` outcomes — so the caller can record
 * them regardless of decision.
 */
export function evaluateCallForMission(input: {
  tool: string;
  args: Readonly<Record<string, unknown>>;
  /** The mission's resources on the account the call targets. Handed to
   *  the classifier and, unless `envResolver` is given, composed with the
   *  service labels the adapter reads on the path to qualify the touched risks
   *  by environment. */
  resources: readonly Resource[];
  /** The public form fields of that account, handed to the classifier
   *  (`ClassifyAccount`); absent outside a host. */
  account?: ClassifyAccount;
  mission: AcceptedRisksSnapshot;
  adapter: Classifier;
  catalog: IndexedRiskCatalog | undefined;
  /** Defaults to the label the path names, else the resource's. A resolver
   *  replaces the default; `'unqualified'` asks for the engine's mode
   *  without env qualification (catalog tooling and tests, never a host). */
  envResolver?: EnvResolver | typeof UNQUALIFIED;
}): CallVerdict {
  const { tool, args, resources, mission, adapter, catalog } = input;

  if (!catalog) {
    return { kind: 'no-catalog', service: 'unknown' };
  }

  const classified: ClassifyOutcome = adapter.classify(tool, args, resources, input.account);
  if ('denied' in classified) {
    return { kind: 'classify-denied', reason: classified.denied };
  }

  const decision: RiskDecision = evaluateCall({
    executed_slices: classified.slices,
    accepted_risks: new Set(mission.accepted_risks),
    catalog,
    envResolver: input.envResolver ?? defaultEnvResolver(resources, adapter, input.account),
  });

  if (decision.outcome === 'allowed') {
    return {
      kind: 'allow',
      risks_touched: decision.risks_touched,
      executed_slices: classified.slices,
    };
  }
  return {
    kind: 'deny',
    code: decision.code,
    missing_risks: decision.missing_risks,
    risks_touched: [...decision.covered_risks, ...decision.missing_risks],
    executed_slices: classified.slices,
    hint: decision.hint,
  };
}

/** One holding of the account a call targets, with what it accepts. */
export interface HoldingToJudge {
  readonly id: string;
  /** Its place among the holdings of the account, from 1. */
  readonly position: number;
  /** The refs of the mission resources it reaches now. */
  readonly refs: readonly string[];
  /** The label it holds when that label is read on the call's path (`prod`); else `null`. */
  readonly path_label: string | null;
  /**
   * Whether it reaches an item the account does not know yet, named on the call's path at
   * a level `qualifiedBy` another (a branch made since the last discovery): its label's
   * pattern matches it. Absent: none.
   */
  readonly reaches_later?: (item: {
    readonly ref: string;
    readonly ident: string;
    readonly level?: string;
  }) => boolean;
  /** The built-in label root of an account sorted by labels (`MissionHolding.root`). */
  readonly root?: boolean;
  /** The risks its lines accept. */
  readonly accepted_risks: readonly RiskId[];
}

/** The label a slice names on its path, as the plugin reads it (`serviceLabelOnPath`). */
export type PathLabelOf = (slice: Slice) => string | typeof NO_SINGLE_ENV | null | undefined;

/** Where the slices of a call go: their holdings, or the first slice no holding covers. */
export type HoldingCandidates<S> =
  | {
      readonly kind: 'placed';
      readonly holdings: S[];
      /** The holdings each slice is placed in, in slice order (a subset of `holdings`). */
      readonly bySlice: S[][];
    }
  | { readonly kind: 'uncovered'; readonly label: string | null }
  /** A slice names no resource, on an account sorted by labels whose root the mission does not pick. */
  | { readonly kind: 'root-not-picked' }
  | { readonly kind: 'single-not-held' };

/**
 * The candidate holdings of a call (risk model §4.7 "What a call reaches"), matched at
 * call time. For each slice:
 *
 *   - a holding of a label read on the path covers the slice when the path names that
 *     label; when the path names none, it covers a slice naming an item it reaches (every
 *     item of the account); a path naming several labels (`env[*]`) is covered by none;
 *   - any other holding covers a slice naming an item it reaches: named, or carrying its
 *     label now — every identifier or list value equal to the ref of one, the rule
 *     `resourceEnvResolver` reads labels by. A slice naming items of several holdings
 *     brings each in: what cannot be placed in one never gets one holding's rights alone;
 *   - an item named at a level `qualifiedBy` another that the account does not know yet
 *     (a branch made since the last discovery) is covered by a holding whose label's
 *     pattern matches it (`reaches_later`);
 *   - a slice no holding covers, naming no item and no label read on the path, goes to
 *     every holding of the account (it cannot be placed); on an account sorted by labels
 *     (`sortedByLabels`) it goes to the built-in label root alone (`root`), and is
 *     `root-not-picked` when the mission does not pick it: the level `levelsOfSlice` of the
 *     SDK reads for a slice naming no resource of the account; on an account of one resource
 *     (`singleRef`), a slice naming no resource goes to the holdings reaching that resource,
 *     never to root, and is
 *     `single-not-held` when none does;
 *   - a slice whose path names a label while the mission holds labels read on the path,
 *     and that no holding covers, is not covered: the call reaches a label the mission
 *     does not hold (`uncovered`).
 *
 * Position order.
 */
export function candidateHoldings<
  S extends Pick<HoldingToJudge, 'id' | 'refs' | 'path_label' | 'reaches_later' | 'root'>,
>(
  slices: readonly Slice[],
  holdings: readonly S[],
  pathLabelOf?: PathLabelOf,
  paths?: Pick<PathsDeclaration, 'levels'>,
  sortedByLabels = false,
  /** The ref of the account's one resource (`MissionAccount.single_resource`). */
  singleRef?: string,
): HoldingCandidates<S> {
  const allRefs = new Set(holdings.flatMap((h) => h.refs));
  const holdsPathLabels = holdings.some((h) => h.path_label !== null);
  const chosen = new Set<S>();
  const bySlice: S[][] = [];
  const place = (found: readonly S[]): void => {
    for (const h of found) chosen.add(h);
    bySlice.push(holdings.filter((h) => found.includes(h)));
  };
  for (const slice of slices) {
    const named = namedRefs(slice, allRefs, paths);
    const later = laterItems(slice, allRefs, paths);
    const onPath = pathLabelOf?.(slice);
    const covering = holdings.filter(
      (h) => covers(h, named, onPath) || later.some((item) => h.reaches_later?.(item) === true),
    );
    if (covering.length > 0) {
      place(covering);
      continue;
    }
    const pathNamesLabel = onPath !== undefined && onPath !== null;
    if (holdsPathLabels && pathNamesLabel) {
      return { kind: 'uncovered', label: typeof onPath === 'string' ? onPath : null };
    }
    if (sortedByLabels && singleRef !== undefined) {
      // One resource on the account: naming none names it, and root is never asked.
      const onIt = holdings.filter((h) => h.refs.includes(singleRef));
      if (onIt.length === 0) return { kind: 'single-not-held' };
      place(onIt);
      continue;
    }
    if (sortedByLabels) {
      const root = holdings.filter((h) => h.root === true);
      if (root.length === 0) return { kind: 'root-not-picked' };
      place(root);
      continue;
    }
    // It names no item a holding reaches (an item outside the mission was refused by the
    // resource stage): it cannot be placed, and the whole call goes to every holding.
    return { kind: 'placed', holdings: [...holdings], bySlice: slices.map(() => [...holdings]) };
  }
  return { kind: 'placed', holdings: holdings.filter((h) => chosen.has(h)), bySlice };
}

function covers(
  holding: Pick<HoldingToJudge, 'refs' | 'path_label'>,
  named: ReadonlySet<string>,
  onPath: string | typeof NO_SINGLE_ENV | null | undefined,
): boolean {
  const reaches = holding.refs.some((ref) => named.has(ref));
  if (holding.path_label === null) return reaches;
  if (typeof onPath === 'string') return onPath === holding.path_label;
  if (onPath === NO_SINGLE_ENV) return false;
  return reaches;
}

/**
 * Every ref the slice names that is the ref of a reached item: an identifier or a list
 * value, or a qualified ref (`acme/web:main`) at a level `qualifiedBy` another.
 */
function namedRefs(
  slice: Slice,
  refs: ReadonlySet<string>,
  paths: Pick<PathsDeclaration, 'levels'> | undefined,
): Set<string> {
  return new Set(itemRefsOfSlice(paths, slice).filter((ref) => refs.has(ref)));
}

/** The items the slice names at a qualified level that no holding reaches by name now. */
function laterItems(
  slice: Slice,
  refs: ReadonlySet<string>,
  paths: Pick<PathsDeclaration, 'levels'> | undefined,
): { ref: string; ident: string; level: string }[] {
  return qualifiedItemsOnSlice(paths, slice).flatMap((item) =>
    item.ref !== null && item.ident !== null && !refs.has(item.ref)
      ? [{ ref: item.ref, ident: item.ident, level: item.level }]
      : [],
  );
}

/** "holding 2", or "holdings 1 and 2". */
export function holdingsLabel(holdings: readonly Pick<HoldingToJudge, 'position'>[]): string {
  const positions = holdings.map((h) => String(h.position));
  if (positions.length === 1) return `holding ${positions[0]}`;
  const last = positions.pop();
  return `holdings ${positions.join(', ')} and ${last}`;
}

/** The label a plugin reads on a slice's path, from its `paths` declaration; none without. */
function pathLabelReader(adapter: Classifier): PathLabelOf | undefined {
  const derive = adapter.paths ? serviceLabelOnPath(adapter.paths) : undefined;
  if (!derive) return undefined;
  return (slice) => derive(slice, []);
}

/**
 * Pure, like `evaluateCallForMission`, for an account of the mission holding labels or
 * named items (risk model §4.7): the call is classified once, each slice placed in the
 * holdings that cover it at call time (`candidateHoldings`), and the risk step
 * (`evaluateCall`, unchanged) runs once per candidate on the slices placed in it, against
 * its accepted risks: each level decides what happens at its level (a pull request's
 * `pull_request.W` on root, its branches on their labels). A slice placed in several
 * holdings is judged in each; a slice that cannot be placed sends the whole call to every
 * holding. The missing ones are the union; `holding_risks` says which risks each holding
 * is charged and gated on.
 * Service label resolution reads the resources of the whole account: the holding chooses
 * only the policy. When the account has several holdings, a refusal's hint names the
 * ones it was judged against.
 */
export function evaluateCallForHoldings(input: {
  tool: string;
  args: Readonly<Record<string, unknown>>;
  /** Every mission resource of the account, all holdings together. */
  resources: readonly Resource[];
  account?: ClassifyAccount;
  /** The holdings of the account, in position order; never empty. */
  holdings: readonly HoldingToJudge[];
  adapter: Classifier;
  catalog: IndexedRiskCatalog | undefined;
  envResolver?: EnvResolver | typeof UNQUALIFIED;
  /** The account is sorted by labels (`MissionAccount.sorted_by_labels`). */
  sortedByLabels?: boolean;
  /** The account's one resource (`MissionAccount.single_resource`). */
  singleResource?: string;
}): CallVerdict {
  const { tool, args, resources, holdings, adapter, catalog } = input;
  if (!catalog) return { kind: 'no-catalog', service: 'unknown' };
  const classified: ClassifyOutcome = adapter.classify(tool, args, resources, input.account);
  if ('denied' in classified) return { kind: 'classify-denied', reason: classified.denied };

  const slices = classified.slices;
  const placement = candidateHoldings(
    slices,
    holdings,
    pathLabelReader(adapter),
    adapter.paths,
    input.sortedByLabels === true,
    input.singleResource,
  );
  if (placement.kind === 'root-not-picked') {
    return {
      kind: 'deny',
      code: 'label-not-in-mission',
      missing_risks: [],
      risks_touched: [],
      executed_slices: slices,
      hint: 'This call acts on the account as a whole (it names no single resource), which only the root label of the account allows, and this mission does not hold it.',
      missing_root: true,
      holding_ids: [],
      accepted_risks: [],
    };
  }
  if (placement.kind === 'single-not-held') {
    return {
      kind: 'deny',
      code: 'label-not-in-mission',
      missing_risks: [],
      risks_touched: [],
      executed_slices: slices,
      hint: "This call acts on the account's one resource, and this mission holds no label of it.",
      holding_ids: [],
      accepted_risks: [],
    };
  }
  if (placement.kind === 'uncovered') {
    return {
      kind: 'deny',
      code: 'label-not-in-mission',
      missing_risks: [],
      risks_touched: [],
      executed_slices: slices,
      hint:
        placement.label === null
          ? 'This call reaches several labels at once on this account, and this mission holds some of them only: name one.'
          : `This call reaches "${placement.label}" on this account, which this mission does not hold.`,
      holding_ids: [],
      accepted_risks: [],
    };
  }
  const candidates = placement.holdings;
  const envResolver = input.envResolver ?? defaultEnvResolver(resources, adapter, input.account);
  const decisions = candidates.map((set) => ({
    set,
    decision: evaluateCall({
      executed_slices: slices.filter((_, i) => placement.bySlice[i]!.includes(set)),
      accepted_risks: new Set(set.accepted_risks),
      catalog,
      envResolver,
    }),
  }));
  const holding_ids = candidates.map((set) => set.id);
  const touchedIn = (decision: (typeof decisions)[number]['decision']): readonly RiskId[] =>
    decision.outcome === 'allowed'
      ? decision.risks_touched
      : [...decision.covered_risks, ...decision.missing_risks];
  const accepted_risks = acceptedAcross(
    decisions.map(({ set, decision }) => ({
      accepted: set.accepted_risks,
      touched: touchedIn(decision),
    })),
  );

  const refused = decisions.flatMap(({ set, decision }) =>
    decision.outcome === 'denied' ? [{ set, decision }] : [],
  );
  const holding_risks: Record<string, readonly RiskId[]> = {};
  for (const { set, decision } of decisions) holding_risks[set.id] = touchedIn(decision);
  if (refused.length === 0 && decisions.length > 0) {
    const risks_touched: RiskId[] = [];
    for (const { decision } of decisions) {
      for (const r of touchedIn(decision)) if (!risks_touched.includes(r)) risks_touched.push(r);
    }
    return {
      kind: 'allow',
      risks_touched,
      executed_slices: slices,
      holding_ids,
      accepted_risks,
      holding_risks,
    };
  }
  const [firstRefusal] = refused;
  if (!firstRefusal || firstRefusal.decision.outcome !== 'denied') {
    // No candidate: an account the mission holds nothing on accepts nothing.
    return {
      kind: 'deny',
      code: 'label-not-in-mission',
      missing_risks: [],
      risks_touched: [],
      executed_slices: slices,
      hint: 'this mission holds nothing on this account: it accepts nothing there.',
      holding_ids,
      accepted_risks,
    };
  }
  const missing: RiskId[] = [];
  const touched: RiskId[] = [];
  for (const { decision } of refused) {
    if (decision.outcome !== 'denied') continue;
    for (const r of decision.missing_risks) if (!missing.includes(r)) missing.push(r);
  }
  for (const { decision } of decisions) {
    for (const r of touchedIn(decision)) if (!touched.includes(r)) touched.push(r);
  }
  const several = holdings.length > 1;
  const hintOf = (decision: (typeof refused)[number]['decision']): string =>
    decision.outcome === 'denied' ? decision.hint : '';
  const hint = !several
    ? firstRefusal.decision.hint
    : candidates.length === 1
      ? `In ${holdingsLabel(candidates)} of this account, ${hintOf(firstRefusal.decision)}`
      : `This call reaches ${holdingsLabel(
          candidates,
        )} of this account: each must accept what the call does there. ${refused
          .map(({ set, decision }) => `In ${holdingsLabel([set])}: ${hintOf(decision)}`)
          .join(' ')}`;
  return {
    kind: 'deny',
    code: firstRefusal.decision.code,
    missing_risks: missing,
    risks_touched: touched,
    executed_slices: slices,
    hint,
    holding_ids,
    accepted_risks,
    holding_risks,
    ...(several
      ? {
          missing_by_set: refused.map(({ set, decision }) => ({
            holding_id: set.id,
            missing_risks: decision.outcome === 'denied' ? decision.missing_risks : [],
          })),
        }
      : {}),
  };
}

/** The risks every list holds, in the order of the first. */
/**
 * The risks the call was judged as accepting, for the audit's snapshot: a risk some holding
 * was judged on is accepted when every holding judged on it accepts it; a risk none was
 * judged on, when every holding accepts it.
 */
function acceptedAcross(
  judged: readonly { accepted: readonly RiskId[]; touched: readonly RiskId[] }[],
): RiskId[] {
  const all = [...new Set(judged.flatMap((j) => j.accepted))];
  return all.filter((r) => {
    const on = judged.filter((j) => j.touched.includes(r));
    return (on.length > 0 ? on : judged).every((j) => j.accepted.includes(r));
  });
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
 * argument values removed, as for any text a plugin wrote. The SDK 5.x classifier's denial stays a structural rejection until step 17.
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
