/**
 * Structured refusals: every code, every field, the `hint` (spec §10).
 */
import { describe, expect, test } from 'vitest';
import type { Slice } from '@vaubaan/shared';

import {
  AUTH_FAILURE_MESSAGES,
  AUTH_FAILURE_REASONS,
  AUTH_REQUIRED_HTTP_STATUS,
  AUTH_REQUIRED_RPC_CODE,
  AuthError,
  GatewayError,
  REFUSAL_RPC_CODE,
  isRefusal,
  isUnavailableAccountStatus,
  refuse,
  refusalToRpcError,
  rpcError,
  rpcSuccess,
  type Refusal,
} from '../../src/errors.ts';
import { REFUSAL_CODES, type RefusalCode } from '../../src/types.ts';

const slice: Slice = {
  service: 'github',
  path: [
    { kind: 'name', value: 'repo' },
    { kind: 'ident', value: 'acme/api' },
    { kind: 'name', value: 'branch' },
    { kind: 'ident', value: 'main' },
  ],
  action: 'W',
};

/** One refusal per code, built with every field set. */
const SAMPLES: Record<RefusalCode, () => Refusal> = {
  'risk-not-accepted': () =>
    refuse.riskNotAccepted({
      missing_risks: ['github.merge-protected'],
      executed_slices: [slice],
      hint: 'this mission does not accept [github.merge-protected]. Ask the mission creator to re-issue with these risks accepted, or restrict the operation.',
    }),
  'budget-exhausted': () =>
    refuse.budgetExhausted({
      risk_id: 'github.push-feature-branch',
      quota: 50,
      consumed: 50,
      period_end: '2026-10-14T00:00:00.000Z',
      claim_url: 'https://gateway.example.test/r/req_claim_1',
    }),
  'approval-required': () =>
    refuse.approvalRequired({
      risk_id: 'github.merge-protected',
      fingerprint: 'sha256:0123456789abcdef',
      approval_url: 'https://gateway.example.test/r/req_appr_1',
      expires_at: '2026-10-13T12:30:00.000Z',
      approval_valid_seconds: 600,
    }),
  'resource-not-in-mission': () =>
    refuse.resourceNotInMission({
      cited_ref: 'acme/billing',
      account: { id: 'con_1', name: 'GitHub (acme)' },
      allowed_resources: [
        { ref: 'acme/api', labels: [], display_name: 'API' },
        { ref: 'acme/web', labels: ['prod'], display_name: null },
      ],
    }),
  'account-ambiguous': () =>
    refuse.accountAmbiguous({
      service: 'github',
      service_label: 'GitHub',
      names_several: false,
      accounts: [
        {
          id: 'con_1',
          name: 'acme/api',
          resources: [{ ref: 'acme/api', labels: [], display_name: 'API' }],
        },
        {
          id: 'con_2',
          name: 'acme/web',
          resources: [{ ref: 'acme/web', labels: ['prod'], display_name: null }],
        },
      ],
    }),
  'rate-limited': () =>
    refuse.rateLimited({
      risk_id: 'github.read-repo',
      limit: { max: 60, window_seconds: 60 },
      retry_after_seconds: 12,
    }),
  'account-revoked': () =>
    refuse.accountRevoked({
      account: { id: 'con_1', name: 'GitHub (acme)' },
      cause: 'account-revoked',
    }),
  'account-unavailable': () =>
    refuse.accountUnavailable({
      account: { id: 'con_1', name: 'GitHub (acme)' },
      status: 'expired',
      users: ['ana@example.test', 'bo@example.test'],
    }),
  'mission-inactive': () =>
    refuse.missionInactive({ status: 'orphaned', reason: 'the share grounding it was revoked' }),
  'wrong-credential-kind': () =>
    refuse.wrongCredentialKind({
      door: 'execution',
      presented: 'human-session',
      expected: 'mission-token',
    }),
  'tool-unavailable': () =>
    refuse.toolUnavailable({
      tool: 'vercel__get_runtime_logs',
      account: { id: 'acc_1', name: 'Vercel app' },
      reason: "Vercel's MCP server does not accept a key scoped to one project.",
      next: 'A Vercel account scoped to the team runs it.',
    }),
  'call-declined': () =>
    refuse.callDeclined({
      tool: 'vercel__web_fetch_vercel_url',
      account: { id: 'acc_1', name: 'Vercel app' },
      reason: 'url: a deployment URL names no port.',
    }),
};

