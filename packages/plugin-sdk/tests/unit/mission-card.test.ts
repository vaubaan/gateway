import { describe, expect, test } from 'vitest';

import { MISSION_CARD_LIMITS, missionCardIssues } from '../../src/mission-card.ts';

describe('missionCardIssues — what the host draws of a plugin section', () => {
  test('a title and lines of text, some with a value to copy', () => {
    expect(
      missionCardIssues({
        title: 'Git remote',
        lines: [{ text: 'acme-org/web', value: 'https://gw.example/git/github/acme-org/web.git' }],
      }),
    ).toEqual([]);
  });

  test('refuses what is not a section, a blank or long title, no line or too many', () => {
    expect(missionCardIssues(null)).toEqual(['expected an object']);
    expect(missionCardIssues({ title: ' ', lines: [{ text: 'a' }] })).toEqual([
      `title: one line of 1 to ${MISSION_CARD_LIMITS.title} characters`,
    ]);
    expect(missionCardIssues({ title: 'x'.repeat(41), lines: [{ text: 'a' }] })).toHaveLength(1);
    expect(missionCardIssues({ title: 'T', lines: [] })).toEqual([
      `lines: 1 to ${MISSION_CARD_LIMITS.lines} lines`,
    ]);
    const many = Array.from({ length: MISSION_CARD_LIMITS.lines + 1 }, () => ({ text: 'a' }));
    expect(missionCardIssues({ title: 'T', lines: many })).toHaveLength(1);
  });

  test('refuses a line that breaks in two, is too long, or is not a line', () => {
    expect(
      missionCardIssues({
        title: 'T',
        lines: [
          { text: 'a\nb' },
          { text: 'ok', value: 'x'.repeat(MISSION_CARD_LIMITS.value + 1) },
          'text',
          { text: 'ok', value: 42 },
        ],
      }),
    ).toEqual([
      `lines[0].text: one line of 1 to ${MISSION_CARD_LIMITS.text} characters`,
      `lines[1].value: one line of 1 to ${MISSION_CARD_LIMITS.value} characters`,
      'lines[2]: expected { text, value? }',
      `lines[3].value: one line of 1 to ${MISSION_CARD_LIMITS.value} characters`,
    ]);
  });
});
