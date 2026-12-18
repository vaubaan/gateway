/**
 * MCP tools of the `mux` service : Mux Video and Mux Data over Mux's REST API.
 *
 * Handbook : docs/handbook/services/mux.md.
 *
 * Every tool runs on the account's environment, the one its token works in ;
 * `environment`, optional, must be that one when given. The schemas declare only
 * what `call.ts` reads : an argument not declared here is refused.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';

const environment = {
  environment: {
    type: 'string',
    description:
      "Optional: the id of this account's Mux environment, the one its token works in. Leave it out: the call runs on it.",
  },
};

const page = {
  limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Page size (1 to 100).' },
  page: { type: 'integer', minimum: 1, description: 'Page number, from 1.' },
};

const assetId = { asset_id: { type: 'string', description: 'Id of the asset.' } };
const liveStreamId = { live_stream_id: { type: 'string', description: 'Id of the live stream.' } };
const title = { title: { type: 'string', description: 'Title of the video, shown in Mux.' } };
const passthrough = {
  passthrough: {
    type: 'string',
    description: 'Your own reference (up to 255 characters), returned with the asset.',
  },
};

function tool(
  name: string,
  description: string,
  properties: Readonly<Record<string, unknown>>,
  required: readonly string[] = [],
): McpToolDeclaration {
  return {
    name,
    description,
    inputSchema: {
      type: 'object',
      properties: { ...environment, ...properties },
      ...(required.length > 0 ? { required: [...required] } : {}),
    },
  };
}

export const muxTools: readonly McpToolDeclaration[] = [
  tool(TOOL.listAssets, 'List the video assets of the environment.', page),
  tool(TOOL.getAsset, 'Read one asset: its status, duration, tracks and playback ids.', assetId, [
    'asset_id',
  ]),
  tool(
    TOOL.createAsset,
    'Import a video from an https URL Mux downloads. The asset has no playback id: nobody can play it until one is added.',
    {
      url: { type: 'string', description: 'https URL of the video file.' },
      ...title,
      ...passthrough,
      video_quality: {
        type: 'string',
        enum: ['basic', 'plus', 'premium'],
        description: 'Encoding tier, which sets the price.',
      },
    },
    ['url'],
  ),
  tool(
    TOOL.updateAsset,
    "Change an asset's title or passthrough.",
    { ...assetId, ...title, ...passthrough },
    ['asset_id'],
  ),
  tool(TOOL.deleteAsset, 'Delete an asset and its video. Cannot be undone.', assetId, ['asset_id']),
  tool(
    TOOL.createPlaybackId,
    'Add a playback id to an asset. A public one lets anyone with the URL watch it; a signed one needs a token signed by your product.',
    { ...assetId, policy: { type: 'string', enum: ['public', 'signed'] } },
    ['asset_id', 'policy'],
  ),
  tool(
    TOOL.deletePlaybackId,
    'Remove a playback id from an asset. Every player using it stops working.',
    { ...assetId, playback_id: { type: 'string', description: 'The playback id to remove.' } },
    ['asset_id', 'playback_id'],
  ),
  tool(
    TOOL.createDirectUpload,
    'Open a one-time upload URL; the file sent to it becomes an asset with no playback id.',
    {
      cors_origin: {
        type: 'string',
        description: 'Origin of the page that will upload, when a browser uploads (default *).',
      },
      ...title,
    },
  ),
  tool(
    TOOL.getDirectUpload,
    'Read a direct upload: its status and the asset it created.',
    {
      upload_id: { type: 'string', description: 'Id of the upload.' },
    },
    ['upload_id'],
  ),
  tool(
    TOOL.listLiveStreams,
    'List the live streams of the environment. Stream keys are withheld.',
    {
      ...page,
      status: { type: 'string', enum: ['active', 'idle', 'disabled'] },
    },
  ),
  tool(
    TOOL.getLiveStream,
    'Read one live stream: its status, playback ids and recordings. The stream key is withheld.',
    liveStreamId,
    ['live_stream_id'],
  ),
  tool(
    TOOL.createLiveStream,
    'Create a live stream. Its stream key is withheld: read it in the Mux dashboard.',
    {
      playback_policy: {
        type: 'string',
        enum: ['public', 'signed'],
        description: 'Give the stream a playback id of this policy; none when omitted.',
      },
      latency_mode: { type: 'string', enum: ['low', 'reduced', 'standard'] },
      ...passthrough,
    },
  ),
  tool(TOOL.enableLiveStream, 'Let a disabled live stream accept an encoder again.', liveStreamId, [
    'live_stream_id',
  ]),
  tool(
    TOOL.disableLiveStream,
    'Stop a live stream from accepting an encoder; a broadcast in progress ends.',
    liveStreamId,
    ['live_stream_id'],
  ),
  tool(
    TOOL.resetStreamKey,
    'Replace the stream key of a live stream; an encoder using the old one is cut off. The new key is withheld.',
    liveStreamId,
    ['live_stream_id'],
  ),
  tool(
    TOOL.deleteLiveStream,
    'Delete a live stream. Its recordings stay as assets.',
    liveStreamId,
    ['live_stream_id'],
  ),
  tool(
    TOOL.getMetric,
    "Read one playback metric of Mux Data over the environment's views (for example views, video_startup_time, rebuffer_percentage).",
    {
      metric: { type: 'string', description: 'The metric id, as Mux Data names it.' },
      timeframe: { type: 'string', description: 'A duration such as 24:hours or 7:days.' },
      measurement: { type: 'string', enum: ['95th', 'median', 'avg', 'count', 'sum'] },
    },
    ['metric'],
  ),
];

/** What each tool does, in a few words a person reads at a glance. Never part of `tools/list`. */
export const muxToolTitles: Readonly<Record<string, string>> = {
  [TOOL.listAssets]: 'List videos',
  [TOOL.getAsset]: 'Read a video',
  [TOOL.createAsset]: 'Import a video from a URL',
  [TOOL.updateAsset]: 'Rename a video',
  [TOOL.deleteAsset]: 'Delete a video',
  [TOOL.createPlaybackId]: 'Publish a video',
  [TOOL.deletePlaybackId]: 'Withdraw a playback id',
  [TOOL.createDirectUpload]: 'Open an upload',
  [TOOL.getDirectUpload]: 'Read an upload',
  [TOOL.listLiveStreams]: 'List live streams',
  [TOOL.getLiveStream]: 'Read a live stream',
  [TOOL.createLiveStream]: 'Create a live stream',
  [TOOL.enableLiveStream]: 'Enable a live stream',
  [TOOL.disableLiveStream]: 'Disable a live stream',
  [TOOL.resetStreamKey]: 'Reset a stream key',
  [TOOL.deleteLiveStream]: 'Delete a live stream',
  [TOOL.getMetric]: 'Read a playback metric',
};
