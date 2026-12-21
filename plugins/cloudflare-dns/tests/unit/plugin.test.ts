/**
 * Mandatory suite of the Cloudflare DNS plugin : the SDK kit, the
 * classifier (zone resolution, critical / delete overlays, malformed ids),
 * `execute` and `discoverResources` against `mockFetch`, the credential spec
 * and the macro-actions. The per-tool classifier cases live in `classify.test.ts`.
 */
import { describe, expect, test } from 'vitest';

import {
  UpstreamProtocolError,
  serializeSlice,
  type AccountContext,
  type ExecuteContext,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertSlicesOnDataModel,
  declaredOnly,
  mockFetch,
  policyFromMacroActions,
  type ToolSamples,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import underTest, {
  CLOUDFLARE_API_BASE,
  MAX_DISCOVERED_ZONES,
  classifyCloudflareDns,
  cloudflareDnsPlugin,
  isCriticalRecord,
  recordSensitivity,
  ZONE_ID_MISSING,
} from '../../src/index.ts';

const BASE = CLOUDFLARE_API_BASE;

const exampleCom: Resource = {
  service: 'cloudflare-dns',
  ref: 'z1',
  displayName: 'example.com',
  metadata: { account_id: 'acct1', zone_name: 'example.com' },
};
const exampleOrg: Resource = {
  service: 'cloudflare-dns',
  ref: 'z2',
  displayName: 'example.org',
  metadata: { account_id: 'acct1', zone_name: 'example.org' },
};
const otherNet: Resource = {
  service: 'cloudflare-dns',
  ref: 'z3',
  displayName: 'other.net',
  metadata: { account_id: 'acct2', zone_name: 'other.net' },
};
const github: Resource = { service: 'github', ref: 'acme/app', displayName: 'app' };

const slices = (
  tool: string,
  args: Record<string, unknown> = {},
  resources: readonly Resource[] = [exampleCom],
) => {
  const out = classifyCloudflareDns(tool, args, resources);
  if ('denied' in out) throw new Error(out.denied);
  return out.slices.map(serializeSlice);
};
const denied = (
  tool: string,
  args: Record<string, unknown> = {},
  resources: readonly Resource[] = [exampleCom],
) => {
  const out = classifyCloudflareDns(tool, args, resources);
  return 'denied' in out ? out.denied : null;
};

describe('cloudflare-dns plugin — structural kit', () => {
  // One table for the catalog coverage and for the identifier proof : the plugin's own
  // `examples` (`src/examples.ts`), each sample with its resources.
  const SAMPLES: ToolSamples = cloudflareDnsPlugin.examples;

  test('every tool classifies to slices the catalog covers ; every risk is touched', () => {
    const report = assertCatalogCoverage(cloudflareDnsPlugin);
    // Paths only : this model's cardinalities count instances, not how a slice names them.
    assertSlicesOnDataModel(cloudflareDnsPlugin, SAMPLES, {
      resources: [exampleCom],
      cardinalities: false,
    });
    expect(report.toolsChecked).toBe(15);
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  // What is executed is what was classified (SDK kit) : every string argument of
  // every sample above is fed the hostile identifiers, through `classify` and
  // through `execute`. The finer cases are in `identifiers.test.ts`.
  test('every permission its examples reach sits at its group’s level : the zone list at root', () => {
    assertLevelsMatchExamples(cloudflareDnsPlugin);
    expect(cloudflareDnsPlugin.paths.root.word.one).toBe('account');
    const split = cloudflareDnsPlugin.catalog.risks.find(
      (r) => r.id === 'cloudflare-dns.read-zone-list',
    );
    expect(split?.carries_rights_of).toBe('cloudflare-dns.read-zone-metadata');
  });

  test('hostile identifiers are refused by classify and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(cloudflareDnsPlugin, SAMPLES, {
      resources: [exampleCom],
      context: (fetch, resources) => ({
        credential: { kind: 'api-key', fields: { api_token: 'cf_token' }, metadata: {} },
        fetch,
        resources,
      }),
    });
    expect(report.toolsChecked).toBe(15);
    // Found by running the samples : the arguments that are a segment of a request path.
    expect([...new Set(report.pathIdentifiers.map((p) => p.argument))].sort()).toEqual([
      'record_id',
      'zone_id',
    ]);
    // Whatever classify refused, execute sent nothing for.
    expect(report.refusedByClassify).toBeGreaterThan(0);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedByClassify);
  });
});

