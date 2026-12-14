/**
 * How long the validators of the account a request touches usually take to answer (spec §4.1
 * "Usual answer time", §3.6; vocabulary "Working hours"): told to the agent on an open
 * request, never acted on.
 *
 * The median delay from opening to answer of the last `USUAL_ANSWER_SAMPLE` answers on the
 * mission to requests opened at the same kind of time as now (within the working hours of
 * any validator, or outside all of them). Only a grant or a refusal counts
 * (`AnsweredRequest`, read by `RequestsRepo.answeredOf`): an expired request, or one a change
 * of the mission closed, does not. Fewer than `USUAL_ANSWER_MIN` answers: unknown.
 */
import type { UsualAnswerView } from '@vaubaan/gateway-core';

import type { Store } from '../store';
import type { Clock } from '../store/clock';
import type {
  AccountRecord,
  AnsweredRequest,
  RequestRecord,
  Weekday,
  WorkingHours,
} from '../store/types';

export type { AnsweredRequest, Weekday, WorkingHours };

export const USUAL_ANSWER_SAMPLE = 20;
export const USUAL_ANSWER_MIN = 3;
/** How many of the latest answers are read, both kinds of time together. */
const USUAL_ANSWER_HISTORY = 100;
const MS_PER_MINUTE = 60_000;
const MINUTES_PER_DAY = 1440;

export const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];

/** Until the person saves theirs: Monday to Friday, 9:00 to 18:00, read in UTC. */
export const DEFAULT_WORKING_HOURS: WorkingHours = {
  days: [1, 2, 3, 4, 5],
  startMinute: 9 * 60,
  endMinute: 18 * 60,
  timeZone: 'UTC',
};

/** What the agent is told (`UsualAnswerView`, worded by gateway-core). */
export type UsualAnswer = UsualAnswerView;

/** Whether `timeZone` names a zone this runtime knows. */
export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    // expected: an unknown zone throws a RangeError
    return false;
  }
}

const WEEKDAY_OF: Readonly<Record<string, Weekday>> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

/** Whether `instant` falls within `hours`, read in their time zone. */
export function withinWorkingHours(hours: WorkingHours, instant: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: hours.timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const day = WEEKDAY_OF[part('weekday')];
  if (day === undefined || !hours.days.includes(day)) return false;
  const minute = (Number(part('hour')) % 24) * 60 + Number(part('minute'));
  return minute >= hours.startMinute && minute < Math.min(hours.endMinute, MINUTES_PER_DAY);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/**
 * The usual answer time now. `hours` is the working hours of each validator of the account
 * (spec §3.6): an instant is within working hours when it is within anyone's. `answered` is
 * the validators' answers on the mission, latest first; only those opened at the same kind
 * of time as `now` count, the latest `USUAL_ANSWER_SAMPLE` of them. At least one minute
 * when known.
 */
export function usualAnswerOf(
  hours: readonly WorkingHours[],
  answered: readonly AnsweredRequest[],
  now: Date,
): UsualAnswer {
  const inHours = (instant: Date) => hours.some((h) => withinWorkingHours(h, instant));
  const within = inHours(now);
  const delays = answered
    .filter((a) => inHours(new Date(a.createdAt)) === within)
    .slice(0, USUAL_ANSWER_SAMPLE)
    .map((a) => Date.parse(a.decidedAt) - Date.parse(a.createdAt));
  if (delays.length < USUAL_ANSWER_MIN) return { within_working_hours: within, minutes: null };
  return {
    within_working_hours: within,
    minutes: Math.max(1, Math.round(median(delays) / MS_PER_MINUTE)),
  };
}

/** The working hours of a person: theirs, or the default until they save them. */
export async function workingHoursOf(
  store: Pick<Store, 'workingHours'>,
  userId: string,
): Promise<WorkingHours> {
  return (await store.workingHours.get(userId)) ?? DEFAULT_WORKING_HOURS;
}

/**
 * The usual answer time of the validators of the account a request touches, now; `null` for
 * an unknown mission or account, or a request of the old model.
 */
export type UsualAnswerReader = (
  request: Pick<RequestRecord, 'missionId' | 'accountId'>,
) => Promise<UsualAnswer | null>;

export function createUsualAnswerReader(deps: {
  readonly store: Pick<Store, 'missions' | 'requests' | 'workingHours' | 'accounts'>;
  /** Who answers the account's requests (`AccountValidators.validatorsOf`). */
  readonly validatorsOf: (account: AccountRecord) => Promise<readonly string[]>;
  readonly clock: Clock;
}): UsualAnswerReader {
  return async ({ missionId, accountId }) => {
    if (accountId === null) return null;
    const [mission, account] = await Promise.all([
      deps.store.missions.getById(missionId),
      deps.store.accounts.getById(accountId),
    ]);
    if (!mission || !account) return null;
    const validators = await deps.validatorsOf(account);
    const hours = await Promise.all(validators.map((id) => workingHoursOf(deps.store, id)));
    // Enough history for the sample of each kind of time, in most missions.
    const answered = await deps.store.requests.answeredOf(missionId, USUAL_ANSWER_HISTORY);
    return usualAnswerOf(hours, answered, deps.clock.now());
  };
}
