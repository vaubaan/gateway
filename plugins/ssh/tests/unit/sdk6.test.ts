/**
 * The `ssh` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts):
 * a login with its host under it, every part on the host, the use cases replayed on the
 * demo data.
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesNameNothing,
  assertPartsCoverage,
  assertPortingTable,
  assertFieldsDescribeResources,
  assertUseCases,
} from '@vaubaan/plugin-sdk/testing';

import sshDemo from '../../src/demo.ts';
import sshPlugin, {
  ACTION,
  EXAMPLE_HOST,
  EXAMPLE_STAGING_HOST,
  partsOfSsh,
} from '../../src/index.ts';

const host = EXAMPLE_STAGING_HOST.ref;

describe('ssh in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() => assertPortingTable(new URL('../../', import.meta.url), sshPlugin)).not.toThrow();
  });

  it('covers its tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(sshPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(sshPlugin)).not.toThrow();
  });

  it('gives each resource one value of each of its fields: no field should be a type', () => {
    assertFieldsDescribeResources(sshPlugin, sshDemo);
  });

  it('replays its use cases on its demo data, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(sshPlugin as Parameters<typeof assertUseCases>[0], sshDemo);
    // Risk model §4.6: a busy day of the use cases, ×2 to ×1 by row, rounded up (defaultLimitFrom).
    for (const volume of volumes.filter((v) => v.suggestedLimit !== undefined)) {
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('gives one part per class the line shows, and every class but the read when it cannot see', () => {
    expect(
      partsOfSsh('ssh__exec', { host: EXAMPLE_HOST, cmd: 'rm -rf /tmp/x' }, [EXAMPLE_STAGING_HOST]),
    ).toEqual({
      parts: [
        { type: 'host', resource: host, action: ACTION.write },
        { type: 'host', resource: host, action: ACTION.destructive },
      ],
    });
    const blind = partsOfSsh('ssh__exec', { host: EXAMPLE_HOST, cmd: 'echo $(cat x)' }, [
      EXAMPLE_STAGING_HOST,
    ]);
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
      declined:
        "host: '10.0.0.7' is not a known SSH host; name one with host, its hostname or IP as the accounts of your mission list it.",
    });
  });
});