describe('classifyCloudflareDns — zone resolution', () => {
  test('the zone named is the target, never the only one taken in its place ; account from metadata', () => {
    expect(denied('cloudflare_dns__get_zone', {})).toBe(ZONE_ID_MISSING);
    expect(slices('cloudflare_dns__get_zone', { zone_id: 'z1' })).toEqual([
      'cloudflare-dns.account[acct1].zone[z1].R',
    ]);
  });

  test('the explicit zone_id picks among several zones', () => {
    const both = [exampleCom, exampleOrg];
    expect(slices('cloudflare_dns__list_records', { zone_id: 'z2' }, both)).toEqual([
      'cloudflare-dns.account[acct1].zone[z2].record[*].R',
    ]);
  });

  test('refuses an absent, unknown or malformed zone, naming none and counting none', () => {
    const both = [exampleCom, exampleOrg];
    expect(denied('cloudflare_dns__get_zone', {}, both)).toBe(
      'zone_id: argument missing; name one with zone_id. cloudflare_dns__list_zones lists the ones you can name.',
    );
    expect(denied('cloudflare_dns__get_zone', {}, [])).toBe(ZONE_ID_MISSING);
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'z9' }, both)).toBe(
      "zone_id: 'z9' is not a known Cloudflare DNS zone; name one with zone_id. " +
        'cloudflare_dns__list_zones lists the ones you can name.',
    );
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'secret.io' }, both)).toBe(
      "zone_id: 'secret.io' is not a known Cloudflare DNS zone; name one with zone_id. " +
        'cloudflare_dns__list_zones lists the ones you can name.',
    );
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'z 1' })).toBe(
      'zone_id: malformed zone id',
    );
    expect(denied('cloudflare_dns__get_zone', { zone_id: 42 })).toBe('zone_id: malformed zone id');
  });

  test('zone_id takes the zone name, case-insensitive, and the slice carries the id', () => {
    const both = [exampleCom, exampleOrg];
    for (const zoneId of ['example.org', 'Example.ORG', 'example.org.']) {
      expect(slices('cloudflare_dns__list_records', { zone_id: zoneId }, both)).toEqual([
        'cloudflare-dns.account[acct1].zone[z2].record[*].R',
      ]);
    }
    // The name metadata wins over a display name the owner may have relabelled.
    const relabelled: Resource = { ...exampleOrg, displayName: 'Marketing site' };
    expect(slices('cloudflare_dns__get_zone', { zone_id: 'example.org' }, [relabelled])).toEqual([
      'cloudflare-dns.account[acct1].zone[z2].R',
    ]);
    // A name is matched whole : no prefix, suffix or subdomain.
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'www.example.org' }, both)).toMatch(
      /is not a known Cloudflare DNS zone/,
    );
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'example' }, both)).toMatch(
      /is not a known Cloudflare DNS zone/,
    );
  });

  test('a name two zones share asks for the id ; a refusal names and counts no zone', () => {
    const twin: Resource = {
      ...exampleCom,
      ref: 'z8',
      metadata: { account_id: 'acct2', zone_name: 'example.com' },
    };
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'example.com' }, [exampleCom, twin])).toBe(
      "zone_id: 'example.com' names more than one Cloudflare DNS zone; name it by its id. " +
        'cloudflare_dns__list_zones lists the ones you can name.',
    );
    expect(slices('cloudflare_dns__get_zone', { zone_id: 'z8' }, [exampleCom, twin])).toEqual([
      'cloudflare-dns.account[acct2].zone[z8].R',
    ]);
    // However many zones the account holds, a refusal names none and counts none.
    const many = Array.from({ length: 12 }, (_, i): Resource => ({
      service: 'cloudflare-dns',
      ref: `z${i}`,
      displayName: `d${i}.com`,
      metadata: { zone_name: `d${i}.com` },
    }));
    const refusal = denied('cloudflare_dns__get_zone', {}, many);
    expect(refusal).toBe(ZONE_ID_MISSING);
    expect(refusal).not.toMatch(/d\d+\.com|z\d|12/);
  });

  test('ignores resources of other services ; account[*] when the metadata lacks it', () => {
    const bare: Resource = { service: 'cloudflare-dns', ref: 'z7', displayName: 'bare.io' };
    expect(slices('cloudflare_dns__get_zone', { zone_id: 'z7' }, [github, bare])).toEqual([
      'cloudflare-dns.account[*].zone[z7].R',
    ]);
  });

  test('list_zones is the root leaf, whatever Cloudflare accounts its zones are in ; denied without a zone', () => {
    expect(slices('cloudflare_dns__list_zones', {}, [exampleCom, exampleOrg])).toEqual([
      'cloudflare-dns.zones-list.R',
    ]);
    expect(slices('cloudflare_dns__list_zones', {}, [exampleCom, otherNet])).toEqual([
      'cloudflare-dns.zones-list.R',
    ]);
    expect(denied('cloudflare_dns__list_zones', {}, [github])).toBe(
      'the mission touches no Cloudflare DNS zone',
    );
  });
});

