/**
 * Mandatory suite of the `onedrive` plugin: the SDK kit (definition,
 * macro-actions, no wildcard, catalog coverage, identifier proof), the
 * identity, the version, the catalog path, the credential and the tool
 * surface. No network.
 */
import { describe, expect, test } from 'vitest';

import { toolPrefixFor } from '@vaubaan/plugin-sdk';
import {
  assertCatalogCoverage,
  assertIdentifiersRefused,
  assertLevelsMatchExamples,
  assertSlicesOnDataModel,
  policyFromMacroActions,
} from '@vaubaan/plugin-sdk/testing';

import { SCOPES, SERVICE_ID, TOOL } from '../../src/identity.ts';
import { oneDriveCatalog, oneDrivePlugin } from '../../src/index.ts';
import { ANY_GRAPH, SAMPLES, alice, context } from './fixtures.ts';

describe('onedrive plugin — structural kit', () => {
  test('every tool classifies to slices the catalog covers, none to the fallback', () => {
    const report = assertCatalogCoverage(oneDrivePlugin);
    assertSlicesOnDataModel(oneDrivePlugin, SAMPLES, { resources: [alice] });
    const named = oneDriveCatalog.catalog.risks.filter((r) => !r.fallback).map((r) => r.id);
    expect([...report.risksTouched].sort()).toEqual([...named].sort());
    expect(report.risksTouched).toHaveLength(4);
    expect(report.risksUntouched).toEqual([]);
    expect(report.fallbackHits).toEqual([]);
  });

  test('every permission its examples touch sits at its group’s level: the drive or folder', () => {
    assertLevelsMatchExamples(oneDrivePlugin);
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
      expect('denied' in oneDrivePlugin.classify(excluded, {}, [alice]), excluded).toBe(true);
    }
  });

  test('read and write; at Careful and Trusting uploading asks first, reading never does', () => {
    const actions = oneDriveCatalog.catalog.macro_actions ?? [];
    expect(actions.map((a) => a.id)).toEqual(['read', 'write']);
    for (const level of ['careful', 'trusting'] as const) {
      const policy = policyFromMacroActions(oneDrivePlugin, { read: level, write: level });
      const gate = (id: string) => policy.find((l) => l.risk_id === id)?.gate;
      expect(gate('onedrive.file-upload'), level).toBe('approval');
      expect(gate('onedrive.file-read'), level).toBe('auto');
      expect(gate('onedrive.file-list'), level).toBe('auto');
      expect(gate('onedrive.folder-create'), level).toBe('auto');
    }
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
