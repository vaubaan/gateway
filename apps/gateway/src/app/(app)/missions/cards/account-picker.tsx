'use client';

/**
 * "+ Add an account" (spec §4.2): step 1 picks the account, step 2 what the card holds
 * there (`picker-model.ts`), titled in the service's word ("Which branches may the agent
 * touch?"): a label of the account now and later ("Every dev branch, now and later"), or
 * items by name. Nothing is ticked in advance. An item a rule of the account excludes is
 * greyed with the rule in plain words, and a line under the picker names the account's
 * rules, with "Change the rules" for its owner. Items hidden from new missions are
 * collapsed under "Hidden from new missions (n)". "Change" on a card reopens step 2, and
 * the account page's "New mission" opens step 2 on its account.
 */
import Link from 'next/link';
import { useState } from 'react';

import { Button, Checkbox, Dialog, LabelTag, SearchField, ServiceMark } from '@/components/ui';
import type { ServiceMarkIcon } from '@/components/ui';
import { alphabetical } from '@/lib/alphabetical';
import { isUnlabelled } from '@/lib/labels/labels';
import { ACTIONS, CARD_WORDS, formatNumber, LABEL_WORDS, ROUTES } from '@/lib/vocabulary';
import type { IssuanceAccount } from '@/lib/missions/model';

import {
  cardEnvOf,
  cardsOf,
  type CardResources,
  type CardState,
  type FormState,
} from '../new/form-state';
import { accountLabel, nounCount, resourceName } from './card-model';
import {
  defaultPick,
  NOTHING_PICKED,
  pickerView,
  pickOf,
  pickReady,
  type PickerItem,
  type Picked,
} from './picker-model';
import styles from './cards.styles';

/** What the dialog edits: a new card (from step 1), or the resources of a card ("Change"). */
/** Adding, `accountId` opens step 2 on that account (the account page's "New mission"). */
export type Picking =
  | { readonly kind: 'add'; readonly accountId?: string }
  | { readonly kind: 'change'; readonly card: CardState };

