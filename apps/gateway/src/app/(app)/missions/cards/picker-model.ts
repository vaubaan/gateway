/**
 * Step 2 of "+ Add an account" (or "Change"), pure (intent
 * scope-a-mission-with-my-own-labels, "Choose what a mission may touch, by label or by
 * name"): a card holds a label of the account now and later ("Every dev branch, now and
 * later"), the unlabelled items ("Every unlabelled branch, now and later"), items by name, or
 * both. Nothing is ticked in advance but a GitHub account's unlabelled items (`defaultPick`). An item a label above
 * already brings in reads "included above"; one that another card of the mission holds
 * reads "in another card"; one that would break a "Never in the same mission" rule of the
 * account, with what the mission already holds there, is greyed with the rule in plain
 * words ("you cannot mix stable and dev"), the sentence the server refuses with.
 */
import { isUnlabelled, UNLABELLED } from '@/lib/labels/labels';
import { ruleSentence } from '@/lib/labels/labels';
import type { IssuanceAccount, IssuanceLabel, IssuanceResource } from '@/lib/missions/model';
import { CARD_WORDS } from '@/lib/vocabulary';

import { cardsOf, type CardState, type FormState } from '../new/form-state';
import { itemsWithLabel } from './card-model';

/** What the step holds while the person ticks. */
export interface Picked {
  readonly label: string | null;
  readonly resourceIds: readonly string[];
}

export const NOTHING_PICKED: Picked = { label: null, resourceIds: [] };

/**
 * The unlabelled items as the picker offers them, beside the account's labels: "Every
 * unlabelled branch, now and later", or "Every branch" while the account has no label of
 * its own. Pure.
 */
export function unlabelledChoice(account: Pick<IssuanceAccount, 'labels'>): IssuanceLabel {
  const none = !account.labels.some((l) => l.kind === 'user');
  return {
    name: UNLABELLED,
    word: 'unlabelled',
    kind: 'user',
    level: '',
    on_path: false,
    ...(none ? { every: true } : {}),
  };
}

/**
 * What a new card of the account starts with: its unlabelled items, now and later, where
 * they are held by default (`unlabelled.by_default`, every service) and it is the account's
 * first card in the mission; else nothing. A second card is the creator splitting the
 * account: its unlabelled items may overlap the first card's (a service label such as
 * Supabase's `staging` leaves its items unlabelled), so nothing is ticked for them (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-10). Pure.
 */
export function defaultPick(
  account: Pick<IssuanceAccount, 'id' | 'unlabelled'>,
  state: Pick<FormState, 'cards'>,
): Picked {
  if (account.unlabelled?.by_default !== true) return NOTHING_PICKED;
  const anotherCard = state.cards.some((c) => c.accountId === account.id);
  return anotherCard ? NOTHING_PICKED : { label: UNLABELLED, resourceIds: [] };
}

/** A label offered "now and later". */
export interface PickerLabel {
  readonly label: IssuanceLabel;
  /** How many listed items it reaches today. */
  readonly today: number;
  /** Why it cannot be ticked (another card holds it, a rule); `null` when it can. */
  readonly blocked: string | null;
}

/** An item offered by name. */
export interface PickerItem {
  readonly resource: IssuanceResource;
  /** The label ticked above brings it in already. */
  readonly included: boolean;
  /** Why it cannot be ticked (another card holds it, a rule); `null` when it can. */
  readonly blocked: string | null;
}

export interface PickerView {
  readonly labels: readonly PickerLabel[];
  /** The listed items: neither hidden from new missions, nor stale, nor the instance's own. */
  readonly items: readonly PickerItem[];
  /** The items hidden from new missions: listed collapsed, never ticked in advance. */
  readonly hidden: readonly PickerItem[];
  /** The account's rules, each in plain words. */
  readonly rules: readonly string[];
  /** The items the pick reaches today. */
  readonly today: number;
}

function carries(
  account: Pick<IssuanceAccount, 'labels' | 'resources'>,
  label: string,
  item: IssuanceResource,
): boolean {
  return itemsWithLabel(account, label).some((r) => r.id === item.id);
}

