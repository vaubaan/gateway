/**
 * Mandatory suite of the Cloudflare DNS plugin : the SDK kit, the split (zone
 * resolution, critical / delete actions, malformed ids), `execute` and
 * `discoverResources` against `mockFetch`, the credential spec. The per-tool
 * refusals live in `refusals.test.ts`.
 */
import { describe, expect, test } from 'vitest';

import {
  UpstreamProtocolError,
  discoveredList,
  type AccountContext,
  type ExecuteContext,
  type PartsOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';
import {
  assertIdentifiersRefused,
  declaredOnly,
  mockFetch,
  type ToolSamples,
  executeContextOf,
} from '@vaubaan/plugin-sdk/testing';

import underTest, {
  ACCOUNT_RESOURCE,
  ACCOUNT_TYPE,
  ACTION,
  CLOUDFLARE_API_BASE,
  MAX_DISCOVERED_ZONES,
  cloudflareDnsPlugin,
  partsOfCloudflareDns,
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

/** The split, on the account's root and the resources given (SDK 6: discovery lists the root). */
const split = (
  tool: string,
  args: Record<string, unknown> = {},
  resources: readonly Resource[] = [exampleCom],
): PartsOutcome => partsOfCloudflareDns(tool, args, [ACCOUNT_RESOURCE, ...resources]);
/** The actions of a call that splits, in order; it throws on a decline. */
const actions = (
  tool: string,
  args: Record<string, unknown> = {},
  resources: readonly Resource[] = [exampleCom],
): string[] => {
  const out = split(tool, args, resources);
  if ('declined' in out) throw new Error(out.declined);
  return out.parts.map((p) => p.action);
};
/** The resources a call that splits acts on, each once. */
const on = (
  tool: string,
  args: Record<string, unknown> = {},
  resources: readonly Resource[] = [exampleCom],
): string[] => {
  const out = split(tool, args, resources);
  if ('declined' in out) throw new Error(out.declined);
  return [...new Set(out.parts.map((p) => p.resource))];
};
const denied = (
  tool: string,
  args: Record<string, unknown> = {},
  resources: readonly Resource[] = [exampleCom],
) => {
  const out = split(tool, args, resources);
  return 'declined' in out ? out.declined : null;
};

const RECORD_WRITE = [ACTION.recordWrite];
const CRITICAL_WRITE = [ACTION.recordWrite, ACTION.criticalRecordWrite];
const RECORD_DELETE = [ACTION.recordWrite, ACTION.recordDelete];
const CRITICAL_DELETE = [ACTION.recordWrite, ACTION.recordDelete, ACTION.criticalRecordWrite];

describe('cloudflare-dns plugin — structural kit', () => {
  // The table of the identifier proof : the plugin's own `examples` (`src/examples.ts`), each
  // sample with its resources.
  const SAMPLES: ToolSamples = cloudflareDnsPlugin.examples;

  // What is executed is what was split (SDK kit) : every string argument of
  // every sample above is fed the hostile identifiers, through `parts` and
  // through `execute`. The finer cases are in `identifiers.test.ts`.
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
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
    // Whatever the split refused, execute sent nothing for.
    expect(report.refusedBySplit).toBeGreaterThan(0);
    expect(report.nothingSent).toBeGreaterThanOrEqual(report.refusedBySplit);
  });
});

