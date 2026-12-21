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
  assertPortingTable,
  assertUseCases,
  assertZoneLabels,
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
  it('keeps its porting table: the zone sends move to sending from the domain', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), resendPlugin, resendDemo),
    ).not.toThrow();
  });

  it("turns each domain's zone lists into its recipient labels internal and allowlist", () => {
    const zones = assertZoneLabels(new URL('../../', import.meta.url), resendPlugin);
    expect(zones.labels.map((z) => `${z.label}:${z.key}:${z.field}:${z.action}`)).toEqual([
      'internal:internal_domains:domain:resend.send-to',
      'allowlist:allowlist_domains:domain:resend.send-to',
      'allowlist:allowlist_addresses:name:resend.send-to',
    ]);
  });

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
    ).toMatch(/is not a known sending domain/);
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
