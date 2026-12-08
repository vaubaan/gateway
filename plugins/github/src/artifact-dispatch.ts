/**
 * What a run produced, at GitHub : list a run's artifacts, read one (the list
 * of its files, the text of one of them), delete one (`artifact-call.ts` reads
 * the calls).
 *
 * Spec : docs/spec/gateway-risk-model.md §7.2bis, §7.3 (a resource placed by
 *        a filter : proven before anything leaves), §7.4.
 *
 * Each call was classified on the branch its caller declared : the run, or the
 * artifact's run, is read first and the call declined unless it is on that
 * branch of this repository (`run-branch.ts`). Nothing of an artifact is
 * returned, and nothing deleted, before.
 *
 * Reading an artifact downloads its zip (`openDownload`, the token never sent
 * to the download host), bounded (`ARTIFACT_LIMITS.zipBytes`, refused before
 * the download when GitHub's size says it is over), and reads it in memory
 * (`artifact-zip.ts`). A file is returned as text when it is UTF-8 without a
 * NUL and at most `ARTIFACT_LIMITS.fileTextBytes` once uncompressed ;
 * otherwise it is named with why it is not returned. Neither the download URL
 * nor a file's content is ever logged or put in an error message.
 */

import {
  ExecutorRefusal,
  isList,
  isRecord,
  jsonResult,
  readBounded,
  UpstreamAnswerTooLarge,
  type ExecuteContext,
  type McpToolResult,
} from '@vaubaan/plugin-sdk';

import type { ArtifactCall } from './artifact-call.ts';
import {
  ARTIFACT_LIMITS,
  ZipFormatError,
  entryContent,
  textOf,
  zipEntries,
  type ZipEntry,
} from './artifact-zip.ts';
import type { TOOL } from './identity.ts';
import { openDownload } from './job-logs.ts';
import type { OctokitLike } from './octokit-dispatch.ts';
import { artifactOnDeclaredBranch, assertRunOnDeclaredBranch } from './run-branch.ts';

type ListCall = Extract<ArtifactCall, { tool: typeof TOOL.listRunArtifacts }>;
type ReadCall = Extract<ArtifactCall, { tool: typeof TOOL.readArtifact }>;
type DeleteCall = Extract<ArtifactCall, { tool: typeof TOOL.deleteArtifact }>;

const repoOf = (call: ArtifactCall) =>
  ({ owner: call.target.owner, repo: call.target.repo }) as const;

/** The artifacts of a run on the declared branch : name, size, expiry, and the id to read one by. */
export async function listRunArtifacts(octokit: OctokitLike, call: ListCall): Promise<unknown> {
  await assertRunOnDeclaredBranch(octokit, call);
  const { data } = await octokit.rest.actions.listWorkflowRunArtifacts({
    ...repoOf(call),
    run_id: call.runId,
    per_page: call.perPage,
    page: call.page,
  });
  const body: unknown = data;
  const artifacts = isRecord(body) && isList(body.artifacts) ? body.artifacts : [];
  return {
    run_id: call.runId,
    branch: call.branch,
    total_count: isRecord(body) ? body.total_count : undefined,
    artifacts: artifacts.filter(isRecord).map(artifactSummary),
    next: `read_artifact with an artifact's id and branch '${call.branch}' lists its files and returns the text of one.`,
  };
}

/** An artifact cut to what an agent chooses by : what it is, how large, until when. */
function artifactSummary(artifact: Record<string, unknown>): Record<string, unknown> {
  return {
    id: artifact.id,
    name: artifact.name,
    size_in_bytes: artifact.size_in_bytes,
    expired: artifact.expired,
    expires_at: artifact.expires_at,
    created_at: artifact.created_at,
  };
}

/** Deletes an artifact of a run on the declared branch. GitHub keeps no copy. */
export async function deleteArtifact(octokit: OctokitLike, call: DeleteCall): Promise<unknown> {
  const artifact = await artifactOnDeclaredBranch(octokit, call);
  await octokit.rest.actions.deleteArtifact({ ...repoOf(call), artifact_id: call.artifactId });
  return {
    done: 'deleted',
    branch: call.branch,
    artifact_id: call.artifactId,
    name: artifact.name,
  };
}