/** The labels a card holds on the account now: the one it holds, and its items' labels. */
function namesOf(account: IssuanceAccount, held: Picked): Set<string> {
  // The unlabelled items carry no label a rule could name.
  const names = new Set<string>(
    held.label === null || isUnlabelled(held.label) ? [] : [held.label],
  );
  for (const r of account.resources) {
    if (held.resourceIds.includes(r.id)) for (const name of r.labels) names.add(name);
  }
  return names;
}

/** The first rule `names` breaks that involves one of `adding`, as its sentence; `null` when none. */
function brokenBy(
  account: IssuanceAccount,
  names: ReadonlySet<string>,
  adding: readonly string[],
): string | null {
  for (const rule of account.rules) {
    const together = rule.labels.filter((name) => names.has(name));
    if (together.length >= 2 && together.some((name) => adding.includes(name))) {
      return ruleSentence(together, account.labels);
    }
  }
  return null;
}

/** What step 2 shows for `pick`, with the other cards of the mission on this account. Pure. */
export function pickerView(
  account: IssuanceAccount,
  state: Pick<FormState, 'cards'>,
  editingKey: string | null,
  pick: Picked,
): PickerView {
  const others = cardsOf(state, account.id).filter((card) => card.key !== editingKey);
  const labelsElsewhere = new Set(others.flatMap((card) => (card.label ? [card.label] : [])));
  // An item another card names, or brings in by the label it holds.
  const heldElsewhere = new Set([
    ...others.flatMap((card) => card.resourceIds),
    ...[...labelsElsewhere].flatMap((name) => itemsWithLabel(account, name).map((r) => r.id)),
  ]);
  // What the mission holds on the account apart from this card.
  const around = new Set<string>();
  for (const card of others) for (const name of namesOf(account, card)) around.add(name);

  const listed = account.resources.filter((r) => !r.stale && !r.self);
  const offered = account.unlabelled ? [unlabelledChoice(account)] : [];
  const labels = [...offered, ...account.labels].map((label): PickerLabel => {
    const names = new Set([
      ...around,
      ...namesOf(account, { label: null, resourceIds: pick.resourceIds }),
      label.name,
    ]);
    return {
      label,
      today: itemsWithLabel(account, label.name).length,
      blocked: labelsElsewhere.has(label.name)
        ? CARD_WORDS.inAnotherCard
        : brokenBy(account, names, [label.name]),
    };
  });

  const current = new Set([...around, ...namesOf(account, pick)]);
  const itemOf = (resource: IssuanceResource): PickerItem => {
    const included = pick.label !== null && carries(account, pick.label, resource);
    if (heldElsewhere.has(resource.id)) {
      return { resource, included, blocked: CARD_WORDS.inAnotherCard };
    }
    if (included || pick.resourceIds.includes(resource.id)) {
      return { resource, included, blocked: null };
    }
    const names = new Set([...current, ...resource.labels]);
    return { resource, included, blocked: brokenBy(account, names, resource.labels) };
  };

  const reached = new Set([
    ...(pick.label === null ? [] : itemsWithLabel(account, pick.label).map((r) => r.id)),
    ...pick.resourceIds,
  ]);
  return {
    labels,
    items: listed.filter((r) => !r.hidden).map(itemOf),
    hidden: listed.filter((r) => r.hidden).map(itemOf),
    rules: account.rules.map((rule) => ruleSentence(rule.labels, account.labels)),
    today: reached.size,
  };
}

/** Whether the pick can make a card: a label, an item, or an account that lists none. Pure. */
export function pickReady(account: Pick<IssuanceAccount, 'resources'>, pick: Picked): boolean {
  return pick.label !== null || pick.resourceIds.length > 0 || account.resources.length === 0;
}

/** A card's pick, to reopen step 2 on it ("Change"). */
export function pickOf(card: Pick<CardState, 'label' | 'resourceIds'>): Picked {
  return { label: card.label, resourceIds: card.resourceIds };
}
