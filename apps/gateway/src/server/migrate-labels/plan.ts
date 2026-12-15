/**
 * The move to the labels model, computed: from what the store holds today (labels that may
 * overlap, holdings, policy lines per holding) to an account's ordered rules, its disjoint
 * labels with their rights, and the labels each mission picks (ADR
 * each-label-carries-its-rights-a-mission-picks-labels, "The migration is optimistic";
 * intent decide-once-what-an-agent-may-risk-on-my-account, "Read what the move to labels
 * left open"; handbook labels-migration).
 *
 * Optimistic by rule of the operator: nothing that works today may stop working, security
 * may be lost on the way, and the report says where. So:
 *
 *   - each owner's label becomes a label of the same name: first one rule per label for the
 *     items given it by hand, then its pattern's rules, in the order the labels were made; a label a plugin's discovery gives (Supabase's
 *     preview branch, Stripe's mode) becomes a rule on the plugin's field (`fields.ts`), or,
 *     for a plugin the command does not know, one rule listing its resources by identifier;
 *     a label read on
 *     the call's path (Vercel's environments) or at a level that qualifies risks (Gmail's
 *     correspondents) stays a qualifier, inside the rights;
 *   - a last rule puts in `unlabelled` what no rule places, when a mission reached it;
 *   - a mission picks every label in which something it reaches today lands, the label it
 *     held now and later, and every label placed before it that may catch one of its
 *     resources later; `*account` too when it has a policy line on the account;
 *   - a label's rights are, per action, the most permissive of the missions picking it:
 *     auto when one was, and per mission the sum of its holdings' quotas and rates, the
 *     largest across missions, the shortest period and window (a one-off quota restarts
 *     daily); every rule places later resources automatically.
 *
 *   - a mission opening pull requests today (GitHub's `github.create-pr` on a branch it
 *     reaches) keeps opening them into the default branch and the branches it reaches, now
 *     that the base's label decides too (`pull-requests.ts`): it picks the base's label, and
 *     the label allows the action, whichever of the two is missing.
 *
 * `checkPlan` then proves it, line by line: every resource a mission reaches today, for every
 * line of the holding that reaches it, lands in a label the mission picks whose rights are at
 * least as permissive; every line, for a call naming no resource, in `*account`; every pull
 * request from a head it reaches into a base kept, in the base's label too. It places each
 * resource with what the gateway can read of it (`gatewayFields`), never with the fields the
 * plan believes it gave. A right a mission had that a label now grants more freely is said.
 *
 * Pure: the snapshot in, the plan and its report out.
 */

import { labelsOfItem, UNLABELLED, type LabelDefinition } from '../../lib/labels/labels.ts';
import {
  catchingRule,
  IDENTIFIER_FIELD,
  labelOfResource,
  NAME_FIELD,
  resourceFields,
} from '../../lib/labels/sorting.ts';
import { reachedResourcesByHolding, userLabelNames } from '../store/mission-reach.ts';

import {
  cond,
  rulesMayMeet,
  rulesOfPattern,
  withLaterForms,
  type DraftRule,
} from './rules-of-labels.ts';
import { list, narrowedWords, proposalsOf, type Proposal } from './pull-requests.ts';
import { covers, missionRights, mostPermissive, type Rights } from './rights.ts';
import { display, raiseWords, rightWords, ruleWords } from './words.ts';
import {
  DISCOVERY_FIELDS,
  discoveryFieldOf,
  discoveryLabelsOf,
  gatewayFields,
  LEVEL_FIELD,
} from './fields.ts';
import { ACCOUNT_LABEL_NAME, OPEN_LABEL_NAME } from './types.ts';
import type {
  OldResource,
  OldMission,
  OldHolding,
  OldLine,
  Snapshot,
  NewLabel,
  NewRule,
  NewRight,
  NewPick,
  AccountReport,
  MissionReport,
  Plan,
  ReversibilityOf,
} from './types.ts';

