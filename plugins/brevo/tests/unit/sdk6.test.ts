/**
 * The `brevo` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account as the root, its sending domains and lists under it, each domain's recipients
 * named by the calls, the use cases replayed on the demo data under the default limits, the
 * porting table, and the splits a review asks for (risk model §2.1, §7.5).
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';
import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertUseCases,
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
import { brevoCredential } from '../../src/credential.ts';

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
  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(brevoPlugin, brevoDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(brevoPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(brevoPlugin)).not.toThrow();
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

describe('brevo in SDK 6: what the actions and the send tools say', () => {
  it('no action label or reason speaks of zones; read-domains points to the catalog', () => {
    const actions = brevoPlugin.actions ?? [];
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) {
      // The tool keeps its name; what the action says around it names no zone.
      const said = `${action.id}: ${action.label} — ${action.reason}`.replaceAll(
        /\w*describe_zones/g,
        'the tool',
      );
      expect(said).not.toMatch(/zon(e|ing)/i);
    }
    const readDomains = actions.find((action) => action.id === ACTION.readDomains);
    expect(readDomains?.reason).toContain("mission's catalog for the labels of the recipients");
  });

  it('a send tool says each recipient is a part decided on its label, and names no zone', () => {
    for (const name of [TOOL.sendEmail, TOOL.sendBatchEmail, TOOL.listDomains]) {
      const description = brevoPlugin.tools.find((t) => t.name === name)?.description ?? '';
      expect(description).not.toBe('');
      expect(description).not.toMatch(/zon(e|ing)|worst|allow-?list/i);
    }
    for (const name of [TOOL.sendEmail, TOOL.sendBatchEmail]) {
      const description = brevoPlugin.tools.find((t) => t.name === name)?.description ?? '';
      expect(description).toContain('a part on its `recipient` under the sending domain');
      expect(description).toContain("decided on the label the account's rules put it in");
      expect(description).toContain('one part per recipient; each must pass');
      expect(description).toContain('GET /mcp/catalog');
    }
  });
});

describe('brevo at connection: what the key help and the summary say', () => {
  it('the key help says the recipients are sorted into labels, and names no zone', () => {
    const help = brevoCredential.fields.map((field) => field.help ?? '').join(' ');
    expect(help).not.toMatch(/zon(e|ing)|worst|allow-?list/i);
    expect(help).toContain('sort the recipients into labels by rules on the address or its domain');
  });

  it('the summary says how a recipient is decided, and names no zone', () => {
    const summary = brevoPlugin.summary ?? '';
    expect(summary).not.toMatch(/zon(e|ing)|worst|allow-?list/i);
    expect(summary).toMatch(/recipient.*(label|sorts)/);
  });
});
