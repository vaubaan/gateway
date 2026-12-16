/**
 * What an account card of a mission shows, read from its labels — pure, so the screen's words
 * and counts are unit-tested without a browser (spec §4.2; ADR
 * each-label-carries-its-rights-a-mission-picks-labels).
 *
 * A card is one account; each label of it reads its resources today, its rights counted in
 * badges (what runs freely, what asks first) and, read-only in "Details", grouped per
 * macro-action with each action's behaviour and limit. Every word comes from a field every plugin
 * declares or from a generic word of the gateway: the resource noun, the label's word, the
 * catalog's risk labels. Nothing here is written for one service.
 *
 * The creation/edit screen and the mission page draw the same cards from these functions: the
 * page is the screen read-only, plus the mission's use of each label.
 */
import type { ServiceWord } from '@vaubaan/plugin-sdk';
import { ANYTHING_ELSE_MACRO_ACTION } from '@vaubaan/policy-engine';
import type { Gate, RiskId } from '@vaubaan/shared';

import type {
  CatalogRisk,
  IssuanceAccount,
  IssuanceResource,
  LabelActionLine,
  LabelRight,
} from '@/lib/missions/model';
import { groupsOfLabel, type RightsGroup } from '@/lib/labels/rights-groups';
import { CARD_WORDS, formatNumber, listed } from '@/lib/vocabulary';

import type { FormState } from '../new/form-state';

// ─────────────────────────────────────────────────────────────────────────────
// Generic words of a card
// ─────────────────────────────────────────────────────────────────────────────

/** "2 boards", "1 board". */
export function nounCount(n: number, noun: ServiceWord): string {
  return `${formatNumber(n)} ${n === 1 ? noun.one : noun.other}`;
}

/** A resource as the pages name it. */
export function resourceName(r: Pick<IssuanceResource, 'display_name' | 'ref'>): string {
  return r.display_name || r.ref;
}

/** "Miro · Renaud Perso". */
export function accountLabel(
  account: Pick<IssuanceAccount, 'service_label' | 'display_name'>,
): string {
  return `${account.service_label} · ${account.display_name}`;
}

/** A label as a card shows it: the parts of `IssuanceLabel` and `MissionDetailLabel` it reads. */
export interface CardLabel {
  readonly name: string;
  readonly word: string;
  readonly builtin: 'root' | null;
  /** Its level decides no permission of the plugin (Stripe's root): there is nothing to allow. */
  readonly offers_nothing?: boolean;
  readonly resources: readonly Pick<
    IssuanceResource,
    'display_name' | 'ref' | 'stale' | 'self' | 'hidden'
  >[];
  readonly rights: readonly (Pick<LabelRight, 'risk_id' | 'gate' | 'quota'> & {
    /** Absent on a mission's line that counts over the mission's own period. */
    readonly period_seconds?: number;
  })[];
  /** Its rights per macro-action (`actionLinesOf`), catalog order: the groups of "Details". */
  readonly actions: readonly (Pick<LabelActionLine, 'id' | 'label' | 'risk_ids'> &
    Partial<Pick<LabelActionLine, 'description'>>)[];
}

/**
 * What a label holds today, in one line: "2 branches: main, dev"; "no branch today"; for the
 * built-in root label, the calls that name no resource. A resource its owner hid from new
 * missions is still reached, so it is counted, but never named: "3 branches: main, and 2
 * hidden from new missions".
 */
export function labelResourcesLine(noun: ServiceWord, label: CardLabel): string {
  if (label.builtin === 'root') return CARD_WORDS.rootLabelHolds(noun.one, label.word);
  const live = label.resources.filter((r) => !r.stale && !r.self);
  if (live.length === 0) return CARD_WORDS.noneToday(noun.one);
  const shown = live.filter((r) => !r.hidden);
  const hidden = live.length - shown.length;
  const head = nounCount(live.length, noun);
  if (shown.length === 0) return `${head}, ${CARD_WORDS.allHidden}`;
  const names = listed(shown.map(resourceName), 3);
  return hidden > 0 ? `${head}: ${names}, ${CARD_WORDS.andHidden(hidden)}` : `${head}: ${names}`;
}

/** What a label's row counts, as badges: what runs freely, what asks first, every action. */
export interface LabelBadges {
  readonly free: number;
  readonly ask: number;
  readonly total: number;
}

/** The badges of a label's row; `null` when it grants nothing yet. */
export function labelBadges(label: Pick<CardLabel, 'rights'>): LabelBadges | null {
  if (label.rights.length === 0) return null;
  const free = label.rights.filter((r) => r.gate === 'auto').length;
  return { free, ask: label.rights.length - free, total: label.rights.length };
}

