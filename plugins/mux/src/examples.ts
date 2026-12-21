/**
 * Representative calls of every tool (`ServicePlugin.examples`) : what the
 * plugin's tests run through the kit and the site classifies to show worked
 * calls. At least one per tool, none landing on the fallback.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { ENVIRONMENT_TYPE, SERVICE_ID, TOOL } from './identity.ts';

export const EXAMPLE_PRODUCTION: Resource = {
  service: SERVICE_ID,
  ref: 'env-prod-1',
  type: ENVIRONMENT_TYPE,
  env: 'prod',
  displayName: 'Production',
  // What discovery writes: a refusal must tell none of it.
  metadata: { environmentType: 'production' },
};
export const EXAMPLE_DEVELOPMENT: Resource = {
  service: SERVICE_ID,
  ref: 'env-dev-1',
  type: ENVIRONMENT_TYPE,
  env: 'dev',
  displayName: 'Development',
  // What discovery writes: a refusal must tell none of it.
  metadata: { environmentType: 'development' },
};

const ASSET = 'Xw3BnVq01oa4cE00x8c1';
const STREAM = 'Ls02aB9cD8eF7gH6';

export const muxExamples: ToolSamples = samplesOn([EXAMPLE_PRODUCTION], {
  [TOOL.listAssets]: [{ args: {} }, { args: { limit: 10, page: 2 } }],
  [TOOL.getAsset]: [
    { args: { asset_id: ASSET } },
    // An environment the mission does not hold is refused.
    { args: { environment: 'env-dev-1', asset_id: ASSET }, expectDenied: true },
  ],
  [TOOL.createAsset]: [
    { args: { url: 'https://cdn.example.org/launch.mp4', title: 'Launch' } },
    { args: { url: 'http://cdn.example.org/launch.mp4' }, expectDenied: true },
  ],
  [TOOL.updateAsset]: [{ args: { asset_id: ASSET, title: 'Launch (final)' } }],
  [TOOL.deleteAsset]: [{ args: { asset_id: ASSET } }],
  [TOOL.createPlaybackId]: [
    { args: { asset_id: ASSET, policy: 'signed' } },
    { args: { asset_id: ASSET, policy: 'public' } },
    { args: { asset_id: ASSET, policy: 'drm' }, expectDenied: true },
  ],
  [TOOL.deletePlaybackId]: [{ args: { asset_id: ASSET, playback_id: 'Pb01xyz' } }],
  [TOOL.createDirectUpload]: [{ args: { cors_origin: 'https://app.example.org' } }],
  [TOOL.getDirectUpload]: [{ args: { upload_id: 'Up01abc' } }],
  [TOOL.listLiveStreams]: [{ args: { status: 'active' } }],
  [TOOL.getLiveStream]: [{ args: { live_stream_id: STREAM } }],
  [TOOL.createLiveStream]: [
    { args: { playback_policy: 'signed' } },
    { args: { playback_policy: 'public' } },
    { args: {} },
  ],
  [TOOL.enableLiveStream]: [{ args: { live_stream_id: STREAM } }],
  [TOOL.disableLiveStream]: [
    {
      // Naming the account's own environment is allowed, never needed.
      args: { environment: 'env-dev-1', live_stream_id: STREAM },
      resources: [EXAMPLE_DEVELOPMENT],
    },
  ],
  [TOOL.resetStreamKey]: [{ args: { live_stream_id: STREAM } }],
  [TOOL.deleteLiveStream]: [{ args: { live_stream_id: STREAM } }],
  [TOOL.getMetric]: [{ args: { metric: 'video_startup_time', timeframe: '7:days' } }],
});
