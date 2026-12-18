import { describe, expect, it } from 'vitest';

import { PART_LOSS_CAUSES } from '../authority/mission-grounds';
import { explainLostAccount } from './lost-account';

describe('explainLostAccount', () => {
  it('says in one line which account, why, and that its calls are refused, for every cause', () => {
    for (const cause of PART_LOSS_CAUSES) {
      const explanation = explainLostAccount({ cause }, 'vps-rp-skills');
      expect(explanation.summary).toMatch(/calls through it are refused/);
      expect(explanation.lines.join(' ')).toContain('never comes back');
    }
  });

  it('words a disconnected account as a user’s act, for good', () => {
    const explanation = explainLostAccount({ cause: 'account-revoked' }, 'vps-rp-skills');
    expect(explanation.summary).toBe(
      '“vps-rp-skills” was disconnected by a user; calls through it are refused.',
    );
    expect(explanation.lines.join(' ')).toContain('until someone removes it from the mission');
  });

  it('never words the loss through the creator: the creator is information, never a right', () => {
    for (const cause of PART_LOSS_CAUSES) {
      const { summary, lines } = explainLostAccount({ cause }, 'Depot');
      expect([summary, ...lines].join(' ')).not.toMatch(/creator/i);
    }
  });

  it('names an account that no longer exists without a name', () => {
    expect(explainLostAccount({ cause: 'account-missing' }, null).summary).toBe(
      'This account no longer exists; calls through it are refused.',
    );
  });
});
