/**
 * Data model of the `mux` service.
 *
 * Spec     : docs/spec/mux.md §2 ; docs/spec/gateway-risk-model.md §2.
 * Handbook : docs/handbook/services/mux.md.
 *
 * One plane, `video`, rooted at `environment`, the one resource of an
 * account. `playback` holds the playback ids of one asset or live stream,
 * keyed by its id, with the leaf `public` for a policy anyone can play.
 * `metrics` is synthetic : Mux Data's aggregates over the environment's views.
 * A live stream's deletion ends in `delete` too, the virtual leaf the model
 * accepts last (an entity name is declared once per plane).
 */

import type { DataModel } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';

export const muxDataModel: DataModel = {
  service: SERVICE_ID,
  planes: [
    {
      slug: 'video',
      description: 'A Mux environment: its videos, uploads, live streams and playback.',
      entities: [
        {
          name: 'environment',
          parent: null,
          cardinalities: ['one'],
          description: "The resource: the Mux environment the account's token works in.",
          envScopable: true,
        },
        {
          name: 'asset',
          parent: 'environment',
          cardinalities: ['one', 'unbounded'],
          description: 'A video stored and encoded by Mux.',
        },
        {
          name: 'delete',
          parent: 'asset',
          cardinalities: ['one'],
          description: 'Verb leaf: the deletion of a video.',
        },
        {
          name: 'upload',
          parent: 'environment',
          cardinalities: ['one', 'unbounded'],
          description: 'A one-time upload URL and the asset it creates.',
        },
        {
          name: 'live-stream',
          parent: 'environment',
          cardinalities: ['one', 'unbounded'],
          description: 'An ingest point an encoder broadcasts to.',
        },
        {
          name: 'playback',
          parent: 'environment',
          cardinalities: ['one', 'unbounded'],
          description: 'The playback ids of one asset or live stream, keyed by its id.',
        },
        {
          name: 'public',
          parent: 'playback',
          cardinalities: ['one'],
          description: 'Leaf: a public playback id, which anyone with the URL can play.',
        },
        {
          name: 'metrics',
          parent: 'environment',
          cardinalities: ['one'],
          description: "Synthetic: Mux Data's aggregates over the environment's views.",
        },
      ],
    },
  ],
};