/** "500 / day", "20 / hour", "5 / 30 days": a quota over its period; the number alone without one. */
export function limitLine(quota: number, periodSeconds: number | undefined): string {
  return periodSeconds === undefined
    ? formatNumber(quota)
    : CARD_WORDS.limitPer(formatNumber(quota), CARD_WORDS.period(periodSeconds));
}

/**
 * A label's rights grouped per macro-action, catalog order (spec §4.2), as `RightsGroups`
 * reads them: only the actions the label grants, groups with none left out. A right no
 * macro-action holds (a catalog that dropped it) falls in "Anything else", after the ones that
 * group has.
 */
export function labelDetails(
  risks: readonly Pick<CatalogRisk, 'risk_id' | 'label' | 'env'>[],
  label: Pick<CardLabel, 'rights' | 'actions'>,
): RightsGroup[] {
  return groupsOfLabel(risks, label, {
    id: ANYTHING_ELSE_MACRO_ACTION,
    label: CARD_WORDS.anythingElse,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// The mission page: the use of each label
// ─────────────────────────────────────────────────────────────────────────────

/** One right's use in its current period. */
export interface LineUsage {
  readonly riskId: RiskId;
  readonly label: string;
  readonly used: number;
  readonly quota: number;
  readonly gate: Gate;
}

/**
 * The line a gauge follows: the one closest to its limit (the highest share used; the larger
 * count on a tie), so that a near limit is never averaged away. `null` without lines.
 */
export function gaugeOf(lines: readonly LineUsage[]): LineUsage | null {
  let best: LineUsage | null = null;
  let bestShare = -1;
  for (const line of lines) {
    const share = line.quota <= 0 ? 1 : line.used / line.quota;
    if (share > bestShare || (share === bestShare && best !== null && line.used > best.used)) {
      best = line;
      bestShare = share;
    }
  }
  return best;
}

/** A right of a label as the mission page reads it: its quota, and what the mission has left. */
export interface RightUse {
  readonly risk_id: RiskId;
  readonly label: string;
  readonly gate: Gate;
  readonly quota: number;
  /** Left in the right's current period; `null` when the mission is not active. */
  readonly remaining: number | null;
}

/**
 * The use of each label a mission picks, by label name: per right, what the mission used in
 * that right's current period (its quota less what is left, never below zero; nothing while
 * the mission is not active).
 */
export function labelUse(
  labels: readonly { readonly name: string; readonly rights: readonly RightUse[] }[],
): Record<string, LineUsage[]> {
  return Object.fromEntries(
    labels.map((l) => [
      l.name,
      l.rights.map((r): LineUsage => ({
        riskId: r.risk_id,
        label: r.label,
        used: r.remaining === null ? 0 : Math.max(0, r.quota - r.remaining),
        quota: r.quota,
        gate: r.gate,
      })),
    ]),
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// The summary bar: what changed, before saving
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What changed between the screen as it opened and as it stands, one short phrase each:
 * "Name changed", "GitHub · acme added", "GitHub · acme: prod unticked".
 */
export function changeSummary(
  context: readonly IssuanceAccount[],
  before: FormState,
  after: FormState,
  keptExpiry: { readonly before: string | null; readonly after: string | null },
): string[] {
  const phrases: string[] = [];
  if (before.name.trim() !== after.name.trim()) phrases.push(CARD_WORDS.nameChanged);
  if (keptExpiry.before !== keptExpiry.after) phrases.push(CARD_WORDS.endChanged);
  const find = (id: string) => context.find((c) => c.id === id);
  const wordOf = (account: IssuanceAccount, name: string) =>
    account.labels.find((l) => l.name === name)?.word ?? name;
  for (const pick of before.accounts) {
    const account = find(pick.accountId);
    if (account && !after.accounts.some((a) => a.accountId === pick.accountId)) {
      phrases.push(CARD_WORDS.accountRemoved(accountLabel(account)));
    }
  }
  for (const pick of after.accounts) {
    const account = find(pick.accountId);
    if (!account) continue;
    const old = before.accounts.find((a) => a.accountId === pick.accountId);
    if (!old) {
      phrases.push(CARD_WORDS.accountAdded(accountLabel(account)));
      continue;
    }
    const ticked = pick.labels
      .filter((n) => !old.labels.includes(n))
      .map((n) => wordOf(account, n));
    const unticked = old.labels
      .filter((n) => !pick.labels.includes(n))
      .map((n) => wordOf(account, n));
    if (ticked.length > 0) {
      phrases.push(CARD_WORDS.labelsTicked(accountLabel(account), listed(ticked, 3)));
    }
    if (unticked.length > 0) {
      phrases.push(CARD_WORDS.labelsUnticked(accountLabel(account), listed(unticked, 3)));
    }
  }
  return phrases;
}
