'use client';

/**
 * The answers to a limit that was reached: one choice among the ways of
 * answering, each with what it does, then one button named after the choice.
 *
 * A plain form post to `POST /api/requests/<id>/decide`: the server checks the
 * answer again and redirects back to the request. Only the fields of the
 * chosen answer are sent (the endpoint refuses any other). The radios carry no
 * name the form would send: the hidden field is what is posted.
 */
import { useId, useState } from 'react';

import { Button, DecideBar, OptionCard } from '@/components/ui';
import { ANSWERS } from '@/lib/vocabulary';

import styles from './waiting.styles';

export type LimitResolution = 'reset-period' | 'refuse';

export interface LimitChoice {
  readonly resolution: LimitResolution;
  /** What choosing it does, in a sentence (rendered by the server). */
  readonly description: React.ReactNode;
  /** Why it cannot be chosen now; `null` when it can. */
  readonly unavailable: string | null;
}

export function LimitAnswer({
  requestId,
  choices,
  leaveLabel,
}: {
  requestId: string;
  choices: readonly LimitChoice[];
  /** How "refuse" is said for a limit: "Leave it until the reset". */
  leaveLabel: string;
}) {
  const firstAvailable = choices.find((choice) => choice.unavailable === null);
  const [chosen, setChosen] = useState<LimitResolution>(firstAvailable?.resolution ?? 'refuse');
  const formId = useId();

  const labelOf = (resolution: LimitResolution): string =>
    resolution === 'refuse' ? leaveLabel : ANSWERS[resolution].label;

  const submitLabel = labelOf(chosen);

  return (
    <div data-testid="limit-answer">
      {/* The choice is outside the form: the endpoint refuses any field it does not expect. */}
      <fieldset className={styles.choices} aria-label="How to answer">
        {choices.map((choice) => {
          const disabled = choice.unavailable !== null;
          return (
            <div key={choice.resolution} data-testid={`answer-${choice.resolution}`}>
              <OptionCard
                name="choice"
                value={choice.resolution}
                checked={chosen === choice.resolution}
                onChange={() => setChosen(choice.resolution)}
                disabled={disabled}
                label={labelOf(choice.resolution)}
                description={
                  <>
                    {choice.description}
                    {choice.unavailable && (
                      <span className={styles.notPossible}>
                        Not possible now: {choice.unavailable}
                      </span>
                    )}
                  </>
                }
              />
            </div>
          );
        })}
      </fieldset>
      <form id={formId} method="post" action={`/api/requests/${requestId}/decide`}>
        <input type="hidden" name="resolution" value={chosen} />
        <DecideBar>
          <Button type="submit" variant={chosen === 'refuse' ? 'secondary' : 'primary'} size="lg">
            {submitLabel}
          </Button>
        </DecideBar>
      </form>
    </div>
  );
}
