/**
 * What a mission card shows, read from its state — pure, so the screen's words and
 * counts are unit-tested without a browser (spec §4.2; risk model §4.6, §4.7; ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 *
 * Every word a card prints comes from a field every plugin declares or from a
 * generic word of the gateway: the word of the level its plugin grants ("boards", else
 * "resources"), the catalog's macro-action and risk labels, the data model's plane
 * slugs, the resources' labels, the trust level labels, and "Custom",
 * "never in <env>", "future", "Check now". Nothing here is written for one service.
 *
 * The creation/edit screen and the mission page draw the same cards from these
 * functions: the page is the screen frozen, plus the use of the period.
 */
import { carriesUserLabel, isUnlabelled } from '@/lib/labels/labels';
import type { ServiceWord } from '@vaubaan/plugin-sdk';
import type { Gate, RiskId } from '@vaubaan/shared';

import { isResolvable } from '@/lib/missions/catalog-view';
import { expandMacroAction, rowsOf, type TrustLevel } from '@/lib/missions/macro-actions';
import type { CatalogRisk, IssuanceAccount, IssuanceResource } from '@/lib/missions/model';
import { needsServiceLabel } from '@/lib/missions/preview';
import type { RiskPlanes } from '@/lib/services/planes';
import {
  CARD_WORDS,
  formatNumber,
  listed,
  TRUST_LEVEL_CUSTOM,
  TRUST_LEVEL_LABELS,
} from '@/lib/vocabulary';

import {
  accountWithoutResources,
  actionEntries,
  cardResources,
  levelEntries,
  OUTSIDE_AUTHORITY,
  sameEntries,
  type CardState,
  type EntryState,
  type FormState,
} from '../new/form-state';

// ─────────────────────────────────────────────────────────────────────────────
// Generic words of a card
// ─────────────────────────────────────────────────────────────────────────────

/** A card's level as its segment names it. */
export type CardLevel = TrustLevel | 'custom';

export function levelLabel(level: CardLevel): string {
  return level === 'custom' ? TRUST_LEVEL_CUSTOM : TRUST_LEVEL_LABELS[level];
}

/** "2 boards", "1 board". */
export function nounCount(n: number, noun: ServiceWord): string {
  return `${formatNumber(n)} ${n === 1 ? noun.one : noun.other}`;
}

/** A resource as the pages name it. */
export function resourceName(r: Pick<IssuanceResource, 'display_name' | 'ref'>): string {
  return r.display_name || r.ref;
}

/** How a person reads a label of the account: the service's word, else its name. */
export function labelWordOn(account: Pick<IssuanceAccount, 'labels'>, name: string): string {
  return account.labels.find((label) => label.name === name)?.word ?? name;
}

/**
 * The listed items a label reaches today: the ones carrying it, or every one for a label
 * the plugin reads on the call's path (Vercel's preview is on every project). Pure.
 */
export function itemsWithLabel(
  account: Pick<IssuanceAccount, 'labels' | 'resources'>,
  name: string,
): IssuanceResource[] {
  const onPath = account.labels.some((label) => label.name === name && label.on_path);
  const reaches = (r: IssuanceResource): boolean => {
    if (isUnlabelled(name)) return !carriesUserLabel(r.labels, account.labels);
    return onPath || r.labels.includes(name);
  };
  return account.resources.filter((r) => !r.stale && !r.self && reaches(r));
}

/** The unlabelled items as a card names them: "unlabelled", or every item while none is labelled. */
function unlabelledWord(account: Pick<IssuanceAccount, 'labels'>): {
  readonly word: string;
  readonly every: boolean;
} {
  return { word: 'unlabelled', every: !account.labels.some((l) => l.kind === 'user') };
}

/** The items a card reaches today: its label's matches, then the items it names. Pure. */
export function itemsToday(
  account: Pick<IssuanceAccount, 'labels' | 'resources'>,
  card: Pick<CardState, 'label' | 'resourceIds'>,
): IssuanceResource[] {
  const named = cardResources(account, card);
  const matched = card.label === null ? [] : itemsWithLabel(account, card.label);
  return [...matched, ...named].filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i);
}

/**
 * What a card holds, in one line: what was ticked, "now and later", then today's matches
 * ("every preview project, now and later · today web, api"); "2 boards: Unizic, Roadmap
 * Q1" for items by name; "the account itself" for an account that lists no item.
 */
