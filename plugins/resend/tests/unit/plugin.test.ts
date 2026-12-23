/**
 * Mandatory suite of the Resend plugin : the identifier kit, what the split refuses
 * (resource resolution, recipients, batch, out-of-scope refusals, broadcasts), `execute` and
 * `discoverResources` against `mockFetch`, and the credential spec. The SDK 6 parts are in
 * `sdk6.test.ts`, the finer refusals in `refusals.test.ts`.
 */
import { describe, expect, test } from 'vitest';

import {
  UpstreamHttpError,
  UpstreamProtocolError,
  discoveredList,
  type AccountContext,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  mockFetch,
  refusalText,
  type ToolSamples,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import underTest, {
  ACTION,
  DISCOVERY_PAGE_SIZE,
  MAX_DISCOVERED_PER_KIND,
  RESEND_API_BASE,
  parseAddress,
  partsOfResend,
  resendPlugin,
} from '../../src/index.ts';
import { RECIPIENT_LABELS_IN_THE_CATALOG } from '../../src/execute.ts';

const prodDomain: Resource = {
  service: 'resend',
  ref: 'notifications.acme.com',
  displayName: 'notifications.acme.com',
  metadata: {
    kind: 'domain',
    domain_id: 'dom_prod',
    status: 'verified',
    internal_domains: ['acme.com', 'acme.io'],
    allowlist_domains: ['partner.com'],
    allowlist_addresses: ['Support@Vendor.com'],
  },
};
const stagingDomain: Resource = {
  service: 'resend',
  ref: 'staging.acme.dev',
  displayName: 'staging.acme.dev',
  metadata: {
    kind: 'domain',
    domain_id: 'dom_stg',
    internal_domains: ['acme.com'],
    allowlist_domains: [],
    allowlist_addresses: [],
  },
};
const newsletter: Resource = {
  service: 'resend',
  ref: 'seg_news',
  displayName: 'Newsletter',
  metadata: { kind: 'segment', segment_id: 'seg_news' },
};
const testSegment: Resource = {
  service: 'resend',
  ref: 'seg_test',
  displayName: 'QA list',
  metadata: { kind: 'segment', segment_id: 'seg_test' },
};
const mission = [prodDomain, stagingDomain, newsletter, testSegment];

const FROM = 'Acme <noreply@notifications.acme.com>';

/** The parts of a call, as `type:resource:action`. */
const partsOf = (
  tool: string,
  args: Record<string, unknown> = {},
  resources: readonly Resource[] = mission,
) => {
  const out = partsOfResend(tool, args, resources);
  if ('declined' in out) throw new Error(out.declined);
  return out.parts.map((part) => `${part.type}:${part.resource}:${part.action}`);
};
const denied = (
  tool: string,
  args: Record<string, unknown> = {},
  resources: readonly Resource[] = mission,
) => {
  const out = partsOfResend(tool, args, resources);
  return 'declined' in out ? out.declined : null;
};

describe('resend plugin — structural kit', () => {
  // The identifier proof runs the plugin's own `examples` (`src/examples.ts`), each sample
  // with its resources.
  const SAMPLES: ToolSamples = resendPlugin.examples;

  // What is executed is what was split (SDK kit) : every string argument of
  // every sample above is fed the hostile identifiers, through `parts` and
  // through `execute`. The finer cases are in this plugin's identifier tests.
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(resendPlugin, SAMPLES, {
      resources: mission,
      context: (fetch, resources) => ctxOf(fetch, resources),
    });
    expect(report.toolsChecked).toBe(27);
    // Found by running the samples : the arguments that are a segment of a request path.
    expect([...new Set(report.pathIdentifiers.map((p) => p.argument))].sort()).toEqual([
      'id',
      'segment_id',
    ]);
    // Whatever the split refused, execute sent nothing for.
    expect(report.refusedBySplit).toBeGreaterThan(0);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedBySplit);
  });
});

describe('partsOfResend — the from domain is the resource', () => {
  test('a send leaves from the domain of its from address, display name and case ignored', () => {
    expect(
      partsOf('resend__send_email', { from: FROM, to: ['alice@acme.com'], subject: 'x' })[0],
    ).toBe(`sending-domain:notifications.acme.com:${ACTION.sendFrom}`);
    expect(
      partsOf('resend__send_email', {
        from: 'NoReply@Staging.Acme.DEV',
        to: 'alice@acme.com',
        subject: 'x',
      })[0],
    ).toBe(`sending-domain:staging.acme.dev:${ACTION.sendFrom}`);
  });

  test('a from outside the mission, or malformed, is refused — never widened', () => {
    expect(
      denied('resend__send_email', { from: 'x@acme.com', to: ['a@acme.com'], subject: 's' }),
    ).toBe("from: 'acme.com' is not a known sending-domain");
    expect(
      denied('resend__send_email', { from: 'x@mail.notifications.acme.com', to: ['a@acme.com'] }),
    ).toMatch(/is not a known sending-domain/);
    expect(denied('resend__send_email', { to: ['a@acme.com'], subject: 's' })).toBe(
      'from: missing or malformed address',
    );
    expect(denied('resend__send_email', { from: 'not an address', to: ['a@acme.com'] })).toBe(
      'from: missing or malformed address',
    );
    expect(denied('resend__send_email', { from: FROM, to: ['a@acme.com'] }, [newsletter])).toMatch(
      /is not a known sending-domain/,
    );
  });
});

