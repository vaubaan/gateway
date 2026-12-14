/**
 * What an agent is told of how long the validators of an account usually take to answer (spec §4.1
 * "Usual answer time"): the gateway computes it, this module words it, once for the
 * `approval-required` refusal and the read and wait of a request's state.
 */

export interface UsualAnswerView {
  /** Whether it is now within the working hours of a validator of the account. */
  readonly within_working_hours: boolean;
  /** The usual delay at such times, in minutes; `null` while too few answers say it. */
  readonly minutes: number | null;
}

/** "about 12 min", "about 3 h 20 min". */
export function durationWords(minutes: number): string {
  if (minutes < 60) return `about ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `about ${h} h` : `about ${h} h ${m} min`;
}

/** The sentence an agent reads. */
export function usualAnswerSentence(usual: UsualAnswerView): string {
  const when = usual.within_working_hours
    ? 'It is now within the working hours of a validator of the account'
    : 'It is now outside the working hours of every validator of the account';
  return usual.minutes === null
    ? `${when}; how long they take to answer at such times is not known yet.`
    : `${when}; at such times they usually answer in ${durationWords(usual.minutes)}.`;
}
