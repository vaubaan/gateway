/**
 * Identity of the `mux` service — the one place its ids are written.
 *
 * The plugin id, the action ids, the tool names, the resource
 * `discoverResources` returns and the credential fields are derived from
 * this module. The ids of `actions.yaml`, and the package name in
 * `package.json`, are the other places the id is written.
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
  listLiveStreams: `${prefix}list_live_streams`,
  getLiveStream: `${prefix}get_live_stream`,
  createLiveStream: `${prefix}create_live_stream`,
  enableLiveStream: `${prefix}enable_live_stream`,
  disableLiveStream: `${prefix}disable_live_stream`,
  resetStreamKey: `${prefix}reset_stream_key`,
  deleteLiveStream: `${prefix}delete_live_stream`,
  getMetric: `${prefix}get_metric`,
} as const;

const UPLOAD_URL =
  'hands the agent the upload URL Mux signs, a credential of its own (spec §2.4) ; send a video with create_asset and a public https URL';

/**
 * Mux tools the gateway does not offer to agents, each with the reason
 * (P994, 2026-12-29 ; the same reason leaves Miro's upload URL tools out).
 * `POST /video/v1/uploads` answers the signed URL, and
 * `GET /video/v1/uploads/{id}` reads it back.
 */
export const LEFT_OUT_TOOLS: Readonly<Record<string, string>> = {
  [`${prefix}create_direct_upload`]: UPLOAD_URL,
  [`${prefix}get_direct_upload`]: UPLOAD_URL,
};

/** The root and only resource type: the environment the access token works in (SDK 6). */
export const ENVIRONMENT_TYPE = 'environment';