describe('partsOfResend — recipients', () => {
  test('malformed recipients, no recipients, attachments and scheduling are refused', () => {
    expect(denied('resend__send_email', { from: FROM, to: ['alice@acme.com', 'nope'] })).toBe(
      "to: malformed address 'nope'",
    );
    expect(denied('resend__send_email', { from: FROM, cc: [42] })).toBe(
      "cc: malformed address '42'",
    );
    expect(denied('resend__send_email', { from: FROM, subject: 's' })).toBe(
      'to: at least one recipient is required',
    );
    expect(
      denied('resend__send_email', {
        from: FROM,
        to: ['a@acme.com'],
        attachments: [{ filename: 'f' }],
      }),
    ).toBe('attachments: not supported in v1');
    expect(
      denied('resend__send_email', { from: FROM, to: ['a@acme.com'], scheduled_at: 'in 1 min' }),
    ).toBe('scheduled_at: scheduling is not supported in v1');
  });

  test('parseAddress accepts the angle form and rejects junk', () => {
    expect(parseAddress('Alice Smith <Alice@Acme.com>')).toEqual({
      address: 'alice@acme.com',
      domain: 'acme.com',
    });
    for (const bad of ['', 'alice', 'alice@', '@acme.com', 'a b@acme.com', '<a@b.c', 42, null]) {
      expect(parseAddress(bad), String(bad)).toBeNull();
    }
  });
});

describe('partsOfResend — batch sends', () => {
  const email = (from: string, to: string) => ({ from, to: [to], subject: 's' });

  test('refuses an empty batch, more than 100 emails, a non-object, a foreign from, an attachment', () => {
    expect(denied('resend__send_batch_emails', { emails: [] })).toMatch(/non-empty list/);
    expect(denied('resend__send_batch_emails', {})).toMatch(/non-empty list/);
    expect(
      denied('resend__send_batch_emails', {
        emails: Array.from({ length: 101 }, () => email(FROM, 'a@acme.com')),
      }),
    ).toBe('emails: Resend accepts at most 100 emails per batch');
    expect(denied('resend__send_batch_emails', { emails: ['nope'] })).toBe(
      'emails[0]: expected an email object',
    );
    expect(
      denied('resend__send_batch_emails', {
        emails: [email(FROM, 'a@acme.com'), email('x@other.com', 'a@acme.com')],
      }),
    ).toBe("emails[1].from: 'other.com' is not a known sending-domain");
    expect(
      denied('resend__send_batch_emails', {
        emails: [{ ...email(FROM, 'a@acme.com'), attachments: [{}] }],
      }),
    ).toBe('emails[0].attachments: not supported in v1');
  });
});

describe('partsOfResend — domains, segments, contacts', () => {
  test('domain tools name a mission domain ; unknown or malformed refs are refused', () => {
    expect(partsOf('resend__verify_domain', { domain: 'Staging.Acme.dev' })).toEqual([
      `sending-domain:staging.acme.dev:${ACTION.domainVerify}`,
    ]);
    expect(denied('resend__delete_domain', { domain: 'acme.com' })).toBe(
      "'acme.com' is not a known sending-domain",
    );
    expect(denied('resend__update_domain', { domain: 'a b' })).toBe(
      'domain: missing or malformed ref',
    );
    expect(denied('resend__update_domain', {})).toBe('domain: missing or malformed ref');
    expect(denied('resend__create_domain', {})).toBe('name: missing domain name');
  });

  test('segment tools name a mission segment', () => {
    expect(denied('resend__get_segment', { segment_id: 'seg_other' })).toBe(
      "'seg_other' is not a known segment",
    );
    // A domain ref is not a segment id : a dotted name is not one path segment.
    expect(denied('resend__get_segment', { segment_id: 'notifications.acme.com' })).toBe(
      'segment_id: missing or malformed ref',
    );
  });

  test('a contact id or address is read by its grammar ; anything else is refused', () => {
    expect(denied('resend__get_contact', { id: 'not valid' })).toBe(
      'id: missing or malformed contact id or email',
    );
    expect(denied('resend__create_contact', { email: 'nope' })).toBe(
      'email: missing or malformed address',
    );
  });
});

describe('partsOfResend — broadcasts', () => {
  const seg = { segment_id: 'seg_news' };

  test('a draft can never be dispatched from create or update', () => {
    expect(
      denied('resend__create_broadcast', { ...seg, from: FROM, subject: 's', send: true }),
    ).toMatch(/^send: a broadcast is sent with resend__send_broadcast/);
    expect(
      denied('resend__create_broadcast', {
        ...seg,
        from: FROM,
        subject: 's',
        scheduled_at: 'in 1 hour',
      }),
    ).toBe('scheduled_at: scheduling is not supported in v1');
    expect(denied('resend__update_broadcast', { ...seg, id: 'brd_1', send: false })).toMatch(
      /^send:/,
    );
    expect(
      denied('resend__send_broadcast', { ...seg, id: 'brd_1', scheduled_at: 'in 1 min' }),
    ).toBe('scheduled_at: scheduling is not supported in v1');
  });

  test('the from of a broadcast must be on a mission domain ; the segment must be in the mission', () => {
    expect(denied('resend__create_broadcast', { ...seg, from: 'x@other.com', subject: 's' })).toBe(
      "from: 'other.com' is not a known sending-domain",
    );
    expect(denied('resend__create_broadcast', { ...seg, subject: 's' })).toBe(
      'from: missing or malformed address',
    );
    expect(denied('resend__update_broadcast', { ...seg, id: 'brd_1', from: 'junk' })).toBe(
      'from: malformed address',
    );
    expect(denied('resend__send_broadcast', { segment_id: 'seg_other', id: 'brd_1' })).toMatch(
      /is not a known segment/,
    );
    expect(denied('resend__send_broadcast', { ...seg, id: 'brd 1' })).toBe(
      'id: missing or malformed identifier',
    );
  });
});

