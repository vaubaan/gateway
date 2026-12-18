/**
 * The `vaubaan` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * one root type, every call one part on it, the use cases replayed on the demo data.
 */
import { describe, expect, it } from 'vitest';

import {
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
} from '@vaubaan/plugin-sdk/testing';

import vaubaanDemo from '../../src/demo.ts';
import vaubaanPlugin, {
  ACCOUNT_CONNECT_ACTION,
  ACCOUNT_REF,
  partsOfAccountImport,
  partsOfVaubaan,
  TOOL,
} from '../../src/index.ts';

describe('vaubaan in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), vaubaanPlugin),
    ).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(vaubaanPlugin)).not.toThrow();
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(vaubaanPlugin, vaubaanDemo);
    for (const volume of volumes) {
      if (volume.action === ACCOUNT_CONNECT_ACTION) continue;
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      expect(volume.busyDay, volume.action).toBeLessThanOrEqual(volume.defaultLimit);
    }
  });

  it('puts every call on the account itself, a preview of an edit also reading the missions', () => {
    expect(partsOfVaubaan(TOOL.previewMission, { mission_id: 'm1' })).toEqual({
      parts: [
        { type: 'account', resource: ACCOUNT_REF, action: 'vaubaan.read-setup' },
        { type: 'account', resource: ACCOUNT_REF, action: 'vaubaan.read-missions' },
      ],
    });
    const declined = partsOfVaubaan(TOOL.revokeMission, {});
    expect('declined' in declined && declined.declined).toContain('mission_id');
    expect(partsOfVaubaan('vaubaan__nope', {})).toEqual({
      declined: "unknown tool 'vaubaan__nope'",
    });
  });

  it('decides an account import on the action no tool carries', () => {
    expect(partsOfAccountImport('github')).toEqual({
      parts: [{ type: 'account', resource: ACCOUNT_REF, action: ACCOUNT_CONNECT_ACTION }],
    });
    expect('declined' in partsOfAccountImport('')).toBe(true);
  });
});
