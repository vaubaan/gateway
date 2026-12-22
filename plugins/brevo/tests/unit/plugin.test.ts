/**
 * The Brevo plugin : the SDK kit, recipient zoning, the classifier and
 * `execute` against `mockFetch`. No test calls Brevo.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import {
  catalogPathIssues,
  catalogPathNextTo,
  parseSlice,
  serializeSlice,
  type ExecuteContext,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertNoWildcard,
  assertPluginWellFormed,
  assertSlicesOnDataModel,
  mockFetch,
  policyFromMacroActions,
  risksTouchedBy,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import { RECIPIENT_LABELS_IN_THE_CATALOG } from '../../src/execute.ts';
import { API_KEY_FIELD, BREVO_API_BASE, SERVICE_ID, TOOL } from '../../src/identity.ts';
import defaultExport, {
  EXAMPLE_DOMAIN,
  EXAMPLE_LIST,
  EXAMPLE_STAGING_DOMAIN,
  brevoCatalog,
  brevoPlugin,
  classifyBrevo,
  parseAddress,
  targetedList,
} from '../../src/index.ts';
import underTest from '../../src/index.ts';

const domain = EXAMPLE_DOMAIN;
const list = EXAMPLE_LIST;
const mission = [domain, list];
const sender = { email: 'news@mail.acme.com' };
const body = { subject: 'Hello', htmlContent: '<p>Hello</p>' };

const ctx = (
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = mission,
): ExecuteContext =>
  executeContextOf(underTest, {
    credential: { kind: 'api-key', fields: { [API_KEY_FIELD]: 'xkeysib-test' }, metadata: {} },
    fetch,
    resources,
  });

const slices = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = mission,
) => {
  const out = classifyBrevo(tool, args, resources);
  if ('denied' in out) throw new Error(out.denied);
  return out.slices.map(serializeSlice);
};

const touched = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = mission,
) =>
  [
    ...new Set(
      slices(tool, args, resources).flatMap((s) => [
        ...risksTouchedBy(parseSlice(s), brevoCatalog.indexed),
      ]),
    ),
  ].sort();

const denied = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = mission,
) => {
  const out = classifyBrevo(tool, args, resources);
  return 'denied' in out ? out.denied : null;
};

/** The plugin's split, `parts()`: what the host decides the call on. */
const partsOf = (
  tool: string,
  args: Record<string, unknown>,
  resources: readonly Resource[] = mission,
): PartsOutcome => {
  return brevoPlugin.parts(tool, args, resources);
};

