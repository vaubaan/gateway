/**
 * The demo data and use cases of the `s3` plugin (SDK 6, `definePluginDemo`; risk model §4.6).
 * The test kit replays every use case on the demo data and counts the calls of a busy day per
 * action: the default limits of `actions.yaml` are sized from them.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import { ACCOUNT_TYPE, BUCKET_TYPE } from './resource-types.ts';

const HOST = 'lumen.r2.cloudflarestorage.com';

export const s3Demo = definePluginDemo({
  resources: [
    { type: ACCOUNT_TYPE, ref: HOST, name: HOST },
    { type: BUCKET_TYPE, ref: 'agent-files', name: 'agent-files', parent: HOST },
    { type: BUCKET_TYPE, ref: 'press-kit', name: 'press-kit', parent: HOST },
  ],
  useCases: [
    {
      id: 'hand-a-video-to-another-tool',
      title: 'Put a rendered clip in the bucket and hand its link to the video service',
      runsPerBusyDay: 8,
      calls: [
        {
          tool: TOOL.putObject,
          args: {
            bucket: 'agent-files',
            key: 'clips/teaser.mp4',
            content_base64: 'AAAAGGZ0eXBtcDQy',
            content_type: 'video/mp4',
          },
        },
        { tool: TOOL.presignGet, args: { bucket: 'agent-files', key: 'clips/teaser.mp4' } },
      ],
    },
    {
      id: 'share-a-report',
      title: 'Put a report built for a client and give a one-day link to it',
      runsPerBusyDay: 4,
      calls: [
        {
          tool: TOOL.putObject,
          args: {
            bucket: 'press-kit',
            key: 'reports/2026-12.pdf',
            content_base64: 'JVBERi0xLjQK',
            content_type: 'application/pdf',
          },
        },
        {
          tool: TOOL.presignGet,
          args: { bucket: 'press-kit', key: 'reports/2026-12.pdf', expires_in: 86_400 },
        },
      ],
    },
    {
      id: 'tidy-the-bucket',
      title: 'Find files the agent left and remove the stale ones',
      runsPerBusyDay: 2,
      calls: [
        { tool: TOOL.listObjects, args: { bucket: 'agent-files', prefix: 'clips/' } },
        { tool: TOOL.listObjects, args: { bucket: 'agent-files', prefix: 'tmp/' } },
        { tool: TOOL.deleteObject, args: { bucket: 'agent-files', key: 'tmp/draft.mp4' } },
        { tool: TOOL.deleteObject, args: { bucket: 'agent-files', key: 'tmp/old.mp4' } },
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default s3Demo;
