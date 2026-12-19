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
  refusalDocUrl,
  refusalToRpcError,
  rpcError,
  rpcSuccess,
  type Refusal,
} from '../../src/errors.ts';
import { REFUSAL_CODES, type RefusalCode } from '../../src/types.ts';
import { FIVE_REFUSALS, isFiveRefusal } from '@vaubaan/shared';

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
  'resource-unsorted': () =>
    refuse.resourceUnsorted({
      cited_ref: 'acme/billing',
      account: { id: 'con_1', name: 'GitHub (acme)' },
      allowed_resources: [{ ref: 'acme/api', labels: [], display_name: 'API' }],
      request: { id: 'req_sort_1', url: 'https://gateway.example.test/r/req_sort_1' },
      hint: "Resource 'acme/billing' of account 'GitHub (acme)' is in Unsorted. A request to sort it was raised.",
    }),
  'label-not-in-mission': () =>
    refuse.labelNotInMission({
      cited_ref: 'acme/billing',
      account: { id: 'con_1', name: 'GitHub (acme)' },
      allowed_resources: [
        { ref: 'acme/api', labels: [], display_name: 'API' },
        { ref: 'acme/web', labels: ['prod'], display_name: null },
      ],
    }),
  'action-not-granted': () =>
    refuse.actionNotGranted({
      missing_risks: ['github.merge-protected'],
      executed_slices: [slice],
      hint: 'this mission does not accept [github.merge-protected]. Ask the mission creator to re-issue with these risks accepted, or restrict the operation.',
    }),
  'limit-reached': () =>
    refuse.limitReached({
      risk_id: 'github.push-feature-branch',
      quota: 50,
      consumed: 50,
      period_end: '2026-10-14T00:00:00.000Z',
      request_id: 'req_reset_1',
      request_url: 'https://gateway.example.test/r/req_reset_1',
    }),
  'approval-required': () =>
    refuse.approvalRequired({
      risk_id: 'github.merge-protected',
      fingerprint: 'sha256:0123456789abcdef',
      request_id: 'req_appr_1',
      request_url: 'https://gateway.example.test/r/req_appr_1',
      expires_at: '2026-10-13T12:30:00.000Z',
      approval_valid_seconds: 600,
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
  'creation-outside-mission': () =>
    refuse.creationOutsideMission({
      created: { type: 'branch', type_word: 'branch', parent: 'acme/app', name: 'foo' },
      label: null,
    }),
  'rate-limited': () =>
    refuse.rateLimited({
      risk_id: 'github.read-repo',
      limit: { max: 60, window_seconds: 60 },
      retry_after_seconds: 12,
    }),
  'account-unavailable': () =>
    refuse.accountUnavailable({
      account: { id: 'con_1', name: 'GitHub (acme)' },
      status: 'expired',
      users: ['ana@example.test', 'bo@example.test'],
    }),
  'mission-revoked': () => refuse.missionRevoked(),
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
  test('there are exactly thirteen codes and a builder sample for each', () => {
    expect(REFUSAL_CODES).toHaveLength(13);
    expect(new Set(REFUSAL_CODES).size).toBe(13);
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

  test.each(FIVE_REFUSALS)(
    '%s carries its request (id and URL, or null) and its anchor on the refusals page',
    (code) => {
      const r = SAMPLES[code]() as Refusal & {
        request_id?: unknown;
        request_url?: unknown;
        doc_url?: unknown;
      };
      expect(Object.hasOwn(r, 'request_id')).toBe(true);
      expect(Object.hasOwn(r, 'request_url')).toBe(true);
      expect(r.doc_url).toBe(`https://vaubaan.com/docs/reference/refusals#${code}`);
      expect(r.doc_url).toBe(refusalDocUrl(code));
    },
  );

  test('no refusal carries a field of the retired words', () => {
    // Spelled in parts: the retired words appear in no source but the history's.
    const retired = ['claim', 'approval'].map((word) => `${word}_url`);
    for (const code of REFUSAL_CODES) {
      const r = SAMPLES[code]() as unknown as Record<string, unknown>;
      for (const field of retired) expect(Object.hasOwn(r, field)).toBe(false);
    }
  });

  test('the other answers raise no request and carry no anchor', () => {
    for (const code of REFUSAL_CODES.filter((c) => !isFiveRefusal(c))) {
      const r = SAMPLES[code]() as unknown as Record<string, unknown>;
      expect(Object.hasOwn(r, 'request_url')).toBe(false);
      expect(Object.hasOwn(r, 'doc_url')).toBe(false);
    }
  });
});

describe('refusal fields', () => {
  test('resource-unsorted: cited ref, account, the request raised, the host hint kept', () => {
    const r = SAMPLES['resource-unsorted']();
    if (r.code !== 'resource-unsorted') throw new Error('wrong code');
    expect(r.cited_ref).toBe('acme/billing');
    expect(r.account).toEqual({ id: 'con_1', name: 'GitHub (acme)' });
    expect(r.request_id).toBe('req_sort_1');
    expect(r.request_url).toBe('https://gateway.example.test/r/req_sort_1');
    expect(r.hint).toContain('Unsorted');
  });

  test('resource-unsorted: none raised reads null', () => {
    const r = refuse.resourceUnsorted({
      cited_ref: 'x',
      account: { id: 'c', name: 'C' },
      allowed_resources: [],
      request: null,
      hint: 'No request was raised for this resource.',
    });
    expect(r.request_id).toBeNull();
    expect(r.request_url).toBeNull();
  });

  test('action-not-granted: missing risks, executed slices, the engine hint names the risks', () => {
    const r = SAMPLES['action-not-granted']();
    if (r.code !== 'action-not-granted') throw new Error('wrong code');
    expect(r.missing_risks).toEqual(['github.merge-protected']);
    expect(r.executed_slices).toEqual([slice]);
    expect(r.hint).toContain('github.merge-protected');
    expect(r.request_id).toBeNull();
  });

  test('action-not-granted: the request raised and its label', () => {
    const r = refuse.actionNotGranted({
      missing_risks: ['x.y'],
      executed_slices: [],
      hint: 'engine hint',
      request: { request_id: 'req_1', request_url: 'https://g.test/r/req_1', label: 'Prod' },
    });
    expect(r.hint).toBe('engine hint');
    expect(r.request_id).toBe('req_1');
    expect(r.request_url).toBe('https://g.test/r/req_1');
    expect(r.label).toBe('Prod');
  });

  test('limit-reached: risk, limit, count, period end, the reset request; hint hands the URL to a human', () => {
    const r = SAMPLES['limit-reached']();
    if (r.code !== 'limit-reached') throw new Error('wrong code');
    expect(r.risk_id).toBe('github.push-feature-branch');
    expect(r.quota).toBe(50);
    expect(r.consumed).toBe(50);
    expect(r.period_end).toBe('2026-10-14T00:00:00.000Z');
    expect(r.request_id).toBe('req_reset_1');
    expect(r.request_url).toBe('https://gateway.example.test/r/req_reset_1');
    expect(r.hint).toContain(r.request_url);
    expect(r.hint).toContain(r.period_end!);
    expect(r.hint).toMatch(/reset the counter/);
    expect(r.hint).toMatch(/human/i);
  });

  test('approval-required: risk, fingerprint, request, expiry, validity; hint says replay identically', () => {
    const r = SAMPLES['approval-required']();
    if (r.code !== 'approval-required') throw new Error('wrong code');
    expect(r.risk_id).toBe('github.merge-protected');
    expect(r.fingerprint).toBe('sha256:0123456789abcdef');
    expect(r.request_id).toBe('req_appr_1');
    expect(r.request_url).toBe('https://gateway.example.test/r/req_appr_1');
    expect(r.expires_at).toBe('2026-10-13T12:30:00.000Z');
    expect(r.approval_valid_seconds).toBe(600);
    expect(r.hint).toContain(r.request_url);
    expect(r.hint).toContain(r.expires_at);
    expect(r.hint).toMatch(/replay this call with the same tool and exactly the same arguments/);
    expect(r.hint).toMatch(/within 600s of the grant/);
    expect(r.hint).toMatch(/used once/);
    expect(r.hint).toMatch(/Nothing was executed and nothing is held/);
  });

  test('label-not-in-mission: cited ref, account, allowed resources listed in the hint, no request yet', () => {
    const r = SAMPLES['label-not-in-mission']();
    if (r.code !== 'label-not-in-mission') throw new Error('wrong code');
    expect(r.cited_ref).toBe('acme/billing');
    expect(r.account).toEqual({ id: 'con_1', name: 'GitHub (acme)' });
    expect(r.allowed_resources.map((x) => x.ref)).toEqual(['acme/api', 'acme/web']);
    expect(r.request_id).toBeNull();
    expect(r.hint).toContain('acme/billing');
    expect(r.hint).toContain('acme/api, acme/web');
  });

  test('label-not-in-mission: empty selection says "no resource"', () => {
    const r = refuse.labelNotInMission({
      cited_ref: 'x',
      account: { id: 'c', name: 'C' },
      allowed_resources: [],
    });
    expect(r.hint).toContain('no resource');
  });

  test('label-not-in-mission: a selection says a person who reaches the mission can add the resource to it', () => {
    const r = refuse.labelNotInMission({
      cited_ref: 'new-board',
      account: { id: 'con_1', name: 'Miro (acme)' },
      allowed_resources: [{ ref: 'old-board', labels: [], display_name: null }],
    });
    expect(r.hint).toContain(
      "A resource this mission creates through the gateway lands where the account's rules place it.",
    );
    expect(r.hint).toContain(
      'tell the human: a person who reaches the mission may give it the label that holds it (your key stays the same and your next call reaches it).',
    );
  });

  test('label-not-in-mission: a mission holding a label says that what it reaches is read at each call', () => {
    const r = refuse.labelNotInMission({
      cited_ref: 'new-app',
      account: { id: 'con_1', name: 'Fly (acme)' },
      allowed_resources: [{ ref: 'web', labels: ['prod'], display_name: null }],
      holds_labels: true,
    });
    expect(r.code).toBe('label-not-in-mission');
    expect(r.cited_ref).toBe('new-app');
    expect(r.hint).toContain(
      'It also reaches, at each call, every item that then carries a label it holds: an item labelled later is reached from the next call, one relabelled out of it no longer is.',
    );
  });

  test('rate-limited: risk, limit, retry delay', () => {
    const r = SAMPLES['rate-limited']();
    if (r.code !== 'rate-limited') throw new Error('wrong code');
    expect(r.risk_id).toBe('github.read-repo');
    expect(r.limit).toEqual({ max: 60, window_seconds: 60 });
    expect(r.retry_after_seconds).toBe(12);
    expect(r.hint).toContain('12s');
    expect(r.hint).toMatch(/no request was raised/);
    expect(r.hint).toMatch(/whatever the mission/);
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

  test('mission-revoked: says it never comes back', () => {
    const r = SAMPLES['mission-revoked']();
    if (r.code !== 'mission-revoked') throw new Error('wrong code');
    expect(r.hint).toContain('revoked');
    expect(r.hint).toContain('nothing brings it back');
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
    expect(isRefusal('action-not-granted')).toBe(false);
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
    expect([...AUTH_FAILURE_REASONS]).toEqual(['token-rotated', 'token-revoked', 'token-expired']);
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
    // The thirteen refusal codes are untouched.
    expect(REFUSAL_CODES).toHaveLength(13);
  });

  test('an unknown bearer carries no reason: nothing is said about a token that was never proven', () => {
    expect(new AuthError('unknown or revoked bearer.').reason).toBeNull();
  });
});

describe('refusalToRpcError', () => {
  test('maps to -32603 with the whole refusal as data and the code in the message', () => {
    const r = SAMPLES['limit-reached']();
    const err = refusalToRpcError(7, r);
    expect(err.jsonrpc).toBe('2.0');
    expect(err.id).toBe(7);
    expect(err.error.code).toBe(REFUSAL_RPC_CODE);
    expect(err.error.code).toBe(-32603);
    expect(err.error.message).toContain('limit-reached');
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
    const r = refuse.actionNotGranted({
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
