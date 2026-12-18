/**
 * The `mux` plugin in SDK 6 (ADR plugin-sdk-6-declares-resource-types-actions-and-parts): the
 * environment as the root and only type, the use cases replayed on the demo data under the
 * default limits, the porting table, and the splits a review asks for (risk model §7).
 */
import { describe, expect, it } from 'vitest';

import {
  assertDeclinesNameNothing,
  assertFieldsDescribeResources,
  assertPartsCoverage,
  assertPortingTable,
  assertUseCases,
  demoResources,
  risksTouchedByAll,
} from '@vaubaan/plugin-sdk/testing';

import muxDemo from '../../src/demo.ts';
import muxPlugin, {
  classifyMux,
  muxCatalog,
  muxExamples,
  ACTION,
  partsOfMux,
  TOOL,
} from '../../src/index.ts';

const resources = demoResources(muxPlugin, muxDemo);
const env = 'env-lumen-prod';
const actionsOf = (tool: string, args: Record<string, unknown>) => {
  const outcome = partsOfMux(tool, args, resources);
  if ('declined' in outcome) throw new Error(outcome.declined);
  for (const part of outcome.parts) expect(part.resource).toBe(env);
  return outcome.parts.map((part) => part.action);
};

describe('mux in SDK 6', () => {
  it('keeps its porting table: each old id it no longer has, with its successor or tombe', () => {
    expect(() => assertPortingTable(new URL('../../', import.meta.url), muxPlugin)).not.toThrow();
  });

  it('gives every resource one value of each rule field: no field names a child', () => {
    expect(() => assertFieldsDescribeResources(muxPlugin, muxDemo)).not.toThrow();
  });

  it('covers every tool and every action with its samples', () => {
    expect(() => assertPartsCoverage(muxPlugin)).not.toThrow();
    expect(() => assertDeclinesNameNothing(muxPlugin)).not.toThrow();
  });

  it('gives, for every sample, the actions the 5.x classifier gave as risks', () => {
    for (const [tool, samples] of Object.entries(muxExamples)) {
      for (const sample of samples) {
        if (sample.expectDenied) continue;
        const old = classifyMux(tool, sample.args, sample.resources ?? []);
        if ('denied' in old) throw new Error(`${tool}: ${old.denied}`);
        const risks = risksTouchedByAll(old.slices, muxCatalog.indexed).filter(
          (id) => id !== 'mux.uncategorized-write',
        );
        const outcome = partsOfMux(tool, sample.args, sample.resources ?? []);
        if ('declined' in outcome) throw new Error(`${tool}: ${outcome.declined}`);
        expect(new Set(outcome.parts.map((p) => p.action)), tool).toEqual(new Set(risks));
      }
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
      declined:
        "environment: 'env-other' is not the environment of this account; leave environment out, the call runs on the account's own",
    });
    expect(
      'declined' in partsOfMux(TOOL.createAsset, { url: 'http://x.example/a.mp4' }, resources),
    ).toBe(true);
  });
});