describe('classifyCloudflareDns — record writes', () => {
  test('an ordinary subdomain record write emits record.W only', () => {
    expect(
      slices('cloudflare_dns__create_record', {
        zone_id: 'z1',
        type: 'A',
        name: 'www.example.com',
        content: '192.0.2.1',
      }),
    ).toEqual(['cloudflare-dns.account[acct1].zone[z1].record.W']);
    expect(
      slices('cloudflare_dns__update_record', {
        zone_id: 'z1',
        record_id: 'r1',
        type: 'CNAME',
        name: 'api.example.com',
      }),
    ).toEqual(['cloudflare-dns.account[acct1].zone[z1].record[r1].W']);
  });

  test('apex, wildcard, MX and NS writes also emit the critical overlay', () => {
    const critical = (args: Record<string, unknown>) =>
      slices('cloudflare_dns__create_record', { zone_id: 'z1', content: 'x', ...args });
    const expected = [
      'cloudflare-dns.account[acct1].zone[z1].record.W',
      'cloudflare-dns.account[acct1].zone[z1].record.critical.W',
    ];
    expect(critical({ type: 'A', name: 'example.com' })).toEqual(expected);
    expect(critical({ type: 'A', name: 'EXAMPLE.COM.' })).toEqual(expected);
    expect(critical({ type: 'TXT', name: '@' })).toEqual(expected);
    expect(critical({ type: 'A', name: '*.example.com' })).toEqual(expected);
    expect(critical({ type: 'mx', name: 'mail.example.com' })).toEqual(expected);
    expect(critical({ type: 'NS', name: 'sub.example.com' })).toEqual(expected);
    expect(
      slices('cloudflare_dns__update_record', {
        zone_id: 'z1',
        record_id: 'r1',
        type: 'MX',
        name: 'example.com',
      }),
    ).toEqual([
      'cloudflare-dns.account[acct1].zone[z1].record[r1].W',
      'cloudflare-dns.account[acct1].zone[z1].record[r1].critical.W',
    ]);
  });

  test('an under-specified write, or an unknown zone name, is critical by default', () => {
    expect(
      slices('cloudflare_dns__update_record', { zone_id: 'z1', record_id: 'r1', content: 'x' }),
    ).toEqual([
      'cloudflare-dns.account[acct1].zone[z1].record[r1].W',
      'cloudflare-dns.account[acct1].zone[z1].record[r1].critical.W',
    ]);
    const nameless: Resource = { service: 'cloudflare-dns', ref: 'z8', displayName: '' };
    expect(
      slices(
        'cloudflare_dns__create_record',
        { zone_id: 'z8', type: 'A', name: 'www.example.com', content: 'x' },
        [nameless],
      ),
    ).toEqual([
      'cloudflare-dns.account[*].zone[z8].record.W',
      'cloudflare-dns.account[*].zone[z8].record.critical.W',
    ]);
  });

  test('deleting an ordinary record emits the delete verb leaf only', () => {
    expect(
      slices('cloudflare_dns__delete_record', {
        zone_id: 'z1',
        record_id: 'r1',
        type: 'CNAME',
        name: 'api.example.com',
      }),
    ).toEqual(['cloudflare-dns.account[acct1].zone[z1].record[r1].delete.W']);
  });

  test('deleting an apex, wildcard, MX or NS record also emits the critical overlay', () => {
    const expected = [
      'cloudflare-dns.account[acct1].zone[z1].record[r1].delete.W',
      'cloudflare-dns.account[acct1].zone[z1].record[r1].critical.W',
    ];
    const del = (args: Record<string, unknown>) =>
      slices('cloudflare_dns__delete_record', { zone_id: 'z1', record_id: 'r1', ...args });
    expect(del({ type: 'A', name: 'example.com' })).toEqual(expected);
    expect(del({ type: 'A', name: 'EXAMPLE.COM.' })).toEqual(expected);
    expect(del({ type: 'TXT', name: '@' })).toEqual(expected);
    expect(del({ type: 'A', name: '*.example.com' })).toEqual(expected);
    expect(del({ type: 'mx', name: 'mail.example.com' })).toEqual(expected);
    expect(del({ type: 'NS', name: 'sub.example.com' })).toEqual(expected);
  });

  test('a deletion that does not name the record, or on an unknown zone name, is critical', () => {
    expect(slices('cloudflare_dns__delete_record', { zone_id: 'z1', record_id: 'r1' })).toEqual([
      'cloudflare-dns.account[acct1].zone[z1].record[r1].delete.W',
      'cloudflare-dns.account[acct1].zone[z1].record[r1].critical.W',
    ]);
    const nameless: Resource = { service: 'cloudflare-dns', ref: 'z8', displayName: '' };
    expect(
      slices(
        'cloudflare_dns__delete_record',
        { zone_id: 'z8', record_id: 'r1', type: 'A', name: 'www.example.com' },
        [nameless],
      ),
    ).toEqual([
      'cloudflare-dns.account[*].zone[z8].record[r1].delete.W',
      'cloudflare-dns.account[*].zone[z8].record[r1].critical.W',
    ]);
  });

  test('record_id is required and validated ; a dot segment is refused', () => {
    expect(denied('cloudflare_dns__delete_record', { zone_id: 'z1' })).toBe('record_id: missing');
    for (const record_id of ['.', '..', 'r1/..', 'a.b']) {
      expect(denied('cloudflare_dns__delete_record', { zone_id: 'z1', record_id }), record_id).toBe(
        'record_id: malformed identifier',
      );
    }
    expect(denied('cloudflare_dns__get_record', { zone_id: 'z1', record_id: 'r 1' })).toBe(
      'record_id: malformed identifier',
    );
    expect(denied('cloudflare_dns__update_record', { zone_id: 'z1', record_id: ['r1'] })).toBe(
      'record_id: malformed identifier',
    );
  });

  test('zone-level writes and the unknown tool', () => {
    expect(slices('cloudflare_dns__delete_zone', { zone_id: 'z1' })).toEqual([
      'cloudflare-dns.account[acct1].zone[z1].W',
    ]);
    expect(slices('cloudflare_dns__edit_dnssec', { zone_id: 'z1', status: 'active' })).toEqual([
      'cloudflare-dns.account[acct1].zone[z1].dnssec.W',
    ]);
    expect(denied('cloudflare_dns__create_zone', { name: 'new.com' })).toBe(
      "unknown cloudflare-dns tool 'cloudflare_dns__create_zone'.",
    );
  });
});

