/**
 * The `fly` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts): the
 * organization is the root, its apps under it; machines, volumes, secrets, addresses and
 * certificates are actions on the app. The use cases replayed on the demo data under the
 * default limits. A wrong split is a security hole (risk model §7): the cases below are the
 * ones a review asks for.
 */
import { describe, expect, it } from 'vitest';

import { ROOT_UNKNOWN } from '@vaubaan/plugin-sdk';
import {
  assertFieldsDescribeResources,
  assertDeclinesNameNothing,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
} from '@vaubaan/plugin-sdk/testing';

import flyDemo from '../../src/demo.ts';
import flyPlugin, { ACTION, partsOfFly, TOOL } from '../../src/index.ts';

const resources = demoResources(flyPlugin, flyDemo);
const parts = (tool: string, args: Record<string, unknown>) => partsOfFly(tool, args, resources);
const onApp = (action: string) => ({ type: 'app', resource: 'nw-gateway', action });
const IMAGE = `ghcr.io/vaubaan/gateway:2.0.0@sha256:${'b'.repeat(64)}`;
const config = { image: IMAGE, guest: { cpu_kind: 'shared', cpus: 1, memory_mb: 512 }, mounts: [] };

describe('fly in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() => assertPortingTable(new URL('../../', import.meta.url), flyPlugin)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(flyPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(flyPlugin)).not.toThrow();
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(flyPlugin, flyDemo);
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(flyPlugin, flyDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times its row's headroom, rounded up (defaultLimitFrom).
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('splits a new machine into the machine, its configuration and its image, on the app', () => {
    expect(parts(TOOL.createMachine, { app: 'nw-gateway', config, region: 'ams' })).toEqual({
      parts: [onApp(ACTION.machineCreate), onApp(ACTION.machineConfigWrite), onApp(ACTION.deploy)],
    });
  });

  it('adds a restore and the snapshot settings to a volume creation only when asked', () => {
    const base = { app: 'nw-gateway', name: 'data', region: 'cdg', size_gb: 1 };
    expect(parts(TOOL.createVolume, base)).toEqual({ parts: [onApp(ACTION.volumeCreate)] });
    expect(
      parts(TOOL.createVolume, { ...base, snapshot_id: 'vs_1', snapshot_retention: 7 }),
    ).toEqual({
      parts: [
        onApp(ACTION.volumeCreate),
        onApp(ACTION.volumeRestore),
        onApp(ACTION.volumeBackupSettings),
      ],
    });
  });

  it('puts the organization tools on the root, a new app naming itself, and declines without it', () => {
    expect(parts(TOOL.createApp, { name: 'nw-preview', network: 'nw-preview-net' })).toEqual({
      parts: [{ type: 'organization', resource: 'organization', action: ACTION.appCreate }],
      creates: { type: 'app', parent: 'organization', name: 'nw-preview' },
    });
    const withoutRoot = resources.filter((r) => r.type !== 'organization');
    expect(partsOfFly(TOOL.listApps, {}, withoutRoot)).toEqual({ declined: ROOT_UNKNOWN });
  });

  it('never takes the organization for an app', () => {
    const out = parts(TOOL.getApp, { app: 'organization' });
    expect('declined' in out).toBe(true);
  });

  it('declines an image outside the allowed prefixes, as the reader does', () => {
    const out = parts(TOOL.deployImage, {
      app: 'nw-gateway',
      machine_id: 'm1',
      image: `docker.io/library/nginx@sha256:${'c'.repeat(64)}`,
    });
    expect('declined' in out).toBe(true);
  });
});
