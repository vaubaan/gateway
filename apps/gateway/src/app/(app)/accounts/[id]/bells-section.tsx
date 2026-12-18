/**
 * "Who is rung" (spec §2.3; intent "Choose which accounts ring my bell"): each active user of
 * the account and their bell. Any user answers the account's requests; the bell only decides who
 * is rung. A user lights anyone's bell and turns off their own, never the last one lit. Each
 * switch posts to `POST /accounts/<id>/bells`, which the service checks and audits. Drawn by
 * `account-view.tsx` for an account that is not disconnected.
 */
import { Button, Section } from '@/components/ui';

import styles from '../accounts.styles';

/** The active users of the account, by name, with their bells; `self`: the viewer. */
export interface BellsChoice {
  readonly users: readonly {
    readonly id: string;
    readonly name: string;
    readonly bell: boolean;
    readonly self: boolean;
  }[];
}

export function BellsSection({ action, choice }: { action: string; choice: BellsChoice }) {
  const lit = choice.users.filter((user) => user.bell).length;
  return (
    <Section
      title="Who is rung"
      note="Every user may answer this account’s requests; they ring only the users whose bell is on. One bell always stays on."
      testId="account-bells"
    >
      <ul className={styles.editor} data-testid="bells-list">
        {choice.users.map((user) => {
          // Off: anyone lights it. On: only its user turns it off, and never the last one.
          const switchable = !user.bell || (user.self && lit > 1);
          return (
            <li key={user.id} data-testid="bell-row" data-bell={user.bell ? 'on' : 'off'}>
              <span>
                {user.name} — {user.bell ? 'rung' : 'not rung'}
              </span>
              {switchable && (
                <form method="post" action={action}>
                  <input type="hidden" name="user_id" value={user.id} />
                  <input type="hidden" name="on" value={user.bell ? '0' : '1'} />
                  <Button type="submit" size="sm" data-testid="bell-switch">
                    {user.bell ? 'Turn my bell off' : 'Turn the bell on'}
                  </Button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
