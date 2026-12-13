/**
 * Settings → Notifications, "Working hours" (spec vocabulary "Working hours", §4.1 "Usual
 * answer time"): what the person saved, or the default read in UTC until they save; the form
 * is checked here, saved, and audited (`working-hours-changed`).
 */
import type { AuditWriter } from '@vaubaan/gateway-core';

import type { UserRecord } from '../store/types';
import type { WorkingHoursRepo } from '../store/repositories/working-hours';
import { toIso, type Clock } from '../store/clock';
import {
  DEFAULT_WORKING_HOURS,
  isTimeZone,
  WEEKDAYS,
  type Weekday,
  type WorkingHours,
} from '../requests/usual-answer';

export const WORKING_HOURS_API = '/api/notifications/working-hours';
export const WORKING_HOURS_FIELDS = {
  day: 'day',
  start: 'start',
  end: 'end',
  timeZone: 'time_zone',
} as const;
export const WORKING_HOURS_PROBLEMS = ['invalid-working-hours'] as const;
export type WorkingHoursProblem = (typeof WORKING_HOURS_PROBLEMS)[number];

const MINUTES_PER_DAY = 1440;
const TIME = /^([01]\d|2[0-4]):([0-5]\d)$/;

export interface WorkingHoursView {
  readonly hours: WorkingHours;
  /** `false` until the person saves theirs: the default is then read in UTC. */
  readonly saved: boolean;
}

export type WorkingHoursResult =
  { readonly ok: true } | { readonly ok: false; readonly problem: WorkingHoursProblem };

/** "09:00" → 540; "24:00" → 1440; anything else `null`. */
export function minuteOf(value: string | null): number | null {
  const match = value === null ? null : TIME.exec(value);
  if (!match) return null;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute > MINUTES_PER_DAY ? null : minute;
}

/** 540 → "09:00". */
export function timeOf(minute: number): string {
  const h = Math.floor(minute / 60);
  return `${String(h).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** The hours a form says, or `null` when it does not hold a valid set. */
export function parseWorkingHours(form: URLSearchParams): WorkingHours | null {
  const raw = form.getAll(WORKING_HOURS_FIELDS.day);
  const days = [...new Set(raw.map(Number))];
  if (!days.every((d): d is Weekday => (WEEKDAYS as readonly number[]).includes(d))) return null;
  const startMinute = minuteOf(form.get(WORKING_HOURS_FIELDS.start));
  const endMinute = minuteOf(form.get(WORKING_HOURS_FIELDS.end));
  if (startMinute === null || endMinute === null || startMinute >= endMinute) return null;
  if (startMinute >= MINUTES_PER_DAY) return null;
  const timeZone = (form.get(WORKING_HOURS_FIELDS.timeZone) ?? '').trim();
  if (timeZone.length === 0 || timeZone.length > 64 || !isTimeZone(timeZone)) return null;
  return { days: days.sort((a, b) => a - b), startMinute, endMinute, timeZone };
}

const audited = (hours: WorkingHours) => ({
  days: hours.days,
  start_minute: hours.startMinute,
  end_minute: hours.endMinute,
  time_zone: hours.timeZone,
});

export class WorkingHoursService {
  constructor(
    private readonly deps: {
      readonly workingHours: WorkingHoursRepo;
      readonly audit: AuditWriter;
      readonly clock: Clock;
    },
  ) {}

  async view(user: UserRecord): Promise<WorkingHoursView> {
    const hours = await this.deps.workingHours.get(user.id);
    return hours ? { hours, saved: true } : { hours: DEFAULT_WORKING_HOURS, saved: false };
  }

  async save(user: UserRecord, form: URLSearchParams | null): Promise<WorkingHoursResult> {
    const hours = form === null ? null : parseWorkingHours(form);
    if (hours === null) return { ok: false, problem: 'invalid-working-hours' };
    const before = await this.deps.workingHours.get(user.id);
    await this.deps.workingHours.set(user.id, hours);
    await this.deps.audit.write({
      kind: 'admin',
      ts: toIso(this.deps.clock.now()),
      user_id: user.id,
      act: 'working-hours-changed',
      object: { type: 'user', id: user.id },
      before: before ? audited(before) : null,
      after: audited(hours),
    });
    return { ok: true };
  }
}
