/**
 * Mandatory suite of the `fly` plugin : the SDK kit (definition,
 * coverage of every tool, the identifier proof), identity and version.
 */
import { describe, expect, test } from 'vitest';

import { assertIdentifiersRefused, type ToolSamples } from '@vaubaan/plugin-sdk/testing';

import { TOOL } from '../../src/identity.ts';
import { flyPlugin } from '../../src/index.ts';
import {
  acme,
  appIdentityRoute,
  canary,
  config,
  context,
  leaseRoutes,
  machineRoute,
} from './fixtures.ts';

/** The plugin's own samples (`src/examples.ts`), each with its resources. */
export const SAMPLES: ToolSamples = flyPlugin.examples;

describe('fly plugin — structural kit', () => {
  test('hostile identifiers are refused by the split and by execute, or named exactly', async () => {
    const report = await assertIdentifiersRefused(flyPlugin, SAMPLES, {
      resources: [acme, canary],
      routes: [appIdentityRoute(), machineRoute(config()), ...leaseRoutes],
      context: (fetch, resources) => context(fetch, resources),
      exempt: {
        [TOOL.execMachine]: { stdin: 'free text sent in the JSON body, never in a URL' },
      },
    });
    expect(report.toolsChecked).toBe(flyPlugin.tools.length);
    expect(report.pathIdentifiers).toContainEqual({
      tool: TOOL.getMachine,
      argument: 'machine_id',
    });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getMachine, argument: 'app' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.getVolume, argument: 'volume_id' });
    expect(report.pathIdentifiers).toContainEqual({
      tool: TOOL.getCertificate,
      argument: 'hostname',
    });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.unsetSecret, argument: 'name' });
    expect(report.pathIdentifiers).toContainEqual({ tool: TOOL.releaseIp, argument: 'ip' });
  });

  test('the tools are the TOOL table, in order', () => {
    expect(flyPlugin.tools.map((t) => t.name)).toEqual(Object.values(TOOL));
  });

  test('the secret values of set_secrets are declared for masking', () => {
    expect(flyPlugin.secretArguments).toEqual({ [TOOL.setSecrets]: ['values'] });
  });

  test('creating an app is declared as creating a resource, and nothing else is', () => {
    // An app is what discovery lists : after fly__create_app the host runs
    // discovery again (ADR created-resources-join-the-mission). A machine, a
    // volume or a certificate lives inside an app and creates no resource.
    expect(flyPlugin.creatingTools).toEqual([TOOL.createApp]);
    expect(flyPlugin.tools.map((t) => t.name)).toContain(TOOL.createApp);
  });
});
