/**
 * The `google-drive` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * the Google account as the root, each drive or folder under it; the porting table; the use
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

import googleDriveDemo from '../../src/demo.ts';
import googleDrivePlugin, {
  ACTION,
  DRIVE_MISSING,
  partsOfGoogleDrive,
  TOOL,
} from '../../src/index.ts';

const resources = demoResources(googleDrivePlugin, googleDriveDemo);
const CLIENTS = 'alice~studio-lumen.example/1ClIeNtS_a-1';

describe('google-drive in SDK 6', () => {
  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(googleDrivePlugin, googleDriveDemo);
  });

  it('keeps its porting table: only the fallback falls', () => {
    const table = assertPortingTable(new URL('../../', import.meta.url), googleDrivePlugin);
    expect(table.formerIds).toEqual({ 'google-drive.uncategorized-write': 'tombe' });
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(googleDrivePlugin)).not.toThrow();
    expect(() =>
      assertDeclinesTellNothing(googleDrivePlugin, {
        noFacts:
          "its only facts are names the agent writes, which the decoy check covers: account_email is the root's ref, folder_id the folder's id",
      }),
    ).not.toThrow();
  });

  it('replays its use cases on its demo data, every action reached, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(googleDrivePlugin, googleDriveDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day, ×2 to ×1 by row, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('splits each call into one part on the drive or folder it names', () => {
    expect(partsOfGoogleDrive(TOOL.readFile, { drive: CLIENTS, fileId: 'f1' }, resources)).toEqual({
      parts: [{ type: 'drive', resource: CLIENTS, action: ACTION.read }],
    });
    expect(partsOfGoogleDrive(TOOL.searchFiles, { drive: CLIENTS, query: 'q' }, resources)).toEqual(
      { parts: [{ type: 'drive', resource: CLIENTS, action: ACTION.list }] },
    );
  });

  it('never acts on the Google account itself, and never deduces the drive or folder', () => {
    expect(
      partsOfGoogleDrive(TOOL.listFolder, { drive: 'alice@studio-lumen.example' }, resources),
    ).toHaveProperty('declined');
    expect(partsOfGoogleDrive(TOOL.listFolder, {}, resources)).toEqual({ declined: DRIVE_MISSING });
    expect(DRIVE_MISSING).not.toMatch(/~/);
  });

  it("declines every call when the account's root is missing", () => {
    const withoutRoot = resources.filter((resource) => resource.type !== 'account');
    expect(partsOfGoogleDrive(TOOL.listFolder, { drive: CLIENTS }, withoutRoot)).toEqual({
      declined: ROOT_UNKNOWN,
    });
  });
});