describe('refusal codes', () => {
  test('there are exactly twelve codes and a builder sample for each', () => {
    expect(REFUSAL_CODES).toHaveLength(12);
    expect(new Set(REFUSAL_CODES).size).toBe(12);
    expect(Object.keys(SAMPLES).sort()).toEqual([...REFUSAL_CODES].sort());
  });

  test.each(REFUSAL_CODES)(
    '%s carries its code, a non-empty hint, and passes the guard',
    (code) => {
      const r = SAMPLES[code]();
      expect(r.code).toBe(code);
      expect(typeof r.hint).toBe('string');
      expect(r.hint.length).toBeGreaterThan(20);
      expect(isRefusal(r)).toBe(true);
      // Serializable as-is into JSON-RPC `data`.
      expect(JSON.parse(JSON.stringify(r))).toEqual(r);
    },
  );
});

describe('refusal fields', () => {
  test('risk-not-accepted: missing risks, executed slices, the engine hint names the risks', () => {
    const r = SAMPLES['risk-not-accepted']();
    expect(r.code).toBe('risk-not-accepted');
    if (r.code !== 'risk-not-accepted') return;
    expect(r.missing_risks).toEqual(['github.merge-protected']);
    expect(r.executed_slices).toEqual([slice]);
    expect(r.hint).toContain('github.merge-protected');
  });

  test('risk-not-accepted: an engine-provided hint is kept verbatim', () => {
    const r = refuse.riskNotAccepted({
      missing_risks: ['x.y'],
      executed_slices: [],
      hint: 'engine hint',
    });
    expect(r.hint).toBe('engine hint');
  });

  test('budget-exhausted: risk, quota, consumed, period end, claim URL; hint hands the URL to a human', () => {
    const r = SAMPLES['budget-exhausted']();
    if (r.code !== 'budget-exhausted') throw new Error('wrong code');
    expect(r.risk_id).toBe('github.push-feature-branch');
    expect(r.quota).toBe(50);
    expect(r.consumed).toBe(50);
    expect(r.period_end).toBe('2026-10-14T00:00:00.000Z');
    expect(r.claim_url).toBe('https://gateway.example.test/r/req_claim_1');
    expect(r.hint).toContain(r.claim_url);
    expect(r.hint).toContain(r.period_end!);
    expect(r.hint).toMatch(/human/i);
  });

  test('budget-exhausted: one-off mission has a null period end and the hint says so', () => {
    const r = refuse.budgetExhausted({
      risk_id: 'a.b',
      quota: 1,
      consumed: 1,
      period_end: null,
      claim_url: 'https://gateway.example.test/r/x',
    });
    expect(r.period_end).toBeNull();
    expect(r.hint).toMatch(/no next period/);
  });

  test('approval-required: risk, fingerprint, approval URL, expiry, validity; hint says replay identically', () => {
    const r = SAMPLES['approval-required']();
    if (r.code !== 'approval-required') throw new Error('wrong code');
    expect(r.risk_id).toBe('github.merge-protected');
    expect(r.fingerprint).toBe('sha256:0123456789abcdef');
    expect(r.approval_url).toBe('https://gateway.example.test/r/req_appr_1');
    expect(r.expires_at).toBe('2026-10-13T12:30:00.000Z');
    expect(r.approval_valid_seconds).toBe(600);
    expect(r.hint).toContain(r.approval_url);
    expect(r.hint).toContain(r.expires_at);
    expect(r.hint).toMatch(/replay this call with the same tool and exactly the same arguments/);
    expect(r.hint).toMatch(/within 600s of the grant/);
    expect(r.hint).toMatch(/used once/);
    expect(r.hint).toMatch(/Nothing was executed and nothing is held/);
  });

  test('resource-not-in-mission: cited ref, account, allowed resources listed in the hint', () => {
    const r = SAMPLES['resource-not-in-mission']();
    if (r.code !== 'resource-not-in-mission') throw new Error('wrong code');
    expect(r.cited_ref).toBe('acme/billing');
    expect(r.account).toEqual({ id: 'con_1', name: 'GitHub (acme)' });
    expect(r.allowed_resources.map((x) => x.ref)).toEqual(['acme/api', 'acme/web']);
    expect(r.hint).toContain('acme/billing');
    expect(r.hint).toContain('acme/api, acme/web');
  });

  test('resource-not-in-mission: empty selection says "no resource"', () => {
    const r = refuse.resourceNotInMission({
      cited_ref: 'x',
      account: { id: 'c', name: 'C' },
      allowed_resources: [],
    });
    expect(r.hint).toContain('no resource');
  });

  test('resource-not-in-mission: a selection says the creator can add the resource to the same mission', () => {
    const r = refuse.resourceNotInMission({
      cited_ref: 'new-board',
      account: { id: 'con_1', name: 'Miro (acme)' },
      allowed_resources: [{ ref: 'old-board', labels: [], display_name: null }],
    });
    expect(r.hint).toContain(
      "A resource this mission creates through the gateway lands where the account's rules place it.",
    );
    expect(r.hint).toContain(
      "tell the human: the mission's creator may give the mission the label that holds it (your key stays the same and your next call reaches it).",
    );
  });

  test('resource-not-in-mission: a mission holding a label says that what it reaches is read at each call', () => {
    const r = refuse.resourceNotInMission({
      cited_ref: 'new-app',
      account: { id: 'con_1', name: 'Fly (acme)' },
      allowed_resources: [{ ref: 'web', labels: ['prod'], display_name: null }],
      holds_labels: true,
    });
    expect(r.code).toBe('resource-not-in-mission');
    expect(r.cited_ref).toBe('new-app');
    expect(r.hint).toContain(
      'It also reaches, at each call, every item that then carries a label it holds: an item labelled later is reached from the next call, one relabelled out of it no longer is.',
    );
    expect(r.hint).toContain(
      "A resource this mission creates through the gateway lands where the account's rules place it.",
    );
  });

  test('rate-limited: risk, limit, retry delay', () => {
    const r = SAMPLES['rate-limited']();
    if (r.code !== 'rate-limited') throw new Error('wrong code');
    expect(r.risk_id).toBe('github.read-repo');
    expect(r.limit).toEqual({ max: 60, window_seconds: 60 });
    expect(r.retry_after_seconds).toBe(12);
    expect(r.hint).toContain('12s');
  });

  test('account-unavailable: account, status, the users to contact', () => {
    const r = SAMPLES['account-unavailable']();
    if (r.code !== 'account-unavailable') throw new Error('wrong code');
    expect(r.account).toEqual({ id: 'con_1', name: 'GitHub (acme)' });
    expect(r.status).toBe('expired');
    expect(r.users).toEqual(['ana@example.test', 'bo@example.test']);
    expect(r.hint).toContain('ana@example.test, bo@example.test');
    expect(r.hint).toContain('expired');
  });

  test('account-unavailable: an account without user points at an administrator', () => {
    const r = refuse.accountUnavailable({
      account: { id: 'c', name: 'Vercel' },
      status: 'without-user',
      users: [],
    });
    expect(r.users).toEqual([]);
    expect(r.hint).toContain('has no user left');
    expect(r.hint).toContain('administrator');
  });

  test('mission-inactive: status and reason', () => {
    const r = SAMPLES['mission-inactive']();
    if (r.code !== 'mission-inactive') throw new Error('wrong code');
    expect(r.status).toBe('orphaned');
    expect(r.reason).toBe('the share grounding it was revoked');
    expect(r.hint).toContain('orphaned');
    expect(r.hint).toContain(r.reason);
  });

  test('mission-inactive: an orphaned mission is told how long an earlier request stays grantable', () => {
    const orphaned = refuse.missionInactive({ status: 'orphaned', reason: 'authority lost' });
    expect(orphaned.hint).toContain(
      'A request opened before the mission was orphaned can be granted only until it expires; after that, your next refused call opens a new one.',
    );
    // Only the reversible status carries that promise.
    for (const status of ['expired', 'revoked'] as const) {
      expect(refuse.missionInactive({ status, reason: 'x' }).hint).not.toContain(
        'until it expires',
      );
    }
  });

  test('wrong-credential-kind: door, presented, expected', () => {
    const r = SAMPLES['wrong-credential-kind']();
    if (r.code !== 'wrong-credential-kind') throw new Error('wrong code');
    expect(r.door).toBe('execution');
    expect(r.presented).toBe('human-session');
    expect(r.expected).toBe('mission-token');
    expect(r.hint).toContain('execution door');
    expect(r.hint).toContain('web interface only');
  });
});

