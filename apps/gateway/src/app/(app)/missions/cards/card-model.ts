/**
 * What an account card of a mission shows, read from its labels — pure, so the screen's words
 * and counts are unit-tested without a browser (spec §4.2; ADR
 * each-label-carries-its-rights-a-mission-picks-labels).
 *
 * A card is one account; each label of it reads its resources today and, read-only, its rights
 * in one line (what runs freely, what asks first). Every word comes from a field every plugin
 * declares or from a generic word of the gateway: the resource noun, the label's word, the
 * catalog's risk labels. Nothing here is written for one service.
 *
 * The creation/edit screen and the mission page draw the same cards from these functions: the
 * page is the screen read-only, plus the mission's use of each label.
 */
import type { ServiceWord } from '@vaubaan/plugin-sdk';
import type { Gate, RiskId } from '@vaubaan/shared';

import type {
  CatalogRisk,
  IssuanceAccount,
  IssuanceResource,
  LabelActionLine,
  LabelRight,
} from '@/lib/missions/model';
import { CARD_WORDS, formatNumber, listed, TRUST_LEVEL_LABELS } from '@/lib/vocabulary';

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
  readonly builtin: 'account' | 'open' | null;
  readonly resources: readonly Pick<
    IssuanceResource,
    'display_name' | 'ref' | 'stale' | 'self' | 'hidden'
  >[];
  readonly rights: readonly Pick<LabelRight, 'risk_id' | 'gate'>[];
  /** Its rights per macro-action (`actionLinesOf`): what the card reads, one line each. */
  readonly actions: readonly Pick<LabelActionLine, 'id' | 'label' | 'trust_level' | 'asks_first'>[];
}

/**
 * What a label holds today, in one line: "2 branches: main, dev"; "no branch today"; for the
 * built-in "account" label, the calls that name no resource. A resource its owner hid from new
 * missions is still reached, so it is counted, but never named: "3 branches: main, and 2
 * hidden from new missions".
 */
export function labelResourcesLine(noun: ServiceWord, label: CardLabel): string {
  if (label.builtin === 'account') return CARD_WORDS.accountLabelHolds(noun.one);
  const live = label.resources.filter((r) => !r.stale && !r.self);
  if (live.length === 0) return CARD_WORDS.noneToday(noun.one);
  const shown = live.filter((r) => !r.hidden);
  const hidden = live.length - shown.length;
  const head = nounCount(live.length, noun);
  if (shown.length === 0) return `${head}, ${CARD_WORDS.allHidden}`;
  const names = listed(shown.map(resourceName), 3);
  return hidden > 0 ? `${head}: ${names}, ${CARD_WORDS.andHidden(hidden)}` : `${head}: ${names}`;
}

/** What a label lets a mission do, counted: what runs freely, and what asks first by name. */
export interface RightsDigest {
  readonly free: number;
  /** The actions that ask first, catalog order: their catalog label, or their id once retired. */
  readonly asks: readonly { readonly risk_id: RiskId; readonly label: string }[];
}

export function rightsDigest(
  risks: readonly Pick<CatalogRisk, 'risk_id' | 'label'>[],
  label: Pick<CardLabel, 'rights'>,
): RightsDigest {
  const gateOf = new Map<RiskId, Gate>(label.rights.map((r) => [r.risk_id, r.gate]));
  const known = new Set(risks.map((r) => r.risk_id));
  const asks = [
    ...risks
      .filter((r) => gateOf.get(r.risk_id) === 'approval')
      .map((r) => ({ risk_id: r.risk_id, label: r.label })),
    // A right the catalog no longer words is still the label's: named by its id.
    ...label.rights
      .filter((r) => r.gate === 'approval' && !known.has(r.risk_id))
      .map((r) => ({ risk_id: r.risk_id, label: r.risk_id })),
  ];
  return { free: label.rights.filter((r) => r.gate === 'auto').length, asks };
}

/** The most actions that ask first a rights line names; the others are counted. */
export const RIGHTS_LINE_NAMED = 4;

/**
 * One line of a label's rights, read-only, in parts the card draws (spec §4.2): `head` is the
 * macro-action and the trust level its owners gave it, or "set by hand" ("Read: Careful"); on a
 * label whose rights no macro-action holds (a catalog that dropped them), what runs freely
 * ("4 actions run freely"), `null` when nothing does. Each action that asks first is a link to
 * its catalog entry.
 */
export interface RightsLine {
  readonly head: string | null;
  /** The actions that ask first named on the line, at most `RIGHTS_LINE_NAMED`. */
  readonly asks: RightsDigest['asks'];
  /** The actions that ask first left unnamed: "and 2 more". */
  readonly more: number;
}

function named(asks: RightsDigest['asks']): Pick<RightsLine, 'asks' | 'more'> {
  return {
    asks: asks.slice(0, RIGHTS_LINE_NAMED),
    more: Math.max(0, asks.length - RIGHTS_LINE_NAMED),
  };
}

/**
 * The rights of a label, one line per macro-action ("Read: Careful", "Change: Trusting · Asks
 * first: Merge"); `null` when the label grants nothing yet.
 */
export function labelRightsLines(
  risks: readonly Pick<CatalogRisk, 'risk_id' | 'label'>[],
  label: Pick<CardLabel, 'rights' | 'actions'>,
): RightsLine[] | null {
  if (label.rights.length === 0) return null;
  if (label.actions.length === 0) {
    const { free, asks } = rightsDigest(risks, label);
    return [{ head: free > 0 ? CARD_WORDS.runFreely(free) : null, ...named(asks) }];
  }
  const nameOf = new Map(risks.map((r) => [r.risk_id, r.label] as const));
  return label.actions.map((action) => ({
    head: `${action.label}: ${
      action.trust_level ? TRUST_LEVEL_LABELS[action.trust_level] : CARD_WORDS.setByHand
    }`,
    ...named(action.asks_first.map((id) => ({ risk_id: id, label: nameOf.get(id) ?? id }))),
  }));
}

/** A rights line as plain text, as the card reads it: "Change: set by hand · Asks first: X". */
export function rightsLineText(line: RightsLine): string {
  const asks =
    line.asks.length === 0
      ? null
      : `${CARD_WORDS.asksFirst}: ${line.asks.map((a) => a.label).join(', ')}${
          line.more > 0 ? ` ${CARD_WORDS.andMore(line.more)}` : ''
        }`;
  return [line.head, asks].filter((part) => part !== null).join(' · ');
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
