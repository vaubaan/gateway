/**
 * What the `cloudflare-dns` split refuses ("a classification error is a
 * security hole"): identifiers that are not safe in a URL path, an unknown
 * tool, a mission without a Cloudflare DNS zone. `parts` and `execute` read a
 * call with the same `readCloudflareDnsCall` (`src/call.ts`).
 *
 * Spec : docs/spec/gateway-risk-model.md §3, §7.
 *
 * Zone resolution and the critical write are covered in depth by
 * `plugin.test.ts`.
 */
import { describe, expect, test } from 'vitest';

import type { PartsOutcome, Resource } from '@vaubaan/plugin-sdk';
import { declaredOnly } from '@vaubaan/plugin-sdk/testing';

import { ZONE_TYPE } from '../../src/identity.ts';
import { ACTION, partsOfCloudflareDns } from '../../src/parts.ts';
import { ACCOUNT_RESOURCE, ZONE_ID_MISSING } from '../../src/resources.ts';
import { cloudflareDnsTools } from '../../src/tools.ts';

const zone: Resource = {
  service: 'cloudflare-dns',
  ref: 'z1',
  displayName: 'example.com',
  metadata: { account_id: 'acct_cf123', zone_name: 'example.com' },
};

/** An ordinary subdomain record : keeps a record write out of the critical write. */
const ordinary = { type: 'A', name: 'www.example.com' };

/** The split, on the account's root and the resources given (SDK 6: discovery lists the root). */
const split = (
  tool: string,
  args: Record<string, unknown> = {},
  resources: readonly Resource[] = [zone],
): PartsOutcome => partsOfCloudflareDns(tool, args, [ACCOUNT_RESOURCE, ...resources]);

describe('partsOfCloudflareDns — identifiers that reach the URL path', () => {
  const RECORD_TOOLS = [
    'cloudflare_dns__get_record',
    'cloudflare_dns__update_record',
    'cloudflare_dns__delete_record',
  ];

  test('a record_id that is a dot segment or holds a separator is refused', () => {
    for (const record_id of ['.', '..', '../..', 'r1/../r2', '~', 'a/b', 'a.b', 'r1?x=1', 'r1#x']) {
      for (const tool of RECORD_TOOLS) {
        expect(
          split(
            tool,
            declaredOnly({ tools: cloudflareDnsTools }, tool, {
              zone_id: 'z1',
              record_id,
              ...ordinary,
            }),
            [zone],
          ),
          `${tool} ${record_id}`,
        ).toEqual({ declined: 'record_id: malformed identifier' });
      }
    }
  });

  test('a record_id longer than 64 characters is refused ; a 32-hex Cloudflare id passes', () => {
    expect(
      split('cloudflare_dns__get_record', { zone_id: 'z1', record_id: 'a'.repeat(65) }, [zone]),
    ).toEqual({ declined: 'record_id: malformed identifier' });
    expect(
      split('cloudflare_dns__get_record', {
        zone_id: 'z1',
        record_id: '372e67954025e0ba6aaa6d586b9e0b59',
      }),
    ).toEqual({
      parts: [ACTION.readRecords, ACTION.readZoneMetadata].map((action) => ({
        type: ZONE_TYPE,
        resource: 'z1',
        action,
      })),
    });
  });

  test('a missing, null or empty record_id is refused', () => {
    for (const record_id of [undefined, null, '']) {
      for (const tool of RECORD_TOOLS) {
        expect(
          split(
            tool,
            declaredOnly({ tools: cloudflareDnsTools }, tool, {
              zone_id: 'z1',
              record_id,
              ...ordinary,
            }),
            [zone],
          ),
          `${tool} ${String(record_id)}`,
        ).toEqual({ declined: 'record_id: missing' });
      }
    }
  });

  test('a zone_id that is a dot segment, a wildcard or holds a separator is refused', () => {
    // Printable, it reads as a name no zone bears (P923); a control character, as malformed.
    for (const zone_id of ['.', '..', '*', 'z1/..', 'z1/dns_records', '~']) {
      for (const tool of ['cloudflare_dns__get_zone', 'cloudflare_dns__delete_zone']) {
        expect(split(tool, { zone_id }, [zone]), `${tool} ${zone_id}`).toEqual({
          declined: `'${zone_id}' is not a known zone`,
          unknown: { type: 'zone', ref: zone_id },
        });
      }
    }
    for (const zone_id of ['z1\n..', 'z1\u0000']) {
      expect(split('cloudflare_dns__get_zone', { zone_id }, [zone]), zone_id).toEqual({
        declined: 'zone_id: malformed zone id',
      });
    }
  });

  test('a mission zone whose ref is not path-safe is never targeted', () => {
    const unsafe: Resource = { ...zone, ref: '..' };
    expect(split('cloudflare_dns__delete_zone', { zone_id: '..' }, [unsafe])).toEqual({
      declined: 'zone_id: malformed zone id',
    });
    // Left out, the unsafe zone is never taken in its place.
    expect(split('cloudflare_dns__delete_zone', {}, [unsafe])).toEqual({
      declined: ZONE_ID_MISSING,
    });
  });

  test('an absent, empty or null zone_id is refused, even with a single zone', () => {
    for (const args of [{}, { zone_id: '' }, { zone_id: null }]) {
      expect(split('cloudflare_dns__get_zone', args, [zone])).toEqual({
        declined: ZONE_ID_MISSING,
      });
    }
  });
});

describe('partsOfCloudflareDns — denials', () => {
  test('unknown tool -> denied', () => {
    const result = split('cloudflare_dns__bogus', {}, [zone]);
    expect(result).toEqual({ declined: "unknown cloudflare-dns tool 'cloudflare_dns__bogus'." });
  });

  test('no cloudflare-dns resource in the mission -> denied', () => {
    const result = partsOfCloudflareDns('cloudflare_dns__list_zones', {}, []);
    expect(result).toEqual({ declined: 'the mission touches no Cloudflare DNS zone' });
  });

  test('resources of other services are ignored', () => {
    const other: Resource = { ...zone, service: 'stripe' };
    const result = partsOfCloudflareDns('cloudflare_dns__list_zones', {}, [other]);
    expect(result).toEqual({ declined: 'the mission touches no Cloudflare DNS zone' });
  });
});

describe('partsOfCloudflareDns — undeclared tools are denied (fail-loud)', () => {
  for (const tool of [
    'cloudflare_dns__create_zone',
    'cloudflare_dns__batch_records',
    'cloudflare_dns__delete_dnssec',
    'cloudflare_dns__list_firewall_rules',
  ]) {
    test(`'${tool}' is denied by the split (fail-loud)`, () => {
      const result = split(tool, {}, [zone]);
      expect(result).toEqual({ declined: `unknown cloudflare-dns tool '${tool}'.` });
    });
  }
});
