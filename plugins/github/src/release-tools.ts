/**
 * MCP tools of the `github` service on one release (`release-call.ts` reads
 * their arguments) : two repository-wide reads, and the acts of Ship on an
 * existing release (risk-model spec §7.4) — editing it, publishing a draft,
 * uploading a file to it, deleting one of its files — each declared on where
 * the release was cut, which the mission must hold.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';
import {
  DEFAULT_ASSET_CONTENT_TYPE,
  MAX_ASSET_BYTES,
  MAX_RELEASE_BODY_LENGTH,
  MAX_RELEASE_TEXT_LENGTH,
} from './release-call.ts';
import { repoArgs } from './tool-args.ts';

/** The release acted on, and where it was cut : the guard of every act. */
const releaseArgs = {
  release_id: { type: 'number', description: "The release's `id`." },
  target_commitish: {
    type: 'string',
    description: `The release's \`target_commitish\`, as \`${TOOL.getReleaseByTag}\` answers it: a branch this mission holds, or a full commit SHA. The release is read first and the call declined when it is cut from anything else.`,
  },
};

const RELEASE_FIELDS =
  'id, tag, name, notes, target_commitish, draft and prerelease flags, dates and its files (id, name, size, download count, download URL)';

export const releaseTools: readonly McpToolDeclaration[] = [
  {
    name: TOOL.getReleaseByTag,
    description: `Read the release of a tag: ${RELEASE_FIELDS}. A draft has no tag yet: find it with \`${TOOL.listReleases}\`.`,
    inputSchema: {
      type: 'object',
      properties: { ...repoArgs, tag: { type: 'string', description: 'The tag (`v1.2.3`).' } },
      required: ['owner', 'repo', 'tag'],
    },
  },
  {
    name: TOOL.getLatestRelease,
    description: `Read the repository's latest release, as GitHub names it (the newest published one that is not a prerelease, unless another was marked latest): ${RELEASE_FIELDS}.`,
    inputSchema: { type: 'object', properties: { ...repoArgs }, required: ['owner', 'repo'] },
  },
  {
    name: TOOL.updateRelease,
    description: `Edit a release: its notes, its name, its prerelease flag, or publish a draft (\`draft: false\`). Publishing a draft, or a release that stops being a prerelease, is a permission of its own: it makes the release public and the latest one, notifies watchers and runs the \`on: release\` workflows. Only what is given changes; GitHub keeps no former notes, so read them first with \`${TOOL.getReleaseByTag}\`. A published release is not made a draft again.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        ...releaseArgs,
        name: {
          type: 'string',
          maxLength: MAX_RELEASE_TEXT_LENGTH,
          description: "The release's display name.",
        },
        body: {
          type: 'string',
          maxLength: MAX_RELEASE_BODY_LENGTH,
          description: 'The release notes (Markdown), replaced whole.',
        },
        prerelease: { type: 'boolean' },
        draft: { type: 'boolean', enum: [false], description: '`false` publishes a draft.' },
      },
      required: ['owner', 'repo', 'release_id', 'target_commitish'],
    },
  },
  {
    name: TOOL.uploadReleaseAsset,
    description: `Upload a file to a release, sent to GitHub's upload host. The file comes as base64 text, at most ${MAX_ASSET_BYTES / 1024 / 1024} MiB once decoded: a larger build is uploaded by a workflow (\`gh release upload\` in a run started with \`${TOOL.runWorkflow}\`). On a published release the file is public at once. A release holds one file of a name: GitHub refuses the same name again, delete the old one first with \`${TOOL.deleteReleaseAsset}\`.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        ...releaseArgs,
        name: {
          type: 'string',
          maxLength: MAX_RELEASE_TEXT_LENGTH,
          description:
            "The file's name (`app-linux-x64.tar.gz`); GitHub replaces some characters with dots.",
        },
        label: {
          type: 'string',
          maxLength: MAX_RELEASE_TEXT_LENGTH,
          description: 'A label shown instead of the name.',
        },
        content_type: {
          type: 'string',
          description: `The file's media type (\`application/zip\`); \`${DEFAULT_ASSET_CONTENT_TYPE}\` when omitted.`,
        },
        content_base64: {
          type: 'string',
          description: `The file, in standard base64 (padded, no line breaks), at most ${MAX_ASSET_BYTES / 1024 / 1024} MiB once decoded.`,
        },
      },
      required: ['owner', 'repo', 'release_id', 'target_commitish', 'name', 'content_base64'],
    },
  },
  {
    name: TOOL.deleteReleaseAsset,
    description: `Delete a file of a release. GitHub keeps no copy: its download URL answers 404 until a file of the same name is uploaded again.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...repoArgs,
        ...releaseArgs,
        asset_id: { type: 'number', description: "The file's `id`, as the release lists it." },
      },
      required: ['owner', 'repo', 'release_id', 'target_commitish', 'asset_id'],
    },
  },
];