export function holdingLine(
  account: Pick<IssuanceAccount, 'labels' | 'resources' | 'resource_noun'>,
  card: Pick<CardState, 'label' | 'resourceIds' | 'gone'>,
  accountItself = false,
): string {
  const noun = account.resource_noun;
  const all = cardResources(account, card);
  const named = all.filter((r) => !r.stale);
  const gone = all.length - named.length + (card.gone ?? 0);
  if (card.label === null && named.length === 0 && gone > 0) {
    return CARD_WORDS.onlyGone(noun.other);
  }
  if (card.label === null) {
    if (named.length === 0) {
      return accountItself ? CARD_WORDS.accountItself : CARD_WORDS.holdsNothing(noun.other);
    }
    return `${nounCount(named.length, noun)}: ${listed(named.map(resourceName), 3)}`;
  }
  const held = isUnlabelled(card.label)
    ? unlabelledWord(account)
    : account.labels.find((l) => l.name === card.label);
  const head = CARD_WORDS.everyLabel(
    held?.word ?? labelWordOn(account, card.label),
    noun,
    held?.every === true,
  );
  const also = named.length > 0 ? `, and ${listed(named.map(resourceName), 3)}` : '';
  const today = itemsToday(account, card);
  return `${head}${also} · ${
    today.length > 0 ? `today ${listed(today.map(resourceName), 3)}` : CARD_WORDS.noneToday
  }`;
}

/**
 * True when the card names its environment in its head: the service has permissions
 * that depend on an environment read from resource labels (`needsServiceLabel`). A
 * service that reads it from the call itself, or has none, shows no badge.
 */
export function showsEnv(account: Pick<IssuanceAccount, 'risks' | 'label_on_call'>): boolean {
  return needsServiceLabel(account);
}

/**
 * What a card adds to the account's name where two cards of one account must read apart
 * (an aria label): the word of the label it holds, else of its items' service label.
 */
export function cardGroup(
  account: Pick<IssuanceAccount, 'labels'>,
  card: Pick<CardState, 'env' | 'label'>,
): string | null {
  const name = card.label ?? card.env;
  if (name === null) return null;
  return isUnlabelled(name) ? 'unlabelled' : labelWordOn(account, name);
}

