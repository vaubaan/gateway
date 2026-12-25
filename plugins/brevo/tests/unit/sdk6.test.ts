/**
 * The `brevo` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the account as the root, its sending domains and lists under it, each domain's recipients
 * named by the calls, the use cases replayed on the demo data under the default limits, the
 * porting table, and the splits a review asks for (risk model §2.1, §7.5).
 */
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ROOT_REF, ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';
import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import brevoDemo from '../../src/demo.ts';
import brevoPlugin, { ACTION, brevoExamples, partsOfBrevo, TOOL } from '../../src/index.ts';
import { brevoCredential } from '../../src/credential.ts';
import { API_KEY_FIELD, BREVO_API_BASE } from '../../src/identity.ts';
import { ACCOUNT_TYPE, LIST_TYPE, SENDING_DOMAIN_TYPE } from '../../src/resource-types.ts';
import { PINNED_PARTS } from './pinned-parts.ts';

const resources = demoResources(brevoPlugin, brevoDemo);
const parts = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfBrevo(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  return outcome.parts;
};
const sender = { email: 'hello@mail.lumen.example' };
const body = { subject: 's', htmlContent: '<p>Hello there</p>' };

describe('brevo in SDK 6', () => {
  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(brevoPlugin, brevoDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(brevoPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(brevoPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(brevoPlugin)).not.toThrow();
  });

  // Option A (lot 7, step 17b): each sample's exact parts, pinned once from the 5.x
  // classifier and read against actions.yaml; the regression test of parts() without it.
  it('gives every sample exactly its pinned parts, and declines those it declines', () => {
    expect(Object.keys(PINNED_PARTS).sort()).toEqual(Object.keys(brevoExamples).sort());
    for (const [tool, samples] of Object.entries(brevoExamples)) {
      const pinned = PINNED_PARTS[tool] ?? [];
      expect(samples.length, tool).toBe(pinned.length);
      samples.forEach((sample, i) => {
        const outcome = partsOfBrevo(tool, sample.args, sample.resources ?? []);
        const expected = pinned[i];
        if (sample.expectDenied || expected === null) {
          expect(sample.expectDenied === true && expected === null, `${tool}[${i}]`).toBe(true);
          expect(outcome, `${tool}[${i}]`).toHaveProperty('declined');
          return;
        }
        if ('declined' in outcome) throw new Error(`${tool}[${i}]: ${outcome.declined}`);
        expect(
          outcome.parts.map((part) => [part.type, part.resource, part.action]),
          `${tool}[${i}]`,
        ).toEqual(expected);
      });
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

  it('adds a new contact to each list it names, one part per list', () => {
    // The demo's two lists, Newsletter (21) and Customers (22): every list is a part.
    expect(
      parts(TOOL.createContact, { email: 'new@clients.example', list_ids: [21, 22] }).map((p) => [
        p.type,
        p.resource,
        p.action,
      ]),
    ).toEqual([
      ['account', ACCOUNT_ROOT_REF, ACTION.contactWrite],
      [LIST_TYPE, '21', ACTION.listMemberWrite],
      [LIST_TYPE, '22', ACTION.listMemberWrite],
    ]);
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

describe('brevo in SDK 6: what the shared reader refuses, in parts and in execute', () => {
  const declined = (tool: string, args: Record<string, unknown>) => {
    const outcome = partsOfBrevo(tool, args, resources);
    return 'declined' in outcome ? outcome : null;
  };
  /** What execute answers on the same resources, and the requests it made (none expected). */
  const refusedByExecute = async (tool: string, args: Record<string, unknown>) => {
    const fetch = mockFetch([]);
    const ctx = executeContextOf(brevoPlugin, {
      credential: { kind: 'api-key', fields: { [API_KEY_FIELD]: 'xkeysib-test' }, metadata: {} },
      fetch,
      resources,
    });
    const result = await brevoPlugin.execute(ctx, tool, args);
    expect(result.isError, tool).toBe(true);
    expect(fetch.calls, tool).toHaveLength(0);
    return (result.content[0] as { text: string }).text;
  };
  /** parts declines the call, and execute refuses it with the same reason, sending nothing. */
  const refusedBoth = async (tool: string, args: Record<string, unknown>) => {
    const outcome = declined(tool, args);
    expect(outcome, tool).not.toBeNull();
    expect(await refusedByExecute(tool, args)).toBe(outcome!.declined);
    return outcome!;
  };
  const to = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ email: `u${i}@lumen.example` }));

  it('declines one email to more than 50 recipients, to, cc and bcc counted together', async () => {
    expect(parts(TOOL.sendEmail, { sender, to: to(50), ...body })).toHaveLength(51);
    expect((await refusedBoth(TOOL.sendEmail, { sender, to: to(51), ...body })).declined).toMatch(
      /^to, cc, bcc: 51 recipients, at most 50 per email/,
    );
    expect(
      (
        await refusedBoth(TOOL.sendEmail, {
          sender,
          to: to(40),
          cc: [{ email: 'c@lumen.example' }],
          bcc: to(10).map((p) => ({ email: `b${p.email}` })),
          ...body,
        })
      ).declined,
    ).toMatch(/^to, cc, bcc: 51 recipients/);
  });

  it('declines a look-alike sender domain as an unknown sending domain, naming no domain of the account', async () => {
    expect(
      await refusedBoth(TOOL.sendEmail, {
        sender: { email: 'a@mail.lumen.example.evil.example' },
        to: [{ email: 'bob@lumen.example' }],
        ...body,
      }),
    ).toEqual({
      declined: "'mail.lumen.example.evil.example' is not a known sending-domain",
      unknown: { type: SENDING_DOMAIN_TYPE, ref: 'mail.lumen.example.evil.example' },
    });
  });

  it('declines a recipient that is not one bare address, and a display name that could break a header', async () => {
    for (const email of [
      'x@evil.example, bob@lumen.example',
      'Bob <bob@lumen.example>',
      'Bob bob@lumen.example',
    ]) {
      expect(
        (await refusedBoth(TOOL.sendEmail, { sender, to: [{ email }], ...body })).declined,
        email,
      ).toBe(`to[0]: malformed address '${email}'`);
    }
    expect(
      (
        await refusedBoth(TOOL.sendEmail, {
          sender,
          to: [{ email: 'bob@lumen.example', name: 'x\r\nBcc: e@x.example' }],
          ...body,
        })
      ).declined,
    ).toBe('to[0]: malformed display name');
  });

  it('declines an attachment, a schedule, a template, headers or raw versions on an email: they are no argument', async () => {
    const email = { sender, to: [{ email: 'bob@lumen.example' }], ...body };
    for (const extra of ['attachment', 'scheduledAt', 'templateId', 'headers', 'messageVersions']) {
      expect((await refusedBoth(TOOL.sendEmail, { ...email, [extra]: 1 })).declined, extra).toMatch(
        extra,
      );
    }
    expect(
      (
        await refusedBoth(TOOL.sendBatchEmail, {
          sender,
          ...body,
          versions: [{ to: [{ email: 'bob@lumen.example' }], attachment: 1 }],
        })
      ).declined,
    ).toBe("versions[0]: 'attachment' is not accepted");
  });

  it('declines a list no resource of the account is, on a read and in create_contact list_ids, as an unknown list', async () => {
    const unknown = {
      declined: "'99' is not a known list",
      unknown: { type: LIST_TYPE, ref: '99' },
    };
    expect(await refusedBoth(TOOL.getListContacts, { list_id: 99 })).toEqual(unknown);
    expect(
      await refusedBoth(TOOL.createContact, { email: 'a@b.example', list_ids: [21, 99] }),
    ).toEqual(unknown);
    expect(parts(TOOL.createContact, { email: 'a@b.example', list_ids: [21] })).toEqual([
      { type: ACCOUNT_TYPE, resource: ACCOUNT_ROOT_REF, action: ACTION.contactWrite },
      { type: LIST_TYPE, resource: '21', action: ACTION.listMemberWrite },
    ]);
  });

  it('declines a template on an unknown domain, a new sender on one, an update with nothing to change, and a body under 10 characters', async () => {
    const ref = { domain: 'mail.lumen.example', template_id: 3 };
    expect(
      await refusedBoth(TOOL.getTemplate, { domain: 'other.example', template_id: 3 }),
    ).toEqual({
      declined: "'other.example' is not a known sending-domain",
      unknown: { type: SENDING_DOMAIN_TYPE, ref: 'other.example' },
    });
    expect(
      await refusedBoth(TOOL.updateTemplate, { ...ref, sender: { email: 'x@other.example' } }),
    ).toEqual({
      declined: "'other.example' is not a known sending-domain",
      unknown: { type: SENDING_DOMAIN_TYPE, ref: 'other.example' },
    });
    expect((await refusedBoth(TOOL.updateTemplate, ref)).declined).toBe(
      'nothing to change: name a field to update',
    );
    expect(
      (
        await refusedBoth(TOOL.createTemplate, {
          sender,
          templateName: 'V',
          subject: 'S',
          htmlContent: '<p>short',
        })
      ).declined,
    ).toBe('htmlContent: Brevo requires at least 10 characters');
    expect(
      (await refusedBoth(TOOL.updateTemplate, { ...ref, htmlContent: '<p>short' })).declined,
    ).toBe('htmlContent: Brevo requires at least 10 characters');
  });

  it('writes a template moved to another sending domain on both domains, and sends that sender', async () => {
    const args = {
      domain: 'mail.lumen.example',
      template_id: 3,
      sender: { email: 'qa@staging.lumen.example' },
    };
    expect(parts(TOOL.updateTemplate, args)).toEqual([
      { type: SENDING_DOMAIN_TYPE, resource: 'mail.lumen.example', action: ACTION.templateWrite },
      {
        type: SENDING_DOMAIN_TYPE,
        resource: 'staging.lumen.example',
        action: ACTION.templateWrite,
      },
    ]);
    expect(parts(TOOL.updateTemplate, { ...args, sender })).toEqual([
      { type: SENDING_DOMAIN_TYPE, resource: 'mail.lumen.example', action: ACTION.templateWrite },
    ]);
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BREVO_API_BASE}/smtp/templates/3`,
        body: { id: 3, sender: { email: 'hello@mail.lumen.example' } },
      },
      { method: 'PUT', url: `${BREVO_API_BASE}/smtp/templates/3`, status: 204 },
    ]);
    const ctx = executeContextOf(brevoPlugin, {
      credential: { kind: 'api-key', fields: { [API_KEY_FIELD]: 'xkeysib-test' }, metadata: {} },
      fetch,
      resources,
    });
    const result = await brevoPlugin.execute(ctx, TOOL.updateTemplate, args);
    expect(result.isError).toBeUndefined();
    expect(fetch.calls.map((c) => c.method)).toEqual(['GET', 'PUT']);
    expect(fetch.calls[1]!.json).toEqual({ sender: { email: 'qa@staging.lumen.example' } });
  });
});
