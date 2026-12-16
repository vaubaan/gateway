/**
 * The trees of the plugins this release's repository carries (`release-trees.json`, written by
 * `npm run resource-tree:trees` from `plugins/*`; `release-trees.test.ts` fails until it
 * matches). The dry run plans with them: the versions the catalog publishes with the release,
 * the ones a start would install in place of the outgrown ones.
 */
import type { RiskId } from '@vaubaan/shared';

import type { ServiceTree } from './plan';
import released from './release-trees.json' with { type: 'json' };

/** The JSON form of a `ServiceTree`, sorted so the file diffs. */
export interface ServiceTreeJson {
  readonly grant: readonly string[];
  readonly levels: Readonly<Record<RiskId, readonly string[]>>;
  readonly carries: Readonly<Record<RiskId, RiskId>>;
  readonly singleResource: boolean;
  readonly names: Readonly<Record<RiskId, string>>;
}

export function treeToJson(tree: ServiceTree): ServiceTreeJson {
  const sorted = <T>(map: ReadonlyMap<string, T>) =>
    Object.fromEntries([...map].sort(([a], [b]) => a.localeCompare(b)));
  return {
    grant: [...tree.grant],
    levels: sorted(tree.levelsOf),
    carries: sorted(tree.carries),
    singleResource: tree.singleResource,
    names: sorted(tree.names ?? new Map()),
  };
}

export function treeFromJson(json: ServiceTreeJson): ServiceTree {
  return {
    grant: json.grant,
    levelsOf: new Map(Object.entries(json.levels)),
    carries: new Map(Object.entries(json.carries)),
    singleResource: json.singleResource,
    names: new Map(Object.entries(json.names)),
  };
}

export function releaseTrees(): Map<string, ServiceTree> {
  const all = released as unknown as Readonly<Record<string, ServiceTreeJson>>;
  return new Map(Object.entries(all).map(([id, json]) => [id, treeFromJson(json)]));
}
