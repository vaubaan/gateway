/**
 * The `vaubaan` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * one root type, every call one part on it, the use cases replayed on the demo data.
 */
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ROOT_REF, ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';
import {
  assertDeclinesTellNothing,
  assertPartsCoverage,
  assertPortingTable,
  assertFieldsDescribeResources,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import vaubaanDemo from '../../src/demo.ts';
import vaubaanPlugin, {
  ACCOUNT_CONNECT_ACTION,
  partsOfAccountImport,
  partsOfVaubaan,
  TOOL,
} from '../../src/index.ts';

const resources = demoResources(vaubaanPlugin, vaubaanDemo);
const ROOT = ACCOUNT_ROOT_REF;

describe('vaubaan in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() =>
      assertPortingTable(new URL('../../', import.meta.url), vaubaanPlugin),
    ).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(vaubaanPlugin)).not.toThrow();
  });

  it('tells the agent nothing of what its mission does not reach when it declines a call', () => {
    expect(() =>
      assertDeclinesTellNothing(vaubaanPlugin, {
        noFacts: 'its one resource, the gateway account, is the root and carries no fact',
      }),
    ).not.toThrow();
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(vaubaanPlugin, vaubaanDemo);
  });

  it('replays its use cases on its demo data, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(vaubaanPlugin, vaubaanDemo);
    for (const volume of volumes) {
      if (volume.action === ACCOUNT_CONNECT_ACTION) continue;
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('puts every call on the account itself, a preview of an edit also reading the missions', () => {
    expect(partsOfVaubaan(TOOL.previewMission, { mission_id: 'm1' }, resources)).toEqual({
      parts: [
        { type: 'account', resource: ROOT, action: 'vaubaan.read-setup' },
        { type: 'account', resource: ROOT, action: 'vaubaan.read-missions' },
      ],
    });
    const declined = partsOfVaubaan(TOOL.revokeMission, {}, resources);
    expect('declined' in declined && declined.declined).toContain('mission_id');
    expect(partsOfVaubaan('vaubaan__nope', {}, resources)).toEqual({
      declined: "unknown tool 'vaubaan__nope'",
    });
    // The root comes from discovery: without it, nothing is decided.
    expect(partsOfVaubaan(TOOL.listMyMissions, {}, [])).toEqual({ declined: ROOT_UNKNOWN });
  });

  it('decides an account import on the action no tool carries', () => {
    expect(partsOfAccountImport('github', resources)).toEqual({
      parts: [{ type: 'account', resource: ROOT, action: ACCOUNT_CONNECT_ACTION }],
    });
    expect('declined' in partsOfAccountImport('', resources)).toBe(true);
  });
});
