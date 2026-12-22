/**
 * The `resend` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account as the root, its sending domains and segments under it, the recipients of a
 * send under the domain it leaves from; the use cases replayed on the demo data under the
 * default limits. A wrong split is a security hole (risk model §7): the cases below are the
 * ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';
import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import resendDemo from '../../src/demo.ts';
import resendPlugin, {
  ACTION,
  partsOfResend,
  SENDER_DOMAIN_REQUIRED,
  TOOL,
} from '../../src/index.ts';
import { resendCredential } from '../../src/credential.ts';

const resources = demoResources(resendPlugin, resendDemo);
const MAIL = 'mail.northwind.example';
const NEWS = 'news.northwind.example';
const CUSTOMERS = 'seg_customers_eu';
const FROM = `Northwind <notifications@${MAIL}>`;
const actions = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfResend(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts.map((part) => `${part.type}:${part.resource}:${part.action}`);
};
const declined = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfResend(tool, args, resources);
  return 'declined' in outcome ? outcome.declined : null;
};
const sendTo = (domain: string, address: string) =>
  `recipient:${domain}:${address}:${ACTION.sendTo}`;

describe('resend in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(resendPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(resendPlugin)).not.toThrow();
  });

  it('gives each resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(resendPlugin, resendDemo)).not.toThrow();
  });

  it('replays its use cases on its demo data, reaching every action, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(resendPlugin, resendDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('sends from the domain of the from address, to each distinct recipient under it', () => {
    expect(
      actions(TOOL.sendEmail, {
        from: FROM,
        to: ['Buyer <Buyer@Fabrikam.example>', 'ops@northwind.example'],
        cc: ['buyer@fabrikam.example'],
        subject: 's',
      }),
    ).toEqual([
      `sending-domain:${MAIL}:${ACTION.sendFrom}`,
      sendTo(MAIL, 'buyer@fabrikam.example'),
      sendTo(MAIL, 'ops@northwind.example'),
    ]);
    const part = partsOfResend(
      TOOL.sendEmail,
      { from: FROM, to: ['ada@acme.example'], subject: 's' },
      resources,
    );
    expect(part).toHaveProperty(['parts', 1, 'fields'], { domain: 'acme.example' });
  });

  it('never sends from a domain outside the mission, nor to an address it cannot read', () => {
    expect(
      declined(TOOL.sendEmail, {
        from: 'x@billing.northwind.example',
        to: ['a@b.example'],
        subject: 's',
      }),
    ).toMatch(/is not a known sending-domain/);
    expect(declined(TOOL.sendEmail, { from: FROM, to: ['a@b.example, c@d.example'] })).not.toBe(
      null,
    );
  });

  it('a batch sends from each of its domains, in bulk on each, to each recipient once per domain', () => {
    expect(
      actions(TOOL.sendBatchEmails, {
        emails: [
          { from: FROM, to: ['a@x.example'], subject: 's' },
          { from: FROM, to: ['a@x.example', 'b@y.example'], subject: 's' },
          { from: `n@${NEWS}`, to: ['a@x.example'], subject: 's' },
        ],
      }),
    ).toEqual([
      `sending-domain:${MAIL}:${ACTION.sendFrom}`,
      sendTo(MAIL, 'a@x.example'),
      sendTo(MAIL, 'b@y.example'),
      `sending-domain:${NEWS}:${ACTION.sendFrom}`,
      sendTo(NEWS, 'a@x.example'),
      `sending-domain:${MAIL}:${ACTION.sendBatch}`,
      `sending-domain:${NEWS}:${ACTION.sendBatch}`,
    ]);
  });

  it('a broadcast is held by its segment and by the domain it sends from, never by send-from', () => {
    const seg = { segment_id: CUSTOMERS };
    expect(actions(TOOL.createBroadcast, { ...seg, from: `h@${NEWS}`, subject: 's' })).toEqual([
      `segment:${CUSTOMERS}:${ACTION.broadcastDraft}`,
      `sending-domain:${NEWS}:${ACTION.broadcastFrom}`,
    ]);
    expect(actions(TOOL.updateBroadcast, { ...seg, id: 'brd_1', subject: 's' })).toEqual([
      `segment:${CUSTOMERS}:${ACTION.broadcastDraft}`,
    ]);
    expect(actions(TOOL.sendBroadcast, { ...seg, id: 'brd_1', sender_domain: NEWS })).toEqual([
      `segment:${CUSTOMERS}:${ACTION.broadcastSend}`,
      `sending-domain:${NEWS}:${ACTION.broadcastFrom}`,
    ]);
    expect(declined(TOOL.sendBroadcast, { ...seg, id: 'brd_1' })).toMatch(/^sender_domain: /);
    expect(SENDER_DOMAIN_REQUIRED).toMatch(/^sender_domain: required/);
  });

  it('send-from never goes without send-to, broadcast-from never without its segment, on every sample', () => {
    for (const [tool, samples] of Object.entries(resendPlugin.examples ?? {})) {
      for (const sample of samples) {
        const outcome = partsOfResend(tool, sample.args, sample.resources ?? resources);
        if ('declined' in outcome) continue;
        const has = (action: string) => outcome.parts.some((p) => p.action === action);
        if (has(ACTION.sendFrom)) expect(has(ACTION.sendTo), tool).toBe(true);
        if (has(ACTION.broadcastFrom)) {
          expect(has(ACTION.broadcastDraft) || has(ACTION.broadcastSend), tool).toBe(true);
        }
      }
    }
  });

  it('lists, creates and reads contacts on the account, naming what it creates', () => {
    expect(actions(TOOL.listDomains, {})).toEqual([`account:account:${ACTION.listDomains}`]);
    expect(partsOfResend(TOOL.createSegment, { name: ' launch ' }, resources)).toEqual({
      parts: [{ type: 'account', resource: 'account', action: ACTION.segmentCreate }],
      creates: { type: 'segment', parent: 'account', name: 'launch' },
    });
    expect(actions(TOOL.createContact, { email: 'n@x.example', segment_id: CUSTOMERS })).toEqual([
      `account:account:${ACTION.contactWrite}`,
      `segment:${CUSTOMERS}:${ACTION.segmentMemberWrite}`,
    ]);
    const withoutRoot = resources.filter((r) => r.type !== 'account');
    expect(partsOfResend(TOOL.listDomains, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });
});

describe('resend in SDK 6: what parts declines before any part', () => {
  const email = (extra: Record<string, unknown> = {}) => ({
    from: FROM,
    to: ['a@x.example'],
    subject: 's',
    ...extra,
  });
  const withHeaders = (headers: unknown) => declined(TOOL.sendEmail, email({ headers }));

  it('declines a batch with no email, more than 100 emails, a from on no sending domain of the account, or an attachment', () => {
    expect(declined(TOOL.sendBatchEmails, { emails: [] })).toBe(
      'emails: a non-empty list of emails is required',
    );
    expect(declined(TOOL.sendBatchEmails, {})).toBe(
      'emails: a non-empty list of emails is required',
    );
    expect(
      declined(TOOL.sendBatchEmails, { emails: Array.from({ length: 101 }, () => email()) }),
    ).toBe('emails: Resend accepts at most 100 emails per batch');
    // 100 emails is the bound, not past it.
    expect(
      partsOfResend(
        TOOL.sendBatchEmails,
        { emails: Array.from({ length: 100 }, () => email()) },
        resources,
      ),
    ).toHaveProperty('parts');
    expect(
      partsOfResend(
        TOOL.sendBatchEmails,
        { emails: [email(), email({ from: 'x@billing.northwind.example' })] },
        resources,
      ),
    ).toEqual({
      declined: "emails[1].from: 'billing.northwind.example' is not a known sending-domain",
      unknown: { type: 'sending-domain', ref: 'billing.northwind.example' },
    });
    expect(declined(TOOL.sendBatchEmails, { emails: [email({ attachments: [{}] })] })).toBe(
      'emails[0].attachments: not supported in v1',
    );
  });

  it('declines the whole batch when any of its emails carries an attachment', () => {
    expect(
      declined(TOOL.sendBatchEmails, {
        emails: [email(), email({ attachments: [{ filename: 'f.txt', content: 'x' }] })],
      }),
    ).toBe('emails[1].attachments: not supported in v1');
  });

  it('declines a send whose header name or value carries a line break or names Bcc', () => {
    expect(withHeaders({ 'X-A\r\nBcc': 'spy@x.example' })).toBe('headers: malformed header name');
    expect(withHeaders({ 'Bcc ': 'spy@x.example' })).toBe('headers: malformed header name');
    expect(withHeaders({ Bcc: 'spy@x.example' })).toBe(
      "headers: 'Bcc' is an envelope header — use the from, to, cc, bcc and reply_to fields",
    );
    expect(withHeaders({ 'X-Ref': 'a\r\nBcc: spy@x.example' })).toBe(
      "headers: 'X-Ref' must be a single-line string",
    );
    expect(withHeaders({ 'X-Ref': 42 })).toBe("headers: 'X-Ref' must be a single-line string");
    expect(withHeaders({ 'X-Entity-Ref-ID': 'abc-123' })).toBe(null);
  });

  it('declines a send whose headers are not an object of names and values', () => {
    for (const headers of ['Bcc: spy@x.example', ['Bcc', 'spy@x.example'], null, 42, true]) {
      expect(withHeaders(headers), JSON.stringify(headers)).toBe(
        'headers: expected an object of header names and string values',
      );
    }
  });
});

describe('resend in SDK 6: what the actions and the send tools say', () => {
  it('no action label or reason speaks of zones; list-domains points to the catalog', () => {
    const actions = resendPlugin.actions ?? [];
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) {
      // The tool keeps its name; what the action says around it names no zone.
      const said = `${action.id}: ${action.label} — ${action.reason}`.replaceAll(
        /\w*describe_zones/g,
        'the tool',
      );
      expect(said).not.toMatch(/zon(e|ing)/i);
    }
    const listDomains = actions.find((action) => action.id === ACTION.listDomains);
    expect(listDomains?.reason).toContain("mission's catalog for the labels of the recipients");
  });

  it('a send tool says each recipient is a part decided on its label, and names no zone', () => {
    for (const name of [TOOL.sendEmail, TOOL.sendBatchEmails]) {
      const description = resendPlugin.tools.find((t) => t.name === name)?.description ?? '';
      expect(description).not.toMatch(/zon(e|ing)|worst|allowlist|external-unbounded/i);
      expect(description).toContain('is a part on its `recipient` under');
      expect(description).toContain("decided on the label the account's rules put it in");
      expect(description).toContain('one part per recipient; each must pass');
      expect(description).toContain('GET /mcp/catalog');
    }
  });
});

describe('resend at connection: what the key help and the summary say', () => {
  it('the key help says the recipients are sorted into labels, and names no zone', () => {
    const help = resendCredential.fields.map((field) => field.help ?? '').join(' ');
    expect(help).not.toMatch(/zon(e|ing)|worst|allow-?list/i);
    expect(help).toContain('sort the recipients into labels by rules on the address or its domain');
  });

  it('the summary says how a recipient is decided, and names no zone', () => {
    const summary = resendPlugin.summary ?? '';
    expect(summary).not.toMatch(/zon(e|ing)|worst|allow-?list/i);
    expect(summary).toMatch(/recipient.*(label|sorts)/);
  });
});
