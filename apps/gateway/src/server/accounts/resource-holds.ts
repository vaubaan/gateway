/**
 * What becomes of a resource a rule matches later (risk model §4.7 "Future resources"; intent
 * "Choose what becomes of a resource a rule will match later"), pure. A rule's choice is read
 * once, when the resource is first recorded (a discovery or a mission's creating call inserts
 * its row): `auto` places it as the rules say, `never` and `approval` write a hold that keeps
 * it in "no label", naming the rule. Placement stays a reading of the rules at each call
 * (`resourcesByLabel`), the holds read with them; nothing is written when a page or a call
 * reads it.
 */
import type { PathsDeclaration } from '@vaubaan/plugin-sdk';

import { sortingRuleSentence, type FieldWord } from '../../lib/labels/rule-sentence';
import { resourceNounOf } from '../../lib/services/resource-noun';
import { catchingRule, placesByHand } from '../../lib/labels/sorting';
import { isSelfResource, type SelfResource } from '../config';
import type { Store } from '../store';
import { NO_NOTIFICATIONS, type NotificationEvents } from '../notifications/events';
import type { FirstSight } from '../store/repositories/accounts';
import type { AccountSorting } from '../store/repositories/account-sorting';
import type { HoldInput } from '../store/repositories/resource-holds';
import type { AccountResourceRecord } from '../store/types';
import { fieldsOfResource, rulesOf } from './label-placement';

/** The resources of an account its holds keep out of every label. */
export function heldResourceIds(sorting: AccountSorting): ReadonlySet<string> {
  return new Set(sorting.holds.map((h) => h.resourceId));
}

/** How a person reads each field a rule may test, for the sentence a hold keeps. */
function fieldWords(paths: PathsDeclaration | null): FieldWord[] {
  return [
    { name: 'name', word: paths?.nameWord ?? 'name' },
    ...(paths?.ruleFields ?? []).map((f) => ({ name: f.name, word: f.word })),
  ];
}

/**
 * The hold a resource seen for the first time gets: `null` when the rule that catches it says
 * `auto`, puts it in no label, or none catches it; the instance's own resources are never held
 * (they stay out of every label already).
 */
export function holdAtFirstSight(
  paths: PathsDeclaration | null,
  sorting: AccountSorting,
  resource: AccountResourceRecord,
  isSelf: (r: AccountResourceRecord) => boolean,
): HoldInput | null {
  if (resource.staleSince !== null || isSelf(resource)) return null;
  const index = catchingRule(rulesOf(sorting, paths), fieldsOfResource(paths, resource));
  const rule = sorting.rules[index];
  if (!rule || rule.labelId === null || rule.future === 'auto') return null;
  const label = sorting.labels.find((l) => l.id === rule.labelId);
  return {
    resourceId: resource.id,
    accountId: resource.accountId,
    labelId: rule.labelId,
    ruleSentence: sortingRuleSentence(
      rule,
      label?.name ?? null,
      fieldWords(paths),
      resourceNounOf(paths ? { paths } : null).other,
    ),
    state: rule.future === 'never' ? 'never' : 'asked',
  };
}

/**
 * The held resources a user put in a label by hand with this save: the rule that catches
 * each now is an exact rule on it alone, `auto`, into a label (spec §4.2, "a resource ticked by
 * hand is saved as an exact-name rule"). Any other edit, reorder or rename leaves holds alone.
 */
export function releasedByHand(
  paths: PathsDeclaration | null,
  sorting: AccountSorting,
  resources: readonly AccountResourceRecord[],
): string[] {
  const held = heldResourceIds(sorting);
  const rules = rulesOf(sorting, paths);
  return resources.flatMap((resource) => {
    if (!held.has(resource.id)) return [];
    const rule = sorting.rules[catchingRule(rules, fieldsOfResource(paths, resource))];
    return rule !== undefined && placesByHand(rule, resource) ? [resource.id] : [];
  });
}

/**
 * The hook a discovery or a creating call hands the store (`syncDiscoveredResources`,
 * `upsertDiscoveredResources`): run in the transaction that inserts a row, it writes the
 * hold the catching rule's choice asks for. The sorting is read in that transaction, once.
 */
export function holdsAtFirstSight(
  store: Pick<Store, 'accountSorting' | 'resourceHolds'>,
  account: { readonly id: string; readonly service: string },
  paths: PathsDeclaration | null,
  selfResources: readonly Pick<SelfResource, 'service' | 'ref'>[],
  notifications: Pick<NotificationEvents, 'placementAsked'> = NO_NOTIFICATIONS,
): FirstSight {
  let sorting: AccountSorting | null = null;
  const isSelf = (r: AccountResourceRecord) =>
    isSelfResource(selfResources, account.service, r.ref);
  return (resource) => {
    sorting ??= store.accountSorting.sortingOf(account.id);
    const hold = holdAtFirstSight(paths, sorting, resource, isSelf);
    if (!hold) return;
    store.resourceHolds.write(hold);
    // The users it rings hear of it once the transaction ended (it is synchronous): the
    // dispatch reads the hold again, so a rolled-back first sight tells nobody.
    if (hold.state === 'asked') {
      queueMicrotask(() =>
        notifications.placementAsked({ accountId: account.id, resourceId: resource.id }),
      );
    }
  };
}
