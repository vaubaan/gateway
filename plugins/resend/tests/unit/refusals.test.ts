/**
 * What `partsOfResend` declines before any part: the refusals of the reader (`call.ts`), the
 * one `execute` sends through, with their sentences. Moved from the 5.x `classify.test.ts`
 * with the same inputs and sentences; the parts themselves are in `sdk6.test.ts`.
 *
 * Spec : docs/spec/resend.md §7, §10 ; docs/spec/vaubaan-gateway.md §10.
 */
import { describe, expect, test } from 'vitest';

import { type Resource } from '@vaubaan/plugin-sdk';

import { partsOfResend } from '../../src/parts.ts';

const prodDomain: Resource = {
  service: 'resend',
  ref: 'notifications.acme.com',
  displayName: 'notifications.acme.com',
  metadata: { kind: 'domain', domain_id: 'dom_prod' },
};

const stagingDomain: Resource = {
  service: 'resend',
  ref: 'staging.acme.dev',
  displayName: 'staging.acme.dev',
  metadata: { kind: 'domain', domain_id: 'dom_stg' },
};

const newsletter: Resource = {
  service: 'resend',
  ref: 'seg_x',
  displayName: 'Newsletter',
  metadata: { kind: 'segment', segment_id: 'seg_x' },
};

const mission: readonly Resource[] = [prodDomain, newsletter];

const FROM = 'noreply@notifications.acme.com';

describe('partsOfResend — attachment denial (v1)', () => {
  test('send_email with attachments -> declined', () => {
    const result = partsOfResend(
      'resend__send_email',
      {
        from: FROM,
        to: ['a@acme.com'],
        subject: 'hi',
        attachments: [{ filename: 'f.txt', content: 'x' }],
      },
      mission,
    );
    expect(result).toEqual({ declined: 'attachments: not supported in v1' });
  });

  test('send_email without attachments -> succeeds', () => {
    const result = partsOfResend(
      'resend__send_email',
      { from: FROM, to: ['a@acme.com'], subject: 'hi' },
      mission,
    );
    expect('parts' in result).toBe(true);
  });

  test('send_batch_emails with attachments in one email -> declined', () => {
    const result = partsOfResend(
      'resend__send_batch_emails',
      {
        emails: [
          { from: FROM, to: ['a@acme.com'], subject: 'hi' },
          {
            from: FROM,
            to: ['b@acme.com'],
            subject: 'hi',
            attachments: [{ filename: 'f.txt', content: 'x' }],
          },
        ],
      },
      mission,
    );
    expect(result).toEqual({ declined: 'emails[1].attachments: not supported in v1' });
  });
});

