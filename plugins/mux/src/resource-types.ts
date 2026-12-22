/**
 * The resource tree of the `mux` plugin (SDK 6, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts; risk model §4.7).
 *
 * A Mux access token works in one environment, so the environment is the root and the only
 * type: a single-resource account, every action on it, the default label holding everything.
 * Videos, uploads and live streams live inside the environment and are never sorted apart.
 */
import type { ResourceType } from '@vaubaan/plugin-sdk';

import { ENVIRONMENT_TYPE } from './identity.ts';

export const muxResourceTypes: readonly ResourceType[] = [
  {
    id: ENVIRONMENT_TYPE,
    example: 'prod*',
    word: { one: 'environment', other: 'environments' },
    narrative:
      'One Mux environment: its videos, uploads, live streams and playback metrics. Importing is billed; a public playback id lets anyone with the link watch, and is an action apart from a signed one; deleting a video or a live stream cannot be undone, so each delete also needs the write it ends.',
  },
];
