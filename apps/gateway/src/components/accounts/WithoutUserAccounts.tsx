/**
 * The accounts no active user is left on (spec §2.3, §4.2 "Administration"): every user left
 * or was deactivated, and each call through them is refused (`account-unavailable`,
 * `without-user`) until an administrator gives them a user here: the one act of administration
 * on an account (D10). Nothing else of them — their credential, their labels, their missions —
 * is reachable from here.
 *
 * Shown only when at least one account is without user: a page shows the exception and not
 * the rule. The setup checklist leads here by its anchor.
 */
import shared from '@/components/accounts/account.styles';
import { AccountState } from '@/components/accounts/parts';
import styles from '@/components/settings/settings.styles';
import {
  Button,
  DataTable,
  Field,
  Hint,
  Input,
  Section,
  ServiceMark,
  type Column,
} from '@/components/ui';
import { SETTINGS_ACTIONS, SETTINGS_PAGES } from '@/lib/vocabulary';
import { giveUserPath, type AccountView } from '@/server/accounts';

/** The anchor of the region; `WITHOUT_USER_ACCOUNTS_PAGE` points at it. */
export const WITHOUT_USER_ANCHOR = 'without-user';

function GiveUserForm({ view }: { view: AccountView }) {
  const { account } = view;
  const id = `give-user-${account.id}`;
  return (
    <form method="post" action={giveUserPath(account.id)} className={styles.form} data-testid={id}>
      <Field label="Email" htmlFor={`${id}-email`} hint="They must have signed in once.">
        <Input
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="off"
          placeholder="user@example.com"
          required
        />
      </Field>
      <div className={styles.formActions}>
        <Button type="submit" variant="primary" size="sm">
          {SETTINGS_ACTIONS.giveUser}
        </Button>
        <span className={styles.formHint}>
          They use the account in their missions and manage it, its other users included.
        </span>
      </div>
    </form>
  );
}

/** Who used it last: its users, every one of them left or deactivated. */
function formerUsers(view: AccountView): string {
  return view.users.map((user) => user.email).join(', ') || 'nobody';
}

const COLUMNS: readonly Column<AccountView>[] = [
  {
    id: 'account',
    header: 'Account',
    cell: (view) => (
      <span className={shared.named}>
        <ServiceMark name={view.service_label} />
        <span className={shared.namedText}>
          <span className={shared.name}>{view.account.displayName}</span>
          <span className={shared.sub}>{view.service_label}</span>
        </span>
      </span>
    ),
  },
  {
    id: 'users',
    header: 'Deactivated users',
    cell: formerUsers,
  },
  {
    id: 'state',
    header: 'State',
    nowrap: true,
    cell: (view) => <AccountState status={view.account.status} />,
  },
];

export function WithoutUserAccounts({ accounts }: { accounts: readonly AccountView[] }) {
  if (accounts.length === 0) return null;
  return (
    <Section
      title={SETTINGS_PAGES.withoutUser.title}
      count={accounts.length}
      note={SETTINGS_PAGES.withoutUser.lede}
      id={WITHOUT_USER_ANCHOR}
      testId="without-user-accounts-section"
    >
      <DataTable
        caption="The accounts that have no user left"
        columns={COLUMNS}
        rows={accounts}
        rowKey={(view) => view.account.id}
        rowDetail={(view) => <GiveUserForm view={view} />}
        testId="without-user-accounts"
      />
      <Hint>
        You administer this gateway: name a person who signed in once. Nothing else of these
        accounts is reachable from here: not their credential, not their labels, not their missions.
      </Hint>
    </Section>
  );
}
