/**
 * Arguments of the release tools of the `github` service that read one
 * release or act on an existing one : read a release by its tag and the
 * latest release, edit a release (its notes, its name, its prerelease flag,
 * a draft published), upload a file to it, delete one of its files. Read by
 * `readGithubCall` (`call.ts`), with its grammars and the same rule : what is
 * classified is what is sent, a value outside its grammar refuses the call.
 * Creating and deleting a release stay in `call.ts`.
 *
 * Spec : docs/spec/gateway-risk-model.md §7.4 (a mission by branch : a release
 *        cut from a branch the mission does not hold is refused).
 *
 * The reads cover the whole repository, as `list_releases`. An act names a
 * release by its id, which says nothing of where it was cut : the caller
 * declares it (`target_commitish`, as GitHub answers it), the rule of
 * `create_release` is applied to it here (a branch the mission holds, or a
 * full commit SHA, which is repository-wide), and the dispatcher reads the
 * release and declines unless that is its `target_commitish`
 * (`release-dispatch.ts`, risk model §7.3).
 *
 * Publishing is told apart from editing : `draft: false` publishes a draft,
 * and `prerelease: false` makes a published release the latest one, so
 * either touches `release[N].publish` ; the name, the notes and
 * `prerelease: true` touch `release[N].edit`. A release is never turned back
 * into a draft here.
 *
 * Pure : no IO, no credential, no `Date`.
 */

import {
  UNPRINTABLE,
  branchName,
  denied,
  isGiven,
  optional,
  positiveInteger,
  quoted,
  tagName,
  type GitAt,
  type RepoTarget,
} from './call.ts';
import { TOOL } from './identity.ts';
import { branchNotHeld, holdsBranch, isFullSha, type Denied, type GithubScope } from './scope.ts';

/** Largest file an upload takes, once decoded : 1 MiB (its base64 text is about 1.4 MB). */
export const MAX_ASSET_BYTES = 1024 * 1024;
/** Longest release notes GitHub keeps (characters). */
export const MAX_RELEASE_BODY_LENGTH = 125_000;
/** Longest release name, asset name or asset label accepted (characters). */
export const MAX_RELEASE_TEXT_LENGTH = 255;
/** The media type of a file sent without one. */
export const DEFAULT_ASSET_CONTENT_TYPE = 'application/octet-stream';

/** What the edit of a release changes : only what is given is sent. */
export interface ReleaseChanges {
  readonly name?: string;
  readonly body?: string;
  readonly prerelease?: boolean;
  /** `false` publishes a draft ; a release is never made a draft again here. */
  readonly draft?: false;
}

/** A release tool : `target` is the account's repository. */
export type ReleaseCall = { readonly target: RepoTarget } & (
  | { readonly tool: typeof TOOL.getReleaseByTag; readonly tag: string }
  | { readonly tool: typeof TOOL.getLatestRelease }
  | ({ readonly releaseId: number; readonly from: GitAt } & (
      | { readonly tool: typeof TOOL.updateRelease; readonly changes: ReleaseChanges }
      | {
          readonly tool: typeof TOOL.uploadReleaseAsset;
          readonly name: string;
          readonly label: string | undefined;
          readonly contentType: string;
          /** The file, decoded from its base64 text. */
          readonly content: Uint8Array;
        }
      | { readonly tool: typeof TOOL.deleteReleaseAsset; readonly assetId: number }
    ))
);

const RELEASE_TOOLS: ReadonlySet<string> = new Set([
  TOOL.getReleaseByTag,
  TOOL.getLatestRelease,
  TOOL.updateRelease,
  TOOL.uploadReleaseAsset,
  TOOL.deleteReleaseAsset,
]);

/** Whether `tool` is one of the release tools `readReleaseCall` reads. */
export function isReleaseTool(tool: string): tool is ReleaseCall['tool'] {
  return RELEASE_TOOLS.has(tool);
}

/** Whether an edit publishes : a draft made public, or a release that stops being a prerelease. */
export function publishes(changes: ReleaseChanges): boolean {
  return changes.draft === false || changes.prerelease === false;
}

/** Whether an edit changes anything but what publishes : the name, the notes, `prerelease: true`. */
export function edits(changes: ReleaseChanges): boolean {
  return changes.name !== undefined || changes.body !== undefined || changes.prerelease === true;
}

/** A short printable text : a release name, an asset label. */
function shortText(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_RELEASE_TEXT_LENGTH) return null;
  return UNPRINTABLE.test(value) ? null : value;
}

/** A file name as an asset takes it : printable, no folder, not `.` nor `..`. */
export function assetName(value: unknown): string | null {
  const name = shortText(value);
  if (name === null || name.trim() === '' || name === '.' || name === '..') return null;
  return /[/\\]/.test(name) ? null : name;
}

