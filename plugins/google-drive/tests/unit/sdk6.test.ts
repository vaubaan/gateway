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
  assertNamesStayInMission,
  assertUseCases,
  demoResources,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import googleDriveDemo from '../../src/demo.ts';
import googleDrivePlugin, {
  ACTION,
  DRIVE_MISSING,
  partsOfGoogleDrive,
  TOOL,
} from '../../src/index.ts';
import { context } from './fixtures.ts';

const resources = demoResources(googleDrivePlugin, googleDriveDemo);
const CLIENTS = 'alice~studio-lumen.example/1ClIeNtS_a-1';

describe('google-drive in SDK 6', () => {
  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(googleDrivePlugin, googleDriveDemo);
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(googleDrivePlugin)).not.toThrow();
    expect(() =>
      assertDeclinesTellNothing(googleDrivePlugin, {
        noFacts:
          "its only facts are names the agent writes, which the decoy check covers: account_email is the root's ref, folder_id the folder's id",
      }),
    ).not.toThrow();
    expect(() => assertNamesStayInMission(googleDrivePlugin)).not.toThrow();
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

  it('declines in drive a folder the account does not hold as unknown, and root or a malformed folder id as no ref, and execute sends none', async () => {
    const malformed =
      "drive: expected a drive or folder ref (alice~acme.com, or alice~acme.com/<folder id>). The mission's catalog (/mcp/catalog) lists the drives and folders you can name.";
    const cases: [string, string][] = [
      [
        'alice~studio-lumen.example/OTHER_1',
        "'alice~studio-lumen.example/OTHER_1' is not a known drive",
      ],
      ['alice~studio-lumen.example/root', malformed],
      ['alice~studio-lumen.example/a/b', malformed],
      ['alice~studio-lumen.example/', malformed],
      ['alice~studio-lumen.example/1ClIeNtS_a-1/..', malformed],
    ];
    for (const [drive, reason] of cases) {
      const outcome = partsOfGoogleDrive(TOOL.listFolder, { drive }, resources);
      expect(outcome, drive).toMatchObject({ declined: reason });
      const fetch = mockFetch([]);
      const result = await googleDrivePlugin.execute(context(fetch, resources), TOOL.listFolder, {
        drive,
      });
      expect(fetch.calls, drive).toHaveLength(0);
      expect(result.isError, drive).toBe(true);
      expect((result.content[0] as { text: string }).text, drive).toBe(reason);
    }
    expect(
      partsOfGoogleDrive(
        TOOL.listFolder,
        { drive: 'alice~studio-lumen.example/OTHER_1' },
        resources,
      ),
    ).toEqual({
      declined: "'alice~studio-lumen.example/OTHER_1' is not a known drive",
      unknown: { type: 'drive', ref: 'alice~studio-lumen.example/OTHER_1' },
    });
  });
});
