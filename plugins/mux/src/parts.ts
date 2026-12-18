/**
 * How the `mux` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/mux.md §6 ; docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/mux.md.
 *
 * Pure. The call is read once, by `readCall` (`call.ts`), the reader `execute` sends from;
 * each part is on the environment the call runs in, its action named by what the call does:
 *
 *   reads                         mux.read-video
 *   import, upload, rename        mux.asset-write
 *   delete a video                mux.asset-write + mux.asset-delete
 *   add or remove a playback id   mux.playback-write (+ mux.playback-public for a public one)
 *   live streams                  mux.live-write (+ mux.live-delete for a deletion)
 *
 * A delete or a public playback id carries the write it extends too, as the 5.x slices did:
 * a label allowing only the harder act gains nothing it could not do before the port.
 */

import type { Part, PartsOutcome, Resource, Slice } from '@vaubaan/plugin-sdk';

import { readCall } from './call.ts';
import { SERVICE_ID, TOOL } from './identity.ts';

/** The root and only type: the environment the access token works in. */
export const ENVIRONMENT_TYPE = 'environment';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  read: a('read-video'),
  assetWrite: a('asset-write'),
  assetDelete: a('asset-delete'),
  playbackWrite: a('playback-write'),
  playbackPublic: a('playback-public'),
  liveWrite: a('live-write'),
  liveDelete: a('live-delete'),
} as const;

/** The actions of one 5.x slice of the reader: its entity, its verb leaf, R or W. */
function actionsOfSlice(slice: Slice): string[] {
  if (slice.action === 'R') return [ACTION.read];
  const names = slice.path.filter((s) => s.kind === 'name').map((s) => s.value);
  const entity = names[1];
  const leaf = names[2];
  switch (entity) {
    case 'asset':
      return leaf === 'delete' ? [ACTION.assetWrite, ACTION.assetDelete] : [ACTION.assetWrite];
    case 'upload':
      return [ACTION.assetWrite];
    case 'playback':
      return leaf === 'public'
        ? [ACTION.playbackWrite, ACTION.playbackPublic]
        : [ACTION.playbackWrite];
    case 'live-stream':
      return leaf === 'delete' ? [ACTION.liveWrite, ACTION.liveDelete] : [ACTION.liveWrite];
    default:
      return [];
  }
}

export function partsOfMux(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const call = readCall(tool, args, resources);
  if ('denied' in call) return { declined: call.denied };
  const actions = new Set(call.slices.flatMap(actionsOfSlice));
  if (actions.size === 0) return { declined: `${tool}: no action of the plugin names this call` };
  const parts: Part[] = [...actions].map((action) => ({
    type: ENVIRONMENT_TYPE,
    resource: call.environment,
    action,
  }));
  return { parts };
}

const READS = [
  TOOL.listAssets,
  TOOL.getAsset,
  TOOL.getDirectUpload,
  TOOL.listLiveStreams,
  TOOL.getLiveStream,
  TOOL.getMetric,
];

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const muxToolActions: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(READS.map((tool) => [tool, [ACTION.read]])),
  [TOOL.createAsset]: [ACTION.assetWrite],
  [TOOL.updateAsset]: [ACTION.assetWrite],
  [TOOL.createDirectUpload]: [ACTION.assetWrite],
  [TOOL.deleteAsset]: [ACTION.assetWrite, ACTION.assetDelete],
  [TOOL.createPlaybackId]: [ACTION.playbackWrite, ACTION.playbackPublic],
  [TOOL.deletePlaybackId]: [ACTION.playbackWrite],
  [TOOL.createLiveStream]: [ACTION.liveWrite, ACTION.playbackWrite, ACTION.playbackPublic],
  [TOOL.enableLiveStream]: [ACTION.liveWrite],
  [TOOL.disableLiveStream]: [ACTION.liveWrite],
  [TOOL.resetStreamKey]: [ACTION.liveWrite],
  [TOOL.deleteLiveStream]: [ACTION.liveWrite, ACTION.liveDelete],
};
