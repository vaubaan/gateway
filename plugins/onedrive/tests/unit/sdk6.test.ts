/**
 * The `onedrive` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the Microsoft account as the root, each drive or folder under it; the porting table; the use
 * cases replayed on the demo data under the default limits. A wrong split is a security hole
 * (risk model §7): the cases below are the ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';

import {
  assertPartsCoverage,
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import oneDriveDemo from '../../src/demo.ts';
import oneDrivePlugin, { ACTION, DRIVE_MISSING, partsOfOneDrive, TOOL } from '../../src/index.ts';

const resources = demoResources(oneDrivePlugin, oneDriveDemo);
const CLIENTS = 'bruno~ledgerline.example/01CLIENTS7QN3ZWBTUFOFD3GSPGOHDJD';

describe('onedrive in SDK 6', () => {
  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(oneDrivePlugin, oneDriveDemo);
  });

  it('keeps its porting table: only the fallback falls', () => {
    const table = assertPortingTable(new URL('../../', import.meta.url), oneDrivePlugin);
    expect(table.formerIds).toEqual({ 'onedrive.uncategorized-write': 'tombe' });
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(oneDrivePlugin)).not.toThrow();
    expect(() =>
      assertDeclinesTellNothing(oneDrivePlugin, {
        noFacts:
          "its only facts are names the agent writes, which the decoy check covers: account_email is the root's ref, folder_id the folder's id",
      }),
    ).not.toThrow();
  });

  it('replays its use cases on its demo data, every action reached, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(oneDrivePlugin, oneDriveDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('splits each call into one part on the drive or folder it names', () => {
    expect(partsOfOneDrive(TOOL.readFile, { drive: CLIENTS, fileId: '01F1' }, resources)).toEqual({
      parts: [{ type: 'drive', resource: CLIENTS, action: ACTION.read }],
    });
    expect(partsOfOneDrive(TOOL.searchFiles, { drive: CLIENTS, query: 'q' }, resources)).toEqual({
      parts: [{ type: 'drive', resource: CLIENTS, action: ACTION.list }],
    });
  });

  it('never acts on the Microsoft account itself, and never deduces the drive or folder', () => {
    expect(
      partsOfOneDrive(TOOL.listFolder, { drive: 'bruno@ledgerline.example' }, resources),
    ).toHaveProperty('declined');
    expect(partsOfOneDrive(TOOL.listFolder, {}, resources)).toEqual({ declined: DRIVE_MISSING });
    expect(DRIVE_MISSING).not.toMatch(/~/);
  });

  it("declines every call when the account's root is missing", () => {
    const withoutRoot = resources.filter((resource) => resource.type !== 'account');
    expect(partsOfOneDrive(TOOL.listFolder, { drive: CLIENTS }, withoutRoot)).toEqual({
      declined: ROOT_UNKNOWN,
    });
  });
});