export function AccountPicker({
  context,
  state,
  icons,
  picking,
  onCancel,
  onDone,
}: {
  context: readonly IssuanceAccount[];
  state: FormState;
  icons: Readonly<Record<string, ServiceMarkIcon | null>>;
  picking: Picking;
  onCancel: () => void;
  onDone: (accountId: string, resources: CardResources) => void;
}) {
  const editing = picking.kind === 'change' ? picking.card : null;
  const [accountId, setAccountId] = useState<string | null>(
    editing?.accountId ?? (picking.kind === 'add' ? (picking.accountId ?? null) : null),
  );
  const [query, setQuery] = useState('');
  const account = context.find((c) => c.id === accountId) ?? null;

  if (!account) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    // Any account may join, two of one service included (spec §3.1).
    const offered = alphabetical(
      context.filter((c) => {
        const text = `${c.service_label} ${c.display_name}`.toLowerCase();
        return terms.every((term) => text.includes(term));
      }),
      accountLabel,
    );
    return (
      <Dialog
        open
        onClose={onCancel}
        title={CARD_WORDS.pickAccount}
        testId="account-picker"
        footer={
          <Button type="button" variant="ghost" onClick={onCancel}>
            {ACTIONS.cancel}
          </Button>
        }
      >
        <SearchField
          label={CARD_WORDS.searchAccounts}
          placeholder={CARD_WORDS.searchAccounts}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className={styles.accountList}>
          {offered.map((c) => {
            const has = cardsOf(state, c.id).length > 0;
            const all = has ? pickerView(c, state, null, NOTHING_PICKED).items : [];
            const free = has
              ? {
                  free: all.filter((item) => item.blocked !== CARD_WORDS.inAnotherCard).length,
                  total: all.length,
                }
              : null;
            return (
              <li key={c.id}>
                <button
                  type="button"
                  className={styles.accountItem}
                  onClick={() => setAccountId(c.id)}
                >
                  <ServiceMark name={c.service_label} icon={icons[c.service] ?? null} />
                  {accountLabel(c)}
                  <span className={styles.accountFree}>
                    {free ? CARD_WORDS.free(free.free, free.total, c.resource_noun.other) : ''}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </Dialog>
    );
  }

  return (
    <ResourceStep
      key={account.id}
      account={account}
      state={state}
      editing={editing}
      onBack={editing ? null : () => setAccountId(null)}
      onCancel={onCancel}
      onDone={(resources) => onDone(account.id, resources)}
    />
  );
}

/** The account's labels page, where its owner changes the labels and the rules. */
function rulesHref(account: IssuanceAccount): string {
  return `${ROUTES.accounts}/${encodeURIComponent(account.id)}/labels`;
}

function ItemBox({
  item,
  ticked,
  onTick,
}: {
  item: PickerItem;
  ticked: boolean;
  onTick: (on: boolean) => void;
}) {
  const { resource, included, blocked } = item;
  return (
    <Checkbox
      checked={ticked || included}
      disabled={included || blocked !== null}
      data-ref={resource.ref}
      onChange={(e) => onTick(e.target.checked)}
    >
      {resourceName(resource)}{' '}
      {resource.labels.map((name) => (
        <LabelTag key={name} name={name} />
      ))}
      {(included || blocked) && (
        <span className={styles.groupNote}> {included ? LABEL_WORDS.includedAbove : blocked}</span>
      )}
    </Checkbox>
  );
}

function ResourceStep({
  account,
  state,
  editing,
  onBack,
  onCancel,
  onDone,
}: {
  account: IssuanceAccount;
  state: FormState;
  editing: CardState | null;
  onBack: (() => void) | null;
  onCancel: () => void;
  onDone: (resources: CardResources) => void;
}) {
  // A new card starts empty, but on the unlabelled items of an account that holds them by
  // default (`defaultPick`: GitHub); "Change" from the card starts from what it holds.
  const [pick, setPick] = useState<Picked>(editing ? pickOf(editing) : defaultPick(account, state));
  const [openHidden] = useState(() =>
    (editing?.resourceIds ?? []).some((id) => account.resources.find((r) => r.id === id)?.hidden),
  );
  const view = pickerView(account, state, editing?.key ?? null, pick);
  const noun = account.resource_noun;
  const owner = account.basis === 'owner';

  function tickLabel(name: string, on: boolean) {
    // One label per card: another card holds another label.
    setPick((p) => ({ ...p, label: on ? name : null }));
  }
  function tickItem(id: string, on: boolean) {
    setPick((p) => ({
      ...p,
      resourceIds: on ? [...p.resourceIds, id] : p.resourceIds.filter((x) => x !== id),
    }));
  }
  function done() {
    // An item the label brings in is held by the label, not named twice.
    const included = new Set(
      view.items
        .concat(view.hidden)
        .filter((i) => i.included)
        .map((i) => i.resource.id),
    );
    const resourceIds = account.resources
      .filter((r) => pick.resourceIds.includes(r.id) && !included.has(r.id))
      .map((r) => r.id);
    onDone({ resourceIds, label: pick.label, env: cardEnvOf(account, pick.label, resourceIds) });
  }

  const box = (item: PickerItem) => (
    <ItemBox
      key={item.resource.id}
      item={item}
      ticked={pick.resourceIds.includes(item.resource.id)}
      onTick={(on) => tickItem(item.resource.id, on)}
    />
  );

  return (
    <Dialog
      open
      onClose={onCancel}
      width="lg"
      title={LABEL_WORDS.whichItems(noun.other)}
      description={accountLabel(account)}
      testId="resource-picker"
      hint={LABEL_WORDS.itemsToday(nounCount(view.today, noun))}
      footer={
        <>
          <Button
            type="button"
            variant="primary"
            disabled={!pickReady(account, pick)}
            onClick={done}
          >
            {editing ? CARD_WORDS.saveCard : CARD_WORDS.addCard}
          </Button>
          {/* Two choices: adding, Back leads to the accounts (Escape still closes); changing, Cancel. */}
          <Button type="button" variant="ghost" onClick={onBack ?? onCancel}>
            {onBack ? ACTIONS.back : ACTIONS.cancel}
          </Button>
        </>
      }
    >
      {view.labels.length > 0 && (
        <div className={styles.group} data-testid="pick-labels">
          {view.labels.map(({ label, today, blocked }) => (
            <Checkbox
              key={label.name}
              checked={pick.label === label.name}
              disabled={blocked !== null}
              onChange={(e) => tickLabel(label.name, e.target.checked)}
              {...(isUnlabelled(label.name) ? { 'data-testid': 'pick-unlabelled' } : {})}
            >
              {LABEL_WORDS.everyLabel(label.word, noun, label.every === true)}
              <span className={styles.groupNote}>
                {' '}
                {blocked ?? `· ${CARD_WORDS.todayCount(formatNumber(today))}`}
              </span>
            </Checkbox>
          ))}
        </div>
      )}
      <div className={styles.group} data-testid="pick-items">
        {view.labels.length > 0 && (
          <span className={styles.groupCount}>{LABEL_WORDS.orByName}</span>
        )}
        <div className={styles.groupBody}>
          {view.items.map(box)}
          {view.hidden.length > 0 && (
            <details className={styles.groupHidden} open={openHidden} data-testid="hidden-items">
              <summary>{CARD_WORDS.hiddenResources(view.hidden.length)}</summary>
              <div className={styles.groupHiddenList}>{view.hidden.map(box)}</div>
            </details>
          )}
        </div>
      </div>
      <p className={styles.groupNote} data-testid="pick-rules">
        {view.rules.length > 0
          ? LABEL_WORDS.rulesOfAccount(view.rules)
          : LABEL_WORDS.noRuleOnAccount(noun.other)}
        {owner && (
          <>
            {' · '}
            <Link href={rulesHref(account)} target="_blank">
              {view.rules.length > 0 ? LABEL_WORDS.changeTheRules : LABEL_WORDS.addARule}
            </Link>
          </>
        )}
      </p>
    </Dialog>
  );
}
