/**
 * Identity of the `mux` service — the one place its ids are written.
 *
 * The plugin id, the data-model service, the tool names, the resource
 * `discoverResources` returns and the credential fields are derived from
 * this module. `service:` and the ids of `risk-catalog.yaml`, and the package
 * name in `package.json`, are the other places the id is written.
 */

import { toolPrefixFor } from '@vaubaan/plugin-sdk';

/** The service id. */
export const SERVICE_ID = 'mux';

/** The access token's id : the user name of HTTP Basic auth. */
export const TOKEN_ID_FIELD = 'token_id';

/** The access token's secret : the password of HTTP Basic auth. */
export const TOKEN_SECRET_FIELD = 'token_secret';

/** Mux's API ("Make API requests", read 2026-12-01). */
export const MUX_API_BASE = 'https://api.mux.com';

const prefix = toolPrefixFor(SERVICE_ID);

/** The MCP tool names, `mux__<verb>_<noun>`. Declared in `tools.ts`, read in `call.ts`. */
export const TOOL = {
  listAssets: `${prefix}list_assets`,
  getAsset: `${prefix}get_asset`,
  createAsset: `${prefix}create_asset`,
  updateAsset: `${prefix}update_asset`,
  deleteAsset: `${prefix}delete_asset`,
  createPlaybackId: `${prefix}create_playback_id`,
  deletePlaybackId: `${prefix}delete_playback_id`,
  createDirectUpload: `${prefix}create_direct_upload`,
  getDirectUpload: `${prefix}get_direct_upload`,
  listLiveStreams: `${prefix}list_live_streams`,
  getLiveStream: `${prefix}get_live_stream`,
  createLiveStream: `${prefix}create_live_stream`,
  enableLiveStream: `${prefix}enable_live_stream`,
  disableLiveStream: `${prefix}disable_live_stream`,
  resetStreamKey: `${prefix}reset_stream_key`,
  deleteLiveStream: `${prefix}delete_live_stream`,
  getMetric: `${prefix}get_metric`,
} as const;

/** The root and only resource type: the environment the access token works in (SDK 6). */
export const ENVIRONMENT_TYPE = 'environment';