describe('isCriticalRecord / recordSensitivity', () => {
  test('conservative on empty, non-ASCII, unknown zone', () => {
    expect(isCriticalRecord('A', '', 'example.com')).toBe(true);
    expect(isCriticalRecord('A', 'bücher.example.com', 'example.com')).toBe(true);
    expect(isCriticalRecord('A', 'www.example.com', null)).toBe(true);
    expect(isCriticalRecord('A', 'www.example.com', 'example.com')).toBe(false);
    expect(isCriticalRecord('A', 'www.example.com.', 'Example.com')).toBe(false);
    expect(isCriticalRecord('A', '*.dev.example.com', 'example.com')).toBe(false);
    expect(isCriticalRecord('A', '*', 'example.com')).toBe(true);
  });

  test('trailing dots never hide the apex ; a non-ASCII zone name is never compared', () => {
    expect(isCriticalRecord('A', 'example.com..', 'example.com')).toBe(true);
    expect(isCriticalRecord('A', '*.example.com..', 'example.com.')).toBe(true);
    expect(isCriticalRecord('A', 'www.example.com..', 'example.com')).toBe(false);
    expect(isCriticalRecord('A', 'xn--bcher-kva.example', 'bücher.example')).toBe(true);
    expect(isCriticalRecord('A', 'www.xn--bcher-kva.example', 'bücher.example')).toBe(true);
  });

  test('recordSensitivity needs both type and name as strings', () => {
    expect(recordSensitivity({ type: 'A', name: 'www.example.com' }, 'example.com')).toBe(
      'regular',
    );
    expect(recordSensitivity({ type: 'A' }, 'example.com')).toBe('critical');
    expect(recordSensitivity({ type: 1, name: 'www.example.com' }, 'example.com')).toBe('critical');
    expect(recordSensitivity({ type: 'A', name: ['www.example.com'] }, 'example.com')).toBe(
      'critical',
    );
    expect(recordSensitivity({ name: 'www.example.com' }, 'example.com')).toBe('critical');
  });
});