describe('isRefusal', () => {
  test('rejects non-refusals', () => {
    expect(isRefusal(null)).toBe(false);
    expect(isRefusal('risk-not-accepted')).toBe(false);
    expect(isRefusal({ code: 'not-a-code', hint: 'x' })).toBe(false);
    expect(isRefusal({ code: 'rate-limited' })).toBe(false);
    expect(isRefusal({ code: 'rate-limited', hint: '' })).toBe(false);
  });
});

describe('account statuses', () => {
  test('only expired and revoked make an account unavailable', () => {
    expect(isUnavailableAccountStatus('expired')).toBe(true);
    expect(isUnavailableAccountStatus('revoked')).toBe(true);
    expect(isUnavailableAccountStatus('active')).toBe(false);
  });
});

describe('rpcError / rpcSuccess', () => {
  test('rpcError omits data when undefined and keeps it otherwise', () => {
    expect(rpcError(1, -32601, 'Method not found')).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32601, message: 'Method not found' },
    });
    expect(rpcError('a', -32602, 'Invalid params', { field: 'x' }).error.data).toEqual({
      field: 'x',
    });
  });

  test('rpcSuccess wraps the result', () => {
    expect(rpcSuccess(null, { ok: true })).toEqual({
      jsonrpc: '2.0',
      id: null,
      result: { ok: true },
    });
  });
});

