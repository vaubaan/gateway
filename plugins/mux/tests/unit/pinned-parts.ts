/**
 * The exact parts of every sample of mux's examples, in the order parts() gives them; `null`
 * for a sample the plugin declines (`expectDenied`). Generated once from the 5.x classifier
 * before its removal (lot 7, step 17b, option A, Refacto 2026-12-23), then read against
 * actions.yaml: the regression test of parts() once classify is gone. A change here is a
 * change of what a call needs, said in its commit.
 */
export const PINNED_PARTS: Readonly<
  Record<
    string,
    readonly (readonly (readonly [type: string, resource: string, action: string])[] | null)[]
  >
> = {
  mux__list_assets: [
    [['environment', 'env-prod-1', 'mux.read-video']],
    [['environment', 'env-prod-1', 'mux.read-video']],
  ],
  mux__get_asset: [[['environment', 'env-prod-1', 'mux.read-video']], null],
  mux__create_asset: [[['environment', 'env-prod-1', 'mux.asset-write']], null],
  mux__update_asset: [[['environment', 'env-prod-1', 'mux.asset-write']]],
  mux__delete_asset: [
    [
      ['environment', 'env-prod-1', 'mux.asset-write'],
      ['environment', 'env-prod-1', 'mux.asset-delete'],
    ],
  ],
  mux__create_playback_id: [
    [['environment', 'env-prod-1', 'mux.playback-write']],
    [
      ['environment', 'env-prod-1', 'mux.playback-write'],
      ['environment', 'env-prod-1', 'mux.playback-public'],
    ],
    null,
  ],
  mux__delete_playback_id: [[['environment', 'env-prod-1', 'mux.playback-write']]],
  mux__create_direct_upload: [[['environment', 'env-prod-1', 'mux.asset-write']]],
  mux__get_direct_upload: [[['environment', 'env-prod-1', 'mux.read-video']]],
  mux__list_live_streams: [[['environment', 'env-prod-1', 'mux.read-video']]],
  mux__get_live_stream: [[['environment', 'env-prod-1', 'mux.read-video']]],
  mux__create_live_stream: [
    [
      ['environment', 'env-prod-1', 'mux.live-write'],
      ['environment', 'env-prod-1', 'mux.playback-write'],
    ],
    [
      ['environment', 'env-prod-1', 'mux.live-write'],
      ['environment', 'env-prod-1', 'mux.playback-write'],
      ['environment', 'env-prod-1', 'mux.playback-public'],
    ],
    [['environment', 'env-prod-1', 'mux.live-write']],
  ],
  mux__enable_live_stream: [[['environment', 'env-prod-1', 'mux.live-write']]],
  mux__disable_live_stream: [[['environment', 'env-dev-1', 'mux.live-write']]],
  mux__reset_stream_key: [[['environment', 'env-prod-1', 'mux.live-write']]],
  mux__delete_live_stream: [
    [
      ['environment', 'env-prod-1', 'mux.live-write'],
      ['environment', 'env-prod-1', 'mux.live-delete'],
    ],
  ],
  mux__get_metric: [[['environment', 'env-prod-1', 'mux.read-video']]],
};