/** Why a file is named and its text not returned. */
const WITHHELD = {
  oversized: `larger than ${ARTIFACT_LIMITS.fileTextBytes} bytes once uncompressed`,
  binary: 'binary: not UTF-8 text, or holds a NUL',
  encrypted: 'encrypted in the archive',
  compression: 'compressed by a method other than deflate',
} as const;

/**
 * An artifact of a run on the declared branch : the list of its files, and with
 * `path` the text of that one, or why it is not returned.
 */
export async function readArtifact(
  ctx: Pick<ExecuteContext, 'fetch' | 'signal'>,
  token: string,
  octokit: OctokitLike,
  call: ReadCall,
): Promise<McpToolResult> {
  const artifact = await artifactOnDeclaredBranch(octokit, call);
  const id = call.artifactId;
  if (artifact.expired === true) {
    throw new ExecutorRefusal(
      `${call.tool}: artifact ${id} expired${typeof artifact.expires_at === 'string' ? ` on ${artifact.expires_at}` : ''}; GitHub keeps none of its files.`,
    );
  }
  const declared = artifact.size_in_bytes;
  if (typeof declared === 'number' && declared > ARTIFACT_LIMITS.zipBytes) {
    throw tooLarge(call, `is ${declared} bytes`);
  }
  const answer = await openDownload(
    ctx,
    token,
    call.target,
    `actions/artifacts/${id}/zip`,
    `artifact ${id}`,
  );
  let zip: Uint8Array;
  try {
    zip = await readBounded(answer, ARTIFACT_LIMITS.zipBytes, `github: artifact ${id}`);
  } catch (e: unknown) {
    // GitHub's size was absent or wrong : the download itself went past the bound.
    if (e instanceof UpstreamAnswerTooLarge) throw tooLarge(call, 'is larger than GitHub said');
    throw e;
  }
  let entries: ZipEntry[];
  try {
    entries = zipEntries(zip, ARTIFACT_LIMITS.files);
  } catch (e: unknown) {
    throw unreadable(call, e);
  }
  const files = entries.map((entry) => ({ path: entry.path, size: entry.size }));
  const head = { artifact_id: id, name: artifact.name, branch: call.branch, files };
  if (call.path === undefined) {
    return jsonResult({
      ...head,
      next: `Pass 'path', one of these files, for its text (at most ${ARTIFACT_LIMITS.fileTextBytes} bytes; a binary or larger file is named, not returned).`,
    });
  }
  const entry = entries.find((e) => e.path === call.path);
  if (entry === undefined) {
    throw new ExecutorRefusal(
      `${call.tool}: artifact ${id} has no file '${call.path.slice(0, 200)}'; call it without 'path' for the list of its files.`,
    );
  }
  return jsonResult({ ...head, file: fileOf(zip, entry, call) });
}

/** One file's text, or its name and size with why its text is not returned. */
function fileOf(zip: Uint8Array, entry: ZipEntry, call: ReadCall): Record<string, unknown> {
  let content: ReturnType<typeof entryContent>;
  try {
    content = entryContent(zip, entry, ARTIFACT_LIMITS.fileTextBytes);
  } catch (e: unknown) {
    throw unreadable(call, e);
  }
  const named = { path: entry.path, size: entry.size };
  if ('withheld' in content) return { ...named, not_returned: WITHHELD[content.withheld] };
  const text = textOf(content.bytes);
  return text === null ? { ...named, not_returned: WITHHELD.binary } : { ...named, text };
}

function tooLarge(call: ReadCall, size: string): ExecutorRefusal {
  return new ExecutorRefusal(
    `${call.tool}: artifact ${call.artifactId} ${size}, over the ${ARTIFACT_LIMITS.zipBytes} bytes read here; download it from the run's page at GitHub.`,
  );
}

/** An archive refused as a zip or past a bound : declined with the reason, anything else as it is. */
function unreadable(call: ReadCall, e: unknown): unknown {
  if (!(e instanceof ZipFormatError)) return e;
  return new ExecutorRefusal(
    `${call.tool}: artifact ${call.artifactId} cannot be read here: ${e.message}.`,
  );
}