describe('partsOfCloudflareDns — zone resolution', () => {
  test('the zone named is the target, never the only one taken in its place', () => {
    expect(denied('cloudflare_dns__get_zone', {})).toBe(ZONE_ID_MISSING);
    expect(on('cloudflare_dns__get_zone', { zone_id: 'z1' })).toEqual(['z1']);
  });

  test('the explicit zone_id picks among several zones', () => {
    const both = [exampleCom, exampleOrg];
    expect(on('cloudflare_dns__list_records', { zone_id: 'z2' }, both)).toEqual(['z2']);
  });

  test('refuses an absent, unknown or malformed zone, naming none and counting none', () => {
    const both = [exampleCom, exampleOrg];
    expect(denied('cloudflare_dns__get_zone', {}, both)).toBe(
      'zone_id: argument missing; name one with zone_id. cloudflare_dns__list_zones lists the ones you can name.',
    );
    expect(denied('cloudflare_dns__get_zone', {}, [])).toBe(ZONE_ID_MISSING);
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'z9' }, both)).toBe(
      "'z9' is not a known zone",
    );
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'secret.io' }, both)).toBe(
      "'secret.io' is not a known zone",
    );
    // No id, but printable text a zone could bear as its name: a zone no one bears (P923).
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'z 1' })).toBe(
      "'z 1' is not a known zone",
    );
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'z\n1' })).toBe(
      'zone_id: malformed zone id',
    );
    expect(denied('cloudflare_dns__get_zone', { zone_id: 42 })).toBe('zone_id: malformed zone id');
  });

  test('zone_id takes the zone name, case-insensitive, and the part carries the id', () => {
    const both = [exampleCom, exampleOrg];
    for (const zoneId of ['example.org', 'Example.ORG', 'example.org.']) {
      expect(on('cloudflare_dns__list_records', { zone_id: zoneId }, both)).toEqual(['z2']);
    }
    // The name metadata wins over a display name the owner may have relabelled.
    const relabelled: Resource = { ...exampleOrg, displayName: 'Marketing site' };
    expect(on('cloudflare_dns__get_zone', { zone_id: 'example.org' }, [relabelled])).toEqual([
      'z2',
    ]);
    // A name is matched whole : no prefix, suffix or subdomain.
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'www.example.org' }, both)).toMatch(
      /is not a known zone/,
    );
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'example' }, both)).toMatch(
      /is not a known zone/,
    );
  });

  test('a name two mission zones share is declined naming their ids ; a refusal names and counts no other zone', () => {
    const twin: Resource = {
      ...exampleCom,
      ref: 'z8',
      metadata: { account_id: 'acct2', zone_name: 'example.com' },
    };
    // P923: a name resolves among the mission's zones; two of them sharing it are named.
    expect(denied('cloudflare_dns__get_zone', { zone_id: 'example.com' }, [exampleCom, twin])).toBe(
      `zone_id: 'example.com' is the name of several zones of this mission (${exampleCom.ref}, z8); name one with zone_id by its ref.`,
    );
    expect(on('cloudflare_dns__get_zone', { zone_id: 'z8' }, [exampleCom, twin])).toEqual(['z8']);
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

  test('ignores resources of other services, and a zone without account metadata', () => {
    const bare: Resource = { service: 'cloudflare-dns', ref: 'z7', displayName: 'bare.io' };
    expect(on('cloudflare_dns__get_zone', { zone_id: 'z7' }, [github, bare])).toEqual(['z7']);
  });

  test('list_zones is one part on the root, whatever Cloudflare accounts its zones are in ; denied without a zone', () => {
    const onRoot = [
      { type: ACCOUNT_TYPE, resource: ACCOUNT_RESOURCE.ref, action: ACTION.readZoneList },
    ];
    expect(split('cloudflare_dns__list_zones', {}, [exampleCom, exampleOrg])).toEqual({
      parts: onRoot,
    });
    expect(split('cloudflare_dns__list_zones', {}, [exampleCom, otherNet])).toEqual({
      parts: onRoot,
    });
    expect(denied('cloudflare_dns__list_zones', {}, [github])).toBe(
      'the mission touches no Cloudflare DNS zone',
    );
  });
});

