/**
 * The pull requests a mission opens today, kept open by the labels migration (Lot 8; ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths, amendment 2026-12-14
 * "`alsoNamedBy`"; handbook labels-migration).
 *
 * Opening a pull request from `feat/x` into `main` names both branches since SDK 4.0
 * (`branch[feat/x].propose-to[main].W`, GitHub's `alsoNamedBy: ['propose-to']`): the call is
 * decided on the head's label and on the base's. Today it is decided on the head alone, so a
 * mission reaching `feat/x` with `github.create-pr` opens pull requests into any branch. The
 * migration is optimistic: such a mission keeps opening them into the bases it plausibly
 * uses, and the report says what that opened.
 *
 * GitHub-specific, fixed here rather than read from the plugin's `alsoNamedBy`: the command
 * runs with no plugin loaded and is frozen once the release carrying it ships; the action a
 * `propose-to` leaf is decided on and the metadata key marking the default branch live in the
 * plugin's catalog and discovery, which the command does not read either. Pure.
 */
import type { OldHolding, OldLine, OldResource } from './types.ts';

interface Proposing {
  /** The action the catalog decides a `propose-to[<base>]` leaf on. */
  readonly riskId: string;
  /** The discovery metadata key set `true` on the repository's default branch. */
  readonly defaultMark: string;
}

/** Per service: GitHub's `github.create-pr` and its `DEFAULT_BRANCH_MARK` (`paths.ts`). */
const PROPOSING: Readonly<Record<string, Proposing>> = {
  github: { riskId: 'github.create-pr', defaultMark: 'default' },
};

/** A pull request a mission can open today: from a head a holding reaches, under its line. */
export interface Proposal {
  readonly holding: OldHolding;
  readonly line: OldLine;
  readonly head: OldResource;
  readonly base: OldResource;
}

/**
 * The pull requests one mission opens today on one account: every head a holding with the
 * create-PR action reaches (any gate: a line is never "refused"), into every base kept. A
 * pull request's base may be any branch, and keeping all of them would give the mission
 * every branch label of the repository; the bases kept are the repository's default branch
 * (discovery's mark) and the branches the mission already reaches. A pull request into any
 * other branch now needs that branch's label (`narrowedWords`).
 */
export function proposalsOf(
  service: string,
  items: readonly OldResource[],
  holdings: readonly OldHolding[],
  reach: ReadonlyMap<string, readonly OldResource[]>,
  linesOf: (holding: OldHolding) => readonly OldLine[],
): Proposal[] {
  const proposing = PROPOSING[service];
  if (proposing === undefined) return [];
  const proposers = holdings.flatMap((holding) =>
    linesOf(holding)
      .filter((line) => line.riskId === proposing.riskId)
      .map((line) => ({ holding, line })),
  );
  if (proposers.length === 0) return [];
  const bases = new Map<string, OldResource>();
  for (const r of items) {
    if (r.staleSince === null && r.metadata?.[proposing.defaultMark] === true) bases.set(r.id, r);
  }
  for (const h of holdings) for (const r of reach.get(h.id) ?? []) bases.set(r.id, r);
  return proposers.flatMap(({ holding, line }) =>
    (reach.get(holding.id) ?? []).flatMap((head) =>
      [...bases.values()].map((base) => ({ holding, line, head, base })),
    ),
  );
}

/** The bases of a mission's proposals, by name, sorted. */
export function baseNames(proposals: readonly Proposal[]): string[] {
  return [...new Set(proposals.map((p) => p.base.displayName))].sort();
}

/** The report's sentence on what a mission's pull requests now need. */
export function narrowedWords(account: string, proposals: readonly Proposal[]): string {
  return `${account}: opens pull requests into ${list(baseNames(proposals))} as today; into any other branch, only when it picks that branch's label`;
}

export function list(names: readonly string[]): string {
  const shown = names.slice(0, 5).join(', ');
  return names.length > 5 ? `${shown}, …` : shown;
}
