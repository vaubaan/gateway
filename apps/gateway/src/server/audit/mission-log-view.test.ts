/**
 * `eventView`, the projection of a mission log event the activity of a mission
 * shows (spec §4.2 "Mission log"): the named fields of its details and nothing else, so
 * no argument ever reaches a page; an event with no or malformed details reads without
 * throwing.
 */
import { describe, expect, it } from 'vitest';

import { eventView } from './mission-log-view';

const MERGE = 'github.merge-protected';
const ARGUMENT_MARKER = 'RAW-ARGUMENT-MARKER-7f3a';

describe('eventView', () => {
  it('surfaces the named fields of an event and nothing else of its details', () => {
    const shown = eventView(
      {
        id: 'e-1',
        missionLogId: 's-1',
        ts: '2026-10-13T09:00:00.000Z',
        kind: 'call-allowed',
        riskId: MERGE,
        holdingId: null,
        actorUserId: 'u-1',
        details: {
          tool: 'github__merge_pull_request',
          fingerprint: 'sha256:abc',
          risk_ids: [MERGE],
          agent_label: null,
          remaining: { [MERGE]: 1 },
          approval_ids: ['a-1'],
          arguments: { secret: ARGUMENT_MARKER },
          args: ARGUMENT_MARKER,
          anything_else: ARGUMENT_MARKER,
        },
      },
      'ada@example.com',
      new Map(),
    );
    expect(shown).toEqual({
      id: 'e-1',
      ts: '2026-10-13T09:00:00.000Z',
      kind: 'call-allowed',
      risk_ids: [MERGE],
      actor_email: 'ada@example.com',
      tool: 'github__merge_pull_request',
      refusal_code: null,
      agent_label: null,
      holder: null,
      remaining: { [MERGE]: 1 },
      request_id: null,
      request_sort: null,
      request_state: null,
      approvals_consumed: 1,
      limits: null,
      created_refs: null,
      permission: null,
      mission_change: null,
      request_reason: null,
      tokens_revoked: null,
      token_prefix: null,
      replaced_prefix: null,
      credits: null,
      dimension: null,
      expires_at: null,
    });
    expect(JSON.stringify(shown)).not.toContain(ARGUMENT_MARKER);
  });

  it('reads an event with no details', () => {
    expect(
      eventView(
        {
          id: 'e-2',
          missionLogId: 's-1',
          ts: '2026-10-13T09:00:00.000Z',
          kind: 'reset',
          riskId: null,
          holdingId: null,
          actorUserId: null,
          details: null,
        },
        null,
        new Map(),
      ),
    ).toMatchObject({ risk_ids: [], tool: null, remaining: null });
  });

  it('shows an event with malformed details without detail, and does not throw', () => {
    const shown = eventView(
      {
        id: 'e-3',
        missionLogId: 's-1',
        ts: '2026-10-13T09:00:00.000Z',
        kind: 'call-allowed',
        riskId: MERGE,
        holdingId: null,
        actorUserId: 'u-1',
        // A list with a non-text entry, a count that is not a number, missing keys.
        details: {
          tool: 'github__merge_pull_request',
          risk_ids: [MERGE, 7],
          remaining: { [MERGE]: 1, bogus: 'x' },
          args: ARGUMENT_MARKER,
        },
      },
      'ada@example.com',
      new Map(),
    );
    expect(shown).toEqual({
      id: 'e-3',
      ts: '2026-10-13T09:00:00.000Z',
      kind: 'call-allowed',
      risk_ids: [MERGE],
      actor_email: 'ada@example.com',
      tool: null,
      refusal_code: null,
      agent_label: null,
      holder: null,
      remaining: null,
      request_id: null,
      request_sort: null,
      request_state: null,
      approvals_consumed: 0,
      limits: null,
      created_refs: null,
      permission: null,
      mission_change: null,
      request_reason: null,
      tokens_revoked: null,
      token_prefix: null,
      replaced_prefix: null,
      credits: null,
      dimension: null,
      expires_at: null,
    });
  });

  it("reads a refused call's request sort off the request, never off its code (P852)", () => {
    const refused = (requestId: string | null) =>
      eventView(
        {
          id: 'e-4',
          missionLogId: 's-1',
          ts: '2026-10-13T09:00:00.000Z',
          kind: 'call-refused',
          riskId: null,
          holdingId: null,
          actorUserId: null,
          details: {
            tool: 'github__get_file_contents',
            fingerprint: 'sha256:abc',
            risk_ids: [],
            agent_label: null,
            refusal_code: 'label-not-in-mission',
            request_id: requestId,
          },
        },
        null,
        new Map([
          ['req-reach', 'reach-resource'],
          ['req-root', 'add-label'],
        ]),
      );
    expect(refused('req-reach')).toMatchObject({ request_sort: 'reach-resource' });
    expect(refused('req-root')).toMatchObject({ request_sort: 'add-label' });
    expect(refused('req-gone')).toMatchObject({ request_sort: null });
    expect(refused(null)).toMatchObject({ request_id: null, request_sort: null });
  });
});
