/**
 * "Who answers requests" (spec §3.6; intent "Choose who answers the requests on my account"):
 * every user by default; the users may tick some of them instead. Posted to
 * `POST /accounts/<id>/validators`, which the service checks and audits. Drawn by
 * `account-view.tsx` for an account that is not disconnected.
 */
import { Button, Checkbox, Section } from '@/components/ui';
import { ACCOUNT_ACTIONS } from '@/lib/vocabulary';

import styles from '../accounts.styles';

/** The active users of the account, by name, and who of them answers its requests now. */
export interface ValidatorsChoice {
  readonly users: readonly { readonly id: string; readonly name: string }[];
  readonly validators: readonly string[];
  /** The users named some of them; `false`: every user answers. */
  readonly named: boolean;
}

export function ValidatorsSection({
  action,
  choice,
}: {
  action: string;
  choice: ValidatorsChoice;
}) {
  const answering = new Set(choice.validators);
  return (
    <Section
      title="Who answers requests"
      note={
        choice.named
          ? 'Only the users ticked receive and answer this account’s requests; the others keep using it.'
          : 'Every user receives and may answer this account’s requests; the first yes or no settles each one.'
      }
      testId="account-validators"
    >
      <form method="post" action={action} className={styles.editor} data-testid="validators-form">
        {choice.users.map((user) => (
          <Checkbox
            key={user.id}
            name="user_id"
            value={user.id}
            defaultChecked={answering.has(user.id)}
            data-testid="validator-choice"
          >
            {user.name}
          </Checkbox>
        ))}
        <div className={styles.editorActions}>
          <Button type="submit" size="sm" variant="primary">
            {ACCOUNT_ACTIONS.save}
          </Button>
          {choice.named && (
            <Button type="submit" size="sm" name="all_users" value="1">
              Every user answers
            </Button>
          )}
        </div>
      </form>
    </Section>
  );
}
