/**
 * The `mux` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts): the
 * environment as the root and only type, the use cases replayed on the demo data under the
 * default limits, the porting table, and the splits a review asks for (risk model §7).
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesTellNothing,
  assertFieldsDescribeResources,
  assertNamesStayInMission,
  assertPartsCoverage,
  assertUseCases,
  demoResources,
  executeContextOf,
  mockFetch,
} from '@vaubaan/plugin-sdk/testing';

import { TOKEN_ID_FIELD, TOKEN_SECRET_FIELD } from '../../src/identity.ts';

import muxDemo from '../../src/demo.ts';
import muxPlugin, { muxExamples, ACTION, partsOfMux, TOOL } from '../../src/index.ts';
import { PINNED_PARTS } from './pinned-parts.ts';

const resources = demoResources(muxPlugin, muxDemo);
const env = 'env-lumen-prod';
const actionsOf = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfMux(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  for (const part of outcome.parts) expect(part.resource).toBe(env);
  return outcome.parts.map((part) => part.action);
};

/** What execute answers to a call, with a fetch that fails the test on any request. */
const executeRefusal = async (tool: string, args: Record<string, unknown>) => {
  const fetch = mockFetch([]);
  const ctx = executeContextOf(muxPlugin, {
    credential: {
      kind: 'api-key',
      fields: { [TOKEN_ID_FIELD]: 'tok-id-123', [TOKEN_SECRET_FIELD]: 'tok-secret-xyz' },
      metadata: {},
    },
    fetch,
    resources,
  });
  const result = await muxPlugin.execute(ctx, tool, args);
  expect(fetch.calls).toHaveLength(0);
  expect(result.isError).toBe(true);
  return (result.content[0] as { text: string }).text;
};

/** The reason parts declines a call with; fails the test when parts splits it. */
const declineOf = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfMux(tool, args, resources);
  if (!('declined' in outcome)) throw new Error(`${tool}: split, expected a decline`);
  return outcome.declined;
};

describe('mux in SDK 6', () => {
  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(muxPlugin, muxDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(muxPlugin)).not.toThrow();
    expect(() => assertDeclinesTellNothing(muxPlugin)).not.toThrow();
    expect(() => assertNamesStayInMission(muxPlugin)).not.toThrow();
  });

  // Option A (lot 7, step 17b): each sample's exact parts, pinned once from the 5.x
  // classifier and read against actions.yaml; the regression test of parts() without it.
  it('gives every sample exactly its pinned parts, and declines those it declines', () => {
    expect(Object.keys(PINNED_PARTS).sort()).toEqual(Object.keys(muxExamples).sort());
    for (const [tool, samples] of Object.entries(muxExamples)) {
      const pinned = PINNED_PARTS[tool] ?? [];
      expect(samples.length, tool).toBe(pinned.length);
      samples.forEach((sample, i) => {
        const outcome = partsOfMux(tool, sample.args, sample.resources ?? []);
        const expected = pinned[i];
        if (sample.expectDenied || expected === null) {
          expect(sample.expectDenied === true && expected === null, `${tool}[${i}]`).toBe(true);
          expect(outcome, `${tool}[${i}]`).toHaveProperty('declined');
          return;
        }
        if ('declined' in outcome) throw new Error(`${tool}[${i}]: ${outcome.declined}`);
        expect(
          outcome.parts.map((part) => [part.type, part.resource, part.action]),
          `${tool}[${i}]`,
        ).toEqual(expected);
      });
    }
  });

  it('replays its use cases on its demo data, under its default limits', () => {
    const volumes = assertUseCases(muxPlugin, muxDemo);
    for (const volume of volumes) {
      expect(volume.busyDay, volume.action).toBeGreaterThan(0);
      // Risk model §4.6: the busy day times the row's headroom, rounded up.
      expect(volume.defaultLimit, volume.action).toBe(volume.suggestedLimit);
    }
  });

  it('keeps a delete with the write it ends, and a public playback id with the playback write', () => {
    expect(actionsOf(TOOL.deleteAsset, { asset_id: 'a1' })).toEqual([
      ACTION.assetWrite,
      ACTION.assetDelete,
    ]);
    expect(actionsOf(TOOL.createPlaybackId, { asset_id: 'a1', policy: 'public' })).toEqual([
      ACTION.playbackWrite,
      ACTION.playbackPublic,
    ]);
    expect(actionsOf(TOOL.createPlaybackId, { asset_id: 'a1', policy: 'signed' })).toEqual([
      ACTION.playbackWrite,
    ]);
    expect(actionsOf(TOOL.deleteLiveStream, { live_stream_id: 'ls1' })).toEqual([
      ACTION.liveWrite,
      ACTION.liveDelete,
    ]);
  });

  it('opens a public live stream as a live write and a public playback id', () => {
    expect(actionsOf(TOOL.createLiveStream, { playback_policy: 'public' })).toEqual([
      ACTION.liveWrite,
      ACTION.playbackWrite,
      ACTION.playbackPublic,
    ]);
  });

  it('declines an environment the account does not have, and a URL that is not https', () => {
    expect(
      partsOfMux(TOOL.getAsset, { environment: 'env-other', asset_id: 'a1' }, resources),
    ).toEqual({
      declined: "'env-other' is not a known environment",
      unknown: { type: 'environment', ref: 'env-other' },
    });
    expect(
      'declined' in partsOfMux(TOOL.createAsset, { url: 'http://x.example/a.mp4' }, resources),
    ).toBe(true);
  });

  it('declines an undeclared tool, an undeclared playback_policies and a rename with nothing to change, and execute sends none', async () => {
    const asset = 'Xw3BnVq01oa4cE00x8c1';
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ['mux__create_signing_key', {}, /^unknown tool 'mux__create_signing_key'$/],
      [
        TOOL.createAsset,
        { url: 'https://media.example.com/a.mp4', playback_policies: ['public'] },
        /playback_policies/,
      ],
      [TOOL.updateAsset, { asset_id: asset }, /^title or passthrough: nothing to change$/],
    ];
    for (const [tool, args, reason] of cases) {
      const declined = declineOf(tool, args);
      expect(declined, tool).toMatch(reason);
      expect(await executeRefusal(tool, args), tool).toBe(declined);
    }
  });
});
