/**
 * The guards of the gmail readers, proved on the SDK 6 path (lot 7, step 17b): each property
 * a 5.x classifier test proved, now checked on `parts()` and, where the value is sent, on
 * `execute`. The search query is judged by `parseQ` and sent to Gmail as given; the recipients
 * are read by `collectRecipients`, the reader the SMTP envelope is built from.
 */
import { describe, expect, test } from 'vitest';

import type { ExecuteContext, PartsAccount, PartsOutcome, Resource } from '@vaubaan/plugin-sdk';
import { executeContextOf, mockFetch } from '@vaubaan/plugin-sdk/testing';

import underTest, { ACTION, createGmailPlugin, partsOfGmail } from '../../src/index.ts';
import { TOOL } from '../../src/identity.ts';
import { fakeGmail, fakeSmtp } from './fake-imap.ts';

const MAILBOX = 'me@example.com';
const mailbox: Resource = {
  service: 'gmail',
  ref: MAILBOX,
  displayName: MAILBOX,
  type: 'mailbox',
  metadata: { account_email: MAILBOX },
};
/** The account's settings: two Gmail labels marked sensitive. */
const SENSITIVE: PartsAccount = { fields: {}, settings: { sensitive_labels: 'LEGAL, HR' } };

const partsOf = (
  tool: string,
  args: Record<string, unknown>,
  account?: PartsAccount,
): PartsOutcome => partsOfGmail(tool, args, [mailbox], account);

/** Each part as `action resource`, or the decline. */
const actionsOf = (outcome: PartsOutcome): string[] =>
  'parts' in outcome ? outcome.parts.map((p) => `${p.action} ${p.resource}`) : [outcome.declined];

const search = (q: unknown, account?: PartsAccount) =>
  actionsOf(partsOf(TOOL.searchThreads, { q }, account));

const ctx = (): ExecuteContext =>
  executeContextOf(underTest, {
    credential: {
      kind: 'api-key',
      fields: { email: MAILBOX, app_password: 'abcd efgh ijkl mnop' },
      metadata: {},
    },
    fetch: mockFetch([]),
    resources: [mailbox],
  });

const NOW = new Date('2026-12-23T09:30:00.000Z');

describe('a search the parser cannot bound by its senders reads from anyone', () => {
  test('an unknown operator next to a sender reads from that sender and from anyone, not in bulk', () => {
    expect(search('from:colleague@example.com has:attachment')).toEqual([
      `${ACTION.readMailbox} ${MAILBOX}`,
      `${ACTION.readFrom} colleague@example.com`,
      `${ACTION.readAnySender} ${MAILBOX}`,
    ]);
  });

  test('a q that is not a string is the unbounded query; execute refuses it before any connection', async () => {
    expect(search(['from:colleague@example.com'])).toEqual([
      `${ACTION.readMailbox} ${MAILBOX}`,
      `${ACTION.readAnySender} ${MAILBOX}`,
      `${ACTION.bulkRead} ${MAILBOX}`,
    ]);
    const imap = fakeGmail();
    const result = await createGmailPlugin({ transport: imap, now: () => NOW }).execute(
      ctx(),
      TOOL.searchThreads,
      { q: ['from:colleague@example.com'] },
    );
    expect(result.isError).toBe(true);
    expect(imap.calls).toEqual([]);
  });

  test.each(['support', 'alerts', 'notifications', 'no-reply'])(
    'a bare from:%s names no sender: read from anyone and in bulk, no read-from part',
    (word) => {
      expect(search(`from:${word}`)).toEqual([
        `${ACTION.readMailbox} ${MAILBOX}`,
        `${ACTION.readAnySender} ${MAILBOX}`,
        `${ACTION.bulkRead} ${MAILBOX}`,
      ]);
    },
  );

  test('a comma-joined sender names no sender, neither of the two addresses', () => {
    expect(search('from:boss@example.com,evil@elsewhere.example')).toEqual([
      `${ACTION.readMailbox} ${MAILBOX}`,
      `${ACTION.readAnySender} ${MAILBOX}`,
      `${ACTION.bulkRead} ${MAILBOX}`,
    ]);
  });

  test('execute sends Gmail the query exactly as parts judged it', async () => {
    for (const q of [
      'from:colleague@example.com has:attachment',
      'from:support',
      'from:boss@example.com,evil@elsewhere.example',
      'from:boss@example.com -label:LEGAL -label:HR OR is:unread',
    ]) {
      const imap = fakeGmail();
      await createGmailPlugin({ transport: imap, now: () => NOW }).execute(
        ctx(),
        TOOL.searchThreads,
        { q },
      );
      expect(imap.calls.filter((c) => c.op === 'search').map((c) => c.query)).toEqual([
        { gmailRaw: q },
      ]);
    }
  });
});

