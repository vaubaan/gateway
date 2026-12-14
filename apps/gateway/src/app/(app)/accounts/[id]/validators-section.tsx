/**
 * "Who answers requests" (spec §3.6; intent "Choose who answers the requests on my account"):
 * every owner by default; the owners may tick some of them instead. Posted to
 * `POST /accounts/<id>/validators`, which the service checks and audits. Drawn by
 * `account-view.tsx` for an account that is not disconnected.
 */
import { Button, Checkbox, Section } from '@/components/ui';
import { ACCOUNT_ACTIONS } from '@/lib/vocabulary';

import styles from '../accounts.styles';

/** The owners of the account, by name, and who of them answers its requests now. */
export interface ValidatorsChoice {
  readonly owners: readonly { readonly id: string; readonly name: string }[];
  readonly validators: readonly string[];
  /** The owners named some of them; `false`: every owner answers. */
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
          ? 'Only the owners ticked receive and answer this account’s requests; the others keep their access.'
          : 'Every owner receives and may answer this account’s requests; the first yes or no settles each one.'
      }
      testId="account-validators"
    >
      <form method="post" action={action} className={styles.editor} data-testid="validators-form">
        {choice.owners.map((owner) => (
          <Checkbox
            key={owner.id}
            name="user_id"
            value={owner.id}
            defaultChecked={answering.has(owner.id)}
            data-testid="validator-choice"
          >
            {owner.name}
          </Checkbox>
        ))}
        <div className={styles.editorActions}>
          <Button type="submit" size="sm" variant="primary">
            {ACCOUNT_ACTIONS.save}
          </Button>
          {choice.named && (
            <Button type="submit" size="sm" name="all_owners" value="1">
              Every owner answers
            </Button>
          )}
        </div>
      </form>
    </Section>
  );
}
