/**
 * The `cloudflare-dns` plugin in SDK 6 (ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): the account is the root, its zones
 * under it; records are actions on the zone. The use cases replayed on the demo data under the
 * default limits. A wrong split is a security hole (risk model §7): the cases below are the
 * ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';
import {
  assertFieldsDescribeResources,
  assertDeclinesTellNothing,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import cloudflareDnsDemo from '../../src/demo.ts';
import cloudflareDnsPlugin, { ACTION, partsOfCloudflareDns, TOOL } from '../../src/index.ts';

const resources = demoResources(cloudflareDnsPlugin, cloudflareDnsDemo);
const site = { zone_id: 'z-nordwind' };
const parts = (tool: string, args: Record<string, unknown>) =>
  partsOfCloudflareDns(tool, args, resources);
const onZone = (action: string) => ({ type: 'zone', resource: 'z-nordwind', action });

describe('cloudflare-dns in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), cloudflareDnsPlugin),
    ).not.toThrow();
  });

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
});