describe('partsOfCloudflareDns — record writes', () => {
  test('an ordinary subdomain record write is record-write only', () => {
    expect(
      actions('cloudflare_dns__create_record', {
        zone_id: 'z1',
        type: 'A',
        name: 'www.example.com',
        content: '192.0.2.1',
      }),
    ).toEqual(RECORD_WRITE);
    expect(
      actions('cloudflare_dns__update_record', {
        zone_id: 'z1',
        record_id: 'r1',
        type: 'CNAME',
        name: 'api.example.com',
      }),
    ).toEqual(RECORD_WRITE);
  });

  test('apex, wildcard, MX and NS writes also carry the critical write', () => {
    const critical = (args: Record<string, unknown>) =>
      actions('cloudflare_dns__create_record', { zone_id: 'z1', content: 'x', ...args });
    expect(critical({ type: 'A', name: 'example.com' })).toEqual(CRITICAL_WRITE);
    expect(critical({ type: 'A', name: 'EXAMPLE.COM.' })).toEqual(CRITICAL_WRITE);
    expect(critical({ type: 'TXT', name: '@' })).toEqual(CRITICAL_WRITE);
    expect(critical({ type: 'A', name: '*.example.com' })).toEqual(CRITICAL_WRITE);
    expect(critical({ type: 'mx', name: 'mail.example.com' })).toEqual(CRITICAL_WRITE);
    expect(critical({ type: 'NS', name: 'sub.example.com' })).toEqual(CRITICAL_WRITE);
    expect(
      actions('cloudflare_dns__update_record', {
        zone_id: 'z1',
        record_id: 'r1',
        type: 'MX',
        name: 'example.com',
      }),
    ).toEqual(CRITICAL_WRITE);
  });

  test('an under-specified write, or an unknown zone name, is critical by default', () => {
    expect(
      actions('cloudflare_dns__update_record', { zone_id: 'z1', record_id: 'r1', content: 'x' }),
    ).toEqual(CRITICAL_WRITE);
    const nameless: Resource = { service: 'cloudflare-dns', ref: 'z8', displayName: '' };
    expect(
      actions(
        'cloudflare_dns__create_record',
        { zone_id: 'z8', type: 'A', name: 'www.example.com', content: 'x' },
        [nameless],
      ),
    ).toEqual(CRITICAL_WRITE);
  });

  test('deleting an ordinary record is record-write and record-delete only', () => {
    expect(
      actions('cloudflare_dns__delete_record', {
        zone_id: 'z1',
        record_id: 'r1',
        type: 'CNAME',
        name: 'api.example.com',
      }),
    ).toEqual(RECORD_DELETE);
  });

  test('deleting an apex, wildcard, MX or NS record also carries the critical write', () => {
    const del = (args: Record<string, unknown>) =>
      actions('cloudflare_dns__delete_record', { zone_id: 'z1', record_id: 'r1', ...args });
    expect(del({ type: 'A', name: 'example.com' })).toEqual(CRITICAL_DELETE);
    expect(del({ type: 'A', name: 'EXAMPLE.COM.' })).toEqual(CRITICAL_DELETE);
    expect(del({ type: 'TXT', name: '@' })).toEqual(CRITICAL_DELETE);
    expect(del({ type: 'A', name: '*.example.com' })).toEqual(CRITICAL_DELETE);
    expect(del({ type: 'mx', name: 'mail.example.com' })).toEqual(CRITICAL_DELETE);
    expect(del({ type: 'NS', name: 'sub.example.com' })).toEqual(CRITICAL_DELETE);
  });

  test('a deletion that does not name the record, or on an unknown zone name, is critical', () => {
    expect(actions('cloudflare_dns__delete_record', { zone_id: 'z1', record_id: 'r1' })).toEqual(
      CRITICAL_DELETE,
    );
    const nameless: Resource = { service: 'cloudflare-dns', ref: 'z8', displayName: '' };
    expect(
      actions(
        'cloudflare_dns__delete_record',
        { zone_id: 'z8', record_id: 'r1', type: 'A', name: 'www.example.com' },
        [nameless],
      ),
    ).toEqual(CRITICAL_DELETE);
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
    expect(actions('cloudflare_dns__delete_zone', { zone_id: 'z1' })).toEqual([ACTION.zoneDelete]);
    expect(actions('cloudflare_dns__edit_dnssec', { zone_id: 'z1', status: 'active' })).toEqual([
      ACTION.dnssecWrite,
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

  test('execute resolves zone_id by name like the split, and sends the id', async () => {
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
    ).toMatch(/is not a known zone/);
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
    '%s %j : the argument it does not declare is refused by the split and by execute, nothing is sent',
    async (tool, given, label) => {
      // A zone tool names its zone (never deduced), so the refusal read is the argument's.
      const args = tool === 'cloudflare_dns__list_zones' ? given : { zone_id: 'z1', ...given };
      const reason = `${label}: not an argument of '${tool}' — nothing reads it, so it is not sent.`;
      expect(split(tool, args, [exampleCom])).toEqual({ declined: reason });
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
    // Printable, they read as a name no zone bears (P923); none reaches a path.
    for (const zone_id of ['.', '..', 'z1/..', 'z1/dns_records', '*']) {
      expect(
        refusalOf(
          await cloudflareDnsPlugin.execute(ctx(fetch), 'cloudflare_dns__delete_zone', { zone_id }),
        ),
        zone_id,
      ).toBe(`cloudflare-dns: '${zone_id}' is not a known zone`);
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
    // The root, then the 53 zones: the whole list, a plain array.
    expect(Array.isArray(resources)).toBe(true);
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
    // Stopped at the cap with pages left: the list is cut, so the host marks nothing as gone.
    expect(capped).toMatchObject({ truncated: true });
    expect(discoveredList(capped).resources).toHaveLength(1 + MAX_DISCOVERED_ZONES);
    expect(endless.calls).toHaveLength(MAX_DISCOVERED_ZONES / 50);
  });

  test('a list that ends exactly at the cap is whole ; one with a page left past the cap is cut', async () => {
    const pages = (total: number, last: number) =>
      mockFetch([
        {
          method: 'GET',
          url: (u) => u.startsWith(`${BASE}/zones?page=`),
          respond: (call) => {
            const page = pageOf(call.url);
            const count = page === total ? last : 50;
            return {
              result: Array.from({ length: count }, (_, i) => zone((page - 1) * 50 + i + 1)),
              result_info: { total_pages: total },
            };
          },
        },
      ]);
    const exact = await cloudflareDnsPlugin.discoverResources(ctx(pages(10, 50)));
    expect(Array.isArray(exact)).toBe(true);
    expect(exact).toHaveLength(1 + MAX_DISCOVERED_ZONES);
    const over = await cloudflareDnsPlugin.discoverResources(ctx(pages(11, 7)));
    expect(over).toMatchObject({ truncated: true });
    expect(discoveredList(over).resources).toHaveLength(1 + MAX_DISCOVERED_ZONES);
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

describe('credential spec', () => {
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
});
