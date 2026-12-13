import { describe, expect, it } from 'vitest';

import {
  APPROVAL_RESOLUTIONS,
  approvalOptions,
  checkApprovalDecision,
  formatDelay,
  parseApprovalDecision,
  quoted,
  type ApprovalRiskSituation,
  type ApprovalSituation,
} from './approval';

const RISK = 'github.merge-protected';
const OTHER = 'github.delete-branch';

/** A one-risk override (`gate`) applies to the single risk of the request. */
type Overrides = Partial<ApprovalSituation> &
  Partial<Omit<ApprovalRiskSituation, 'risk_id' | 'holding_id'>>;

function situation(overrides: Overrides = {}): ApprovalSituation {
  const { gate = 'approval', ...rest } = overrides;
  return {
    mission_state: 'active',
    risks: [{ risk_id: RISK, holding_id: 'label-1', gate }],
    tool: 'github__merge_pull_request',
    approval_valid_seconds: 600,
    request_expires_at: '2026-10-14T09:00:00.000Z',
    ...rest,
  };
}

/** A request that covers a call touching two gated risks. */
function twoRisks(
  first: Partial<ApprovalRiskSituation> = {},
  second: Partial<ApprovalRiskSituation> = {},
): ApprovalSituation {
  return situation({
    risks: [
      { risk_id: RISK, holding_id: 'label-1', gate: 'approval', ...first },
      { risk_id: OTHER, holding_id: 'label-1', gate: 'approval', ...second },
    ],
  });
}

const optionOf = (s: ApprovalSituation, resolution: string) => {
  const option = approvalOptions(s).find((o) => o.resolution === resolution);
  if (!option) throw new Error(`no option ${resolution}`);
  return option;
};

describe('approvalOptions', () => {
  it('always returns the two actions in the same order, each with one line of consequence', () => {
    // No "open the gate for the rest of the period": a gate is the label's (ADR
    // each-label-carries-its-rights-a-mission-picks-labels).
    const options = approvalOptions(situation());
    expect(options.map((o) => o.resolution)).toEqual(['grant', 'refuse']);
    expect(options.map((o) => o.label)).toEqual(['Approve this action', 'Refuse']);
    for (const option of options) {
      expect(option.unavailable).toBeNull();
      expect(option.consequence.length).toBeGreaterThan(20);
      expect(option.consequence).not.toContain('\n');
    }
  });

  it('says what a grant covers: this tool, once, within the configured delay, against the budget', () => {
    const { consequence } = optionOf(situation(), 'grant');
    expect(consequence).toContain('github__merge_pull_request');
    expect(consequence).toContain('once, within 10 minutes');
    expect(consequence).toContain('quota and the rate limit');
    expect(optionOf(situation({ approval_valid_seconds: 90 }), 'grant').consequence).toContain(
      'within 90 seconds',
    );
  });
});

describe('checkApprovalDecision', () => {
  it('accepts both resolutions on an active mission whose risk is gated', () => {
    for (const resolution of APPROVAL_RESOLUTIONS) {
      expect(checkApprovalDecision(situation(), { resolution })).toBeNull();
    }
  });

  it('a refusal is always possible', () => {
    for (const state of ['revoked', 'orphaned', 'expired'] as const) {
      expect(
        checkApprovalDecision(situation({ mission_state: state }), { resolution: 'refuse' }),
      ).toBeNull();
    }
    expect(checkApprovalDecision(situation({ gate: null }), { resolution: 'refuse' })).toBeNull();
  });

  it.each([
    ['revoked', 'mission-closed'],
    ['orphaned', 'mission-closed'],
    ['expired', 'mission-expired'],
  ] as const)('a %s mission takes no grant (%s)', (state, code) => {
    const s = situation({ mission_state: state });
    expect(checkApprovalDecision(s, { resolution: 'grant' })?.code).toBe(code);
    expect(optionOf(s, 'grant').unavailable?.code).toBe(code);
    expect(optionOf(s, 'refuse').unavailable).toBeNull();
  });

  it('an orphaned mission: the sentence states until when the request can still be granted', () => {
    const s = situation({ mission_state: 'orphaned' });
    const message = checkApprovalDecision(s, { resolution: 'grant' })?.message;
    expect(message).toContain('until it expires (2026-10-14 09:00 UTC)');
    expect(message).toContain('next refused call opens a new one');
    expect(optionOf(s, 'grant').unavailable?.message).toBe(message);
  });

  it('a risk that left the labels picked takes no grant', () => {
    const s = situation({ gate: null });
    expect(checkApprovalDecision(s, { resolution: 'grant' })?.code).toBe('risk-not-in-policy');
  });

  it('a gate an owner set to auto since leaves the grant possible', () => {
    expect(checkApprovalDecision(situation({ gate: 'auto' }), { resolution: 'grant' })).toBeNull();
  });
});

