/**
 * Mandatory suite of the `google-drive` plugin: the SDK kit (definition,
 * identifier proof), the facts of its actions, the identity, the credential
 * and the tool surface. No network.
 */
import { describe, expect, test } from 'vitest';

import { toolPrefixFor } from '@vaubaan/plugin-sdk';
import { assertIdentifiersRefused } from '@vaubaan/plugin-sdk/testing';

import { SCOPES, SERVICE_ID, TOOL } from '../../src/identity.ts';
import { EXAMPLE_ACCOUNT } from '../../src/examples.ts';
import { googleDrivePlugin } from '../../src/index.ts';
import { ANY_DRIVE, SAMPLES, alice, context } from './fixtures.ts';

describe('google-drive plugin — structural kit', () => {
  test('hostile identifiers are refused by the split and by execute, or never reach a URL', async () => {
    const report = await assertIdentifiersRefused(googleDrivePlugin, SAMPLES, {
      resources: [alice],
      context: (fetch, resources) => context(fetch, resources),
      routes: [ANY_DRIVE],
    });
    expect(report.toolsChecked).toBe(googleDrivePlugin.tools.length);
    expect([...new Set(report.pathIdentifiers.map((p) => p.argument))]).toContain('fileId');
  });

  test('the tools are the TOOL table, in order', () => {
    expect(toolPrefixFor(SERVICE_ID)).toBe('google_drive__');
    expect(googleDrivePlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
  });

  test('no tool shares, deletes or changes permissions; the excluded ones are refused by name', () => {
    const names = googleDrivePlugin.tools.map((t) => t.name).join(' ');
    expect(names).not.toMatch(/share|delete|permission/);
    for (const excluded of Object.keys(googleDrivePlugin.excludedTools ?? {})) {
      expect(
        'declined' in googleDrivePlugin.parts(excluded, {}, [EXAMPLE_ACCOUNT, alice]),
        excluded,
      ).toBe(true);
    }
  });

  test('the facts : uploading changes a file at a price, reading and listing never do', () => {
    const facts = (id: string) =>
      googleDrivePlugin.actions.find((a) => a.id === `${SERVICE_ID}.${id}`)?.facts;
    expect(facts('file-upload')?.reversibility).toBe('costly');
    for (const id of ['file-read', 'file-list', 'folder-create']) {
      expect(facts(id)?.reversibility, id).toBe('reversible');
    }
  });
});

describe('google-drive credential', () => {
  test('signed in at "google" with the drive scope only', () => {
    expect(googleDrivePlugin.credential).toMatchObject({
      kind: 'oauth2',
      broker: { provider: 'google' },
      scopes: [SCOPES.drive],
    });
  });

  test('the page says Google warns of an unverified app until its review', () => {
    expect(googleDrivePlugin.summary).toMatch(/unverified/);
  });
});
