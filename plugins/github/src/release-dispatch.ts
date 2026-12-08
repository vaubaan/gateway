/**
 * One release, at GitHub (`release-call.ts` reads the calls) : read by its tag
 * or the latest one, edited or published, a file uploaded to it or deleted.
 *
 * Spec : docs/spec/gateway-risk-model.md §7.3 (a resource placed by a filter :
 *        proven before anything leaves), §7.4 (the rule of `create_release`).
 *
 * Every act reads the release first (`GET …/releases/{id}`) and declines
 * unless its `target_commitish` is the one the caller declared, which the
 * reader has checked : a branch the mission holds, or a full commit SHA. A
 * branch that a tag also names is declined, as for a run (`run-branch.ts`) :
 * GitHub would cut from either. Nothing is changed, uploaded or deleted before.
 *
 * A file is uploaded to GitHub's upload host (`uploads.github.com`, Octokit's
 * address for this one endpoint), with the account's token, as the API host
 * takes it ; its bytes are never logged nor put in an answer.
 */

import { ExecutorRefusal, UpstreamProtocolError, isList, isRecord } from '@vaubaan/plugin-sdk';

import { branchName, type GitAt } from './call.ts';
import { TOOL } from './identity.ts';
import type { OctokitLike } from './octokit-dispatch.ts';
import type { ReleaseCall } from './release-call.ts';
import { tagExists } from './run-branch.ts';
import { isFullSha } from './scope.ts';

type ActCall = Extract<ReleaseCall, { releaseId: number }>;
type CallOf<T extends ReleaseCall['tool']> = Extract<ReleaseCall, { tool: T }>;

const HTTP_UNPROCESSABLE = 422;
/** Pages of 100 files read to find one : GitHub keeps at most 1000 files per release. */
const ASSET_PAGES = 10;
const ASSET_PAGE_SIZE = 100;
/** Longest part of GitHub's words a refusal quotes. */
const MAX_QUOTED_GITHUB = 300;

const repoOf = (call: ReleaseCall) =>
  ({ owner: call.target.owner, repo: call.target.repo }) as const;

export async function dispatchRelease(octokit: OctokitLike, call: ReleaseCall): Promise<unknown> {
  switch (call.tool) {
    case TOOL.getReleaseByTag: {
      const { data } = await octokit.rest.repos.getReleaseByTag({ ...repoOf(call), tag: call.tag });
      return releaseOf(data);
    }
    case TOOL.getLatestRelease: {
      const { data } = await octokit.rest.repos.getLatestRelease(repoOf(call));
      return releaseOf(data);
    }
    case TOOL.updateRelease:
      return updateRelease(octokit, call);
    case TOOL.uploadReleaseAsset:
      return uploadAsset(octokit, call);
    case TOOL.deleteReleaseAsset:
      return deleteAsset(octokit, call);
  }
}

/** A release cut to what an agent acts on : never GitHub's whole answer (reactions, author's profile). */
function releaseOf(data: unknown): unknown {
  if (!isRecord(data)) return data;
  const assets = isList(data.assets) ? data.assets.filter(isRecord) : [];
  return {
    id: data.id,
    tag_name: data.tag_name,
    name: data.name,
    target_commitish: data.target_commitish,
    draft: data.draft,
    prerelease: data.prerelease,
    created_at: data.created_at,
    published_at: data.published_at,
    html_url: data.html_url,
    body: data.body,
    assets: assets.map(assetOf),
  };
}

function assetOf(a: Record<string, unknown>): Record<string, unknown> {
  return {
    id: a.id,
    name: a.name,
    label: a.label,
    content_type: a.content_type,
    size: a.size,
    download_count: a.download_count,
    state: a.state,
    browser_download_url: a.browser_download_url,
  };
}

const said = (from: GitAt): string => ('branch' in from ? from.branch : from.commit);

