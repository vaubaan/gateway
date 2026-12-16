import { describe, expect, test } from 'vitest';
import { grantWord, labelledLevels } from '@vaubaan/plugin-sdk';

import { cloudflareDnsDataModel, cloudflareDnsPaths } from '../../src/index.ts';

const entities = () => cloudflareDnsDataModel.planes[0]!.entities;

describe('cloudflareDnsDataModel — referential integrity', () => {
  test('declares the dns plane, and the token plane holding the root leaf of the zone list', () => {
    expect(cloudflareDnsDataModel.planes.map((p) => p.slug)).toEqual(['dns', 'token']);
    expect(cloudflareDnsDataModel.planes[1]!.entities.map((e) => [e.name, e.parent])).toEqual([
      ['zones-list', null],
    ]);
  });

  test('no service label (DNS has no test/live mode); the owner labels zones', () => {
    expect(cloudflareDnsPaths.serviceLabels).toBeUndefined();
    expect(labelledLevels(cloudflareDnsPaths)).toEqual(['zone']);
    expect(grantWord(cloudflareDnsPaths)).toEqual({ one: 'zone', other: 'zones' });
  });

  test('account is the plane root (parent === null)', () => {
    const account = entities().find((e) => e.name === 'account');
    expect(account).toBeDefined();
    expect(account!.parent).toBeNull();
    expect(account!.cardinalities).toContain('one');
  });

  test('zone is child of account with bounded cardinality', () => {
    const zone = entities().find((e) => e.name === 'zone');
    expect(zone).toBeDefined();
    expect(zone!.parent).toBe('account');
    expect(zone!.cardinalities).toContain('bounded');
  });

  test('record is child of zone with unbounded cardinality', () => {
    const record = entities().find((e) => e.name === 'record');
    expect(record).toBeDefined();
    expect(record!.parent).toBe('zone');
    expect(record!.cardinalities).toContain('unbounded');
  });

  test('singleton entities under zone are declared with cardinality one', () => {
    for (const slug of ['zone-settings', 'dnssec', 'cache', 'zone-import', 'zone-export']) {
      const e = entities().find((x) => x.name === slug);
      expect(e, `entity '${slug}' must be declared`).toBeDefined();
      expect(e!.parent).toBe('zone');
      expect(e!.cardinalities).toEqual(['one']);
    }
  });

  test('the synthetic overlays critical and delete hang under record', () => {
    for (const slug of ['critical', 'delete']) {
      const e = entities().find((x) => x.name === slug);
      expect(e, `entity '${slug}' must be declared`).toBeDefined();
      expect(e!.parent).toBe('record');
      expect(e!.cardinalities).toEqual(['one']);
    }
  });
});
