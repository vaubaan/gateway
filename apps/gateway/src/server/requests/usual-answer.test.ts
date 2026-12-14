import { durationWords, usualAnswerSentence } from '@vaubaan/gateway-core';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_WORKING_HOURS,
  isTimeZone,
  usualAnswerOf,
  withinWorkingHours,
  type AnsweredRequest,
  type WorkingHours,
} from './usual-answer';

const PARIS: WorkingHours = { ...DEFAULT_WORKING_HOURS, timeZone: 'Europe/Paris' };
/** Monday 2026-12-14, 10:00 in Paris (09:00 UTC). */
const MONDAY_10 = new Date('2026-12-14T09:00:00.000Z');
/** Monday 2026-12-14, 20:00 in Paris. */
const MONDAY_20 = new Date('2026-12-14T19:00:00.000Z');

const answered = (opened: string, minutes: number): AnsweredRequest => ({
  createdAt: opened,
  decidedAt: new Date(Date.parse(opened) + minutes * 60_000).toISOString(),
});

describe('working hours', () => {
  it('Monday to Friday 9:00 to 18:00 in the person’s zone', () => {
    expect(withinWorkingHours(PARIS, MONDAY_10)).toBe(true);
    expect(withinWorkingHours(PARIS, MONDAY_20)).toBe(false);
    // 07:30 UTC is 08:30 in Paris: before 9:00 in both zones.
    expect(withinWorkingHours(PARIS, new Date('2026-12-14T07:30:00.000Z'))).toBe(false);
    expect(withinWorkingHours(DEFAULT_WORKING_HOURS, new Date('2026-12-14T07:30:00.000Z'))).toBe(
      false,
    );
    // Saturday at 11:00.
    expect(withinWorkingHours(PARIS, new Date('2026-12-19T10:00:00.000Z'))).toBe(false);
  });

  it('every day, all day, is always within', () => {
    const always: WorkingHours = {
      days: [1, 2, 3, 4, 5, 6, 7],
      startMinute: 0,
      endMinute: 1440,
      timeZone: 'UTC',
    };
    expect(withinWorkingHours(always, new Date('2026-12-19T23:59:00.000Z'))).toBe(true);
  });

  it('knows a real zone from a made-up one', () => {
    expect(isTimeZone('Europe/Paris')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('usual answer time', () => {
  it('is the median of the answers to requests opened at the same kind of time', () => {
    const history = [
      answered('2026-12-11T09:00:00.000Z', 10), // Friday 10:00 Paris
      answered('2026-12-10T19:00:00.000Z', 600), // Thursday 20:00: outside
      answered('2026-12-10T09:00:00.000Z', 30),
      answered('2026-12-09T09:00:00.000Z', 20),
    ];
    expect(usualAnswerOf([PARIS], history, MONDAY_10)).toEqual({
      within_working_hours: true,
      minutes: 20,
    });
    // Outside: one answer only, so unknown.
    expect(usualAnswerOf([PARIS], history, MONDAY_20)).toEqual({
      within_working_hours: false,
      minutes: null,
    });
  });

  it('is within working hours when it is within those of any validator of the account', () => {
    // 20:00 in Paris is 14:00 in New York: a validator there is at work.
    const newYork: WorkingHours = { ...DEFAULT_WORKING_HOURS, timeZone: 'America/New_York' };
    expect(usualAnswerOf([PARIS], [], MONDAY_20).within_working_hours).toBe(false);
    expect(usualAnswerOf([PARIS, newYork], [], MONDAY_20).within_working_hours).toBe(true);
    // No validator at all: never within.
    expect(usualAnswerOf([], [], MONDAY_10).within_working_hours).toBe(false);
  });

  it('is unknown with fewer than 3 answers, and keeps only the latest 20', () => {
    expect(usualAnswerOf([PARIS], [], MONDAY_10).minutes).toBeNull();
    const many = [
      ...Array.from({ length: 20 }, () => answered('2026-12-11T09:00:00.000Z', 5)),
      ...Array.from({ length: 30 }, () => answered('2026-12-01T09:00:00.000Z', 500)),
    ];
    expect(usualAnswerOf([PARIS], many, MONDAY_10).minutes).toBe(5);
  });

  it('says it in words an agent reads', () => {
    expect(durationWords(12)).toBe('about 12 min');
    expect(durationWords(200)).toBe('about 3 h 20 min');
    expect(durationWords(120)).toBe('about 2 h');
    expect(usualAnswerSentence({ within_working_hours: false, minutes: null })).toMatch(
      /outside the working hours of every validator of the account; .* not known yet/,
    );
  });
});