/** Release `releaseId`, read ; declined unless it is cut from the declared branch or commit. */
async function releaseOnDeclaredTarget(
  octokit: OctokitLike,
  call: ActCall,
): Promise<Record<string, unknown>> {
  const { data } = await octokit.rest.repos.getRelease({
    ...repoOf(call),
    release_id: call.releaseId,
  });
  const release: unknown = data;
  if (!isRecord(release)) {
    throw new UpstreamProtocolError(
      `${call.tool}: could not read release ${call.releaseId}; nothing done.`,
    );
  }
  const what = `release ${call.releaseId}`;
  const actual = typeof release.target_commitish === 'string' ? release.target_commitish : '';
  const readable = actual.slice(0, 120);
  const matches =
    'commit' in call.from ? actual.toLowerCase() === call.from.commit : actual === call.from.branch;
  if (!matches) {
    const checkable = isFullSha(actual) || branchName(actual) !== null;
    throw new ExecutorRefusal(
      checkable
        ? `${call.tool}: ${what} is cut from '${readable}', not the declared '${said(call.from)}'; nothing done. Call again with target_commitish '${readable}'.`
        : `${call.tool}: ${what} is cut from '${readable}', neither a branch nor a full commit SHA: the gateway cannot place it on a branch the mission holds; nothing done.`,
    );
  }
  if ('branch' in call.from && (await tagExists(octokit, repoOf(call), call.from.branch))) {
    throw new ExecutorRefusal(
      `${call.tool}: '${call.from.branch}' is a tag of ${call.target.ref} as well as a branch, and GitHub cuts ${what} from either: the gateway cannot tell it is on the branch; nothing done.`,
    );
  }
  return release;
}

async function updateRelease(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.updateRelease>,
): Promise<unknown> {
  const before = await releaseOnDeclaredTarget(octokit, call);
  const { data } = await octokit.rest.repos.updateRelease({
    ...repoOf(call),
    release_id: call.releaseId,
    ...call.changes,
  });
  const published = before.draft === true && call.changes.draft === false;
  return { done: published ? 'published' : 'edited', release: releaseOf(data) };
}

async function uploadAsset(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.uploadReleaseAsset>,
): Promise<unknown> {
  await releaseOnDeclaredTarget(octokit, call);
  try {
    const { data } = await octokit.rest.repos.uploadReleaseAsset({
      ...repoOf(call),
      release_id: call.releaseId,
      name: call.name,
      ...(call.label !== undefined ? { label: call.label } : {}),
      // The raw bytes : Octokit sends a body that is not a plain object as it is.
      data: call.content as never,
      headers: { 'content-type': call.contentType },
    });
    return { done: 'uploaded', asset: isRecord(data) ? assetOf(data) : data };
  } catch (e: unknown) {
    if (!isRecord(e) || e.status !== HTTP_UNPROCESSABLE) throw e;
    // GitHub's own words : a name already taken in this release, most often.
    const words = (e instanceof Error ? e.message : '').split('\n')[0]?.slice(0, MAX_QUOTED_GITHUB);
    throw new ExecutorRefusal(
      `${call.tool}: GitHub refused the file '${call.name}' (GitHub: “${words}”); nothing uploaded. A release holds one file of a name: delete the old one first with ${TOOL.deleteReleaseAsset}, or upload under another name.`,
    );
  }
}

async function deleteAsset(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.deleteReleaseAsset>,
): Promise<unknown> {
  await releaseOnDeclaredTarget(octokit, call);
  const asset = await assetOfRelease(octokit, call);
  if (asset === null) {
    throw new ExecutorRefusal(
      `${call.tool}: file ${call.assetId} is not a file of release ${call.releaseId}; nothing done.`,
    );
  }
  await octokit.rest.repos.deleteReleaseAsset({ ...repoOf(call), asset_id: call.assetId });
  return { done: 'deleted', release_id: call.releaseId, asset: assetOf(asset) };
}

/** The file `assetId` among the release's, or `null` : a file id names no release. */
async function assetOfRelease(
  octokit: OctokitLike,
  call: CallOf<typeof TOOL.deleteReleaseAsset>,
): Promise<Record<string, unknown> | null> {
  for (let page = 1; page <= ASSET_PAGES; page++) {
    const { data } = await octokit.rest.repos.listReleaseAssets({
      ...repoOf(call),
      release_id: call.releaseId,
      per_page: ASSET_PAGE_SIZE,
      page,
    });
    const assets: unknown = data;
    const list = isList(assets) ? assets.filter(isRecord) : [];
    const found = list.find((a) => a.id === call.assetId);
    if (found) return found;
    if (list.length < ASSET_PAGE_SIZE) return null;
  }
  return null;
}