describe('executeCloudflareDns with mockFetch', () => {
  const credential = {
    kind: 'api-key' as const,
    fields: { api_token: 'cf_token_0123456789abcdef' },
    metadata: {},
  };
  const ctx = (
    fetch: typeof globalThis.fetch,
    resources: readonly Resource[] = [exampleCom],
  ): ExecuteContext => executeContextOf(underTest, { credential, fetch, resources });
  const text = (r: { content: readonly unknown[] }) => (r.content[0] as { text: string }).text;
  /** The message of a call the executor declined : an `isError` result, never a throw. */
  const refusalOf = (r: { content: readonly unknown[]; isError?: boolean }): string => {
    expect(r.isError).toBe(true);
    return text(r);
  };

  test('GET with the bearer ; zone from the resource ; zone_id consumed, filters forwarded', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BASE}/zones/z1/dns_records?type=A&per_page=5`,
        body: { result: [{ id: 'r1' }] },
      },
    ]);
    const result = await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__list_records', {
      zone_id: 'z1',
      type: 'A',
      per_page: 5,
    });
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(text(result))).toEqual({ result: [{ id: 'r1' }] });
    expect(fetch.calls[0]!.headers.authorization).toBe('Bearer cf_token_0123456789abcdef');
  });

  test('list_zones answers every zone of the mission from the resources, without a request', async () => {
    const fetch = mockFetch([]);
    const bare: Resource = { service: 'cloudflare-dns', ref: 'z7', displayName: 'bare.io' };
    const result = await cloudflareDnsPlugin.execute(
      ctx(fetch, [exampleCom, otherNet, bare, github]),
      'cloudflare_dns__list_zones',
      {},
    );
    expect(JSON.parse(text(result))).toEqual({
      zones: [
        { id: 'z1', name: 'example.com', account: { id: 'acct1', name: null } },
        { id: 'z3', name: 'other.net', account: { id: 'acct2', name: null } },
        { id: 'z7', name: 'bare.io' },
      ],
      note:
        "The 3 Cloudflare DNS zone(s) of this mission ; the account's other zones are left out. " +
        "zone_id takes a zone's id or its name ; cloudflare_dns__get_zone reads its status and nameservers.",
    });
    expect(fetch.calls).toHaveLength(0);
    // Pagination is gone : the answer is whole.
    expect(
      refusalOf(
        await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__list_zones', {
          per_page: 50,
        }),
      ),
    ).toMatch(/per_page/);
  });

  test('execute resolves zone_id by name like classify, and sends the id', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${BASE}/zones/z2`, body: { result: { id: 'z2' } } },
    ]);
    await cloudflareDnsPlugin.execute(
      ctx(fetch, [exampleCom, exampleOrg]),
      'cloudflare_dns__get_zone',
      {
        zone_id: 'EXAMPLE.org',
      },
    );
    expect(fetch.calls.map((c) => c.url)).toEqual([`${BASE}/zones/z2`]);
  });

  test('refuses to run without a resolvable zone or with a foreign zone id', async () => {
    const fetch = mockFetch([]);
    expect(
      refusalOf(
        await cloudflareDnsPlugin.execute(
          ctx(fetch, [exampleCom, exampleOrg]),
          'cloudflare_dns__get_zone',
          {},
        ),
      ),
    ).toBe(`cloudflare-dns: ${ZONE_ID_MISSING}`);
    expect(
      refusalOf(
        await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__get_zone', {
          zone_id: 'z9',
        }),
      ),
    ).toMatch(/is not a known Cloudflare DNS zone/);
    expect(fetch.calls).toHaveLength(0);
  });

  test('create_record POSTs JSON without zone_id ; an undeclared delete goes straight out, no body', async () => {
    const fetch = mockFetch([
      { method: 'POST', url: `${BASE}/zones/z1/dns_records`, body: { result: { id: 'r2' } } },
      { method: 'DELETE', url: `${BASE}/zones/z1/dns_records/r2`, body: { result: { id: 'r2' } } },
    ]);
    await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__create_record', {
      zone_id: 'z1',
      type: 'A',
      name: 'www.example.com',
      content: '192.0.2.1',
      proxied: true,
    });
    expect(fetch.calls[0]!.headers['content-type']).toBe('application/json');
    expect(fetch.calls[0]!.json).toEqual({
      type: 'A',
      name: 'www.example.com',
      content: '192.0.2.1',
      proxied: true,
    });
    await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__delete_record', {
      zone_id: 'z1',
      record_id: 'r2',
    });
    expect(fetch.calls.map((c) => c.method)).toEqual(['POST', 'DELETE']);
    expect(fetch.calls[1]!.body).toBeNull();
    expect(fetch.pending()).toEqual([]);
  });

  test.each<[string, Record<string, unknown>, string]>([
    // The body of a write is built from the arguments: a field the tool does not declare
    // (here real fields of the service's API) would have been sent as given.
    [
      'cloudflare_dns__create_record',
      {
        type: 'A',
        name: 'www.example.com',
        content: '192.0.2.1',
        settings: { flatten_cname: true },
      },
      'settings',
    ],
    [
      'cloudflare_dns__update_record',
      { record_id: 'r1', type: 'A', name: 'www.example.com', tags: ['x'] },
      'tags',
    ],
    [
      'cloudflare_dns__edit_dnssec',
      { status: 'disabled', dnssec_presigned: true },
      'dnssec_presigned',
    ],
    ['cloudflare_dns__purge_cache', { purge_everything: true, envelope: 1 }, 'envelope'],
    // A read's query string is built the same way.
    [
      'cloudflare_dns__list_records',
      { type: 'A', 'comment.contains': 'x' },
      'an argument with a malformed name',
    ],
    ['cloudflare_dns__get_zone', { record_id: 'r1' }, 'record_id'],
    // `list_zones` names no zone: a `zone_id` there was sent to the account-wide listing.
    ['cloudflare_dns__list_zones', { zone_id: 'z1' }, 'zone_id'],
    ['cloudflare_dns__list_zones', { 'account.id': 'other' }, 'an argument with a malformed name'],
  ])(
    '%s %j : the argument it does not declare is refused by classify and by execute, nothing is sent',
    async (tool, given, label) => {
      // A zone tool names its zone (never deduced), so the refusal read is the argument's.
      const args = tool === 'cloudflare_dns__list_zones' ? given : { zone_id: 'z1', ...given };
      const reason = `${label}: not an argument of '${tool}' — nothing classifies it, so it is not sent.`;
      expect(classifyCloudflareDns(tool, args, [exampleCom])).toEqual({ denied: reason });
      const fetch = mockFetch([]);
      expect(refusalOf(await cloudflareDnsPlugin.execute(ctx(fetch), tool, args))).toBe(
        `cloudflare-dns: ${reason}`,
      );
      expect(fetch.calls).toHaveLength(0);
    },
  );

  test('a dot-segment or otherwise path-unsafe record_id never reaches the API', async () => {
    const fetch = mockFetch([]);
    for (const record_id of ['.', '..', '../..', 'r1/../r2', 'a/b', 'a.b', '~', '', undefined]) {
      for (const tool of [
        'cloudflare_dns__get_record',
        'cloudflare_dns__update_record',
        'cloudflare_dns__delete_record',
      ]) {
        expect(
          refusalOf(
            await cloudflareDnsPlugin.execute(
              ctx(fetch),
              tool,
              declaredOnly(cloudflareDnsPlugin, tool, {
                zone_id: 'z1',
                record_id,
                type: 'MX',
                name: 'example.com',
              }),
            ),
          ),
          `${tool} ${String(record_id)}`,
        ).toMatch(/record_id: missing or malformed identifier/);
      }
    }
    expect(fetch.calls).toHaveLength(0);
  });

  test('a path-unsafe zone never reaches the API, as an argument or as the mission zone', async () => {
    const fetch = mockFetch([]);
    for (const zone_id of ['.', '..', 'z1/..', 'z1/dns_records', '*']) {
      expect(
        refusalOf(
          await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__delete_zone', { zone_id }),
        ),
        zone_id,
      ).toMatch(/zone_id: malformed zone id/);
    }
    const unsafe: Resource = { ...exampleCom, ref: '..' };
    expect(
      refusalOf(
        await cloudflareDnsPlugin.execute(ctx(fetch, [unsafe]), 'cloudflare_dns__delete_zone', {
          zone_id: '..',
        }),
      ),
    ).toMatch(/zone_id: malformed zone id/);
    // Left out, the unsafe mission zone is never taken in its place.
    expect(
      refusalOf(
        await cloudflareDnsPlugin.execute(ctx(fetch, [unsafe]), 'cloudflare_dns__delete_zone', {}),
      ),
    ).toBe(`cloudflare-dns: ${ZONE_ID_MISSING}`);
    expect(fetch.calls).toHaveLength(0);
  });

  test('delete_record declared ordinary : reads the record first, then DELETEs without a body', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BASE}/zones/z1/dns_records/r1`,
        body: { result: { id: 'r1', type: 'A', name: 'www.example.com' } },
        times: 1,
      },
      {
        method: 'DELETE',
        url: `${BASE}/zones/z1/dns_records/r1`,
        body: { result: { id: 'r1' } },
        times: 1,
      },
    ]);
    await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__delete_record', {
      zone_id: 'z1',
      record_id: 'r1',
      type: 'A',
      name: 'www.example.com',
    });
    expect(fetch.calls.map((c) => c.method)).toEqual(['GET', 'DELETE']);
    expect(fetch.calls[1]!.body).toBeNull();
    expect(fetch.calls[1]!.url).toBe(`${BASE}/zones/z1/dns_records/r1`);
    expect(fetch.pending()).toEqual([]);
  });

  test('delete_record declared ordinary on an apex, MX or NS record is refused before the DELETE', async () => {
    for (const actual of [
      { type: 'A', name: 'example.com' },
      { type: 'MX', name: 'mail.example.com' },
      { type: 'NS', name: 'sub.example.com' },
      { type: 'A', name: '*.example.com' },
    ]) {
      const fetch = mockFetch([
        {
          method: 'GET',
          url: `${BASE}/zones/z1/dns_records/r1`,
          body: { result: { id: 'r1', ...actual } },
        },
      ]);
      expect(
        refusalOf(
          await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__delete_record', {
            zone_id: 'z1',
            record_id: 'r1',
            type: 'A',
            name: 'www.example.com',
          }),
        ),
        `${actual.type} ${actual.name}`,
      ).toMatch(/the record is a critical record/);
      expect(fetch.calls.map((c) => c.method)).toEqual(['GET']);
    }
  });

  test('delete_record declared critical goes straight to the DELETE', async () => {
    const fetch = mockFetch([
      { method: 'DELETE', url: `${BASE}/zones/z1/dns_records/r1`, body: { result: { id: 'r1' } } },
    ]);
    await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__delete_record', {
      zone_id: 'z1',
      record_id: 'r1',
      type: 'MX',
      name: 'example.com',
    });
    expect(fetch.calls.map((c) => c.method)).toEqual(['DELETE']);
  });

  test('the guard refuses when the record read has no usable result (fail closed)', async () => {
    for (const tool of ['cloudflare_dns__update_record', 'cloudflare_dns__delete_record']) {
      for (const body of [{ success: true }, { result: null }, { result: { id: 'r1' } }]) {
        const fetch = mockFetch([{ method: 'GET', url: `${BASE}/zones/z1/dns_records/r1`, body }]);
        expect(
          refusalOf(
            await cloudflareDnsPlugin.execute(ctx(fetch), tool, {
              zone_id: 'z1',
              record_id: 'r1',
              type: 'A',
              name: 'www.example.com',
            }),
          ),
          `${tool} ${JSON.stringify(body)}`,
        ).toMatch(/the record is a critical record/);
        expect(fetch.calls.map((c) => c.method)).toEqual(['GET']);
      }
    }
  });

  test('a record read that is not JSON is a protocol failure, thrown before any write', async () => {
    for (const tool of ['cloudflare_dns__update_record', 'cloudflare_dns__delete_record']) {
      const fetch = mockFetch([
        { method: 'GET', url: `${BASE}/zones/z1/dns_records/r1`, body: 'gone' },
      ]);
      const run = cloudflareDnsPlugin.execute(ctx(fetch), tool, {
        zone_id: 'z1',
        record_id: 'r1',
        type: 'A',
        name: 'www.example.com',
      });
      await expect(run).rejects.toBeInstanceOf(UpstreamProtocolError);
      expect(fetch.calls.map((c) => c.method)).toEqual(['GET']);
    }
  });

  test('update_record declared ordinary : reads the record first, then PATCHes', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BASE}/zones/z1/dns_records/r1`,
        body: { result: { id: 'r1', type: 'A', name: 'www.example.com' } },
        times: 1,
      },
      {
        method: 'PATCH',
        url: `${BASE}/zones/z1/dns_records/r1`,
        body: { result: { id: 'r1' } },
        times: 1,
      },
    ]);
    await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__update_record', {
      zone_id: 'z1',
      record_id: 'r1',
      type: 'A',
      name: 'www.example.com',
      content: '192.0.2.2',
    });
    expect(fetch.calls.map((c) => c.method)).toEqual(['GET', 'PATCH']);
    expect(fetch.calls[1]!.json).toEqual({
      type: 'A',
      name: 'www.example.com',
      content: '192.0.2.2',
    });
    expect(fetch.pending()).toEqual([]);
  });

  test('update_record declared ordinary on a critical record is refused before the PATCH', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BASE}/zones/z1/dns_records/r1`,
        body: { result: { id: 'r1', type: 'A', name: 'example.com' } },
      },
    ]);
    expect(
      refusalOf(
        await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__update_record', {
          zone_id: 'z1',
          record_id: 'r1',
          type: 'A',
          name: 'www.example.com',
          content: '192.0.2.2',
        }),
      ),
    ).toMatch(/critical record \(A example.com\)/);
    expect(fetch.calls.map((c) => c.method)).toEqual(['GET']);
  });

  test('update_record declared critical goes straight to the PATCH', async () => {
    const fetch = mockFetch([
      { method: 'PATCH', url: `${BASE}/zones/z1/dns_records/r1`, body: { result: { id: 'r1' } } },
    ]);
    await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__update_record', {
      zone_id: 'z1',
      record_id: 'r1',
      type: 'MX',
      name: 'example.com',
      content: 'mail.example.com',
      priority: 10,
    });
    expect(fetch.calls.map((c) => c.method)).toEqual(['PATCH']);
  });

  test('import_records sends the BIND file as multipart ; export returns the BIND text', async () => {
    const bind = '$ORIGIN example.com.\nwww 300 IN A 192.0.2.1\n';
    const fetch = mockFetch([
      {
        method: 'POST',
        url: `${BASE}/zones/z1/dns_records/import`,
        body: { result: { recs_added: 1 } },
      },
      { method: 'GET', url: `${BASE}/zones/z1/dns_records/export`, body: bind },
    ]);
    await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__import_records', {
      zone_id: 'z1',
      file: bind,
    });
    expect(fetch.calls[0]!.headers['content-type']).toBeUndefined();
    expect(fetch.calls[0]!.body).toContain('name="file"');
    expect(fetch.calls[0]!.body).toContain('www 300 IN A 192.0.2.1');
    const exported = await cloudflareDnsPlugin.execute(
      ctx(fetch),
      'cloudflare_dns__export_records',
      {
        zone_id: 'z1',
      },
    );
    expect(text(exported)).toBe(bind);
  });

  test('zone-level routes : settings, purge, dnssec, delete_zone', async () => {
    const fetch = mockFetch([
      { method: 'PATCH', url: `${BASE}/zones/z1/settings`, body: { result: [] } },
      { method: 'POST', url: `${BASE}/zones/z1/purge_cache`, body: { result: { id: 'z1' } } },
      { method: 'PATCH', url: `${BASE}/zones/z1/dnssec`, body: { result: { status: 'active' } } },
      { method: 'DELETE', url: `${BASE}/zones/z1`, body: { result: { id: 'z1' } } },
    ]);
    const c = ctx(fetch);
    await cloudflareDnsPlugin.execute(c, 'cloudflare_dns__edit_zone_settings', {
      zone_id: 'z1',
      items: [{ id: 'ssl', value: 'strict' }],
    });
    await cloudflareDnsPlugin.execute(c, 'cloudflare_dns__purge_cache', {
      zone_id: 'z1',
      purge_everything: true,
    });
    await cloudflareDnsPlugin.execute(c, 'cloudflare_dns__edit_dnssec', {
      zone_id: 'z1',
      status: 'active',
    });
    await cloudflareDnsPlugin.execute(c, 'cloudflare_dns__delete_zone', { zone_id: 'z1' });
    expect(fetch.calls[0]!.json).toEqual({ items: [{ id: 'ssl', value: 'strict' }] });
    expect(fetch.calls[1]!.json).toEqual({ purge_everything: true });
    expect(fetch.calls[2]!.json).toEqual({ status: 'active' });
    expect(fetch.calls[3]!.body).toBeNull();
  });

  test('401 and 403 become UpstreamAuthError ; another failed status is an UpstreamHttpError', async () => {
    const fetch = mockFetch([
      { url: /\/zones\/z1$/, status: 403, body: { success: false, errors: [{ code: 9109 }] } },
      { url: /\/dns_records$/, status: 429, body: { success: false } },
    ]);
    await expect(
      cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__get_zone', { zone_id: 'z1' }),
    ).rejects.toMatchObject({ name: 'UpstreamAuthError', upstreamStatus: 403 });
    await expect(
      cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__list_records', { zone_id: 'z1' }),
    ).rejects.toMatchObject({ name: 'UpstreamHttpError', status: 429 });
  });

  test('an answer that is not JSON is an UpstreamProtocolError', async () => {
    const fetch = mockFetch([
      { method: 'GET', url: `${BASE}/zones/z1`, body: '<html>maintenance</html>' },
    ]);
    const notJson = cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__get_zone', {
      zone_id: 'z1',
    });
    await expect(notJson).rejects.toBeInstanceOf(UpstreamProtocolError);
    await expect(notJson).rejects.toThrow(`GET ${BASE}/zones/z1: the answer is not JSON`);
  });

  test('unknown tool is an error result, not a call ; a secret of another kind is refused', async () => {
    const fetch = mockFetch([]);
    const result = await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__nope', {});
    expect(result.isError).toBe(true);
    const oauth: ExecuteContext = {
      ...ctx(fetch),
      credential: {
        kind: 'oauth2',
        accessToken: 't',
        refreshToken: null,
        expiresAt: null,
        scopes: [],
        metadata: {},
      },
    };
    await expect(
      cloudflareDnsPlugin.execute(oauth, 'cloudflare_dns__get_zone', { zone_id: 'z1' }),
    ).rejects.toMatchObject({ name: 'CredentialKindMismatch' });
    expect(fetch.calls).toHaveLength(0);
  });
});

describe('discoverCloudflareDnsResources with mockFetch', () => {
  const ctx = (
    fetch: typeof globalThis.fetch,
    token = 'cf_token_0123456789abcdef',
  ): AccountContext => ({
    credential: { kind: 'api-key', fields: { api_token: token }, metadata: {} },
    fetch,
  });
  const zone = (i: number, account = 'acct1') => ({
    id: `z${i}`,
    name: `zone${i}.example`,
    status: 'active',
    account: { id: account, name: 'Acme' },
  });
  const pageOf = (url: string) => Number(new URL(url).searchParams.get('page'));

  test('one resource per zone, ref = zone id, metadata carries account and zone name', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: `${BASE}/zones?page=1&per_page=50`,
        body: { result: [zone(1), zone(2, 'acct2')], result_info: { total_pages: 1 } },
      },
    ]);
    const resources = await cloudflareDnsPlugin.discoverResources(ctx(fetch));
    // SDK 6: the account, the root, first; each zone under it.
    expect(resources).toEqual([
      {
        service: 'cloudflare-dns',
        ref: 'account',
        displayName: 'Cloudflare account',
        type: 'account',
      },
      {
        service: 'cloudflare-dns',
        ref: 'z1',
        displayName: 'zone1.example',
        type: 'zone',
        parent: 'account',
        metadata: {
          zone_name: 'zone1.example',
          account_id: 'acct1',
          account_name: 'Acme',
          status: 'active',
        },
      },
      {
        service: 'cloudflare-dns',
        ref: 'z2',
        displayName: 'zone2.example',
        type: 'zone',
        parent: 'account',
        metadata: {
          zone_name: 'zone2.example',
          account_id: 'acct2',
          account_name: 'Acme',
          status: 'active',
        },
      },
    ]);
    expect(fetch.calls).toHaveLength(1);
    expect(fetch.calls[0]!.headers.authorization).toBe('Bearer cf_token_0123456789abcdef');
    expect(fetch.calls[0]!.url).not.toContain('account');
  });

  test('follows result_info.total_pages and stops at the cap', async () => {
    const fetch = mockFetch([
      {
        method: 'GET',
        url: (u) => u.startsWith(`${BASE}/zones?page=`),
        respond: (call) => {
          const page = pageOf(call.url);
          const count = page === 2 ? 3 : 50;
          return {
            result: Array.from({ length: count }, (_, i) => zone((page - 1) * 50 + i + 1)),
            result_info: { total_pages: 2 },
          };
        },
      },
    ]);
    const resources = await cloudflareDnsPlugin.discoverResources(ctx(fetch));
    // The root, then the 53 zones.
    expect(resources).toHaveLength(54);
    expect(fetch.calls.map((c) => pageOf(c.url))).toEqual([1, 2]);

    const endless = mockFetch([
      {
        method: 'GET',
        url: (u) => u.startsWith(`${BASE}/zones?page=`),
        respond: (call) => ({
          result: Array.from({ length: 50 }, (_, i) => zone((pageOf(call.url) - 1) * 50 + i + 1)),
          result_info: { total_pages: 1000 },
        }),
      },
    ]);
    const capped = await cloudflareDnsPlugin.discoverResources(ctx(endless));
    expect(capped).toHaveLength(1 + MAX_DISCOVERED_ZONES);
    expect(endless.calls).toHaveLength(MAX_DISCOVERED_ZONES / 50);
  });

  test('a rejected token surfaces as UpstreamAuthError ; an empty token never calls out', async () => {
    const fetch = mockFetch([
      { url: /\/zones\?/, status: 401, body: { success: false, errors: [{ code: 10000 }] } },
    ]);
    await expect(cloudflareDnsPlugin.discoverResources(ctx(fetch))).rejects.toMatchObject({
      name: 'UpstreamAuthError',
      upstreamStatus: 401,
    });
    const silent = mockFetch([]);
    await expect(cloudflareDnsPlugin.discoverResources(ctx(silent, ''))).rejects.toThrow(
      /no 'api_token' field/,
    );
    expect(silent.calls).toHaveLength(0);
  });

  test('an answer whose result is not a list of zones fails discovery instead of yielding resources', async () => {
    const notZones = ['z1', { id: 'z1' }, 42, [{ id: 'z1' }], [{ name: 'example.com' }], undefined];
    for (const result of notZones) {
      const fetch = mockFetch([{ method: 'GET', url: /\/zones\?/, body: { result } }]);
      const run = cloudflareDnsPlugin.discoverResources(ctx(fetch));
      await expect(run).rejects.toBeInstanceOf(UpstreamProtocolError);
      await expect(run).rejects.toThrow(`GET ${BASE}/zones: unexpected answer`);
    }
  });
});

describe('credential spec and macro-actions', () => {
  test('api-key with one required secret field ; the pattern refuses a Global API Key', () => {
    const spec = cloudflareDnsPlugin.credential;
    expect(spec.kind).toBe('api-key');
    if (spec.kind !== 'api-key') return;
    expect(spec.createUrl).toBe('https://dash.cloudflare.com/profile/api-tokens');
    expect(spec.fields.map((f) => [f.name, f.secret, f.required])).toEqual([
      ['api_token', true, true],
    ]);
    const pattern = new RegExp(spec.fields[0]!.pattern ?? '(?!)');
    expect(pattern.test('Sn3lZJTBX6kkg7OdcBUAxOO963GEIyGQqnFTOFYY')).toBe(true);
    expect(pattern.test('user@example.com|144c9defac04969c7bfad8efaa8ea194')).toBe(false);
    expect(pattern.test('short')).toBe(false);
  });

  test('macro-actions : list-zones at root ; look-up, point, change-domain, rule-zone at the zone ; the writes ask first below Autonomous', () => {
    expect((cloudflareDnsPlugin.catalog.macro_actions ?? []).map((a) => [a.id, a.level])).toEqual([
      ['list-zones', 'root'],
      ['look-up', 'zone'],
      ['point', 'zone'],
      ['change-domain', 'zone'],
      ['rule-zone', 'zone'],
    ]);
    const all = (trustLevel: 'careful' | 'trusting' | 'autonomous') =>
      policyFromMacroActions(cloudflareDnsPlugin, {
        'look-up': trustLevel,
        point: trustLevel,
        'change-domain': trustLevel,
        'rule-zone': trustLevel,
      });
    const withGate = (trustLevel: 'careful' | 'trusting' | 'autonomous', gate: string) =>
      all(trustLevel)
        .filter((l) => l.gate === gate)
        .map((l) => l.risk_id);

    expect(withGate('careful', 'auto')).toEqual([
      'cloudflare-dns.read-zone-metadata',
      'cloudflare-dns.read-records',
    ]);
    expect(withGate('trusting', 'approval')).toEqual([
      'cloudflare-dns.record-write',
      'cloudflare-dns.critical-record-write',
      'cloudflare-dns.record-delete',
      'cloudflare-dns.import-records',
      'cloudflare-dns.zone-settings-write',
      'cloudflare-dns.dnssec-write',
      'cloudflare-dns.zone-delete',
    ]);
    // Autonomous : only the irreversible zone deletion still asks first.
    expect(withGate('autonomous', 'approval')).toEqual(['cloudflare-dns.zone-delete']);
    // Careful leaves the zone deletion out ; the fallback is ticked on its own.
    expect(all('careful').map((l) => l.risk_id)).not.toContain('cloudflare-dns.zone-delete');
    for (const trustLevel of ['careful', 'trusting', 'autonomous'] as const) {
      expect(all(trustLevel).map((l) => l.risk_id)).not.toContain(
        'cloudflare-dns.uncategorized-write',
      );
    }
  });
});
