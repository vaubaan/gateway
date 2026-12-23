/**
 * The `cloudflare-dns` plugin in SDK 6 (ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): the account is the root, its zones
 * under it; records are actions on the zone. The use cases replayed on the demo data under the
 * default limits. A wrong split is a security hole (risk model §7): the cases below are the
 * ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN, type PartsOutcome, type Resource } from '@vaubaan/plugin-sdk';
import {
  assertFieldsDescribeResources,
  assertDeclinesTellNothing,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import cloudflareDnsDemo from '../../src/demo.ts';
import cloudflareDnsPlugin, { ACTION, partsOfCloudflareDns, TOOL } from '../../src/index.ts';

const resources = demoResources(cloudflareDnsPlugin, cloudflareDnsDemo);
const site = { zone_id: 'z-nordwind' };
const parts = (tool: string, args: Record<string, unknown>) =>
  partsOfCloudflareDns(tool, args, resources);
/** What execute answers on `on`, with a fetch that fails the test on any request. */
const executeRefusal = async (
  tool: string,
  args: Record<string, unknown>,
  on: readonly Resource[],
) => {
  const fetch = mockFetch([]);
  const ctx = executeContextOf(cloudflareDnsPlugin, {
    credential: {
      kind: 'api-key',
      fields: { api_token: 'cf_token_0123456789abcdef' },
      metadata: {},
    },
    fetch,
    resources: on,
  });
  const result = await cloudflareDnsPlugin.execute(ctx, tool, args);
  expect(fetch.calls).toHaveLength(0);
  expect(result.isError).toBe(true);
  return (result.content[0] as { text: string }).text;
};
const onZone = (action: string) => ({ type: 'zone', resource: 'z-nordwind', action });

describe('cloudflare-dns in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(cloudflareDnsPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(cloudflareDnsPlugin)).not.toThrow();
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(cloudflareDnsPlugin, cloudflareDnsDemo);
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(cloudflareDnsPlugin, cloudflareDnsDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times its row's headroom, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('reads records with the zone metadata, the baseline every read assumes', () => {
    expect(parts(TOOL.listRecords, site)).toEqual({
      parts: [onZone(ACTION.readRecords), onZone(ACTION.readZoneMetadata)],
    });
  });

  it('adds the critical write to the apex, MX, and a record whose type and name are not given', () => {
    const www = { ...site, type: 'A', name: 'www.nordwind.example', content: '192.0.2.1' };
    expect(parts(TOOL.createRecord, www)).toEqual({ parts: [onZone(ACTION.recordWrite)] });
    expect(parts(TOOL.createRecord, { ...www, name: 'nordwind.example' })).toEqual({
      parts: [onZone(ACTION.recordWrite), onZone(ACTION.criticalRecordWrite)],
    });
    expect(parts(TOOL.deleteRecord, { ...site, record_id: 'r1' })).toEqual({
      parts: [
        onZone(ACTION.recordWrite),
        onZone(ACTION.recordDelete),
        onZone(ACTION.criticalRecordWrite),
      ],
    });
  });

  it('lists the zones on the root, and declines without it', () => {
    expect(parts(TOOL.listZones, {})).toEqual({
      parts: [{ type: 'account', resource: 'account', action: ACTION.readZoneList }],
    });
    const withoutRoot = resources.filter((r) => r.type !== 'account');
    expect(partsOfCloudflareDns(TOOL.listZones, {}, withoutRoot)).toEqual({
      declined: ROOT_UNKNOWN,
    });
  });

  it('never takes the account for a zone', () => {
    const out = parts(TOOL.getZone, { zone_id: 'account' });
    expect('declined' in out).toBe(true);
  });

  it('declines a name two zones of the account share exactly as a name no zone bears, in parts and in execute', async () => {
    const zone = resources.find((r) => r.ref === 'z-nordwind')!;
    // The same domain in a second Cloudflare account, in the mission or not.
    const twin: Resource = { ...zone, ref: 'z-nordwind-twin' };
    const account = [...resources, twin];
    const twinName = zone.displayName;
    const unknownName = 'nowhere.example';
    const shared = partsOfCloudflareDns(TOOL.getZone, { zone_id: twinName }, account);
    const unknown = partsOfCloudflareDns(TOOL.getZone, { zone_id: unknownName }, account);
    expect(shared).toEqual({
      declined: `'${twinName}' is not a known zone`,
      unknown: { type: 'zone', ref: twinName },
    });
    // Word for word the decline of a name no zone bears, the value given aside.
    expect('declined' in shared && shared.declined.replace(twinName, unknownName)).toBe(
      'declined' in unknown && unknown.declined,
    );
    const sharedText = await executeRefusal(TOOL.getZone, { zone_id: twinName }, account);
    const unknownText = await executeRefusal(TOOL.getZone, { zone_id: unknownName }, account);
    expect(sharedText.replace(twinName, unknownName)).toBe(unknownText);
    expect(sharedText).toBe(`cloudflare-dns: ${'declined' in shared ? shared.declined : ''}`);
    expect(sharedText).not.toMatch(/more than one|by its id/);
  });

  it('splits a name no other zone bears, declines it once a twin appears, and splits the zone by its ref', () => {
    const zone = resources.find((r) => r.ref === 'z-nordwind')!;
    const twin: Resource = { ...zone, ref: 'z-nordwind-twin' };
    const name = zone.displayName;
    expect(parts(TOOL.getZone, { zone_id: name })).toEqual({
      parts: [onZone(ACTION.readZoneMetadata)],
    });
    expect(
      partsOfCloudflareDns(TOOL.getZone, { zone_id: name }, [...resources, twin]),
    ).toMatchObject({ declined: `'${name}' is not a known zone` });
    expect(
      partsOfCloudflareDns(TOOL.getZone, { zone_id: 'z-nordwind' }, [...resources, twin]),
    ).toEqual({ parts: [onZone(ACTION.readZoneMetadata)] });
  });
});

