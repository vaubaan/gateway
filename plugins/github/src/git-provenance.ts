/**
 * Where the commits of each ref a push writes come from (risk model §2.1, "the source of a copy
 * is read"; ADR gateway-as-git-remote, amendment 2026-12-23), decided from the push's own
 * objects BEFORE the pack is stored at GitHub, so a refusal leaves nothing there.
 *
 * Each written ref is walked from its new object through the commits (and annotated tags) the
 * pack carries, at most `PROVENANCE_COMMITS_MAX`. What the walk reaches that the pack does not
 * carry is already at GitHub, and must come from somewhere the mission reads:
 *
 *   - reachable from the head the written branch has at GitHub now, the history it already
 *     had: exempt, no part. The update's `old` is the client's claim of that head: receive-pack
 *     refuses it under the ref's lock when it differs, so the gateway reads the head itself
 *     rather than trust the claim (only a branch: a tag copies nothing it may extend);
 *   - else reachable from the head of another branch of the mission (`ctx.resources`, never
 *     every branch of the repository): that branch is read, `read-code`, a part of the push;
 *   - else refused.
 *
 * In a fast-forward, the commits of `old..new` are no ancestors of `old`: each is in the pack or
 * on another branch of the mission. Advancing a held branch to the head of a branch outside the
 * mission that descends from `old` is therefore refused.
 *
 * "Reachable" is GitHub's compare (`base...head`, status `ahead` or `identical`: base is an
 * ancestor of head), at most `PROVENANCE_COMPARES_MAX` for the whole push; an object that is a
 * branch head itself costs none.
 */
import { type ExecuteContext } from '@vaubaan/plugin-sdk';
import {
  parseCommit,
  parseTag,
  printableRef,
  type GitPackObjects,
  type GitProvenance,
  type GitProvenanceUpdate,
  type GitRefUpdate,
} from '@vaubaan/plugin-sdk/git';

import { targetOf } from './git-credential.ts';
import { headsByName, missionBranchNames } from './git-heads.ts';
import { GithubRest } from './git-rest.ts';

/**
 * The commits the pack carries walked at most, per written ref: the most commits GitHub's
 * compare API lists ("Compare two commits",
 * https://docs.github.com/en/rest/commits/commits#compare-two-commits).
 */
export const PROVENANCE_COMMITS_MAX = 250;
/** Compare calls at most for the whole push. */
export const PROVENANCE_COMPARES_MAX = 20;

const BRANCH_PREFIX = 'refs/heads/';
const SMALLER =
  "push in smaller steps, or from a branch the mission reads, or ask the account's owner to refresh the account: a branch made outside the gateway is listed at the next discovery";

/** A bound passed: the push is refused with its reason. */
class Unbounded extends Error {}

export async function provenance(
  ctx: ExecuteContext,
  repository: string,
  updates: readonly GitRefUpdate[],
  objects: GitPackObjects,
): Promise<GitProvenance> {
  const rest = new GithubRest(ctx, targetOf(repository));
  let listed: Promise<ReadonlyMap<string, string>> | undefined;
  /** Every branch head at GitHub now: the written branch's own, and the mission's. */
  const allHeads = () => (listed ??= headsByName(ctx, repository));
  const mission = missionBranchNames(ctx.resources, repository);
  const missionHeads = async (): Promise<ReadonlyMap<string, string>> =>
    new Map([...(await allHeads())].filter(([name]) => mission.has(name)));
  let compares = 0;
  /** Whether `ancestor` is reachable from `head` at GitHub. */
  const reaches = async (head: string, ancestor: string): Promise<boolean> => {
    if (head === ancestor) return true;
    if (compares >= PROVENANCE_COMPARES_MAX) {
      throw new Unbounded(
        `this push needs more than ${PROVENANCE_COMPARES_MAX} comparisons at GitHub to tell where its commits come from; ${SMALLER}`,
      );
    }
    compares += 1;
    const compared = await rest.compare(ancestor, head, ancestor);
    return 'status' in compared && (compared.status === 'ahead' || compared.status === 'identical');
  };

  const out: GitProvenanceUpdate[] = [];
  try {
    for (const update of updates) {
      if (update.new === null) {
        out.push({ ref: update.ref, reads: [] });
        continue;
      }
      const label = printableRef(update.ref);
      const walked = outsideThePack(objects, update.new);
      if (walked === null) {
        return {
          ok: false,
          reason: `${label} brings more than ${PROVENANCE_COMMITS_MAX} commits to tell where they come from; ${SMALLER}`,
        };
      }
      const written = update.ref.startsWith(BRANCH_PREFIX)
        ? update.ref.slice(BRANCH_PREFIX.length)
        : null;
      const reads = new Set<string>();
      const own = written === null ? undefined : (await allHeads()).get(written);
      for (const oid of walked) {
        // The history the branch already had copies nothing.
        if (own !== undefined && (await reaches(own, oid))) continue;
        const source = await sourceOf(await missionHeads(), written, oid, reaches);
        if (source === null) {
          return {
            ok: false,
            reason: `${label} builds on a commit no branch this mission reaches holds; ${SMALLER}`,
          };
        }
        reads.add(source);
      }
      out.push({ ref: update.ref, reads: [...reads].sort() });
    }
  } catch (err) {
    if (err instanceof Unbounded) return { ok: false, reason: err.message };
    throw err;
  }
  return { ok: true, updates: out };
}

/**
 * The objects the walk from `start` reaches that the pack does not carry (`start` itself when
 * the pack does not carry it), or `null` past `PROVENANCE_COMMITS_MAX` commits of the pack.
 */
function outsideThePack(objects: GitPackObjects, start: string): readonly string[] | null {
  const outside: string[] = [];
  const seen = new Set<string>();
  const queue = [start];
  let commits = 0;
  while (queue.length > 0) {
    const oid = queue.shift()!;
    if (seen.has(oid)) continue;
    seen.add(oid);
    const own = objects.get(oid);
    if (own === undefined) {
      outside.push(oid);
      continue;
    }
    if (own.type === 'commit') {
      commits += 1;
      if (commits > PROVENANCE_COMMITS_MAX) return null;
      queue.push(...(parseCommit(own.body)?.parents ?? []));
    } else if (own.type === 'tag') {
      const tag = parseTag(own.body);
      if (tag !== null) queue.push(tag.object);
    }
  }
  return outside;
}

/** The first branch of the mission other than `written` whose head reaches `oid`, or `null`. */
async function sourceOf(
  heads: ReadonlyMap<string, string>,
  written: string | null,
  oid: string,
  reaches: (head: string, ancestor: string) => Promise<boolean>,
): Promise<string | null> {
  const candidates = [...heads].filter(([name]) => name !== written);
  // A head itself costs no comparison.
  for (const [name, head] of candidates) if (head === oid) return name;
  for (const [name, head] of candidates) if (await reaches(head, oid)) return name;
  return null;
}
