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
  assertDeclinesTellNothing,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  mockFetch,
  refusalText,
} from '@vaubaan/plugin-sdk/testing';

import flyDemo from '../../src/demo.ts';
import flyPlugin, { ACTION, partsOfFly, TOOL } from '../../src/index.ts';
import { context } from './fixtures.ts';

const resources = demoResources(flyPlugin, flyDemo);
const parts = (tool: string, args: Record<string, unknown>) => partsOfFly(tool, args, resources);
const onApp = (action: string) => ({ type: 'app', resource: 'nw-gateway', action });
const IMAGE = `ghcr.io/vaubaan/gateway:2.0.0@sha256:${'b'.repeat(64)}`;
const config = { image: IMAGE, guest: { cpu_kind: 'shared', cpus: 1, memory_mb: 512 }, mounts: [] };

describe('fly in SDK 6', () => {
  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(flyPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(flyPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(flyPlugin)).not.toThrow();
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

describe('fly in SDK 6: what the shared reader refuses, in parts and in execute', () => {
  const M = { app: 'nw-gateway', machine_id: 'm1' };
  /** parts declines the call; execute refuses it with the same reason, before any request. */
  const reason = async (tool: string, args: Record<string, unknown>) => {
    const outcome = parts(tool, args);
    if (!('declined' in outcome)) throw new Error(`${tool}: expected a decline`);
    const fetch = mockFetch([]);
    const text = await refusalText(flyPlugin.execute(context(fetch, resources), tool, args));
    expect(text, tool).toBe(outcome.declined);
    expect(fetch.calls, tool).toHaveLength(0);
    return outcome.declined;
  };

  it('creates an app only on a network of its own, under a name Fly takes', async () => {
    for (const network of [undefined, '', 'Bad Net']) {
      expect(
        await reason(TOOL.createApp, { name: 'nw-preview', network }),
        String(network),
      ).toMatch(/^network: required/);
    }
    for (const name of ['NW_Preview', '', '-nw', undefined]) {
      expect(
        await reason(TOOL.createApp, { name, network: 'nw-preview-net' }),
        String(name),
      ).toMatch(/^name: missing or not a Fly app name/);
    }
  });

  it('never scales a machine onto a GPU, nor past the declared sizes', async () => {
    expect(
      parts(TOOL.scaleMachine, { ...M, cpu_kind: 'performance', cpus: 16, memory_mb: 131072 }),
    ).toEqual({ parts: [onApp(ACTION.scale)] });
    for (const scale of [
      { cpu_kind: 'gpu', cpus: 2, memory_mb: 4096 },
      { cpu_kind: 'a100-40gb', cpus: 2, memory_mb: 4096 },
      { cpu_kind: 'shared', cpus: 17, memory_mb: 4096 },
      { cpu_kind: 'shared', cpus: 1, memory_mb: 131073 },
    ]) {
      expect(await reason(TOOL.scaleMachine, { ...M, ...scale }), JSON.stringify(scale)).toMatch(
        /^cpu_kind \(shared \| performance\), cpus \(1–16\) and memory_mb/,
      );
    }
  });

  it('runs a command only as 1 to 64 non-empty strings, with a timeout of 1 to 60 seconds', async () => {
    expect(parts(TOOL.execMachine, { ...M, command: ['ls'], timeout: 60 })).toEqual({
      parts: [onApp(ACTION.machineExec)],
    });
    for (const command of [
      'env',
      [],
      ['ls', 3],
      ['ls', ''],
      Array.from({ length: 65 }, () => 'x'),
      ['x'.repeat(4097)],
    ]) {
      expect(await reason(TOOL.execMachine, { ...M, command }), JSON.stringify(command)).toMatch(
        /^command: a list of 1 to 64 non-empty strings/,
      );
    }
    for (const timeout of [0, 61, 1.5, '30']) {
      expect(
        await reason(TOOL.execMachine, { ...M, command: ['ls'], timeout }),
        String(timeout),
      ).toBe('timeout: 1 to 60 seconds');
    }
  });

  it('deploys an image only when it is pinned by a full sha256 digest', async () => {
    const repository = 'ghcr.io/vaubaan/gateway';
    expect(parts(TOOL.deployImage, { ...M, image: IMAGE })).toEqual({
      parts: [onApp(ACTION.deploy)],
    });
    for (const image of [
      `${repository}:2.0.0`,
      `${repository}:latest`,
      `${repository}@sha256:${'b'.repeat(63)}`,
      `${repository}@sha256:${'B'.repeat(64)}`,
      `${repository}@sha512:${'b'.repeat(64)}`,
      `${repository}@sha256:${'b'.repeat(64)}x`,
    ]) {
      expect(await reason(TOOL.deployImage, { ...M, image }), image).toMatch(
        /^image: not pinned by digest/,
      );
    }
  });

  it('checks every image a machine config names: its containers and its image-config files', async () => {
    const create = (cfg: Record<string, unknown>) =>
      reason(TOOL.createMachine, { app: 'nw-gateway', config: cfg, region: 'ams' });
    expect(
      parts(TOOL.createMachine, {
        app: 'nw-gateway',
        config: { ...config, containers: [{ image: IMAGE }], files: [{ image_config: IMAGE }] },
        region: 'ams',
      }),
    ).toHaveProperty('parts');
    expect(
      await create({ ...config, containers: [{ image: IMAGE }, { image: 'busybox' }] }),
    ).toMatch(/^image: not pinned by digest/);
    expect(
      await create({ ...config, files: [{ image_config: 'busybox', guest_path: '/x' }] }),
    ).toMatch(/^image: not pinned by digest/);
    expect(
      await create({
        ...config,
        containers: [{ image: `docker.io/library/nginx@sha256:${'c'.repeat(64)}` }],
      }),
    ).toMatch(/is not an image this account may run/);
    expect(await create({ ...config, containers: 'x' })).toMatch(/^config:/);
    expect(
      await reason(TOOL.updateMachine, { ...M, config: { ...config, image: 'nginx' } }),
    ).toMatch(/^image: not pinned by digest/);
  });
});
