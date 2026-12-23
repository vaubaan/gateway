/**
 * The trees of the plugins this release's repository carries (`release-trees.json`): their
 * SDK 5.x trees (grant levels, each permission's levels, `carries_rights_of`), frozen when the
 * SDK 6 plugins stopped declaring them; nothing regenerates the file. The start steps and the
 * dry run plan with them (`at-start.ts`, `dry-run.ts`): they move SDK 5 labels only.
 */
import type { RiskId } from '@vaubaan/shared';

import type { ServiceTree } from './plan';
import released from './release-trees.json' with { type: 'json' };

/** The JSON form of a `ServiceTree`. */
export interface ServiceTreeJson {
  readonly grant: readonly string[];
  readonly levels: Readonly<Record<RiskId, readonly string[]>>;
  readonly carries: Readonly<Record<RiskId, RiskId>>;
  readonly singleResource: boolean;
  readonly names: Readonly<Record<RiskId, string>>;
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