describe('brevo plugin — structural kit', () => {
  test('well-formed, no wildcard', () => {
    assertPluginWellFormed(brevoPlugin);
    assertNoWildcard(brevoPlugin);
  });

  test('every tool classifies to slices the catalog covers, never the fallback', () => {
    const report = assertCatalogCoverage(brevoPlugin);
    assertSlicesOnDataModel(brevoPlugin, brevoPlugin.examples, { resources: mission });
    expect(catalogPathIssues(brevoPlugin)).toEqual([]);
    const risks = brevoCatalog.catalog.risks;
    expect(report.risksTouched).toEqual(risks.filter((r) => !r.fallback).map((r) => r.id));
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(brevoPlugin, brevoPlugin.examples, {
      resources: mission,
      context: (fetch, resources) => ctx(fetch, resources),
    });
    expect(report.toolsChecked).toBe(brevoPlugin.tools.length);
  });

  test('every permission its examples touch sits at its group’s level: root, the domain or the list', () => {
    assertLevelsMatchExamples(brevoPlugin);
    expect((brevoCatalog.catalog.macro_actions ?? []).map((a) => [a.id, a.level])).toEqual([
      ['look-around', 'root'],
      ['events', 'root'],
      ['contacts', 'root'],
      ['send', 'domain'],
      ['read-templates', 'domain'],
      ['templates', 'domain'],
      ['check', 'list'],
      ['campaign', 'list'],
    ]);
  });

  test('the listings emit root leaves ; delivery events stay a root read of every domain', () => {
    expect(slices(TOOL.listDomains, {})).toEqual(['brevo.domains.R']);
    expect(slices(TOOL.describeZones, {})).toEqual(['brevo.domains.R']);
    expect(touched(TOOL.listLists, {})).toEqual(['brevo.list-lists']);
    expect(touched(TOOL.listCampaigns, {})).toEqual(['brevo.list-campaigns']);
    expect(touched(TOOL.getEmailEvents, {})).toEqual(['brevo.read-email-events']);
    const events = (brevoCatalog.catalog.macro_actions ?? []).find((a) => a.id === 'events');
    expect(events?.description).toMatch(/all domains of the account/);
  });

  test('the catalog is read from a filesystem path next to the plugin module', () => {
    const path = catalogPathNextTo(new URL('../../src/index.ts', import.meta.url));
    expect(path).toBe(fileURLToPath(new URL('../../src/risk-catalog.yaml', import.meta.url)));
    expect(existsSync(path)).toBe(true);
  });

  test('the plugin is the default export, and its version is the package version', () => {
    expect(defaultExport).toBe(brevoPlugin);
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    );
    expect(manifest).toMatchObject({ version: brevoPlugin.version });
    expect(brevoPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
  });

  test('macro-actions : at Careful, reads run, sends wait, a campaign send is not accepted', () => {
    const gates = Object.fromEntries(
      policyFromMacroActions(
        brevoPlugin,
        { 'look-around': 'careful', check: 'careful', send: 'careful', campaign: 'careful' },
        {
          envs: ['staging', 'prod'],
        },
      ).map((line) => [line.risk_id, line.gate]),
    );
    expect(gates).toMatchObject({
      'brevo.read-domains': 'auto',
      'brevo.send-email-internal': 'approval',
      'brevo.campaign-draft': 'auto',
    });
    expect(Object.keys(gates)).not.toContain('brevo.campaign-send');
    expect(Object.keys(gates)).not.toContain(`${SERVICE_ID}.uncategorized-write`);
  });
});

describe('recipient zoning', () => {
  test('a send touches the risk of its worst recipient', () => {
    expect(slices(TOOL.sendEmail, { sender, to: [{ email: 'bob@acme.com' }], ...body })).toEqual([
      'brevo.domain[mail.acme.com].to-zone[internal].W',
    ]);
    expect(
      touched(TOOL.sendEmail, { sender, to: [{ email: 'Ann@Partner.example' }], ...body }),
    ).toEqual(['brevo.send-email-allowlist']);
    expect(
      touched(TOOL.sendEmail, {
        sender,
        to: [{ email: 'bob@acme.com' }],
        bcc: [{ email: 'leak@anyone.example' }],
        ...body,
      }),
    ).toEqual(['brevo.send-email-external-unbounded']);
    expect(
      touched(TOOL.sendEmail, { sender, to: [{ email: 'ceo@client.example' }], ...body }),
    ).toEqual(['brevo.send-email-allowlist']);
  });

  test('empty zone lists make every recipient external', () => {
    const bare: Resource = { ...domain, metadata: { kind: 'domain' } };
    expect(
      touched(TOOL.sendEmail, { sender, to: [{ email: 'bob@acme.com' }], ...body }, [bare]),
    ).toEqual(['brevo.send-email-external-unbounded']);
  });

  test('a batch touches send-batch besides the worst zone', () => {
    expect(
      touched(TOOL.sendBatchEmail, {
        sender,
        ...body,
        versions: [{ to: [{ email: 'bob@acme.com' }] }, { to: [{ email: 'x@anyone.example' }] }],
      }),
    ).toEqual(['brevo.send-batch', 'brevo.send-email-external-unbounded']);
    expect(denied(TOOL.sendBatchEmail, { sender, ...body, versions: [] })).toMatch(
      /1 to 100 versions/,
    );
  });

  test('more than 50 recipients on one email is refused', () => {
    const to = Array.from({ length: 51 }, (_, i) => ({ email: `u${i}@acme.com` }));
    expect(denied(TOOL.sendEmail, { sender, to, ...body })).toMatch(/at most 50 per email/);
  });

  test('a sender off the mission, a malformed recipient, a display-name trick are refused', () => {
    expect(
      denied(TOOL.sendEmail, {
        sender: { email: 'a@mail.acme.com.evil.example' },
        to: [{ email: 'bob@acme.com' }],
        ...body,
      }),
    ).toMatch(/is not a known sending-domain/);
    for (const email of ['x@evil.example, bob@acme.com', 'Bob <bob@acme.com>', 'bob@acme', '']) {
      expect(denied(TOOL.sendEmail, { sender, to: [{ email }], ...body }), email).toMatch(
        /malformed address/,
      );
    }
    expect(
      denied(TOOL.sendEmail, {
        sender,
        to: [{ email: 'bob@acme.com', name: 'x\r\nBcc: e@x.io' }],
        ...body,
      }),
    ).toMatch(/malformed display name/);
    expect(parseAddress('BOB@ACME.COM')).toEqual({ address: 'bob@acme.com', domain: 'acme.com' });
  });

  test('attachments, schedules, templates and headers are not arguments', () => {
    for (const extra of ['attachment', 'scheduledAt', 'templateId', 'headers', 'messageVersions']) {
      expect(
        denied(TOOL.sendEmail, { sender, to: [{ email: 'bob@acme.com' }], ...body, [extra]: 1 }),
        extra,
      ).toMatch(extra);
    }
  });

  test('an external send is one unqualified risk, irreversible : Careful leaves it out', () => {
    const external = slices(
      TOOL.sendEmail,
      { sender: { email: 'qa@staging.acme.com' }, to: [{ email: 'x@anyone.example' }], ...body },
      [EXAMPLE_STAGING_DOMAIN],
    );
    expect(external).toEqual(['brevo.domain[staging.acme.com].to-zone[external-unbounded].W']);
    const entry = brevoCatalog.catalog.risks.find(
      (r) => r.id === 'brevo.send-email-external-unbounded',
    );
    expect(entry?.acceptable_in_envs).toBeUndefined();
    expect(entry?.vector.reversibility).toBe('irreversible');
  });
});