describe('partsOfResend — misc', () => {
  test('unknown tool is denied', () => {
    expect(denied('resend__create_api_key', {})).toBe(
      "unknown resend tool 'resend__create_api_key'.",
    );
  });
});

// ─── execute ─────────────────────────────────────────────────────────────────

const credential = { kind: 'api-key' as const, fields: { api_key: 're_abc_123' }, metadata: {} };
const ctxOf = (
  fetch: typeof globalThis.fetch,
  resources: readonly Resource[] = mission,
): ExecuteContext => executeContextOf(underTest, { credential, fetch, resources });
const textOf = (r: { content: readonly unknown[] }) => (r.content[0] as { text: string }).text;
const jsonOf = (r: { content: readonly unknown[] }) => JSON.parse(textOf(r)) as unknown;

describe('executeResend with mockFetch', () => {
  test('send_email posts JSON with the bearer ; the declared fields are forwarded', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${RESEND_API_BASE}/emails`, body: { id: 'em_1' } },
    ]);
    const args = { from: FROM, to: ['alice@acme.com'], subject: 'Hi', html: '<p>x</p>' };
    const result = await resendPlugin.execute(ctxOf(fetch), 'resend__send_email', args);
    expect(result.isError).toBeUndefined();
    expect(jsonOf(result)).toEqual({ id: 'em_1' });
    const call = fetch.calls[0]!;
    expect(call.headers.authorization).toBe('Bearer re_abc_123');
    expect(call.headers['content-type']).toBe('application/json');
    expect(call.json).toEqual(args);
  });

  test('the batch endpoint receives the bare array', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${RESEND_API_BASE}/emails/batch`, body: { data: [{ id: 'em_1' }] } },
    ]);
    const emails = [{ from: FROM, to: ['alice@acme.com'], subject: 's' }];
    await resendPlugin.execute(ctxOf(fetch), 'resend__send_batch_emails', { emails });
    expect(fetch.calls[0]!.json).toEqual(emails);
  });

  test('only the declared fields of a tool reach Resend', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${RESEND_API_BASE}/emails`, body: { id: 'em_1' } },
      { method: 'POST', url: `${RESEND_API_BASE}/emails/batch`, body: { data: [] } },
      { method: 'POST', url: `${RESEND_API_BASE}/domains`, body: { id: 'dom_new' } },
      { method: 'PATCH', url: `${RESEND_API_BASE}/domains/dom_stg`, body: { id: 'dom_stg' } },
      { method: 'POST', url: `${RESEND_API_BASE}/contacts`, body: { id: 'ct_new' } },
      { method: 'PATCH', url: `${RESEND_API_BASE}/contacts/ct_1`, body: { id: 'ct_1' } },
      { method: 'GET', url: `${RESEND_API_BASE}/contacts?limit=5`, body: { data: [] } },
      { method: 'POST', url: `${RESEND_API_BASE}/broadcasts`, body: { id: 'brd_2' } },
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/broadcasts/brd_1`,
        body: { id: 'brd_1', segment_id: 'seg_news' },
      },
      { method: 'PATCH', url: `${RESEND_API_BASE}/broadcasts/brd_1`, body: { id: 'brd_1' } },
    ]);
    const ctx = ctxOf(fetch);
    // Fields no tool declares : a legacy audience target, a template, a topic.
    const undeclared = { audience_id: 'aud_other', template_id: 'tpl_1', topic_id: 'top_1' };
    const email = {
      from: FROM,
      to: ['alice@acme.com'],
      cc: ['bob@acme.io'],
      subject: 'Hi',
      html: '<p>x</p>',
      text: 'x',
      reply_to: ['help@acme.com'],
      headers: { 'X-Entity-Ref-ID': 'ref-1' },
      tags: [{ name: 'kind', value: 'welcome' }],
    };

    await resendPlugin.execute(ctx, 'resend__send_email', {
      ...email,
      ...undeclared,
      attachments: [],
    });
    expect(fetch.calls[0]!.json).toEqual(email);

    await resendPlugin.execute(ctx, 'resend__send_batch_emails', {
      emails: [{ ...email, ...undeclared }],
      ...undeclared,
    });
    expect(fetch.calls[1]!.json).toEqual([email]);

    await resendPlugin.execute(ctx, 'resend__create_domain', {
      name: 'mail.acme.com',
      region: 'eu-west-1',
      custom_return_path: 'bounce',
    });
    expect(fetch.calls[2]!.json).toEqual({ name: 'mail.acme.com', region: 'eu-west-1' });

    await resendPlugin.execute(ctx, 'resend__update_domain', {
      domain: 'staging.acme.dev',
      tls: 'enforced',
      name: 'other.acme.com',
    });
    expect(fetch.calls[3]!.json).toEqual({ tls: 'enforced' });

    await resendPlugin.execute(ctx, 'resend__create_contact', {
      email: 'new@example.com',
      first_name: 'New',
      ...undeclared,
    });
    expect(fetch.calls[4]!.json).toEqual({ email: 'new@example.com', first_name: 'New' });

    await resendPlugin.execute(ctx, 'resend__update_contact', {
      id: 'ct_1',
      unsubscribed: true,
      ...undeclared,
    });
    expect(fetch.calls[5]!.json).toEqual({ unsubscribed: true });

    await resendPlugin.execute(ctx, 'resend__list_contacts', { limit: 5, ...undeclared });

    await resendPlugin.execute(ctx, 'resend__create_broadcast', {
      segment_id: 'seg_news',
      from: FROM,
      subject: 'News',
      ...undeclared,
    });
    expect(fetch.calls[7]!.json).toEqual({ from: FROM, subject: 'News', segment_id: 'seg_news' });

    await resendPlugin.execute(ctx, 'resend__update_broadcast', {
      segment_id: 'seg_news',
      id: 'brd_1',
      subject: 'v2',
      ...undeclared,
    });
    expect(fetch.calls[9]!.json).toEqual({ subject: 'v2' });
    expect(fetch.pending()).toEqual([]);
  });

  test('an envelope header or a non-array attachments value never reaches Resend', async () => {
    const fetch = mockFetch([]);
    const ctx = ctxOf(fetch);
    const base = { from: FROM, to: ['alice@acme.com'], subject: 's' };
    expect(
      await refusalText(
        resendPlugin.execute(ctx, 'resend__send_email', {
          ...base,
          headers: { Bcc: 'x@evil.com' },
        }),
      ),
    ).toMatch(/^resend: headers: 'Bcc' is an envelope header/);
    expect(
      await refusalText(
        resendPlugin.execute(ctx, 'resend__send_email', { ...base, attachments: { path: 'x' } }),
      ),
    ).toMatch(/^resend: attachments: not supported in v1/);
    expect(
      await refusalText(
        resendPlugin.execute(ctx, 'resend__send_batch_emails', {
          emails: [{ ...base, headers: { 'Reply-To': 'x@evil.com' } }],
        }),
      ),
    ).toMatch(/^resend: emails\[0\]\.headers: 'Reply-To' is an envelope header/);
    expect(fetch.calls).toHaveLength(0);
  });

  test('a batch, a from, an attachment or headers that parts declines never reach Resend', async () => {
    const fetch = mockFetch([]);
    const ctx = ctxOf(fetch);
    const base = { from: FROM, to: ['alice@acme.com'], subject: 's' };
    const refused = async (tool: string, args: Record<string, unknown>) =>
      refusalText(resendPlugin.execute(ctx, `resend__${tool}`, args));
    expect(await refused('send_batch_emails', { emails: [] })).toBe(
      'resend: emails: a non-empty list of emails is required',
    );
    expect(
      await refused('send_batch_emails', { emails: Array.from({ length: 101 }, () => base) }),
    ).toBe('resend: emails: Resend accepts at most 100 emails per batch');
    expect(
      await refused('send_batch_emails', { emails: [base, { ...base, from: 'x@other.example' }] }),
    ).toBe("resend: emails[1].from: 'other.example' is not a known sending-domain");
    expect(
      await refused('send_batch_emails', {
        emails: [base, { ...base, attachments: [{ filename: 'f.txt', content: 'x' }] }],
      }),
    ).toBe('resend: emails[1].attachments: not supported in v1');
    expect(await refused('send_email', { ...base, headers: { 'X-A\r\nBcc': 'x@evil.com' } })).toBe(
      'resend: headers: malformed header name',
    );
    expect(await refused('send_email', { ...base, headers: { 'X-Ref': 'a\r\nBcc: x' } })).toBe(
      "resend: headers: 'X-Ref' must be a single-line string",
    );
    expect(await refused('send_email', { ...base, headers: 'Bcc: x@evil.com' })).toBe(
      'resend: headers: expected an object of header names and string values',
    );
    expect(fetch.calls).toHaveLength(0);
  });

  test('a created contact without an id is not added to a segment through a guessed URL', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${RESEND_API_BASE}/contacts`, body: { object: 'contact' } },
    ]);
    const created = resendPlugin.execute(ctxOf(fetch), 'resend__create_contact', {
      email: 'new@example.com',
      segment_id: 'seg_news',
    });
    // Resend's failure to say what its API promises, not the plugin's.
    await expect(created).rejects.toBeInstanceOf(UpstreamProtocolError);
    await expect(created).rejects.toThrow(
      /Resend returned no id — it was not added to segment 'seg_news'/,
    );
    expect(fetch.calls).toHaveLength(1);
  });

  test('a call the reader refuses is never executed', async () => {
    const fetch = mockFetch([]);
    expect(
      await refusalText(
        resendPlugin.execute(ctxOf(fetch), 'resend__send_email', {
          from: 'x@other.com',
          to: ['a@acme.com'],
          subject: 's',
        }),
      ),
    ).toMatch(/is not a known sending-domain/);
    expect(
      await refusalText(
        resendPlugin.execute(ctxOf(fetch), 'resend__create_broadcast', {
          segment_id: 'seg_news',
          from: FROM,
          subject: 's',
          send: true,
        }),
      ),
    ).toMatch(/^resend: send:/);
    expect(fetch.calls).toHaveLength(0);
  });

  test('unknown tool is an error result, not a call', async () => {
    const fetch = mockFetch([]);
    const result = await resendPlugin.execute(ctxOf(fetch), 'resend__nope', {});
    expect(result.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });

  test('domain tools use the Resend domain id from the resource ; the ref never reaches the body', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/domains/dom_prod`,
        body: { id: 'dom_prod', records: [] },
      },
      { method: 'PATCH', url: `${RESEND_API_BASE}/domains/dom_stg`, body: { id: 'dom_stg' } },
      { method: 'POST', url: `${RESEND_API_BASE}/domains/dom_stg/verify`, body: { id: 'dom_stg' } },
      { method: 'DELETE', url: `${RESEND_API_BASE}/domains/dom_stg`, body: { deleted: true } },
    ]);
    const ctx = ctxOf(fetch);
    await resendPlugin.execute(ctx, 'resend__get_domain', { domain: 'notifications.acme.com' });
    await resendPlugin.execute(ctx, 'resend__update_domain', {
      domain: 'staging.acme.dev',
      tls: 'enforced',
    });
    await resendPlugin.execute(ctx, 'resend__verify_domain', { domain: 'staging.acme.dev' });
    await resendPlugin.execute(ctx, 'resend__delete_domain', { domain: 'staging.acme.dev' });
    expect(fetch.calls[1]!.json).toEqual({ tls: 'enforced' });
    expect(fetch.calls[2]!.body).toBeNull();
    expect(fetch.pending()).toEqual([]);
  });

  test('a domain resource without domain_id asks for a resource refresh', async () => {
    const fetch = mockFetch([]);
    const stale: Resource = { ...prodDomain, metadata: { kind: 'domain' } };
    expect(
      await refusalText(
        resendPlugin.execute(ctxOf(fetch, [stale]), 'resend__get_domain', {
          domain: 'notifications.acme.com',
        }),
      ),
    ).toMatch(/carries no domain_id/);
  });

  test('list_domains, list_segments and list_broadcasts return only the mission resources', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/domains?limit=100`,
        body: {
          data: [
            { id: 'dom_prod', name: 'Notifications.acme.com' },
            { id: 'dom_x', name: 'other.acme.com' },
          ],
          has_more: false,
        },
      },
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/segments?limit=100`,
        body: { data: [{ id: 'seg_news' }, { id: 'seg_vip' }], has_more: false },
      },
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/broadcasts?limit=100`,
        body: {
          data: [
            { id: 'brd_1', segment_id: 'seg_news' },
            { id: 'brd_2', audience_id: 'seg_test' },
            { id: 'brd_3', segment_id: 'seg_vip' },
          ],
          has_more: false,
        },
      },
    ]);
    const ctx = ctxOf(fetch);
    expect(jsonOf(await resendPlugin.execute(ctx, 'resend__list_domains', {}))).toEqual({
      data: [{ id: 'dom_prod', name: 'Notifications.acme.com' }],
    });
    expect(jsonOf(await resendPlugin.execute(ctx, 'resend__list_segments', {}))).toEqual({
      data: [{ id: 'seg_news' }],
    });
    expect(jsonOf(await resendPlugin.execute(ctx, 'resend__list_broadcasts', {}))).toEqual({
      data: [
        { id: 'brd_1', segment_id: 'seg_news' },
        { id: 'brd_2', audience_id: 'seg_test' },
      ],
    });
  });

  test('an answer that is not JSON, or not the shape the executor reads, is an UpstreamProtocolError', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${RESEND_API_BASE}/emails/em_1`, body: '<html>maintenance</html>' },
      { method: 'GET', url: `${RESEND_API_BASE}/domains?limit=100`, body: { data: 'none' } },
      { method: 'GET', url: `${RESEND_API_BASE}/broadcasts/brd_1`, body: { segment_id: 7 } },
      { method: 'DELETE', url: `${RESEND_API_BASE}/contacts/ct_1`, status: 204 },
    ]);
    const ctx = ctxOf(fetch);
    await expect(
      resendPlugin.execute(ctx, 'resend__get_email', { id: 'em_1' }),
    ).rejects.toBeInstanceOf(UpstreamProtocolError);
    await expect(resendPlugin.execute(ctx, 'resend__list_domains', {})).rejects.toThrow(
      /GET \/domains: a page of .* unexpected answer/,
    );
    await expect(
      resendPlugin.execute(ctx, 'resend__get_broadcast', { id: 'brd_1', segment_id: 'seg_news' }),
    ).rejects.toThrow(/GET \/broadcasts\/brd_1: a broadcast: unexpected answer/);
    // An answer without content is still a confirmation.
    expect(
      jsonOf(await resendPlugin.execute(ctx, 'resend__delete_contact', { id: 'ct_1' })),
    ).toEqual({});
  });

  test('get_email declines an email not sent from a sending domain of the mission (P715 §2.3)', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/emails/em_1`,
        body: { id: 'em_1', from: 'Bot <bot@Notifications.acme.com>', subject: 'Hi' },
      },
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/emails/em_2`,
        body: { id: 'em_2', from: 'ceo@other-brand.com', subject: 'Board pack' },
      },
      { method: 'GET', url: `${RESEND_API_BASE}/emails/em_3`, body: { id: 'em_3' } },
    ]);
    const ctx = ctxOf(fetch);
    expect(jsonOf(await resendPlugin.execute(ctx, 'resend__get_email', { id: 'em_1' }))).toEqual({
      id: 'em_1',
      from: 'Bot <bot@Notifications.acme.com>',
      subject: 'Hi',
    });
    for (const id of ['em_2', 'em_3']) {
      const refusal = await refusalText(resendPlugin.execute(ctx, 'resend__get_email', { id }));
      expect(refusal).toBe(
        `resend: email '${id}' was not sent from a sending domain of this mission`,
      );
      expect(refusal).not.toMatch(/Board pack|other-brand/);
    }
    // A mission holding no domain (root alone) reads no email.
    const segmentsOnly = ctxOf(
      fetch,
      mission.filter((r) => r.metadata?.kind === 'segment'),
    );
    expect(
      await refusalText(resendPlugin.execute(segmentsOnly, 'resend__get_email', { id: 'em_1' })),
    ).toMatch(/not sent from a sending domain of this mission/);
  });

  test('send_broadcast re-reads the broadcast and refuses one of another segment or another sending domain', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/broadcasts/brd_1`,
        body: { id: 'brd_1', segment_id: 'seg_news', status: 'draft', from: FROM },
      },
      { method: 'POST', url: `${RESEND_API_BASE}/broadcasts/brd_1/send`, body: { id: 'brd_1' } },
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/broadcasts/brd_9`,
        body: { id: 'brd_9', audience_id: 'seg_vip', from: FROM },
      },
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/broadcasts/brd_5`,
        body: { id: 'brd_5', segment_id: 'seg_news', from: 'Acme <hi@staging.acme.dev>' },
      },
    ]);
    const ctx = ctxOf(fetch);
    const sender = { sender_domain: 'notifications.acme.com' };
    const sent = await resendPlugin.execute(ctx, 'resend__send_broadcast', {
      segment_id: 'seg_news',
      id: 'brd_1',
      ...sender,
    });
    expect(jsonOf(sent)).toEqual({ id: 'brd_1' });
    expect(fetch.calls[1]!.body).toBe('{}');
    expect(
      await refusalText(
        resendPlugin.execute(ctx, 'resend__send_broadcast', {
          segment_id: 'seg_news',
          id: 'brd_9',
          ...sender,
        }),
      ),
    ).toMatch("broadcast 'brd_9' targets segment 'seg_vip', not 'seg_news'");
    expect(
      await refusalText(
        resendPlugin.execute(ctx, 'resend__send_broadcast', {
          segment_id: 'seg_news',
          id: 'brd_5',
          ...sender,
        }),
      ),
    ).toMatch('broadcast brd_5 does not send from notifications.acme.com: it is not acted on');
    expect(fetch.calls).toHaveLength(4);
  });

  test('get, update and delete a broadcast go through the same check ; create carries the segment', async () => {
    const draft = { id: 'brd_1', segment_id: 'seg_news', subject: 'News' };
    const fetch = mockFetch([
      { method: 'GET', url: `${RESEND_API_BASE}/broadcasts/brd_1`, body: draft, times: 3 },
      { method: 'PATCH', url: `${RESEND_API_BASE}/broadcasts/brd_1`, body: { id: 'brd_1' } },
      { method: 'DELETE', url: `${RESEND_API_BASE}/broadcasts/brd_1`, body: { deleted: true } },
      { method: 'POST', url: `${RESEND_API_BASE}/broadcasts`, body: { id: 'brd_2' } },
    ]);
    const ctx = ctxOf(fetch);
    const seg = { segment_id: 'seg_news' };
    expect(
      jsonOf(await resendPlugin.execute(ctx, 'resend__get_broadcast', { ...seg, id: 'brd_1' })),
    ).toEqual(draft);
    await resendPlugin.execute(ctx, 'resend__update_broadcast', {
      ...seg,
      id: 'brd_1',
      subject: 'v2',
    });
    expect(fetch.calls[2]!.json).toEqual({ subject: 'v2' });
    await resendPlugin.execute(ctx, 'resend__delete_broadcast', { ...seg, id: 'brd_1' });
    await resendPlugin.execute(ctx, 'resend__create_broadcast', {
      ...seg,
      from: FROM,
      subject: 'New',
    });
    expect(fetch.calls[5]!.json).toEqual({ from: FROM, subject: 'New', segment_id: 'seg_news' });
    expect(fetch.pending()).toEqual([]);
  });

  test('contacts : create then add to the segment, membership endpoints, filtered list', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${RESEND_API_BASE}/contacts`, body: { id: 'ct_new' } },
      {
        method: 'POST',
        url: `${RESEND_API_BASE}/contacts/ct_new/segments/seg_news`,
        body: { id: 'seg_news' },
      },
      {
        method: 'DELETE',
        url: `${RESEND_API_BASE}/contacts/bob%40example.com/segments/seg_news`,
        body: {},
      },
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/contacts?limit=10&segment_id=seg_news`,
        body: { data: [] },
      },
      { method: 'PATCH', url: `${RESEND_API_BASE}/contacts/ct_1`, body: { id: 'ct_1' } },
    ]);
    const ctx = ctxOf(fetch);
    const created = await resendPlugin.execute(ctx, 'resend__create_contact', {
      email: 'new@example.com',
      first_name: 'New',
      segment_id: 'seg_news',
    });
    expect(fetch.calls[0]!.json).toEqual({ email: 'new@example.com', first_name: 'New' });
    expect(jsonOf(created)).toEqual({ id: 'ct_new', segment: { id: 'seg_news' } });
    await resendPlugin.execute(ctx, 'resend__remove_contact_from_segment', {
      segment_id: 'seg_news',
      id: 'bob@example.com',
    });
    await resendPlugin.execute(ctx, 'resend__list_contacts', { segment_id: 'seg_news', limit: 10 });
    await resendPlugin.execute(ctx, 'resend__update_contact', { id: 'ct_1', unsubscribed: true });
    expect(fetch.calls[4]!.json).toEqual({ unsubscribed: true });
    expect(fetch.pending()).toEqual([]);
  });

  test('describe_zones answers the mission domains without any call and points to the catalog', async () => {
    const fetch = mockFetch([]);
    const out = jsonOf(await resendPlugin.execute(ctxOf(fetch), 'resend__describe_zones', {}));
    expect(out).toEqual({
      domains: [{ domain: 'notifications.acme.com' }, { domain: 'staging.acme.dev' }],
      labels_of_people: RECIPIENT_LABELS_IN_THE_CATALOG,
    });
    // SDK 6 sorts the recipients by the catalog's labels: the zone lists the domains still
    // carry (acme.com, acme.io, partner.com, support@vendor.com) are never answered.
    const text = JSON.stringify(out);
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
      'acme.io',
      'partner.com',
      'vendor.com',
    ]) {
      expect(text.toLowerCase()).not.toContain(gone.toLowerCase());
    }
    expect(fetch.calls).toHaveLength(0);
  });

  test('401 and 403 are UpstreamAuthError, except a 403 validation_error ; other errors are plain', async () => {
    const fetch = mockFetch([
      { url: /\/emails\/em_401$/, status: 401, body: { statusCode: 401, name: 'missing_api_key' } },
      { url: /\/emails\/em_403$/, status: 403, body: { statusCode: 403, name: 'invalid_api_Key' } },
      {
        url: /\/emails$/,
        status: 403,
        body: { statusCode: 403, name: 'validation_error', message: 'domain is not verified' },
      },
      { url: /\/emails\/em_429$/, status: 429, body: { name: 'rate_limit_exceeded' } },
    ]);
    const ctx = ctxOf(fetch);
    await expect(
      resendPlugin.execute(ctx, 'resend__get_email', { id: 'em_401' }),
    ).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 401,
    });
    await expect(
      resendPlugin.execute(ctx, 'resend__get_email', { id: 'em_403' }),
    ).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 403,
    });
    const validation = resendPlugin.execute(ctx, 'resend__send_email', {
      from: FROM,
      to: ['a@acme.com'],
      subject: 's',
    });
    await expect(validation).rejects.toThrow(/403/);
    await expect(validation).rejects.toBeInstanceOf(UpstreamHttpError);
    await expect(validation).rejects.not.toMatchObject({ name: 'UpstreamAuthError' });
    await expect(resendPlugin.execute(ctx, 'resend__get_email', { id: 'em_429' })).rejects.toThrow(
      /429/,
    );
  });

  test('refuses a secret of another kind before any call', async () => {
    const fetch = mockFetch([]);
    const oauth: ExecuteContext = {
      ...ctxOf(fetch),
      credential: {
        kind: 'oauth2',
        accessToken: 't',
        refreshToken: null,
        expiresAt: null,
        scopes: [],
        metadata: {},
      },
    };
    await expect(resendPlugin.execute(oauth, 'resend__list_segments', {})).rejects.toMatchObject({
      name: 'CredentialKindMismatch',
    });
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('discoverResendResources with mockFetch', () => {
  const account = (fetch: typeof globalThis.fetch): AccountContext => ({
    credential,
    fetch,
  });

  test('one resource per domain (empty zone lists) and per segment, paging with after', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/domains?limit=100`,
        body: {
          data: [
            {
              id: 'dom_1',
              name: 'Notifications.acme.com',
              status: 'verified',
              region: 'eu-west-1',
            },
          ],
          has_more: true,
        },
      },
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/domains?limit=100&after=dom_1`,
        body: {
          data: [{ id: 'dom_2', name: 'staging.acme.dev', status: 'pending' }],
          has_more: false,
        },
      },
      {
        method: 'GET',
        url: `${RESEND_API_BASE}/segments?limit=100`,
        body: { data: [{ id: 'seg_news', name: 'Newsletter' }], has_more: false },
      },
    ]);
    const resources = await resendPlugin.discoverResources(account(fetch));
    // A complete read: a plain list, no truncated flag.
    expect(resources).toEqual([
      { service: 'resend', ref: 'account', type: 'account', displayName: 'Resend account' },
      {
        service: 'resend',
        ref: 'notifications.acme.com',
        type: 'sending-domain',
        parent: 'account',
        displayName: 'Notifications.acme.com',
        level: 'domain',
        metadata: {
          kind: 'domain',
          domain_id: 'dom_1',
          status: 'verified',
          region: 'eu-west-1',
          internal_domains: [],
          allowlist_domains: [],
          allowlist_addresses: [],
        },
      },
      {
        service: 'resend',
        ref: 'staging.acme.dev',
        type: 'sending-domain',
        parent: 'account',
        displayName: 'staging.acme.dev (pending)',
        level: 'domain',
        metadata: {
          kind: 'domain',
          domain_id: 'dom_2',
          status: 'pending',
          internal_domains: [],
          allowlist_domains: [],
          allowlist_addresses: [],
        },
      },
      {
        service: 'resend',
        ref: 'seg_news',
        type: 'segment',
        parent: 'account',
        displayName: 'Newsletter',
        level: 'segment',
        metadata: { kind: 'segment', segment_id: 'seg_news' },
      },
    ]);
    expect(fetch.calls.every((c) => c.headers.authorization === 'Bearer re_abc_123')).toBe(true);
    expect(fetch.pending()).toEqual([]);
  });

  test('a kind cut at the cap while Resend has more: flagged truncated, the read items kept', async () => {
    const pages = MAX_DISCOVERED_PER_KIND / DISCOVERY_PAGE_SIZE;
    const page = (n: number) =>
      Array.from({ length: DISCOVERY_PAGE_SIZE }, (_, i) => ({
        id: `dom_${n}_${i}`,
        name: `d${n}-${i}.acme.com`,
      }));
    const fetch = mockFetch([
      ...Array.from({ length: pages }, (_, n) => ({
        times: 1,
        url: /\/domains\?limit=100/,
        body: { data: page(n), has_more: true },
      })),
      { url: /\/segments\?limit=100$/, body: { data: [], has_more: false } },
    ]);
    const outcome = await resendPlugin.discoverResources(account(fetch));
    expect(outcome).toMatchObject({ truncated: true });
    const { resources } = discoveredList(outcome);
    expect(resources).toHaveLength(1 + MAX_DISCOVERED_PER_KIND);
    expect(fetch.pending()).toEqual([]);
  });

  test('a list that ends exactly at the cap is complete: no truncated flag', async () => {
    const pages = MAX_DISCOVERED_PER_KIND / DISCOVERY_PAGE_SIZE;
    const page = (n: number) =>
      Array.from({ length: DISCOVERY_PAGE_SIZE }, (_, i) => ({ id: `seg_${n}_${i}` }));
    const fetch = mockFetch([
      { url: /\/domains\?limit=100$/, body: { data: [], has_more: false } },
      ...Array.from({ length: pages }, (_, n) => ({
        times: 1,
        url: /\/segments\?limit=100/,
        body: { data: page(n), has_more: n < pages - 1 },
      })),
    ]);
    const outcome = await resendPlugin.discoverResources(account(fetch));
    expect(Array.isArray(outcome)).toBe(true);
    expect(discoveredList(outcome).resources).toHaveLength(1 + MAX_DISCOVERED_PER_KIND);
  });

  test('an account with no domain and no segment yields its root alone (the owner adds a domain first)', async () => {
    const fetch = mockFetch([
      { url: /\/domains\?limit=100$/, body: { data: [], has_more: false } },
      { url: /\/segments\?limit=100$/, body: { data: [], has_more: false } },
    ]);
    expect(await resendPlugin.discoverResources(account(fetch))).toEqual([
      { service: 'resend', ref: 'account', type: 'account', displayName: 'Resend account' },
    ]);
  });

  test('a restricted or invalid key surfaces as UpstreamAuthError', async () => {
    const fetch = mockFetch([
      { url: /\/domains/, status: 403, body: { statusCode: 403, name: 'restricted_api_key' } },
    ]);
    await expect(resendPlugin.discoverResources(account(fetch))).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 403,
    });
  });

  test('refuses a secret of another kind', async () => {
    const fetch = mockFetch([]);
    await expect(
      resendPlugin.discoverResources({
        credential: {
          kind: 'oauth2',
          accessToken: 't',
          refreshToken: null,
          expiresAt: null,
          scopes: [],
          metadata: {},
        },
        fetch,
      }),
    ).rejects.toMatchObject({ name: 'CredentialKindMismatch' });
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('credential spec', () => {
  test('api-key with one secret field pinned to the re_ prefix', () => {
    const spec = resendPlugin.credential;
    expect(spec.kind).toBe('api-key');
    if (spec.kind !== 'api-key') return;
    expect(spec.createUrl).toBe('https://resend.com/api-keys');
    expect(spec.fields.map((f) => [f.name, f.secret])).toEqual([['api_key', true]]);
    const pattern = new RegExp(spec.fields[0]!.pattern!);
    expect(pattern.test('re_123456789_AbCdEf')).toBe(true);
    expect(pattern.test('sk_live_abc')).toBe(false);
    expect(pattern.test('re_a b')).toBe(false);
  });
});
