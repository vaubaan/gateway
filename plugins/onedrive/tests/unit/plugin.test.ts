/**
 * Mandatory suite of the `onedrive` plugin: the SDK kit (definition,
 * identifier proof), the resource tree, the facts of its actions, the
 * identity, the version, the credential and the tool
 * surface. No network.
 */
import { describe, expect, test } from 'vitest';

import { toolPrefixFor } from '@vaubaan/plugin-sdk';
import { assertIdentifiersRefused } from '@vaubaan/plugin-sdk/testing';

import { SCOPES, SERVICE_ID, TOOL } from '../../src/identity.ts';
import { EXAMPLE_ACCOUNT } from '../../src/examples.ts';
import { oneDrivePlugin } from '../../src/index.ts';
import { ANY_GRAPH, SAMPLES, alice, context } from './fixtures.ts';

describe('onedrive plugin — structural kit', () => {
  test('the root is the Microsoft account ; its drive and folders are under it', () => {
    expect(oneDrivePlugin.resourceTypes.map((t) => [t.id, t.parent])).toEqual([
      ['account', undefined],
      ['drive', 'account'],
    ]);
  });

  test('hostile identifiers are refused by the split and by execute, or never reach a URL', async () => {
    const report = await assertIdentifiersRefused(oneDrivePlugin, SAMPLES, {
      resources: [alice],
      context: (fetch, resources) => context(fetch, resources),
      routes: [ANY_GRAPH],
    });
    expect(report.toolsChecked).toBe(oneDrivePlugin.tools.length);
    expect([...new Set(report.pathIdentifiers.map((p) => p.argument))]).toContain('fileId');
  });

  test('the tools are the TOOL table, in order', () => {
    expect(toolPrefixFor(SERVICE_ID)).toBe('onedrive__');
    expect(oneDrivePlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
  });

  test('no tool shares, deletes or changes permissions; the excluded ones are refused by name', () => {
    const names = oneDrivePlugin.tools.map((t) => t.name).join(' ');
    expect(names).not.toMatch(/share|delete|permission/);
    for (const excluded of Object.keys(oneDrivePlugin.excludedTools ?? {})) {
      expect(
        'declined' in oneDrivePlugin.parts(excluded, {}, [EXAMPLE_ACCOUNT, alice]),
        excluded,
      ).toBe(true);
    }
  });

  test('the facts : uploading is costly to undo, reading and listing and creating a folder are not', () => {
    const facts = (id: string) => oneDrivePlugin.actions.find((a) => a.id === id)?.facts;
    expect(facts('onedrive.file-upload')?.reversibility).toBe('costly');
    for (const id of ['onedrive.file-read', 'onedrive.file-list', 'onedrive.folder-create']) {
      expect(facts(id)?.reversibility, id).toBe('reversible');
    }
    expect(oneDrivePlugin.actions.map((a) => a.id)).not.toContain(
      `${SERVICE_ID}.uncategorized-write`,
    );
  });
});

describe('onedrive credential', () => {
  test('signed in at "microsoft": the OpenID scopes, offline access, User.Read and Files.ReadWrite', () => {
    expect(oneDrivePlugin.credential).toMatchObject({
      kind: 'oauth2',
      broker: { provider: 'microsoft' },
      scopes: [
        SCOPES.openid,
        SCOPES.email,
        SCOPES.profile,
        SCOPES.offlineAccess,
        SCOPES.userRead,
        SCOPES.filesReadWrite,
      ],
    });
  });
});