describe('lists, contacts and campaigns', () => {
  test('a list outside the mission is refused', () => {
    expect(denied(TOOL.getListContacts, { list_id: 99 })).toBe("'99' is not a known list");
    expect(denied(TOOL.createContact, { email: 'a@b.io', list_ids: [99] })).toMatch(
      /not a known list/,
    );
  });

  test('reading contacts touches read-lists ; a contact contact-write, a membership list-member-write', () => {
    expect(touched(TOOL.getListContacts, { list_id: 12 })).toEqual(['brevo.read-lists']);
    expect(touched(TOOL.createContact, { email: 'a@b.io' })).toEqual(['brevo.contact-write']);
    expect(touched(TOOL.createContact, { email: 'a@b.io', list_ids: [12] })).toEqual([
      'brevo.contact-write',
      'brevo.list-member-write',
    ]);
    expect(touched(TOOL.addContactsToList, { list_id: 12, emails: ['a@b.io'] })).toEqual([
      'brevo.list-member-write',
    ]);
  });

  test('a campaign draft touches campaign-draft ; a send campaign-send only', () => {
    expect(
      touched(TOOL.createCampaign, {
        list_id: 12,
        name: 'n',
        sender,
        subject: 's',
        htmlContent: '<p>content here</p>',
      }),
    ).toEqual(['brevo.campaign-draft']);
    expect(
      slices(TOOL.sendCampaign, { list_id: 12, campaign_id: 7, sender_domain: 'mail.acme.com' }),
    ).toEqual(['brevo.list[12].campaign[7].send.W']);
    expect(
      touched(TOOL.sendCampaign, { list_id: 12, campaign_id: 7, sender_domain: 'mail.acme.com' }),
    ).toEqual(['brevo.campaign-send']);
  });

  test('a campaign targets one list exactly, or none', () => {
    expect(targetedList({ recipients: { lists: [12] } })).toBe(12);
    expect(targetedList({ recipients: { lists: [12, 13] } })).toBeNull();
    expect(targetedList({ recipients: { lists: [12], segments: [3] } })).toBeNull();
    expect(targetedList({})).toBeNull();
  });
});