export { ACCOUNT_LABEL_NAME, OPEN_LABEL_NAME } from './types.ts';
export { ONE_OFF_PERIOD_SECONDS } from './rights.ts';
export { globsMayMeet, rulesOfPattern } from './rules-of-labels.ts';
export { periodWords } from './words.ts';
export type {
  OldAccount,
  OldLabel,
  OldResource,
  OldMission,
  OldHolding,
  OldLine,
  Snapshot,
  NewLabel,
  NewRule,
  NewRight,
  NewPick,
  AccountReport,
  MissionReport,
  PlanReport,
  Plan,
  Reversibility,
  ReversibilityOf,
} from './types.ts';

// ── Fixed choices ────────────────────────────────────────────────────────────────────

/** The levels at which an owner's label qualifies risks instead of sorting resources. */
const QUALIFIER_LEVELS: Readonly<Record<string, readonly string[]>> = {
  gmail: ['correspondent'],
};

const CATCH_ALL_NAMES = ['unlabelled', 'unlabelled-items', 'unlabelled-resources'];

/**
 * The services whose account holds one resource (a mailbox, the gateway's own account):
 * its label is named after that resource rather than `unlabelled`. Fixed here, before the
 * plugins declare it (`paths.singleResource`, SDK 3.6.0): this command is frozen once the
 * release carrying it ships.
 */
const SINGLE_RESOURCE_SERVICES: ReadonlySet<string> = new Set(['gmail', 'vaubaan']);

/** A resource's name as a label name: lowercase, `-` for anything else; `null` if nothing is left. */
export function labelNameOf(displayName: string): string | null {
  const name = displayName
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+/, '')
    .slice(0, 40)
    .replace(/[-_]+$/, '');
  return name === '' ? null : name;
}

export function labelIdOf(accountId: string, name: string): string {
  return `lbl:${accountId}:${name}`;
}

function ruleIdOf(accountId: string, position: number): string {
  return `rule:${accountId}:${position}`;
}

// ── The planner ──────────────────────────────────────────────────────────────────────

