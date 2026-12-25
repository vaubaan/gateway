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
  assertNamesStayInMission,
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
    expect(() => assertNamesStayInMission(cloudflareDnsPlugin)).not.toThrow();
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

  // P923 (threat model A51): a name resolves among the zones the mission reaches alone.
  const zone = resources.find((r) => r.ref === 'z-nordwind')!;
  const reaching = { fields: {}, reached: resources.map((r) => r.ref) };
  /** The same domain in other Cloudflare accounts, outside the mission. */
  const twins = (name: string, count: number): Resource[] =>
    Array.from({ length: count }, (_, i) => ({
      ...zone,
      ref: `z-twin-${i}`,
      displayName: name,
      metadata: { ...zone.metadata, zone_name: name },
    }));

  it("splits a name the mission's zone bears on it, whatever the account holds outside under that name", () => {
    for (const count of [0, 1, 2]) {
      const account = [...resources, ...twins(zone.displayName, count)];
      for (const given of [zone.displayName, zone.displayName.toUpperCase() + '.']) {
        expect(
          partsOfCloudflareDns(TOOL.getZone, { zone_id: given }, account, reaching),
          `${given}, ${count} outside`,
        ).toEqual({ parts: [onZone(ACTION.readZoneMetadata)] });
      }
    }
  });

  // Y (2026-12-25): the one zone outside bearing the name is split onto, which the gateway
  // refuses as a value no zone bears; none or several outside: that decline itself.
  it('declines a name no mission zone bears as a value no zone bears, or splits onto the one zone outside that bears it', () => {
    const name = 'elsewhere.example';
    const call = (account: Resource[]) =>
      partsOfCloudflareDns(TOOL.getZone, { zone_id: name }, account, reaching);
    const unknown = {
      declined: `'${name}' is not a known zone`,
      unknown: { type: 'zone', ref: name },
    };
    expect(call(resources)).toEqual(unknown);
    expect(call([...resources, ...twins(name, 2)])).toEqual(unknown);
    expect(call([...resources, ...twins(name, 1)])).toEqual({
      parts: [{ type: 'zone', resource: 'z-twin-0', action: ACTION.readZoneMetadata }],
    });
  });

  it('declines a name two mission zones share naming their ids alone, in parts and in execute', async () => {
    const twin: Resource = { ...zone, ref: 'z-nordwind-twin' };
    const mission = [...resources, twin];
    const account = [...mission, { ...zone, ref: 'z-nordwind-outside' }];
    const text = `zone_id: '${zone.displayName}' is the name of several zones of this mission (z-nordwind, z-nordwind-twin); name one with zone_id by its ref.`;
    expect(
      partsOfCloudflareDns(TOOL.getZone, { zone_id: zone.displayName }, account, {
        fields: {},
        reached: mission.map((r) => r.ref),
      }),
    ).toEqual({ declined: text });
    expect(await executeRefusal(TOOL.getZone, { zone_id: zone.displayName }, mission)).toBe(
      `cloudflare-dns: ${text}`,
    );
    expect(partsOfCloudflareDns(TOOL.getZone, { zone_id: 'z-nordwind' }, mission)).toEqual({
      parts: [onZone(ACTION.readZoneMetadata)],
    });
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
