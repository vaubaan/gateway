/**
 * The branch heads of a repository as GitHub lists them now (ADR
 * gateway-as-git-remote D4 ter, amendment 2026-12-23): every head, the bases
 * the inspection of a push may use; the heads of the mission's branches, the
 * bases the review and the provenance of a push may use.
 */
import { UpstreamHttpError, type ExecuteContext, type Resource } from '@vaubaan/plugin-sdk';
import { parseAdvertisement, UPLOAD_PACK_SERVICE } from '@vaubaan/plugin-sdk/git';

import { upstream } from './git-credential.ts';
import { SERVICE_ID } from './identity.ts';
import { BRANCH_TYPE } from './resource-types.ts';

const BRANCH_PREFIX = 'refs/heads/';

/**
 * The object ids the repository's branches point at now (its upload-pack
 * advertisement): `refs/heads/*` only — never a tag, never a temporary ref
 * of the gateway.
 */
export async function branchHeads(
  ctx: ExecuteContext,
  repository: string,
): Promise<ReadonlySet<string>> {
  return new Set((await headsByName(ctx, repository)).values());
}

/**
 * The heads of the branches of `repository` the mission reaches (`ctx.resources`), by name:
 * never another branch of the repository. A branch the mission shows that GitHub no longer
 * lists has no head.
 */
export async function missionBranchHeads(
  ctx: ExecuteContext,
  repository: string,
): Promise<ReadonlyMap<string, string>> {
  const mission = missionBranchNames(ctx.resources, repository);
  const heads = await headsByName(ctx, repository);
  return new Map([...heads].filter(([name]) => mission.has(name)));
}

/** The names of the branches of `repository` among `resources`, the repository case aside. */
export function missionBranchNames(
  resources: readonly Resource[],
  repository: string,
): ReadonlySet<string> {
  const prefix = `${repository.toLowerCase()}:`;
  return new Set(
    resources
      .filter((r) => r.service === SERVICE_ID && r.type === BRANCH_TYPE)
      .filter((r) => r.ref.toLowerCase().startsWith(prefix))
      .map((r) => r.ref.slice(prefix.length)),
  );
}

/** Every branch of `repository` and the object id it points at now. */
export async function headsByName(
  ctx: ExecuteContext,
  repository: string,
): Promise<ReadonlyMap<string, string>> {
  const remote = await upstream(ctx, repository, 'read');
  const res = await ctx.fetch(`${remote.url}/info/refs?service=${UPLOAD_PACK_SERVICE}`, {
    redirect: 'error',
    method: 'GET',
    headers: { Authorization: remote.authorization },
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new UpstreamHttpError(`github info/refs answered HTTP ${res.status}`, res.status);
  }
  const ad = parseAdvertisement(new Uint8Array(await res.arrayBuffer()));
  return new Map(
    ad.refs
      .filter((r) => r.name.startsWith(BRANCH_PREFIX))
      .map((r) => [r.name.slice(BRANCH_PREFIX.length), r.oid] as const),
  );
}
