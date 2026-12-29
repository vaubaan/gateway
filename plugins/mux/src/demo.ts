/**
 * The demo data and use cases of the `mux` plugin (SDK 6, `definePluginDemo`; risk model
 * §4.6). The test kit replays each use case on the demo data and counts the calls of a busy
 * day per action; the default limits of `actions.yaml` are sized from them
 * (docs/handbook/services/mux.md, "Use cases and default limits"). Every name is invented.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { ENVIRONMENT_TYPE } from './parts.ts';

const ENV = 'env-lumen-prod';
const LAUNCH = 'aLaunch01Video';
const TEASER = 'aTeaser02Clip';
const OLD = 'aOld03Webinar';
const STREAM = 'lsTownHall04';

export const muxDemo = definePluginDemo({
  resources: [{ type: ENVIRONMENT_TYPE, ref: ENV, name: 'Production' }],
  useCases: [
    {
      id: 'publish-a-product-video',
      title: 'Import a product video from the CDN and give it a signed playback id',
      runsPerBusyDay: 10,
      calls: [
        {
          tool: TOOL.createAsset,
          args: { url: 'https://cdn.lumen.example/raw/launch.mp4', title: 'Launch' },
        },
        { tool: TOOL.getAsset, args: { asset_id: LAUNCH } },
        { tool: TOOL.getAsset, args: { asset_id: LAUNCH } },
        { tool: TOOL.createPlaybackId, args: { asset_id: LAUNCH, policy: 'signed' } },
      ],
    },
    {
      id: 'import-from-a-bucket',
      title:
        "Import the editor's file from a bucket's public link, wait for it, then title the video",
      runsPerBusyDay: 6,
      calls: [
        {
          tool: TOOL.createAsset,
          args: { url: 'https://lumen-uploads.s3.eu-west-3.amazonaws.com/editor/teaser.mp4' },
        },
        { tool: TOOL.getAsset, args: { asset_id: TEASER } },
        { tool: TOOL.getAsset, args: { asset_id: TEASER } },
        { tool: TOOL.updateAsset, args: { asset_id: TEASER, title: 'Spring teaser' } },
      ],
    },
    {
      id: 'publish-a-teaser-publicly',
      title: 'Make a teaser watchable by anyone with the link',
      runsPerBusyDay: 3,
      calls: [
        { tool: TOOL.getAsset, args: { asset_id: TEASER } },
        { tool: TOOL.createPlaybackId, args: { asset_id: TEASER, policy: 'public' } },
      ],
    },
    {
      id: 'check-playback-health',
      title: 'Read startup time, rebuffering and views for the week',
      runsPerBusyDay: 8,
      calls: [
        { tool: TOOL.getMetric, args: { metric: 'video_startup_time', timeframe: '7:days' } },
        { tool: TOOL.getMetric, args: { metric: 'rebuffer_percentage', timeframe: '7:days' } },
        { tool: TOOL.getMetric, args: { metric: 'views', timeframe: '7:days' } },
        { tool: TOOL.listAssets, args: { limit: 25 } },
        { tool: TOOL.getAsset, args: { asset_id: LAUNCH } },
      ],
    },
    {
      id: 'run-a-live-event',
      title: 'Prepare the town hall stream, switch it on, then off after the event',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.createLiveStream, args: { playback_policy: 'signed' } },
        { tool: TOOL.getLiveStream, args: { live_stream_id: STREAM } },
        { tool: TOOL.enableLiveStream, args: { live_stream_id: STREAM } },
        { tool: TOOL.listLiveStreams, args: { status: 'active' } },
        { tool: TOOL.disableLiveStream, args: { live_stream_id: STREAM } },
      ],
    },
    {
      id: 'rotate-a-leaked-stream-key',
      title: 'Reset the key of a stream whose key leaked',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getLiveStream, args: { live_stream_id: STREAM } },
        { tool: TOOL.resetStreamKey, args: { live_stream_id: STREAM } },
      ],
    },
    {
      id: 'remove-an-old-video',
      title: 'Find a retired webinar recording and delete it',
      runsPerBusyDay: 4,
      calls: [
        { tool: TOOL.listAssets, args: { limit: 25, page: 3 } },
        { tool: TOOL.getAsset, args: { asset_id: OLD } },
        { tool: TOOL.deleteAsset, args: { asset_id: OLD } },
      ],
    },
    {
      id: 'retire-a-live-stream',
      title: 'Delete a live stream nobody broadcasts on any more',
      runsPerBusyDay: 1,
      calls: [
        { tool: TOOL.getLiveStream, args: { live_stream_id: 'lsOld06' } },
        { tool: TOOL.deleteLiveStream, args: { live_stream_id: 'lsOld06' } },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default muxDemo;