/** "Miro · Renaud Perso". */
export function accountLabel(
  account: Pick<IssuanceAccount, 'service_label' | 'display_name'>,
): string {
  return `${account.service_label} · ${account.display_name}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// The rows of a card: one per macro-action
// ─────────────────────────────────────────────────────────────────────────────

/** A line of a macro-action as a card holds it. */
export interface ActionLine {
  readonly risk: CatalogRisk;
  readonly entry: EntryState;
}

export interface ActionRow {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  /** The segment lit: a level, Custom, or `null` when not ticked. */
  readonly level: CardLevel | null;
  /** The trust level stored with the card (Custom's starting level); `null` when not ticked. */
  readonly storedLevel: TrustLevel | null;
  /** Its lines on the card, catalog order. */
  readonly lines: readonly ActionLine[];
  readonly free: number;
  readonly asks: number;
  /** Permissions of it that could be given on this card and are not. */
  readonly leftOut: readonly CatalogRisk[];
  /** Nothing of it can be given on this card: its row cannot be ticked. */
  readonly empty: boolean;
}

function lineOf(card: Pick<CardState, 'entries'>) {
  return (risk: CatalogRisk): ActionLine[] => {
    const entry = card.entries[risk.risk_id];
    return entry ? [{ risk, entry }] : [];
  };
}

/** Why a permission cannot be given on a card, or `null`. */
export function unavailableOn(
  account: Pick<IssuanceAccount, 'authority' | 'label_on_call'>,
  risk: Pick<CatalogRisk, 'risk_id' | 'env' | 'qualified_by'>,
  resources: readonly Pick<IssuanceResource, 'env'>[],
): string | null {
  if (!account.authority.includes(risk.risk_id)) return OUTSIDE_AUTHORITY;
  if (!isResolvable(risk, account, resources))
    return `nothing labelled ${risk.env ?? ''} on the card`;
  return null;
}

/**
 * The rows of a card's macro-action that belong to its environment: account-wide
 * ones, the ones qualified with the card's environment (every environment when
 * the plugin reads it from the call), and the ones an owner's label qualifies (Gmail's
 * correspondents: the macro-action is offered once per label).
 */
function rowsOnCard(
  account: Pick<IssuanceAccount, 'risks' | 'label_on_call'>,
  card: Pick<CardState, 'env'>,
  action: Parameters<typeof rowsOf>[1],
): CatalogRisk[] {
  return rowsOf(account, action).filter(
    (risk) =>
      risk.env === null ||
      risk.qualified_by !== undefined ||
      account.label_on_call ||
      risk.env === card.env,
  );
}

/** One row per macro-action of the account, with what the card holds of it. */
export function actionRows(account: IssuanceAccount, card: CardState): ActionRow[] {
  const resources = cardResources(account, card);
  return account.macro_actions.map((action) => {
    const storedLevel = card.trustLevels[action.id] ?? null;
    const own = actionEntries(account, card, action.id);
    const lines = rowsOf(account, action).flatMap(lineOf(card));
    const level: CardLevel | null =
      storedLevel !== null && sameEntries(own, levelEntries(account, card, action.id, storedLevel))
        ? storedLevel
        : lines.length > 0
          ? 'custom'
          : null;
    const free = lines.filter((line) => line.entry.gate === 'auto').length;
    const leftOut = rowsOnCard(account, card, action).filter(
      (risk) =>
        card.entries[risk.risk_id] === undefined &&
        unavailableOn(account, risk, resources) === null &&
        !risk.deprecated,
    );
    return {
      id: action.id,
      label: action.label,
      description: action.description,
      level,
      storedLevel: level === null ? null : storedLevel,
      lines,
      free,
      asks: lines.length - free,
      leftOut,
      empty:
        level === null &&
        expandMacroAction(account, action, 'autonomous', resources).lines.length === 0,
    };
  });
}

/** "5 permissions · 3 run freely · 2 ask you": the foot of a card. */
export interface CardDigest {
  readonly total: number;
  readonly free: number;
  readonly asks: number;
}

export function cardDigest(rows: readonly ActionRow[]): CardDigest {
  const free = rows.reduce((n, row) => n + row.free, 0);
  const asks = rows.reduce((n, row) => n + row.asks, 0);
  return { total: free + asks, free, asks };
}

// ─────────────────────────────────────────────────────────────────────────────
// Custom: the permissions of one macro-action, one by one
// ─────────────────────────────────────────────────────────────────────────────

/** What a permission does on the card: runs freely, asks first, or is left out. */
export type Behaviour = 'free' | 'ask' | 'out';

export function behaviourOf(entry: EntryState | null | undefined): Behaviour {
  if (!entry) return 'out';
  return entry.gate === 'approval' ? 'ask' : 'free';
}

export function gateOf(behaviour: Exclude<Behaviour, 'out'>): Gate {
  return behaviour === 'ask' ? 'approval' : 'auto';
}

export interface CustomRow {
  readonly risk: CatalogRisk;
  /** The planes of its catalog entry (data model slugs); empty when the model has one. */
  readonly planes: readonly string[];
  /** Why it cannot be given on this card, or `null`. */
  readonly unavailable: string | null;
}

/** A permission of the macro-action the catalog does not accept in the card's environment. */
export interface NeverRow {
  readonly baseId: RiskId;
  readonly label: string;
  readonly planes: readonly string[];
}

export interface CustomView {
  readonly rows: readonly CustomRow[];
  /** "never in <env>": listed, never offered. */
  readonly never: readonly NeverRow[];
  /** The plane chips: every slug some row carries, with how many rows; empty without planes. */
  readonly planes: readonly { readonly slug: string; readonly count: number }[];
}

/** The content of the Custom modal (and of the (i) of a row) for one macro-action of a card. */
export function customView(
  account: IssuanceAccount,
  card: CardState,
  actionId: string,
  planes: RiskPlanes | null,
): CustomView {
  const action = account.macro_actions.find((a) => a.id === actionId);
  if (!action) return { rows: [], never: [], planes: [] };
  const resources = cardResources(account, card);
  const planesOf = (baseId: RiskId): readonly string[] => planes?.by_risk[baseId] ?? [];
  const rows = rowsOnCard(account, card, action)
    .filter((risk) => !risk.deprecated || card.entries[risk.risk_id] !== undefined)
    .map((risk) => ({
      risk,
      planes: planesOf(risk.base_id),
      unavailable: unavailableOn(account, risk, resources),
    }));
  const env = card.env;
  const never: NeverRow[] = [];
  if (env !== null && !account.label_on_call) {
    const shown = new Set(rows.map((row) => row.risk.base_id));
    const variants = rowsOf(account, action);
    for (const entry of action.entries) {
      if (shown.has(entry.risk_id)) continue;
      const first = variants.find((risk) => risk.base_id === entry.risk_id);
      if (!first || first.env === null) continue;
      never.push({ baseId: entry.risk_id, label: first.label, planes: planesOf(entry.risk_id) });
    }
  }
  const counts = new Map<string, number>();
  for (const p of [...rows.map((r) => r.planes), ...never.map((n) => n.planes)]) {
    for (const slug of p) counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  const ordered = planes ? planes.planes.filter((slug) => counts.has(slug)) : [];
  return {
    rows,
    never,
    planes: ordered.map((slug) => ({ slug, count: counts.get(slug) ?? 0 })),
  };
}

/** The lines of a macro-action as the modal starts with them: the card's, else none. */
export function customDraftOf(
  card: Pick<CardState, 'entries'>,
  view: CustomView,
): Record<RiskId, EntryState | null> {
  return Object.fromEntries(
    view.rows.map((row) => [row.risk.risk_id, card.entries[row.risk.risk_id] ?? null]),
  );
}

/** "Start from" a level: the lines it writes on the card, every other row left out. */
export function startFrom(
  account: IssuanceAccount,
  card: CardState,
  actionId: string,
  view: CustomView,
  level: TrustLevel,
): Record<RiskId, EntryState | null> {
  const written = levelEntries(account, card, actionId, level);
  return Object.fromEntries(
    view.rows.map((row) => [row.risk.risk_id, written[row.risk.risk_id] ?? null]),
  );
}

/** The level a modal's lines fall back on exactly, if any: Apply then lights it, not Custom. */
export function levelMatching(
  account: IssuanceAccount,
  card: CardState,
  actionId: string,
  lines: Readonly<Record<RiskId, EntryState | null>>,
  levels: readonly TrustLevel[],
): TrustLevel | null {
  const kept = Object.fromEntries(
    Object.entries(lines).filter((pair): pair is [RiskId, EntryState] => pair[1] !== null),
  );
  return (
    levels.find((level) => sameEntries(kept, levelEntries(account, card, actionId, level))) ?? null
  );
}

/** The account reached as itself: it lists no item, and a card of it holds none. */
export function reachesAccountItself(account: IssuanceAccount, card: CardState): boolean {
  return accountWithoutResources(account) && card.resourceIds.length === 0 && card.label === null;
}

// ─────────────────────────────────────────────────────────────────────────────
// The mission page: today's use per macro-action
// ─────────────────────────────────────────────────────────────────────────────

/** One line's use in the current period. */
export interface LineUsage {
  readonly riskId: RiskId;
  readonly label: string;
  readonly used: number;
  readonly quota: number;
  readonly gate: Gate;
}

/**
 * The line a macro-action's gauge follows: the one closest to its limit (the highest
 * share used; the larger count on a tie), so that a near limit is never averaged away.
 * `null` without lines.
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

// ─────────────────────────────────────────────────────────────────────────────
// The summary bar: what changed, before saving
// ─────────────────────────────────────────────────────────────────────────────

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

function levelsOf(
  account: IssuanceAccount,
  card: CardState,
): ReadonlyMap<string, { readonly level: CardLevel | null; readonly lines: string }> {
  return new Map(
    actionRows(account, card).map((row) => [
      row.id,
      { level: row.level, lines: JSON.stringify(row.lines.map((l) => [l.risk.risk_id, l.entry])) },
    ]),
  );
}

/**
 * What changed between the screen as it opened and as it stands, one short phrase
 * each, at the level of the cards: "Draw Careful → Trusting", "Comment removed",
 * "Miro · Perso added". The confirmation lists every permission afterwards.
 */
export function changeSummary(
  context: readonly IssuanceAccount[],
  before: FormState,
  after: FormState,
  keptExpiry: { readonly before: string | null; readonly after: string | null },
): string[] {
  const phrases: string[] = [];
  if (before.name.trim() !== after.name.trim()) phrases.push('Name changed');
  if (keptExpiry.before !== keptExpiry.after) phrases.push('End date changed');
  const several = after.cards.length > 1 || before.cards.length > 1;
  const find = (id: string) => context.find((c) => c.id === id);
  const prefix = (account: IssuanceAccount) => (several ? `${account.service_label} · ` : '');
  for (const card of before.cards) {
    const account = find(card.accountId);
    if (account && !after.cards.some((c) => c.key === card.key)) {
      phrases.push(`${accountLabel(account)} removed`);
    }
  }
  for (const card of after.cards) {
    const account = find(card.accountId);
    if (!account) continue;
    const old = before.cards.find((c) => c.key === card.key);
    if (!old) {
      phrases.push(`${accountLabel(account)} added`);
      continue;
    }
    if (!sameIds(old.resourceIds, card.resourceIds) || old.label !== card.label) {
      phrases.push(`${prefix(account)}${account.resource_noun.other} changed`);
    }
    const was = levelsOf(account, old);
    const now = levelsOf(account, card);
    for (const action of account.macro_actions) {
      const a = was.get(action.id);
      const b = now.get(action.id);
      if (!a || !b) continue;
      const name = `${prefix(account)}${action.label}`;
      if (a.level === null && b.level !== null) phrases.push(`${name} added`);
      else if (a.level !== null && b.level === null) phrases.push(`${name} removed`);
      else if (a.level !== null && b.level !== null && a.level !== b.level) {
        phrases.push(`${name} ${levelLabel(a.level)} → ${levelLabel(b.level)}`);
      } else if (a.lines !== b.lines) phrases.push(`${name} changed`);
    }
  }
  return phrases;
}