describe('transport errors', () => {
  test('AuthError carries the -32001 code and the 401 status', () => {
    const e = new AuthError('unknown bearer');
    expect(e).toBeInstanceOf(GatewayError);
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('AuthError');
    expect(e.code).toBe(AUTH_REQUIRED_RPC_CODE);
    expect(e.code).toBe(-32001);
    expect(e.httpStatus).toBe(AUTH_REQUIRED_HTTP_STATUS);
    expect(e.httpStatus).toBe(401);
    expect(e.message).toBe('unknown bearer');
  });
});

describe('a mission token that stopped working', () => {
  test('is an authentication failure with its reason, never a refusal code', () => {
    expect([...AUTH_FAILURE_REASONS]).toEqual([
      'token-rotated',
      'token-revoked',
      'holder-removed',
      'holder-deactivated',
      'token-expired',
    ]);
    for (const reason of AUTH_FAILURE_REASONS) {
      const error = AuthError.tokenStopped(reason);
      expect(error).toBeInstanceOf(AuthError);
      expect(error.code).toBe(AUTH_REQUIRED_RPC_CODE);
      expect(error.httpStatus).toBe(AUTH_REQUIRED_HTTP_STATUS);
      expect(error.reason).toBe(reason);
      expect(error.message).toBe(AUTH_FAILURE_MESSAGES[reason]);
      // Each tells the agent to go back to a human, and none is a code of the closed set.
      expect(error.message).toMatch(/human/);
      expect((REFUSAL_CODES as readonly string[]).includes(reason)).toBe(false);
    }
    // An expired token is told when it expired.
    const expired = AuthError.tokenExpired('2026-12-14T10:00:00.000Z');
    expect(expired.reason).toBe('token-expired');
    expect(expired.message).toMatch(
      /^this mission token expired at 2026-12-14T10:00:00\.000Z\. .*human/,
    );
    // The twelve refusal codes are untouched.
    expect(REFUSAL_CODES).toHaveLength(12);
  });

  test('an unknown bearer carries no reason: nothing is said about a token that was never proven', () => {
    expect(new AuthError('unknown or revoked bearer.').reason).toBeNull();
  });
});