// SDK `unknownResource`: `value` is the agent's value as given. A zone named by its name
// splits as named by its id, and a decline cites the name, never the id it resolved to (the
// defect Supabase's branch tools had, Lot 7, 2026-12-23): over every sample naming a zone,
// with each zone of the account in its place.
describe('cloudflare-dns in SDK 6: a zone named by its name', () => {
  /** The outcome by id, as the same call by name reads: the name wherever the id was cited. */
  const citingName = (outcome: PartsOutcome, ref: string, name: string): PartsOutcome =>
    !('declined' in outcome)
      ? outcome
      : {
          declined: outcome.declined.split(`'${ref}'`).join(`'${name}'`),
          ...(outcome.unknown === undefined
            ? {}
            : {
                unknown:
                  outcome.unknown.ref === ref ? { ...outcome.unknown, ref: name } : outcome.unknown,
              }),
        };

  it('splits and declines as by its id, a decline citing the name given, never the id', () => {
    let calls = 0;
    for (const [tool, samples] of Object.entries(cloudflareDnsPlugin.examples ?? {})) {
      for (const sample of samples) {
        const on = sample.resources ?? [];
        const named = on.filter((r) => r.type === 'zone' && r.displayName !== r.ref);
        if (!named.some((r) => r.ref === sample.args.zone_id)) continue;
        for (const { ref, displayName: name } of named) {
          const byRef = partsOfCloudflareDns(tool, { ...sample.args, zone_id: ref }, on);
          const byName = partsOfCloudflareDns(tool, { ...sample.args, zone_id: name }, on);
          expect(byName, `${tool} by '${name}'`).toEqual(citingName(byRef, ref, name));
          calls += 1;
        }
      }
    }
    expect(calls).toBeGreaterThan(0);
  });
});
