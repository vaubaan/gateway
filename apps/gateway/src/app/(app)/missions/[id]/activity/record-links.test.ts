import { describe, expect, it } from 'vitest';

import { missionRecordHref } from './record-links';

describe('the links of a mission’s pages to the Record', () => {
  it('open the Record of the mission where the Timeline opened, never the Timeline', () => {
    expect(missionRecordHref('mis_1')).toBe('/activity/record?mission=mis_1');
  });

  it('narrow it to one key holder, one agent label, or the calls with no label', () => {
    expect(missionRecordHref('mis_1', { holder: { kind: 'member', key: 'usr_1' } })).toBe(
      '/activity/record?mission=mis_1&holder=member%3Ausr_1',
    );
    expect(missionRecordHref('mis_1', { holder: { kind: 'named', key: 'CI runner' } })).toBe(
      '/activity/record?mission=mis_1&holder=named%3ACI+runner',
    );
    expect(missionRecordHref('mis_1', { agent: 'planner' })).toBe(
      '/activity/record?mission=mis_1&agent=planner',
    );
    expect(missionRecordHref('mis_1', { agent: null })).toBe(
      '/activity/record?mission=mis_1&unlabelled=1',
    );
  });
});