describe('account-revoked', () => {
  test('says whether the account comes back, and to keep using the other accounts', () => {
    const removed = refuse.accountRevoked({
      account: { id: 'con_1', name: 'GitHub (acme)' },
      cause: 'account-revoked',
    });
    expect(removed).toMatchObject({ code: 'account-revoked', final: true });
    expect(removed.hint).toMatch(/never comes back/);
    expect(removed.hint).toMatch(/other accounts/);
    expect(removed.hint).toMatch(/new mission/);

    const withdrawn = refuse.accountRevoked({
      account: { id: 'con_1', name: 'GitHub (acme)' },
      cause: 'access-withdrawn',
    });
    expect(withdrawn).toMatchObject({ code: 'account-revoked', final: false });
    expect(withdrawn.hint).toMatch(/same token works on it again/);
  });
});

describe('refusalToRpcError', () => {
  test('maps to -32603 with the whole refusal as data and the code in the message', () => {
    const r = SAMPLES['budget-exhausted']();
    const err = refusalToRpcError(7, r);
    expect(err.jsonrpc).toBe('2.0');
    expect(err.id).toBe(7);
    expect(err.error.code).toBe(REFUSAL_RPC_CODE);
    expect(err.error.code).toBe(-32603);
    expect(err.error.message).toContain('budget-exhausted');
    expect(err.error.data).toBe(r);
  });

  test.each(REFUSAL_CODES.map((code) => [code]))(
    '%s : the message a client shows the model holds the code and the whole hint',
    (code: RefusalCode) => {
      const r = SAMPLES[code]();
      expect(refusalToRpcError(1, r).error.message).toBe(
        `Vaubaan refused the call: ${code}. ${r.hint}`,
      );
    },
  );

  test('a refusal no mission could lift carries its hint in the message, and no refusal_id', () => {
    const r = refuse.riskNotAccepted({
      missing_risks: [],
      executed_slices: [slice],
      hint: "no risk in the 'github' catalog matches the executed slice(s).",
    });
    const { message } = refusalToRpcError(1, r).error;
    expect(message).toContain("no risk in the 'github' catalog matches");
    expect(message).not.toContain('refusal_id');
  });

  test('null id is preserved', () => {
    const err = refusalToRpcError(null, SAMPLES['rate-limited']());
    expect(err.id).toBeNull();
  });
});

describe('tool-unavailable and call-declined', () => {
  test('tool-unavailable says nothing was consumed, and what runs the tool', () => {
    const r = refuse.toolUnavailable({
      tool: 't',
      account: { id: 'a', name: 'acct' },
      reason: 'the key is scoped to one project.',
      next: 'A team account runs it.',
    });
    expect(r.hint).toContain('the key is scoped to one project.');
    expect(r.hint).toContain('A team account runs it.');
    expect(r.hint).toContain('Nothing was consumed');
  });

  test("call-declined keeps the plugin's reason, and its hint or the gateway's", () => {
    const own = refuse.callDeclined({
      tool: 't',
      account: { id: 'a', name: 'acct' },
      reason: 'url is required.',
      hint: 'Pass the deployment URL.',
    });
    expect(own.hint).toContain('url is required.');
    expect(own.hint).toContain('Pass the deployment URL.');
    const fallback = refuse.callDeclined({
      tool: 't',
      account: { id: 'a', name: 'acct' },
      reason: 'url is required.',
    });
    expect(fallback.hint).toContain('Change what the reason names');
  });
});
