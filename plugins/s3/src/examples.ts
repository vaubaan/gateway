/**
 * Representative calls of every tool (`ServicePlugin.examples`): what the plugin's tests run
 * through the kit and the site splits to show worked calls. Each names the mission resources
 * it runs on; a sample the split must decline says so.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import { BUCKET_TYPE } from './resource-types.ts';

export const EXAMPLE_FILES: Resource = {
  service: SERVICE_ID,
  type: BUCKET_TYPE,
  ref: 'agent-files',
  displayName: 'agent-files',
};
export const EXAMPLE_BACKUPS: Resource = {
  service: SERVICE_ID,
  type: BUCKET_TYPE,
  ref: 'db-backups',
  displayName: 'db-backups',
};

export const s3Examples: ToolSamples = samplesOn([EXAMPLE_FILES], {
  [TOOL.listObjects]: [
    { args: { bucket: 'agent-files', prefix: 'exports/' } },
    // A call that names no bucket is declined, even when the mission holds only one.
    { args: {}, expectDenied: true },
  ],
  [TOOL.putObject]: [
    {
      args: {
        bucket: 'agent-files',
        key: 'exports/report.pdf',
        content_base64: 'JVBERi0xLjQK',
        content_type: 'application/pdf',
      },
    },
    // A bucket the mission does not hold is declined by the split.
    {
      args: { bucket: 'db-backups', key: 'dump.sql', content_base64: 'LS0K' },
      expectDenied: true,
    },
  ],
  [TOOL.presignGet]: [
    { args: { bucket: 'agent-files', key: 'exports/report.pdf', expires_in: 900 } },
    // Beyond seven days, nothing is signed.
    {
      args: { bucket: 'agent-files', key: 'exports/report.pdf', expires_in: 604_801 },
      expectDenied: true,
    },
  ],
  [TOOL.createUploadLink]: [
    {
      args: {
        bucket: 'agent-files',
        key: 'videos/launch.mp4',
        size: 8_388_608,
        content_type: 'video/mp4',
      },
    },
    // Beyond one S3 PUT (5 GiB), no link is made.
    {
      args: { bucket: 'agent-files', key: 'videos/huge.mp4', size: 5_368_709_121 },
      expectDenied: true,
    },
  ],
  [TOOL.deleteObject]: [
    {
      args: { bucket: 'db-backups', key: 'old/dump.sql' },
      resources: [EXAMPLE_FILES, EXAMPLE_BACKUPS],
    },
  ],
});
