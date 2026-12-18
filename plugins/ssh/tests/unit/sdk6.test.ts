/**
 * The `ssh` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * a login with its host under it, every part on the host, the use cases replayed on the
 * demo data.
 */
import { describe, expect, it } from 'vitest';

import {
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
} from '@vaubaan/plugin-sdk/testing';

import sshDemo from '../../src/demo.ts';
import sshPlugin, { ACTION, EXAMPLE_STAGING_HOST, partsOfSsh } from '../../src/index.ts';

const host = EXAMPLE_STAGING_HOST.ref;

describe('ssh in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() => assertPortingTable(new URL('../../', import.meta.url), sshPlugin)).not.toThrow();
  });

  it('covers its tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(sshPlugin)).not.toThrow();
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(sshPlugin as Parameters<typeof assertUseCases>[0], sshDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      expect(volume.busyDay, volume.action).toBeLessThanOrEqual(volume.defaultLimit);
    }
  });

  it('gives one part per class the line shows, and every class but the read when it cannot see', () => {
    expect(partsOfSsh('ssh__exec', { cmd: 'rm -rf /tmp/x' }, [EXAMPLE_STAGING_HOST])).toEqual({
      parts: [
        { type: 'host', resource: host, action: ACTION.write },
        { type: 'host', resource: host, action: ACTION.destructive },
      ],
    });
    const blind = partsOfSsh('ssh__exec', { cmd: 'echo $(cat x)' }, [EXAMPLE_STAGING_HOST]);
    expect('parts' in blind && blind.parts.map((p) => p.action)).toEqual([
      ACTION.secretFile,
      ACTION.write,
      ACTION.destructive,
      ACTION.packageInstall,
      ACTION.serviceControl,
      ACTION.privilege,
    ]);
    expect(
      partsOfSsh('ssh__exec', { host: '10.0.0.7', cmd: 'ls' }, [EXAMPLE_STAGING_HOST]),
    ).toEqual({
      declined: "host '10.0.0.7' is not a host of this mission",
    });
  });
});