describe('partsOfResend — fields that would escape the split', () => {
  const send = (extra: Record<string, unknown>) =>
    partsOfResend(
      'resend__send_email',
      { from: FROM, to: ['a@acme.com'], subject: 'hi', ...extra },
      mission,
    );
  const deniedReason = (extra: Record<string, unknown>) => {
    const result = send(extra);
    return 'declined' in result ? result.declined : null;
  };

  test.each([
    'To',
    'Cc',
    'Bcc',
    'bcc',
    'BCC',
    'From',
    'Sender',
    'Reply-To',
    'reply-to',
    'Return-Path',
    'Resent-To',
    'Resent-Cc',
    'Resent-Bcc',
    'Resent-From',
    'Resent-Sender',
  ])('a %s header is refused — an internal send stays internal', (header) => {
    expect(deniedReason({ headers: { [header]: 'spy@evil.com' } })).toBe(
      `headers: '${header}' is an envelope header — use the from, to, cc, bcc and reply_to fields`,
    );
  });

  test('a header name or value the reader cannot read as one header is refused', () => {
    expect(deniedReason({ headers: { 'X-A\r\nBcc': 'spy@evil.com' } })).toBe(
      'headers: malformed header name',
    );
    expect(deniedReason({ headers: { 'Bcc ': 'spy@evil.com' } })).toBe(
      'headers: malformed header name',
    );
    expect(deniedReason({ headers: { 'Bcc:': 'spy@evil.com' } })).toBe(
      'headers: malformed header name',
    );
    expect(deniedReason({ headers: { '': 'x' } })).toBe('headers: malformed header name');
    expect(deniedReason({ headers: { 'X-Ref': 'a\r\nBcc: spy@evil.com' } })).toBe(
      "headers: 'X-Ref' must be a single-line string",
    );
    expect(deniedReason({ headers: { 'X-Ref': ['a', 'b'] } })).toBe(
      "headers: 'X-Ref' must be a single-line string",
    );
    expect(deniedReason({ headers: { 'X-Ref': 42 } })).toBe(
      "headers: 'X-Ref' must be a single-line string",
    );
  });

  test('headers of another shape than an object are refused', () => {
    for (const headers of ['Bcc: spy@evil.com', ['Bcc', 'spy@evil.com'], null, 42, true]) {
      expect(deniedReason({ headers }), JSON.stringify(headers)).toBe(
        'headers: expected an object of header names and string values',
      );
    }
  });

  test('ordinary custom headers are accepted and do not change the parts', () => {
    const result = send({
      headers: { 'X-Entity-Ref-ID': 'abc-123', 'List-Unsubscribe': '<https://acme.com/u>' },
    });
    expect(result).toEqual(send({}));
    expect(send({ headers: {} })).toEqual(send({}));
  });

  test('an envelope header in one email of a batch refuses the batch', () => {
    const result = partsOfResend(
      'resend__send_batch_emails',
      {
        emails: [
          { from: FROM, to: ['a@acme.com'], subject: 'hi' },
          { from: FROM, to: ['b@acme.com'], subject: 'hi', headers: { Bcc: 'spy@evil.com' } },
        ],
      },
      mission,
    );
    expect(result).toEqual({
      declined:
        "emails[1].headers: 'Bcc' is an envelope header — use the from, to, cc, bcc and reply_to fields",
    });
  });

  test('attachments in any shape but an empty list are refused', () => {
    for (const attachments of [{ filename: 'f.txt' }, 'f.txt', null, 1, true, [null]]) {
      expect(deniedReason({ attachments }), JSON.stringify(attachments)).toBe(
        'attachments: not supported in v1',
      );
    }
    expect(deniedReason({ attachments: [] })).toBeNull();
    expect(
      partsOfResend(
        'resend__send_batch_emails',
        { emails: [{ from: FROM, to: ['a@acme.com'], subject: 'hi', attachments: 'f.txt' }] },
        mission,
      ),
    ).toEqual({ declined: 'emails[0].attachments: not supported in v1' });
  });

  test('an id made of dots only is refused — it would collapse the URL path', () => {
    for (const id of ['.', '..', '...']) {
      expect(partsOfResend('resend__get_email', { id }, mission)).toEqual({
        declined: 'id: missing or malformed identifier',
      });
      expect(partsOfResend('resend__delete_contact', { id }, mission)).toEqual({
        declined: 'id: missing or malformed contact id or email',
      });
      expect(partsOfResend('resend__send_broadcast', { segment_id: 'seg_x', id }, mission)).toEqual(
        { declined: 'id: missing or malformed identifier' },
      );
    }
    // Resend ids are UUIDs : a dot is refused wherever it stands, not only alone.
    expect(partsOfResend('resend__get_email', { id: 'a.b' }, mission)).toEqual({
      declined: 'id: missing or malformed identifier',
    });
  });
});

describe('partsOfResend — resource resolution', () => {
  const both = [prodDomain, stagingDomain, newsletter];

  test('a from on no mission domain is declined — never widened', () => {
    const result = partsOfResend(
      'resend__send_email',
      { from: 'noreply@acme.com', to: ['alice@acme.com'], subject: 'hi' },
      both,
    );
    expect(result).toEqual({
      declined: "from: 'acme.com' is not a known sending-domain",
      unknown: { type: 'sending-domain', ref: 'acme.com' },
    });
  });

  test('a broadcast send names its sending domain, one of the mission', () => {
    const args = { segment_id: 'seg_x', id: 'brd_xxx' };
    expect(partsOfResend('resend__send_broadcast', args, mission)).toEqual({
      declined: 'sender_domain: domain: missing or malformed ref',
    });
    expect(
      partsOfResend('resend__send_broadcast', { ...args, sender_domain: 'other.example' }, mission),
    ).toEqual({
      declined: "sender_domain: 'other.example' is not a known sending-domain",
      unknown: { type: 'sending-domain', ref: 'other.example' },
    });
  });
});

describe('partsOfResend — denials', () => {
  const send = { from: FROM, to: ['alice@acme.com'], subject: 'hi' };
  const notASendingDomain = {
    declined: "from: 'notifications.acme.com' is not a known sending-domain",
    unknown: { type: 'sending-domain', ref: 'notifications.acme.com' },
  };

  test('unknown tool -> declined', () => {
    const result = partsOfResend('resend__bogus', {}, mission);
    expect(result).toEqual({ declined: "unknown resend tool 'resend__bogus'." });
  });

  test('no resend resource in the mission -> a send is declined', () => {
    expect(partsOfResend('resend__send_email', send, [])).toEqual(notASendingDomain);
  });

  test('resources of another service are ignored (resource picker)', () => {
    const other: Resource = { ...prodDomain, service: 'stripe' };
    expect(partsOfResend('resend__send_email', send, [other])).toEqual(notASendingDomain);
    expect(partsOfResend('resend__get_domain', { domain: prodDomain.ref }, [other])).toEqual({
      declined: "'notifications.acme.com' is not a known sending-domain",
      unknown: { type: 'sending-domain', ref: 'notifications.acme.com' },
    });
  });
});