describe('executeBrevo with mockFetch', () => {
  test('a send carries the api-key header and only declared fields', async () => {
    const fetch = mockFetch([
      {
        method: 'POST',
        url: `${BREVO_API_BASE}/smtp/email`,
        status: 201,
        body: { messageId: '<m1>' },
      },
    ]);
    await brevoPlugin.execute(ctx(fetch), TOOL.sendEmail, {
      sender,
      to: [{ email: 'Bob@Acme.com', name: 'Bob' }],
      ...body,
    });
    expect(fetch.calls[0]!.headers['api-key']).toBe('xkeysib-test');
    expect(fetch.calls[0]!.json).toEqual({
      sender,
      to: [{ email: 'bob@acme.com', name: 'Bob' }],
      subject: 'Hello',
      htmlContent: '<p>Hello</p>',
    });
  });

  test('a campaign that does not target the named list alone is not sent', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BREVO_API_BASE}/emailCampaigns/7`,
        body: { id: 7, recipients: { lists: [12, 40] } },
      },
    ]);
    const result = await brevoPlugin.execute(ctx(fetch), TOOL.sendCampaign, {
      list_id: 12,
      campaign_id: 7,
      sender_domain: 'mail.acme.com',
    });
    expect(result.isError).toBe(true);
    expect(fetch.calls.map((c) => c.method)).toEqual(['GET']);
  });

  test('a campaign on the named list alone is sent', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BREVO_API_BASE}/emailCampaigns/7`,
        body: { id: 7, sender: { email: 'news@mail.acme.com' }, recipients: { lists: [12] } },
      },
      { method: 'POST', url: `${BREVO_API_BASE}/emailCampaigns/7/sendNow`, status: 204 },
    ]);
    const result = await brevoPlugin.execute(ctx(fetch), TOOL.sendCampaign, {
      list_id: 12,
      campaign_id: 7,
      sender_domain: 'mail.acme.com',
    });
    expect(result.isError).toBeUndefined();
    expect(fetch.calls).toHaveLength(2);
  });

  test('lists and domains are filtered to the mission ; describe_zones is answered locally', async () => {
    const fetch = mockFetch([
      {
        url: `${BREVO_API_BASE}/contacts/lists?limit=50&offset=0`,
        body: {
          lists: [
            { id: 12, name: 'N' },
            { id: 13, name: 'Other' },
          ],
        },
      },
      {
        url: `${BREVO_API_BASE}/senders/domains`,
        body: { domains: [{ domain_name: 'mail.acme.com' }, { domain_name: 'other.io' }] },
      },
    ]);
    const lists = await brevoPlugin.execute(ctx(fetch), TOOL.listLists, {});
    expect(JSON.parse((lists.content[0] as { text: string }).text)).toEqual({
      lists: [{ id: 12, name: 'N' }],
    });
    const domains = await brevoPlugin.execute(ctx(fetch), TOOL.listDomains, {});
    const listed = JSON.parse((domains.content[0] as { text: string }).text) as {
      domains: unknown[];
    };
    expect(listed.domains).toHaveLength(1);
    const zones = await brevoPlugin.execute(ctx(mockFetch([])), TOOL.describeZones, {});
    expect(JSON.parse((zones.content[0] as { text: string }).text)).toEqual({
      domains: [{ domain: 'mail.acme.com', env: 'prod' }],
      labels_of_people: RECIPIENT_LABELS_IN_THE_CATALOG,
    });
  });

  test('list_domains answers what Brevo says of a mission domain and its env, never a zone list', async () => {
    const fetch = mockFetch([
      {
        url: `${BREVO_API_BASE}/senders/domains`,
        body: {
          domains: [
            { domain_name: 'mail.acme.com', authenticated: true, verified: true },
            { domain_name: 'other.io', authenticated: true, verified: true },
          ],
        },
      },
    ]);
    const answer = await brevoPlugin.execute(ctx(fetch), TOOL.listDomains, {});
    const text = (answer.content[0] as { text: string }).text;
    expect(JSON.parse(text)).toEqual({
      domains: [{ domain_name: 'mail.acme.com', authenticated: true, verified: true, env: 'prod' }],
    });
    // SDK 6 sorts the recipients by the catalog's labels: the 5.x zone lists the domain still
    // carries (acme.com, partner.example, ceo@client.example) are never answered.
    for (const gone of [
      '"internal_domains"',
      '"allowlist_domains"',
      '"allowlist_addresses"',
      '"zones"',
      '"acme.com"',
      'partner.example',
      'ceo@client.example',
    ]) {
      expect(text).not.toContain(gone);
    }
  });

  test('describe_zones points to the catalog for the recipients and never answers a zone list', async () => {
    const fetch = mockFetch([]);
    const answer = await brevoPlugin.execute(ctx(fetch), TOOL.describeZones, {});
    // SDK 6 sorts the recipients by the catalog's labels: the 5.x zone lists the domain still
    // carries (acme.com, partner.example, ceo@client.example) are never answered.
    const text = (answer.content[0] as { text: string }).text;
    expect(text).toContain('GET /mcp/catalog');
    expect(text).toContain('the account of this call');
    expect(text).toContain('first of those rules that matches');
    for (const gone of [
      '"zones"',
      '"internal_domains"',
      '"allowlist_domains"',
      '"allowlist_addresses"',
      '"recipients"',
      '"correspondents"',
      '"not_labelled"',
      '"acme.com"',
      'partner.example',
      'ceo@client.example',
    ]) {
      expect(text).not.toContain(gone);
    }
    expect(fetch.calls).toHaveLength(0);
  });

  test('discovery : the root, one resource per domain, zone lists empty, and one per list', async () => {
    const fetch = mockFetch([
      {
        url: `${BREVO_API_BASE}/senders/domains`,
        body: { domains: [{ domain_name: 'Mail.Acme.com' }] },
      },
      {
        url: `${BREVO_API_BASE}/contacts/lists?limit=50&offset=0`,
        body: { lists: [{ id: 12, name: 'Newsletter' }] },
      },
    ]);
    expect(await brevoPlugin.discoverResources(ctx(fetch))).toEqual([
      { service: SERVICE_ID, ref: 'account', type: 'account', displayName: 'Brevo account' },
      {
        service: SERVICE_ID,
        ref: 'mail.acme.com',
        type: 'sending-domain',
        parent: 'account',
        displayName: 'mail.acme.com',
        level: 'domain',
        metadata: {
          kind: 'domain',
          internal_domains: [],
          allowlist_domains: [],
          allowlist_addresses: [],
        },
      },
      {
        service: SERVICE_ID,
        ref: '12',
        type: 'list',
        parent: 'account',
        displayName: 'Newsletter',
        level: 'list',
        metadata: { kind: 'list' },
      },
    ]);
  });

  test('a campaign whose sender is off the named domain is not sent', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BREVO_API_BASE}/emailCampaigns/7`,
        body: { id: 7, sender: { email: 'news@other.example' }, recipients: { lists: [12] } },
      },
    ]);
    const result = await brevoPlugin.execute(ctx(fetch), TOOL.sendCampaign, {
      list_id: 12,
      campaign_id: 7,
      sender_domain: 'mail.acme.com',
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/does not send from mail\.acme\.com/);
    expect(fetch.calls.map((c) => c.method)).toEqual(['GET']);
  });

  test('outside the mission, or with an unsafe id, nothing is sent', async () => {
    const fetch = mockFetch([]);
    for (const hostile of ['..', '%2e%2e', '../', '%2f', '12/../13']) {
      const outcome = partsOf(TOOL.getListContacts, { list_id: hostile });
      expect('declined' in outcome ? outcome.declined : null).toMatch(
        /expected a numeric Brevo id/,
      );
      expect(
        (await brevoPlugin.execute(ctx(fetch), TOOL.getListContacts, { list_id: hostile })).isError,
      ).toBe(true);
      expect(
        (
          await brevoPlugin.execute(ctx(fetch), TOOL.getCampaign, {
            list_id: 12,
            campaign_id: hostile,
          })
        ).isError,
      ).toBe(true);
    }
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('transactional templates', () => {
  const ref = { domain: 'mail.acme.com', template_id: 3 };
  const template = (email: string) => ({ id: 3, name: 'Voucher', sender: { email } });

  test('reads touch read-templates only ; writes template-write only, on the sender domain', () => {
    expect(touched(TOOL.listTemplates, {})).toEqual(['brevo.list-templates']);
    expect(touched(TOOL.getTemplate, ref)).toEqual(['brevo.read-templates']);
    expect(
      slices(TOOL.createTemplate, {
        sender,
        templateName: 'V',
        subject: 'S',
        htmlContent: '<p>voucher</p>',
      }),
    ).toEqual(['brevo.domain[mail.acme.com].template.W']);
    expect(touched(TOOL.updateTemplate, { ...ref, subject: 'New' })).toEqual([
      'brevo.template-write',
    ]);
  });

  test('a domain or a new sender off the mission is refused ; an empty update too', () => {
    expect(denied(TOOL.getTemplate, { domain: 'other.example', template_id: 3 })).toMatch(
      /not a known sending-domain/,
    );
    expect(denied(TOOL.updateTemplate, { ...ref, sender: { email: 'x@other.example' } })).toMatch(
      /not a known sending-domain/,
    );
    expect(denied(TOOL.updateTemplate, ref)).toMatch(/nothing to change/);
    expect(
      denied(TOOL.createTemplate, { sender, templateName: 'V', subject: 'S', htmlContent: 'x' }),
    ).toMatch(/at least 10/);
  });

  test('moving a template to another mission domain writes on both', () => {
    expect(
      slices(TOOL.updateTemplate, { ...ref, sender: { email: 'qa@staging.acme.com' } }, [
        domain,
        EXAMPLE_STAGING_DOMAIN,
      ]),
    ).toEqual([
      'brevo.domain[mail.acme.com].template[3].W',
      'brevo.domain[staging.acme.com].template[3].W',
    ]);
  });

  test('the list answers only templates sent from a mission domain, without the account count', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BREVO_API_BASE}/smtp/templates?templateStatus=true&limit=50`,
        body: {
          count: 3,
          templates: [
            template('news@mail.acme.com'),
            { ...template('a@other.example'), id: 4 },
            { id: 5, name: 'no sender' },
          ],
        },
      },
    ]);
    const result = await brevoPlugin.execute(ctx(fetch), TOOL.listTemplates, {
      templateStatus: true,
    });
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({
      templates: [template('news@mail.acme.com')],
    });
  });

  test('a template sent from another domain is neither read nor changed', async () => {
    for (const tool of [TOOL.getTemplate, TOOL.updateTemplate]) {
      const fetch = mockFetch([
        {
          method: 'GET',
          url: `${BREVO_API_BASE}/smtp/templates/3`,
          body: template('a@other.example'),
        },
      ]);
      const args = tool === TOOL.updateTemplate ? { ...ref, subject: 'S' } : ref;
      const result = await brevoPlugin.execute(ctx(fetch), tool, args);
      expect(result.isError, tool).toBe(true);
      expect(fetch.calls.map((c) => c.method)).toEqual(['GET']);
    }
  });

  test('a template of the named domain is changed with PUT and only the given fields', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BREVO_API_BASE}/smtp/templates/3`,
        body: template('news@mail.acme.com'),
      },
      { method: 'PUT', url: `${BREVO_API_BASE}/smtp/templates/3`, status: 204 },
    ]);
    const result = await brevoPlugin.execute(ctx(fetch), TOOL.updateTemplate, {
      ...ref,
      subject: 'Votre bon cadeau',
      isActive: true,
    });
    expect(result.isError).toBeUndefined();
    expect(fetch.calls[1]!.json).toEqual({ subject: 'Votre bon cadeau', isActive: true });
  });

  test('create posts the sender and the declared fields to /smtp/templates', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${BREVO_API_BASE}/smtp/templates`, status: 201, body: { id: 9 } },
    ]);
    await brevoPlugin.execute(ctx(fetch), TOOL.createTemplate, {
      sender: { email: 'News@mail.acme.com', name: 'Acme' },
      templateName: 'Voucher',
      subject: 'Your voucher',
      htmlContent: '<p>Code {{params.CODE}}</p>',
      replyTo: 'help@acme.com',
    });
    expect(fetch.calls[0]!.json).toEqual({
      sender: { email: 'news@mail.acme.com', name: 'Acme' },
      templateName: 'Voucher',
      subject: 'Your voucher',
      htmlContent: '<p>Code {{params.CODE}}</p>',
      replyTo: 'help@acme.com',
    });
  });
});
