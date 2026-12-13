'use client';
/**
 * Settings → Notifications, "Working hours" (spec vocabulary "Working hours", §4.1 "Usual
 * answer time"): the days, the span of the day and the time zone the person usually answers
 * in, posted as a plain form. Until they save, the default is shown and read in UTC; the
 * browser's zone is offered in the field and named in the notice, never saved for them.
 */
import { useEffect, useState } from 'react';

import styles from '@/components/settings/settings.styles';
import { Button, Callout, Checkbox, Field, Hint, Input, Section } from '@/components/ui';
import { browserTimeZone } from '@/lib/dates';
import { NOTIFICATION_WORDS } from '@/lib/vocabulary';

const WORDS = NOTIFICATION_WORDS.workingHours;

export interface WorkingHoursFormProps {
  readonly action: string;
  readonly fields: { day: string; start: string; end: string; timeZone: string };
  readonly days: readonly number[];
  readonly start: string;
  readonly end: string;
  readonly timeZone: string;
  readonly saved: boolean;
}

export function WorkingHoursForm(props: WorkingHoursFormProps) {
  const [browserZone, setBrowserZone] = useState<string | null>(null);
  const [zone, setZone] = useState(props.timeZone);
  useEffect(() => {
    const found = browserTimeZone();
    setBrowserZone(found);
    // Offered, not saved: the person saves it or not.
    if (!props.saved && found !== null) setZone(found);
  }, [props.saved]);

  return (
    <Section title={WORDS.title} testId="working-hours">
      <Hint>{WORDS.intro}</Hint>
      {!props.saved && (
        <Callout tone="info" testId="working-hours-not-saved">
          {browserZone ? WORDS.notSaved(browserZone) : WORDS.notSavedNoZone}
        </Callout>
      )}
      <form method="post" action={props.action} data-testid="working-hours-form">
        <Field label={WORDS.days}>
          <span className={styles.formActions}>
            {WORDS.dayNames.map((name, index) => (
              <Checkbox
                key={name}
                name={props.fields.day}
                value={String(index + 1)}
                defaultChecked={props.days.includes(index + 1)}
              >
                {name}
              </Checkbox>
            ))}
          </span>
        </Field>
        <span className={styles.formActions}>
          <Field label={WORDS.start} htmlFor="working-hours-start">
            <Input
              id="working-hours-start"
              name={props.fields.start}
              type="time"
              defaultValue={props.start}
              required
            />
          </Field>
          <Field label={WORDS.end} htmlFor="working-hours-end" hint="24:00 for midnight">
            <Input
              id="working-hours-end"
              name={props.fields.end}
              pattern="([01][0-9]|2[0-4]):[0-5][0-9]"
              defaultValue={props.end}
              required
            />
          </Field>
          <Field label={WORDS.timeZone} htmlFor="working-hours-zone" hint={WORDS.timeZoneHint}>
            <Input
              id="working-hours-zone"
              name={props.fields.timeZone}
              value={zone}
              onChange={(event) => setZone(event.target.value)}
              maxLength={64}
              mono
              required
            />
          </Field>
        </span>
        <div className={styles.formActions}>
          <Button type="submit" data-testid="working-hours-save">
            {WORDS.save}
          </Button>
        </div>
      </form>
    </Section>
  );
}
