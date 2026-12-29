/**
 * The `s3` plugin in SDK 6: the split covered by the samples, the declines naming nothing, and
 * the use cases replayed on the demo data under the default limits (risk model §4.6).
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
} from '@vaubaan/plugin-sdk/testing';

import s3Demo from '../../src/demo.ts';
import s3Plugin from '../../src/index.ts';

describe('the s3 plugin in SDK 6', () => {
  it('covers every tool and every action with its samples, and its declines name nothing', () => {
    expect(() => assertPartsCoverage(s3Plugin)).not.toThrow();
    expect(() =>
      assertDeclinesTellNothing(s3Plugin, {
        noFacts:
          'a bucket carries no rule field: discovery gives its name only, so a refusal has no fact to tell',
      }),
    ).not.toThrow();
    expect(() => assertNamesStayInMission(s3Plugin)).not.toThrow();
  });

  it('gives each resource one value of each of its fields', () => {
    assertFieldsDescribeResources(s3Plugin, s3Demo);
  });

  it('replays its use cases on its demo data, each default limit the busy day with its row headroom', () => {
    const volumes = assertUseCases(s3Plugin, s3Demo);
    for (const volume of volumes.filter((v) => v.suggestedLimit !== undefined)) {
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });
});