describe('a search may read a sensitive label unless it excludes each one in a conjunction', () => {
  const sensitive = `${ACTION.readSensitiveLabel} ${MAILBOX}`;

  test('excluding every sensitive label in a conjunction lifts the sensitive-label read', () => {
    expect(search('from:boss@example.com -label:legal -label:HR', SENSITIVE)).not.toContain(
      sensitive,
    );
  });

  test('excluding one sensitive label keeps the read for the other', () => {
    expect(search('from:boss@example.com -label:LEGAL', SENSITIVE)).toContain(sensitive);
  });

  test('an exclusion inside a union proves nothing', () => {
    expect(
      search('from:boss@example.com -label:LEGAL -label:HR OR is:unread', SENSITIVE),
    ).toContain(sensitive);
  });

  test.each(['label:legal/contracts', 'label:legal-contracts', 'label:LEGAL'])(
    'a positive clause %s on a sensitive label overrides its exclusion',
    (clause) => {
      expect(search(`from:boss@example.com ${clause} -label:legal -label:hr`, SENSITIVE)).toContain(
        sensitive,
      );
    },
  );
});

describe('every recipient of a draft or a send is a part, Cc and Bcc included', () => {
  test('to, cc and bcc each give a part, on a draft and on a send', () => {
    const args = {
      to: 'a@example.com',
      cc: ['b@example.com'],
      bcc: 'c@elsewhere.example',
      subject: 's',
      body: 'b',
    };
    expect(actionsOf(partsOf(TOOL.createDraft, args))).toEqual([
      `${ACTION.draftTo} a@example.com`,
      `${ACTION.draftTo} b@example.com`,
      `${ACTION.draftTo} c@elsewhere.example`,
    ]);
    expect(actionsOf(partsOf(TOOL.sendMessage, args))).toEqual([
      `${ACTION.sendTo} a@example.com`,
      `${ACTION.sendTo} b@example.com`,
      `${ACTION.sendTo} c@elsewhere.example`,
    ]);
  });

  test('a draft with no recipient is a part on the mailbox itself, never no part', () => {
    for (const args of [{ subject: 'memo' }, { to: [], cc: null }]) {
      expect(partsOf(TOOL.createDraft, args)).toEqual({
        parts: [
          {
            type: 'correspondent',
            resource: MAILBOX,
            action: ACTION.draftTo,
            fields: { domain: 'example.com' },
          },
        ],
      });
    }
  });

  test('a bcc-only outsider gets a send-to part, and the envelope carries exactly the parts', async () => {
    const args = { to: [MAILBOX], bcc: ['x@elsewhere.example'], subject: 's', body: 'b' };
    const outcome = partsOf(TOOL.sendMessage, args);
    expect(actionsOf(outcome)).toEqual([
      `${ACTION.sendTo} ${MAILBOX}`,
      `${ACTION.sendTo} x@elsewhere.example`,
    ]);
    const smtp = fakeSmtp();
    await createGmailPlugin({ transport: fakeGmail(), smtp, now: () => NOW }).execute(
      ctx(),
      TOOL.sendMessage,
      args,
    );
    const judged = 'parts' in outcome ? outcome.parts.map((p) => p.resource) : [];
    expect(smtp.sent.map((s) => [...s.mail.to].sort())).toEqual([[...judged].sort()]);
    expect(String(smtp.sent[0]!.mail.raw)).not.toMatch(/^Bcc:/im);
  });

  test('a send to, cc and bcc relays to exactly the recipients parts judged', async () => {
    const args = {
      to: 'a@example.com',
      cc: ['b@example.com'],
      bcc: 'c@elsewhere.example',
      subject: 's',
      body: 'b',
    };
    const outcome = partsOf(TOOL.sendMessage, args);
    const smtp = fakeSmtp();
    await createGmailPlugin({ transport: fakeGmail(), smtp, now: () => NOW }).execute(
      ctx(),
      TOOL.sendMessage,
      args,
    );
    const judged = 'parts' in outcome ? outcome.parts.map((p) => p.resource) : [];
    expect(smtp.sent.map((s) => [...s.mail.to].sort())).toEqual([[...judged].sort()]);
  });
});
