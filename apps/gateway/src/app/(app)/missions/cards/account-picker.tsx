'use client';

/**
 * "+ Add an account" (spec §4.2): picks one account the reader may put in a mission, in
 * alphabetical order, searchable; it joins the mission with every label that grants something ticked. An account
 * already in the mission is shown, disabled: each is in a mission once.
 */
import { useState } from 'react';

import { Button, Dialog, SearchField, ServiceMark } from '@/components/ui';
import type { ServiceMarkIcon } from '@/components/ui';
import { alphabetical } from '@/lib/alphabetical';
import { ACTIONS, CARD_WORDS } from '@/lib/vocabulary';
import type { IssuanceAccount } from '@/lib/missions/model';

import { accountLabel } from './card-model';
import styles from './cards.styles';

export function AccountPicker({
  context,
  taken,
  icons,
  onCancel,
  onPick,
}: {
  context: readonly IssuanceAccount[];
  /** The accounts already in the mission. */
  taken: ReadonlySet<string>;
  icons: Readonly<Record<string, ServiceMarkIcon | null>>;
  onCancel: () => void;
  onPick: (account: IssuanceAccount) => void;
}) {
  const [query, setQuery] = useState('');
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
        {offered.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className={styles.accountItem}
              disabled={taken.has(c.id)}
              onClick={() => onPick(c)}
            >
              <ServiceMark name={c.service_label} icon={icons[c.service] ?? null} />
              {accountLabel(c)}
              <span className={styles.accountFree}>
                {taken.has(c.id) ? CARD_WORDS.inTheMission : CARD_WORDS.labelCount(c.labels.length)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
