/**
 * A person's working hours (migration 0056; spec vocabulary "Working hours"). No row: the
 * person never saved theirs, and `requests/usual-answer.ts` applies its default.
 */

import type { Weekday, WorkingHours } from '../types.ts';
import { nowIso, type RepoContext } from './context.ts';

export interface WorkingHoursRepo {
  /** The hours the person saved, `null` when they never did. */
  get(userId: string): Promise<WorkingHours | null>;
  /** Saves them, checked by the caller (`WorkingHoursService`). */
  set(userId: string, hours: WorkingHours): Promise<void>;
}

interface Row {
  days: string;
  start_minute: number;
  end_minute: number;
  time_zone: string;
}

export function createWorkingHoursRepo(ctx: RepoContext): WorkingHoursRepo {
  const { db } = ctx;
  const one = db.prepare<[string], Row>(
    'SELECT days, start_minute, end_minute, time_zone FROM user_working_hours WHERE user_id = ?',
  );
  const upsert = db.prepare<[string, string, number, number, string, string]>(
    `INSERT INTO user_working_hours (user_id, days, start_minute, end_minute, time_zone, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET days = excluded.days,
       start_minute = excluded.start_minute, end_minute = excluded.end_minute,
       time_zone = excluded.time_zone, updated_at = excluded.updated_at`,
  );

  return {
    async get(userId) {
      const row = one.get(userId);
      if (!row) return null;
      return {
        days: row.days === '' ? [] : row.days.split(',').map((d) => Number(d) as Weekday),
        startMinute: row.start_minute,
        endMinute: row.end_minute,
        timeZone: row.time_zone,
      };
    },
    async set(userId, hours) {
      const days = [...new Set(hours.days)].sort((a, b) => a - b).join(',');
      upsert.run(userId, days, hours.startMinute, hours.endMinute, hours.timeZone, nowIso(ctx));
    },
  };
}