/** A media type, `type/subtype` without parameters (`application/zip`). */
function contentType(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length <= 127 &&
    /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*$/.test(value)
    ? value
    : null;
}

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** A file in standard base64, padded, no blank, 1 byte to `MAX_ASSET_BYTES` once decoded. */
function base64File(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  if (value.length > Math.ceil(MAX_ASSET_BYTES / 3) * 4 || !BASE64.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length > 0 && bytes.length <= MAX_ASSET_BYTES ? new Uint8Array(bytes) : null;
}

const TARGET_REQUIRED =
  "requires 'target_commitish', the release's as get_release_by_tag answers it: a branch this mission holds or a full commit SHA. The release is read and the call declined when it is cut from anything else";

/** Where an existing release is declared cut from : a branch the mission holds, or a commit. */
function declaredFrom(
  tool: string,
  value: unknown,
  scope: GithubScope,
  target: RepoTarget,
): GitAt | Denied {
  if (!isGiven(value)) return denied(tool, TARGET_REQUIRED);
  if (typeof value === 'string' && isFullSha(value)) return { commit: value.toLowerCase() };
  const branch = branchName(value);
  if (branch === null) {
    return denied(
      tool,
      `'target_commitish' must be a branch name or a full commit SHA, got '${quoted(value)}'`,
    );
  }
  if (!holdsBranch(scope, target, branch)) {
    return denied(tool, branchNotHeld(target, branch, 'acts on a release cut from').denied);
  }
  return { branch };
}

const NOTHING_TO_CHANGE = "requires at least one of 'name', 'body', 'prerelease', 'draft'";
const NO_DRAFT_AGAIN =
  "takes 'draft' only as false, to publish a draft: a published release is not made a draft again here";

/** The changes of an edit, each checked, or the refusal. */
function readChanges(
  tool: string,
  args: Readonly<Record<string, unknown>>,
): ReleaseChanges | Denied {
  const name = optional(args.name, shortText);
  if (name === null) {
    return denied(
      tool,
      `'name' must be printable text of at most ${MAX_RELEASE_TEXT_LENGTH} characters`,
    );
  }
  const body = args.body === undefined || args.body === null ? undefined : args.body;
  if (body !== undefined && (typeof body !== 'string' || body.length > MAX_RELEASE_BODY_LENGTH)) {
    return denied(tool, `'body' must be text of at most ${MAX_RELEASE_BODY_LENGTH} characters`);
  }
  const { prerelease, draft } = args;
  if (prerelease !== undefined && typeof prerelease !== 'boolean') {
    return denied(tool, "'prerelease' must be true or false");
  }
  if (draft !== undefined && draft !== false) return denied(tool, NO_DRAFT_AGAIN);
  const changes: ReleaseChanges = {
    ...(name !== undefined ? { name } : {}),
    ...(body !== undefined ? { body } : {}),
    ...(prerelease !== undefined ? { prerelease } : {}),
    ...(draft === false ? { draft } : {}),
  };
  return Object.keys(changes).length === 0 ? denied(tool, NOTHING_TO_CHANGE) : changes;
}

/** The arguments of one release call on `target`, every identifier checked, or the refusal. */
export function readReleaseCall(
  tool: ReleaseCall['tool'],
  args: Readonly<Record<string, unknown>>,
  target: RepoTarget,
  scope: GithubScope,
): ReleaseCall | Denied {
  if (tool === TOOL.getLatestRelease) return { tool, target };
  if (tool === TOOL.getReleaseByTag) {
    if (!isGiven(args.tag)) return denied(tool, "requires 'tag'");
    const tag = tagName(args.tag);
    if (tag === null) return denied(tool, `tag '${quoted(args.tag)}' is not a tag name`);
    return { tool, target, tag };
  }
  const releaseId = positiveInteger(args.release_id);
  if (releaseId === null) return denied(tool, "requires 'release_id', a positive integer");
  const from = declaredFrom(tool, args.target_commitish, scope, target);
  if ('denied' in from) return from;
  switch (tool) {
    case TOOL.updateRelease: {
      const changes = readChanges(tool, args);
      if ('denied' in changes) return changes;
      return { tool, target, releaseId, from, changes };
    }
    case TOOL.uploadReleaseAsset: {
      if (!isGiven(args.name)) return denied(tool, "requires 'name', the file's name");
      const name = assetName(args.name);
      if (name === null) {
        return denied(
          tool,
          `'name' must be a file name of at most ${MAX_RELEASE_TEXT_LENGTH} printable characters, no '/'`,
        );
      }
      const label = optional(args.label, shortText);
      if (label === null) {
        return denied(
          tool,
          `'label' must be printable text of at most ${MAX_RELEASE_TEXT_LENGTH} characters`,
        );
      }
      const type = optional(args.content_type, contentType);
      if (type === null)
        return denied(tool, "'content_type' must be a media type such as 'application/zip'");
      const content = base64File(args.content_base64);
      if (content === null) {
        return denied(
          tool,
          `requires 'content_base64', the file in standard base64 (padded, no line breaks), 1 byte to ${MAX_ASSET_BYTES / 1024 / 1024} MiB once decoded`,
        );
      }
      return {
        tool,
        target,
        releaseId,
        from,
        name,
        label,
        contentType: type ?? DEFAULT_ASSET_CONTENT_TYPE,
        content,
      };
    }
    case TOOL.deleteReleaseAsset: {
      const assetId = positiveInteger(args.asset_id);
      if (assetId === null) return denied(tool, "requires 'asset_id', a positive integer");
      return { tool, target, releaseId, from, assetId };
    }
  }
}