export function planMigration(
  snapshot: Snapshot,
  reversibilityOf: ReversibilityOf = () => null,
): Plan {
  const active = snapshot.missions.filter((m) => m.status === 'active');
  const activeIds = new Set(active.map((m) => m.id));
  const missionById = new Map(active.map((m) => [m.id, m]));
  const resourcesOf = groupBy(snapshot.resources, (r) => r.accountId);
  const labelsOf = groupBy(snapshot.labels, (l) => l.accountId);
  const holdingsOf = groupBy(
    snapshot.holdings.filter((h) => activeIds.has(h.missionId)),
    (h) => `${h.missionId}|${h.accountId}`,
  );
  const linesOf = groupBy(snapshot.lines, (l) => l.holdingId);

  const labels: NewLabel[] = [];
  const rules: NewRule[] = [];
  const rights: NewRight[] = [];
  const picks: NewPick[] = [];
  const problems: string[] = [];
  const accountReports: AccountReport[] = [];
  const widenedOf = new Map<string, string[]>();
  const widen = (missionId: string, sentence: string) => {
    widenedOf.set(missionId, [...(widenedOf.get(missionId) ?? []), sentence]);
  };
  const narrowedOf = new Map<string, string[]>();
  let reachedChecked = 0;
  let pullRequestsChecked = 0;
  let linesChecked = 0;
  let accountWideChecked = 0;

  for (const account of [...snapshot.accounts].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  )) {
    const own = labelsOf.get(account.id) ?? [];
    const items = resourcesOf.get(account.id) ?? [];
    const itemById = new Map(items.map((r) => [r.id, r]));

    // What the store reads today: every item's labels, the path labels, the user labels.
    const definitions: LabelDefinition[] = own.map((l) => ({
      id: l.id,
      name: l.name,
      level: l.level,
      kind: l.kind,
      word: null,
      readFrom: l.readFrom,
      pattern:
        l.pattern !== null && l.patternOn !== null ? { glob: l.pattern, on: l.patternOn } : null,
      itemIds: l.itemIds,
    }));
    const nameOfOld = new Map(own.map((l) => [l.id, l.name]));
    const discovered = items.map((r) => ({
      ...r,
      labels: labelsOfItem({ id: r.id, ref: r.ref, displayName: r.displayName }, definitions),
    }));
    const pathLabels = new Set(own.filter((l) => l.readFrom === 'path').map((l) => l.name));
    const userNames = userLabelNames(own);

    // The labels that sort, and their rules.
    const qualifierLevels = new Set(QUALIFIER_LEVELS[account.service] ?? []);
    const sorting = own
      .filter((l) => l.kind === 'user' && !qualifierLevels.has(l.level))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.name.localeCompare(b.name));
    const discoveryLabels = discoveryLabelsOf(own);
    const accountLabels: NewLabel[] = [];
    const mapped = new Map<string, string>();
    const draft: DraftRule[] = [];
    for (const old of [...sorting, ...discoveryLabels]) {
      const id = labelIdOf(account.id, old.name);
      accountLabels.push({ id, accountId: account.id, name: old.name, builtin: null });
      mapped.set(old.id, id);
    }
    for (const old of sorting) {
      const id = labelIdOf(account.id, old.name);
      const refs = old.itemIds.flatMap((itemId) => {
        const item = itemById.get(itemId);
        return item ? [item.ref] : [];
      });
      if (refs.length > 0) {
        draft.push({
          labelId: id,
          operator: 'or',
          conditions: refs.map((ref) => cond(IDENTIFIER_FIELD, ref)),
          byHand: true,
        });
      }
    }
    // Then the patterns: an item given by hand stays where its owner put it.
    for (const old of sorting) {
      if (old.pattern !== null) {
        const field = old.patternOn === 'identifier' ? IDENTIFIER_FIELD : NAME_FIELD;
        draft.push(...rulesOfPattern(labelIdOf(account.id, old.name), old.pattern, field));
      }
    }
    const typed = new Map<string, Map<string, string>>();
    const listedByIdentifier: string[] = [];
    for (const old of discoveryLabels) {
      const field = discoveryFieldOf(account.service, old);
      if (field === null) {
        // A field the gateway reads only through the plugin: the label lists what it holds.
        const refs = old.itemIds.flatMap((itemId) => {
          const item = itemById.get(itemId);
          return item ? [item] : [];
        });
        if (refs.length > 0) {
          draft.push({
            labelId: labelIdOf(account.id, old.name),
            operator: 'or',
            conditions: refs.map((r) => cond(IDENTIFIER_FIELD, r.ref)),
            byHand: true,
          });
        }
        listedByIdentifier.push(
          `"${old.name}", which discovery gave, lists its resources by identifier (${refs.length === 0 ? 'none today' : list(refs.map((r) => r.displayName))}): new ones will not follow the label.`,
        );
        continue;
      }
      draft.push({
        labelId: labelIdOf(account.id, old.name),
        operator: 'and',
        conditions: [cond(field, old.name)],
        byHand: false,
      });
      for (const itemId of old.itemIds) {
        const values = typed.get(itemId) ?? new Map<string, string>();
        values.set(field, old.name);
        typed.set(itemId, values);
      }
    }
    const declared = DISCOVERY_FIELDS[account.service];
    const readerOf = (r: OldResource) =>
      resourceFields(r, (field) => {
        if (field === LEVEL_FIELD) return r.level;
        const value = typed.get(r.id)?.get(field);
        if (value !== undefined) return value;
        return field === declared?.field ? declared.otherwise : null;
      });
    const placeWith = (ruleSet: readonly DraftRule[]) => (r: OldResource) =>
      labelOfResource(ruleSet, readerOf(r));

    // Each mission's holdings on the account, and what each reaches today.
    const missionsHere = snapshot.missionAccounts
      .filter((ma) => ma.accountId === account.id && activeIds.has(ma.missionId))
      .map((ma) => ma.missionId);
    const reachOf = new Map<string, Map<string, OldResource[]>>();
    const heldOf = (h: OldHolding): string | null =>
      h.unlabelled ? UNLABELLED : h.labelId === null ? null : (nameOfOld.get(h.labelId) ?? null);
    for (const missionId of missionsHere) {
      const holdings = (holdingsOf.get(`${missionId}|${account.id}`) ?? []).sort(
        (a, b) => a.position - b.position,
      );
      const selection = {
        holdings: holdings.map((h) => ({
          id: h.id,
          label: heldOf(h),
          resourceIds: [...h.resourceIds],
        })),
      };
      const reach = reachedResourcesByHolding(
        selection,
        discovered,
        () => false,
        pathLabels,
        userNames,
      );
      reachOf.set(missionId, reach);
    }
    const proposalsOfMission = new Map<string, Proposal[]>();
    for (const missionId of missionsHere) {
      const proposals = proposalsOf(
        account.service,
        items,
        holdingsOf.get(`${missionId}|${account.id}`) ?? [],
        reachOf.get(missionId) ?? new Map<string, OldResource[]>(),
        (h) => linesOf.get(h.id) ?? [],
      );
      if (proposals.length === 0) continue;
      proposalsOfMission.set(missionId, proposals);
      narrowedOf.set(missionId, [
        ...(narrowedOf.get(missionId) ?? []),
        narrowedWords(account.displayName, proposals),
      ]);
    }

    // A last rule for what no rule places, when a mission reaches it now or later.
    const firstPlace = placeWith(draft);
    const allHoldings = missionsHere.flatMap((m) => holdingsOf.get(`${m}|${account.id}`) ?? []);
    const everyLater = allHoldings.some(
      (h) => h.unlabelled || (heldOf(h) !== null && pathLabels.has(heldOf(h) as string)),
    );
    const strays = new Map<string, OldResource>();
    for (const reach of reachOf.values()) {
      for (const list of reach.values()) {
        for (const r of list) if (firstPlace(r) === null) strays.set(r.id, r);
      }
    }
    // A base a mission opens pull requests into must land in a label too.
    for (const proposals of proposalsOfMission.values()) {
      for (const { base } of proposals) if (firstPlace(base) === null) strays.set(base.id, base);
    }
    let catchAllId: string | null = null;
    if (everyLater || strays.size > 0) {
      const taken = new Set(accountLabels.map((l) => l.name));
      const name =
        singleName(account.service, items, taken) ??
        CATCH_ALL_NAMES.find((n) => !taken.has(n)) ??
        `unlabelled-${account.id.slice(-6)}`;
      catchAllId = labelIdOf(account.id, name);
      accountLabels.push({ id: catchAllId, accountId: account.id, name, builtin: null });
      draft.push(
        everyLater
          ? {
              labelId: catchAllId,
              operator: 'or',
              conditions: [cond(NAME_FIELD, '*')],
              byHand: false,
            }
          : {
              labelId: catchAllId,
              operator: 'or',
              conditions: [...strays.values()].map((r) => cond(IDENTIFIER_FIELD, r.ref)),
              byHand: true,
            },
      );
    }
    const accountId = labelIdOf(account.id, ACCOUNT_LABEL_NAME);
    accountLabels.push(
      { id: accountId, accountId: account.id, name: ACCOUNT_LABEL_NAME, builtin: 'account' },
      {
        id: labelIdOf(account.id, OPEN_LABEL_NAME),
        accountId: account.id,
        name: OPEN_LABEL_NAME,
        builtin: 'open',
      },
    );
    // What discovery turns the resources into next: Railway's environments, Outlook's calendars.
    const mailbox = items.find((r) => r.staleSince === null);
    const mailboxRule = mailbox === undefined ? -1 : catchingRule(draft, readerOf(mailbox));
    draft.splice(
      0,
      draft.length,
      ...withLaterForms(account.service, draft, mailboxRule === -1 ? null : mailboxRule),
    );
    const place = placeWith(draft);
    // The check places as the gateway will: what it reads without the plugin (`fields.ts`).
    const gatewayReaderOf = gatewayFields(account.service, own);
    const checkPlace = (r: OldResource) => labelOfResource(draft, gatewayReaderOf(r));
    labels.push(...accountLabels);
    draft.forEach((rule, i) =>
      rules.push({
        id: ruleIdOf(account.id, i + 1),
        accountId: account.id,
        position: i + 1,
        labelId: rule.labelId,
        operator: rule.operator,
        conditions: rule.conditions,
        future: 'auto',
      }),
    );
    const nameOfNew = new Map(accountLabels.map((l) => [l.id, l.name]));

    // Which labels each holding's lines go to, and which labels each mission picks.
    const contributions = new Map<string, Map<string, OldHolding[]>>();
    const contribute = (labelId: string, missionId: string, holding: OldHolding) => {
      const byMission = contributions.get(labelId) ?? new Map<string, OldHolding[]>();
      const list = byMission.get(missionId) ?? [];
      if (!list.includes(holding)) list.push(holding);
      byMission.set(missionId, list);
      contributions.set(labelId, byMission);
    };
    const firstRuleOf = (labelId: string) => draft.findIndex((r) => r.labelId === labelId);
    for (const missionId of missionsHere) {
      const reach = reachOf.get(missionId) ?? new Map<string, OldResource[]>();
      const holdings = holdingsOf.get(`${missionId}|${account.id}`) ?? [];
      const before = new Set<string>();
      for (const h of holdings) {
        const targets = new Set<string>();
        for (const r of reach.get(h.id) ?? []) {
          before.add(r.id);
          const label = place(r);
          if (label !== null) targets.add(label);
        }
        const held = heldOf(h);
        const heldNew = h.labelId === null ? undefined : mapped.get(h.labelId);
        if (heldNew !== undefined) targets.add(heldNew);
        if (held === UNLABELLED || (held !== null && pathLabels.has(held))) {
          if (catchAllId !== null) targets.add(catchAllId);
          // What carried no owner's label may land in a discovery label first, later.
          for (const old of discoveryLabels) targets.add(labelIdOf(account.id, old.name));
          if (held !== UNLABELLED)
            for (const l of accountLabels) if (l.builtin === null) targets.add(l.id);
        }
        // A label held now and later: an earlier rule may catch what it would get later.
        if (heldNew !== undefined) {
          const mine = draft.filter((r) => r.labelId === heldNew);
          const first = firstRuleOf(heldNew);
          for (const earlier of draft.slice(0, Math.max(first, 0))) {
            if (earlier.labelId === null || earlier.labelId === heldNew) continue;
            if (mine.some((r) => rulesMayMeet(earlier, r)) && !targets.has(earlier.labelId)) {
              targets.add(earlier.labelId);
              widen(
                missionId,
                `${account.displayName}: picks "${nameOfNew.get(earlier.labelId)}" too, placed before "${nameOfNew.get(heldNew)}", which may take resources it would get later`,
              );
            }
          }
        }
        for (const t of targets) contribute(t, missionId, h);
        if ((linesOf.get(h.id) ?? []).length > 0) contribute(accountId, missionId, h);
      }
      // What it reaches now that it did not.
      const picked = new Set(
        [...contributions.entries()].filter(([, m]) => m.has(missionId)).map(([id]) => id),
      );
      const after = items.filter((r) => {
        const label = place(r);
        return r.staleSince === null && label !== null && picked.has(label);
      });
      const gained = after.filter((r) => !before.has(r.id));
      if (gained.length > 0) {
        const names = gained.slice(0, 5).map((r) => r.displayName);
        widen(
          missionId,
          `${account.displayName}: reaches ${gained.length} more resource${gained.length === 1 ? '' : 's'} (${names.join(', ')}${gained.length > 5 ? ', …' : ''})`,
        );
      }
    }

    // The labels the bases of each mission's pull requests land in, with the lines to keep.
    const asked = new Map<string, Map<string, { lines: OldLine[]; bases: Set<string> }>>();
    for (const [missionId, proposals] of proposalsOfMission) {
      for (const { line, base } of proposals) {
        const label = place(base);
        if (label === null) continue; // the check names it
        const byMission =
          asked.get(label) ?? new Map<string, { lines: OldLine[]; bases: Set<string> }>();
        const wanted = byMission.get(missionId) ?? { lines: [], bases: new Set<string>() };
        if (!wanted.lines.includes(line)) wanted.lines.push(line);
        wanted.bases.add(base.displayName);
        byMission.set(missionId, wanted);
        asked.set(label, byMission);
      }
    }

    // What a label holds that a mission did not reach.
    const newlyIn = (label: string, missionId: string) => {
      const reached = new Set(
        [...(reachOf.get(missionId)?.values() ?? [])].flatMap((l) => l.map((r) => r.id)),
      );
      return items
        .filter((r) => r.staleSince === null && !reached.has(r.id) && place(r) === label)
        .map((r) => r.displayName);
    };
    // Rights: per label, the most permissive of the missions picking it.
    const labelRights = new Map<string, Map<string, Rights>>();
    for (const labelId of new Set([...contributions.keys(), ...asked.keys()])) {
      const byMission = contributions.get(labelId) ?? new Map<string, OldHolding[]>();
      const merged = new Map<string, Rights>();
      const perMission = new Map<string, Map<string, Rights>>();
      for (const [missionId, holdings] of byMission) {
        const mission = missionById.get(missionId) as OldMission;
        const own = missionRights(
          holdings.flatMap((h) => linesOf.get(h.id) ?? []),
          mission,
        );
        perMission.set(missionId, own);
        for (const [riskId, r] of own) merged.set(riskId, mostPermissive(merged.get(riskId), r));
      }
      // What each mission had here before any merge or widening: a raise of it is said below.
      const had = new Map([...perMission].map(([m, own]) => [m, new Map(own)]));
      // A base of a mission's pull requests: the mission picks its label and the label allows
      // the action. Two levers, pulled only where missing: the pick (the mission gains what
      // the label grants, on all it holds) and the grant (every mission picking the label
      // gains the action there). "Less" counts what is added — a pick, a right — and only
      // the missing ones are: a label already picked gets the right alone, a label already
      // allowing it the pick alone. Granting the action on another label the mission picks
      // would not do: the rules place the base in its label, and moving a rule would move
      // the base for every mission.
      for (const [missionId, wanted] of asked.get(labelId) ?? []) {
        const mission = missionById.get(missionId) as OldMission;
        const riskId = (wanted.lines[0] as OldLine).riskId;
        const right = missionRights(wanted.lines, mission).get(riskId) as Rights;
        const own = perMission.get(missionId);
        const covered = wanted.lines.every((l) => covers(merged.get(riskId), l, mission));
        if (own !== undefined && covered) continue;
        if (!covered) merged.set(riskId, mostPermissive(merged.get(riskId), right));
        if (own === undefined) perMission.set(missionId, new Map([[riskId, right]]));
        else own.set(riskId, mostPermissive(own.get(riskId), right));
        const name = display(nameOfNew.get(labelId) ?? labelId);
        const bases = list([...wanted.bases].sort());
        const why = `so it keeps opening pull requests into ${bases}, which now need its label`;
        const allows = `"${name}" now allows ${rightWords(riskId, right, null)}`;
        const others = `every mission picking "${name}" may open pull requests there`;
        widen(
          missionId,
          own === undefined
            ? `${account.displayName}: picks "${name}" too, the label of ${bases}, ${why}; it now reaches ${list(newlyIn(labelId, missionId))} there${covered ? '' : `; ${allows}, and ${others}`}`
            : `${account.displayName}: ${allows}, ${why}; ${others}`,
        );
      }
      labelRights.set(labelId, merged);
      const labelName = display(nameOfNew.get(labelId) ?? labelId);
      for (const [missionId, own] of had) {
        for (const [riskId, was] of own) {
          const now = merged.get(riskId);
          const raised = now === undefined ? null : raiseWords(was, now);
          if (raised !== null) {
            widen(missionId, `${account.displayName}, on "${labelName}": ${riskId} ${raised}`);
          }
        }
      }
      for (const [missionId, own] of perMission) {
        const gains = [...merged.keys()].filter((riskId) => !own.has(riskId));
        if (gains.length > 0) {
          widen(
            missionId,
            `${account.displayName}, "${display(nameOfNew.get(labelId) ?? labelId)}": may now ${gains.join(', ')}, which another mission had there`,
          );
        }
        picks.push({ missionId, accountId: account.id, labelId });
      }
      for (const [riskId, r] of merged) {
        rights.push({ labelId, riskId, ...r });
      }
    }

    // The check: every line that passes today still passes.
    for (const missionId of missionsHere) {
      const mission = missionById.get(missionId) as OldMission;
      const picked = new Set(
        picks
          .filter((p) => p.missionId === missionId && p.accountId === account.id)
          .map((p) => p.labelId),
      );
      const reach = reachOf.get(missionId) ?? new Map<string, OldResource[]>();
      for (const h of holdingsOf.get(`${missionId}|${account.id}`) ?? []) {
        const lines = linesOf.get(h.id) ?? [];
        for (const r of reach.get(h.id) ?? []) {
          reachedChecked += 1;
          const label = checkPlace(r);
          if (label === null || !picked.has(label)) {
            problems.push(
              `${mission.name} / ${account.displayName}: "${r.displayName}" lands in ${label === null ? 'no label' : `"${nameOfNew.get(label)}"`}, which the mission does not pick`,
            );
            continue;
          }
          for (const line of lines) {
            linesChecked += 1;
            if (!covers(labelRights.get(label)?.get(line.riskId), line, mission)) {
              problems.push(
                `${mission.name} / ${account.displayName}: ${line.riskId} on "${r.displayName}" is less permissive in "${nameOfNew.get(label)}" than today`,
              );
            }
          }
        }
        for (const line of lines) {
          accountWideChecked += 1;
          if (
            !picked.has(accountId) ||
            !covers(labelRights.get(accountId)?.get(line.riskId), line, mission)
          ) {
            problems.push(
              `${mission.name} / ${account.displayName}: ${line.riskId}, on a call naming no resource, is less permissive in "account" than today`,
            );
          }
        }
      }
      // Every pull request it opens today, into each base kept: the base's label decides too.
      for (const { line, head, base } of proposalsOfMission.get(missionId) ?? []) {
        pullRequestsChecked += 1;
        const label = checkPlace(base);
        const where = `a pull request from "${head.displayName}" into "${base.displayName}"`;
        if (label === null || !picked.has(label)) {
          problems.push(
            `${mission.name} / ${account.displayName}: ${where} names "${base.displayName}", in ${label === null ? 'no label' : `"${nameOfNew.get(label)}"`}, which the mission does not pick`,
          );
        } else if (!covers(labelRights.get(label)?.get(line.riskId), line, mission)) {
          problems.push(
            `${mission.name} / ${account.displayName}: ${line.riskId} for ${where} is less permissive in "${nameOfNew.get(label)}" than today`,
          );
        }
      }
    }

    // The account's report.
    const open: string[] = [...listedByIdentifier];
    if (draft.length > 0) {
      open.push('Every rule places the resources it matches later automatically.');
    }
    if (catchAllId !== null) {
      open.push(
        draft.at(-1)?.conditions[0]?.glob === '*'
          ? `A last rule puts every resource no other rule places in "${nameOfNew.get(catchAllId)}", now and later.`
          : `A last rule puts in "${nameOfNew.get(catchAllId)}" the resources missions named that no other rule places.`,
      );
    }
    const accountOpen = labelRights.get(accountId);
    if (accountOpen !== undefined && accountOpen.size > 0) {
      const automatic = [...accountOpen.values()].filter((r) => r.gate === 'auto').length;
      open.push(
        `"account" is open for calls naming no resource: ${accountOpen.size} action${accountOpen.size === 1 ? '' : 's'}, ${automatic} automatic.`,
      );
    }
    for (const [labelId, merged] of labelRights) {
      const undoable = [...merged.entries()].filter(
        ([riskId, r]) =>
          r.gate === 'auto' &&
          reversibilityOf(riskId) !== null &&
          reversibilityOf(riskId) !== 'reversible',
      );
      if (undoable.length > 0) {
        open.push(
          `"${display(nameOfNew.get(labelId) ?? labelId)}" runs without asking what cannot easily be undone: ${undoable.map(([id]) => id).join(', ')}.`,
        );
      }
    }
    accountReports.push({
      accountId: account.id,
      name: account.displayName,
      service: account.service,
      rules: draft.map((r, i) => `${i + 1}. ${ruleWords(r, nameOfNew)}`),
      labels: accountLabels.map((l) => ({
        name: display(l.name),
        rights: [...(labelRights.get(l.id) ?? new Map<string, Rights>()).entries()].map(
          ([riskId, r]) => rightWords(riskId, r, reversibilityOf(riskId)),
        ),
      })),
      open,
    });
  }

  // One-off quotas now restart.
  for (const mission of active) {
    if (mission.periodSeconds === null && picks.some((p) => p.missionId === mission.id)) {
      widen(mission.id, 'its quotas, one-off until now, restart every day');
    }
  }
  const accountName = new Map(snapshot.accounts.map((a) => [a.id, a.displayName]));
  const labelName = new Map(labels.map((l) => [l.id, display(l.name)]));
  const missionReports: MissionReport[] = active.map((mission) => {
    const mine = picks.filter((p) => p.missionId === mission.id);
    const byAccount = groupBy(mine, (p) => p.accountId);
    return {
      missionId: mission.id,
      name: mission.name,
      picks: [...byAccount.entries()].map(
        ([accountId, list]) =>
          `${accountName.get(accountId) ?? accountId}: ${list.map((p) => labelName.get(p.labelId) ?? p.labelId).join(', ')}`,
      ),
      widened: widenedOf.get(mission.id) ?? [],
      narrowed: narrowedOf.get(mission.id) ?? [],
    };
  });

  return {
    labels,
    rules,
    rights,
    picks,
    problems,
    report: {
      accounts: accountReports,
      missions: missionReports,
      skipped: snapshot.missions
        .filter((m) => m.status !== 'active')
        .map((m) => ({ name: m.name, status: m.status })),
      checked: {
        missions: active.length,
        reached: reachedChecked,
        lines: linesChecked,
        accountWide: accountWideChecked,
        pullRequests: pullRequestsChecked,
      },
    },
  };
}

/** The label of a single-resource account's one resource, when its name is free. */
function singleName(
  service: string,
  items: readonly OldResource[],
  taken: ReadonlySet<string>,
): string | null {
  if (!SINGLE_RESOURCE_SERVICES.has(service)) return null;
  const live = items.filter((r) => r.staleSince === null);
  if (live.length !== 1 || live[0] === undefined) return null;
  const name = labelNameOf(live[0].displayName);
  return name !== null && !taken.has(name) ? name : null;
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    out.set(k, [...(out.get(k) ?? []), item]);
  }
  return out;
}