describe('parseApprovalDecision', () => {
  it('reads a JSON body or form fields', () => {
    for (const resolution of APPROVAL_RESOLUTIONS) {
      expect(parseApprovalDecision({ resolution })).toEqual({ ok: true, decision: { resolution } });
    }
  });

  it.each([
    [null],
    ['grant'],
    [['grant']],
    [{}],
    [{ resolution: 'approve' }],
    // A claim's resolution is not an approval's.
    [{ resolution: 'reset-period' }],
    // An approval takes a resolution and nothing else: no way to widen what is granted.
    [{ resolution: 'grant', fingerprint: 'f'.repeat(64) }],
    // The opening of a gate for the period is gone.
    [{ resolution: 'open-gate' }],
    [{ resolution: 'open-gate', risk_id: 'github.read-code' }],
  ])('refuses %j', (raw) => {
    expect(parseApprovalDecision(raw)).toMatchObject({
      ok: false,
      problem: { code: 'invalid-decision' },
    });
  });
});

describe('formatDelay', () => {
  it.each([
    [600, '10 minutes'],
    [60, '1 minute'],
    [90, '90 seconds'],
    [1, '1 second'],
    [3600, '1 hour'],
    [7200, '2 hours'],
    [5400, '90 minutes'],
  ])('%i s reads "%s"', (seconds, text) => {
    expect(formatDelay(seconds)).toBe(text);
  });
});

describe('a request that covers a call touching several gated risks', () => {
  it('says that one approval covers them all, and names each', () => {
    const grant = optionOf(twoRisks(), 'grant');
    expect(grant.unavailable).toBeNull();
    expect(grant.consequence).toContain(
      'This one approval covers the 2 gated risks the call touches.',
    );
    expect(grant.consequence).toContain(`any other call on '${RISK}' and '${OTHER}' asks again`);
    // A one-risk request reads as it always did.
    expect(optionOf(situation(), 'grant').consequence).not.toContain('This one approval covers');
    expect(optionOf(situation(), 'grant').consequence).toContain(
      `any other call on '${RISK}' asks again`,
    );
  });

  it('one risk that left the policy blocks the grant of the whole call, and is named', () => {
    const s = twoRisks({}, { gate: null });
    expect(checkApprovalDecision(s, { resolution: 'grant' })).toEqual({
      code: 'risk-not-in-policy',
      message: `'${OTHER}' is no longer accepted by the mission.`,
    });
    expect(checkApprovalDecision(s, { resolution: 'refuse' })).toBeNull();
    expect(
      checkApprovalDecision(twoRisks({ gate: null }, { gate: null }), { resolution: 'grant' })
        ?.message,
    ).toBe(`'${RISK}' and '${OTHER}' are no longer accepted by the mission.`);
  });

  it('quotes a list of risks the way a sentence reads', () => {
    expect(quoted([])).toBe('');
    expect(quoted(['a'])).toBe("'a'");
    expect(quoted(['a', 'b'])).toBe("'a' and 'b'");
    expect(quoted(['a', 'b', 'c'])).toBe("'a', 'b' and 'c'");
  });
});
