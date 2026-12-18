/**
 * The `brevo` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account as the root, its sending domains and lists under it, each domain's recipients
 * named by the calls, the use cases replayed on the demo data under the default limits, the
 * porting table, and the splits a review asks for (risk model §2.1, §7.5).
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';
import {
  assertDeclinesNameNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  assertZoneLabels,
  demoResources,
  risksTouchedByAll,
} from '@vaubaan/plugin-sdk/testing';

import brevoDemo from '../../src/demo.ts';
import brevoPlugin, {
  ACTION,
  brevoCatalog,
  brevoExamples,
  classifyBrevo,
  partsOfBrevo,
  TOOL,
} from '../../src/index.ts';

const resources = demoResources(brevoPlugin, brevoDemo);
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfBrevo(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};
const sender = { email: 'hello@mail.lumen.example' };
const body = { subject: 's', htmlContent: '<p>Hello there</p>' };

/** The tools whose 5.x zone risks SDK 6 splits into a domain part and recipient parts. */
const SENDS = new Set<string>([
  TOOL.sendEmail,
  TOOL.sendBatchEmail,
  TOOL.createCampaign,
  TOOL.sendCampaign,
]);

describe('brevo in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), brevoPlugin, brevoDemo),
    ).not.toThrow();
  });

  it('turns the zone lists into the labels Internal and Allowlist of the recipients', () => {
    expect(() => assertZoneLabels(new URL('../../', import.meta.url), brevoPlugin)).not.toThrow();
  });

  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(brevoPlugin, brevoDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(brevoPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(brevoPlugin)).not.toThrow();
  });

  it('gives every call that sends nothing the actions the 5.x classifier gave as risks', () => {
    for (const [tool, samples] of Object.entries(brevoExamples)) {
      if (SENDS.has(tool)) continue;
      for (const sample of samples) {
        if (sample.expectDenied) continue;
        const old = classifyBrevo(tool, sample.args, sample.resources ?? []);
        if ('denied' in old) throw new Error(`${tool}: ${old.denied}`);
        const risks = risksTouchedByAll(old.slices, brevoCatalog.indexed).filter(
          (id) => id !== 'brevo.uncategorized-write',
        );
        const outcome = partsOfBrevo(tool, sample.args, sample.resources ?? []);
        if ('declined' in outcome) throw new Error(`${tool}: ${outcome.declined}`);
        expect(new Set(outcome.parts.map((p) => p.action)), tool).toEqual(new Set(risks));
      }
    }
  });

  it('replays its use cases on its demo data, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(brevoPlugin, brevoDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times the row's headroom, rounded up.
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('sends from the sender’s domain, to each distinct recipient', () => {
    expect(
      parts(TOOL.sendEmail, {
        sender,
        to: [{ email: 'Ines@Clients.example' }],
        cc: [{ email: 'ops@lumen.example' }, { email: 'ines@clients.example' }],
        ...body,
      }).map((p) => [p.type, p.resource, p.action]),
    ).toEqual([
      ['sending-domain', 'mail.lumen.example', ACTION.sendFrom],
      ['recipient', 'mail.lumen.example:ines@clients.example', ACTION.sendTo],
      ['recipient', 'mail.lumen.example:ops@lumen.example', ACTION.sendTo],
    ]);
  });

  it('gives a batch its bulk action on the domain, beside every recipient', () => {
    const actions = parts(TOOL.sendBatchEmail, {
      sender,
      ...body,
      versions: [
        { to: [{ email: 'a@clients.example' }] },
        { to: [{ email: 'b@clients.example' }] },
      ],
    }).map((p) => p.action);
    expect(actions).toEqual([ACTION.sendFrom, ACTION.sendTo, ACTION.sendTo, ACTION.sendBatch]);
  });

  it('never gives send-from without a recipient, nor campaign-from without a list part', () => {
    for (const [tool, samples] of Object.entries(brevoExamples)) {
      for (const sample of samples) {
        if (sample.expectDenied) continue;
        const outcome = partsOfBrevo(tool, sample.args, sample.resources ?? []);
        if ('declined' in outcome) continue;
        const actions = outcome.parts.map((p) => p.action);
        if (actions.includes(ACTION.sendFrom)) expect(actions, tool).toContain(ACTION.sendTo);
        if (actions.includes(ACTION.campaignFrom)) {
          expect(
            actions.some((a) => a === ACTION.campaignDraft || a === ACTION.campaignSend),
            tool,
          ).toBe(true);
        }
      }
    }
  });

  it('holds a campaign to its sending domain too', () => {
    expect(
      parts(TOOL.sendCampaign, {
        list_id: 21,
        campaign_id: 31,
        sender_domain: 'mail.lumen.example',
      }).map((p) => [p.type, p.resource, p.action]),
    ).toEqual([
      ['list', '21', ACTION.campaignSend],
      ['sending-domain', 'mail.lumen.example', ACTION.campaignFrom],
    ]);
  });

  it('declines a listing when discovery listed no root', () => {
    const withoutRoot = resources.filter((r) => r.type !== 'account');
    expect(partsOfBrevo(TOOL.listLists, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });
});
