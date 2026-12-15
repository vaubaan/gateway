/**
 * What the built-in labels "account" and "open" of an account can decide (risk model §4.7
 * "What a call reaches"), read from its plugin once, with no catalog change.
 *
 * A call goes to "account" when a slice names no item at the plugin's grant level
 * (`candidateHoldings`); to "open" when its tool touches no account data
 * (`noAccountDataTools`) and its slice names no item. A right on those labels for any
 * other permission is never consulted, so the rights cards show only these:
 *
 *   - "account": the catalog entries with a `matches` pattern a call naming no grant-level
 *     item can meet (`patternNamesGrantLevel`: no grant-level segment, or a read with a
 *     wildcard there, which a list call meets), the catch-all included when its pattern has
 *     none; and the entries the plugin's own samples touch on slices naming no grant-level
 *     item (`callNamesGrantItem`), so a classifier that drifts from its patterns still shows;
 *   - "open": the entries the samples of its no-account-data tools touch on slices naming no
 *     grant-level item (`definePlugin` already proves those samples only read).
 *
 * Both sets hold catalog entry ids (`base_id` of the explicit permissions).
 */
import type { PathsDeclaration, ServicePlugin } from '@vaubaan/plugin-sdk';
import { indexCatalog, parseSlice, risksTouchedBy } from '@vaubaan/policy-engine';
import type { RiskId, Slice } from '@vaubaan/shared';

export interface BuiltinLabelScope {
  /** The entries a call naming no grant-level item may touch: what "account" decides. */
  readonly account: ReadonlySet<RiskId>;
  /** The entries the no-account-data tools touch: what "open" decides. */
  readonly open: ReadonlySet<RiskId>;
}

type ScopedPlugin = Pick<ServicePlugin, 'catalog' | 'paths' | 'examples' | 'classify'> & {
  readonly noAccountDataTools?: readonly string[];
};

/** The names a path gives a grant-level item: its entity, and the leaves naming it. */
export function grantNamesOf(paths: Pick<PathsDeclaration, 'levels' | 'grant'>): Set<string> {
  const names = new Set<string>();
  for (const level of paths.levels) {
    if (!paths.grant.includes(level.entity)) continue;
    names.add(level.entity);
    for (const leaf of level.alsoNamedBy ?? []) names.add(leaf);
  }
  return names;
}

/** A grant name followed by a bracket matching `bracket`, somewhere on the path. */
function grantNameFollowedBy(
  slice: Slice,
  names: ReadonlySet<string>,
  bracket: (next: Slice['path'][number]) => boolean,
): boolean {
  return slice.path.some((segment, i) => {
    if (segment.kind !== 'name' || !names.has(segment.value)) return false;
    const next = slice.path[i + 1];
    return next !== undefined && bracket(next);
  });
}

/**
 * A catalog pattern no call naming no grant-level item can meet: it has a segment at the
 * grant level, and a read's bracket there is no wildcard. A read pattern `domain[*]` meets
 * the list call naming every domain (`domain[*]`), which goes to "account"; a write is never
 * listed so, and the samples catch one that is (`sampleReach`).
 */
export function patternNamesGrantLevel(pattern: Slice, names: ReadonlySet<string>): boolean {
  return grantNameFollowedBy(
    pattern,
    names,
    (next) =>
      next.kind !== 'name' &&
      (pattern.action === 'W' ||
        next.kind === 'list' ||
        (next.kind === 'ident' && !next.value.includes('*'))),
  );
}

/**
 * A call's slice naming an item at the grant level: an identifier or a list after a grant
 * name. A wildcard there (`secret[*]`, every secret) names no item a holding reaches.
 */
export function callNamesGrantItem(slice: Slice, names: ReadonlySet<string>): boolean {
  return grantNameFollowedBy(
    slice,
    names,
    (next) =>
      (next.kind === 'ident' && !next.value.includes('*')) ||
      (next.kind === 'list' && next.values.length > 0),
  );
}

/** The slices of a call the plugin's samples hold; nothing when refused or unclassified. */
export function sampleSlices(
  plugin: Pick<ServicePlugin, 'classify'>,
  tool: string,
  call: unknown,
): readonly Slice[] {
  if (typeof call !== 'object' || call === null) return [];
  const { args, resources } = call as { args?: unknown; resources?: unknown };
  if (typeof args !== 'object' || args === null) return [];
  try {
    const outcome = plugin.classify(
      tool,
      args as Record<string, unknown>,
      Array.isArray(resources) ? resources : [],
    );
    return 'slices' in outcome ? outcome.slices : [];
  } catch {
    // expected: a sample the classifier throws on says nothing of what the tool touches.
    return [];
  }
}

/**
 * The entries the plugin's samples touch on slices naming no grant-level item, split by
 * whether the tool touches no account data ("open") or not ("account").
 */
export function sampleReach(plugin: ScopedPlugin): {
  readonly account: ReadonlySet<RiskId>;
  readonly open: ReadonlySet<RiskId>;
} {
  const names = grantNamesOf(plugin.paths);
  const indexed = indexCatalog(plugin.catalog);
  const openTools = new Set(plugin.noAccountDataTools ?? []);
  const account = new Set<RiskId>();
  const open = new Set<RiskId>();
  for (const [tool, calls] of Object.entries(plugin.examples ?? {})) {
    const into = openTools.has(tool) ? open : account;
    for (const call of calls) {
      for (const slice of sampleSlices(plugin, tool, call)) {
        if (callNamesGrantItem(slice, names)) continue;
        for (const id of risksTouchedBy(slice, indexed)) into.add(id);
      }
    }
  }
  return { account, open };
}

/** The entries with a pattern that has no grant-level segment. */
export function patternReach(plugin: Pick<ScopedPlugin, 'catalog' | 'paths'>): Set<RiskId> {
  const names = grantNamesOf(plugin.paths);
  const out = new Set<RiskId>();
  for (const entry of plugin.catalog.risks) {
    const patterns = typeof entry.matches === 'string' ? [entry.matches] : entry.matches;
    if (patterns.some((p) => !patternNamesGrantLevel(parseSlice(p), names))) out.add(entry.id);
  }
  return out;
}

const scopes = new WeakMap<object, BuiltinLabelScope>();

/** What "account" and "open" can decide on an account of this plugin; read once per plugin. */
export function builtinLabelScope(plugin: ScopedPlugin): BuiltinLabelScope {
  const known = scopes.get(plugin);
  if (known) return known;
  const samples = sampleReach(plugin);
  const scope = {
    account: new Set([...patternReach(plugin), ...samples.account]),
    open: samples.open,
  };
  scopes.set(plugin, scope);
  return scope;
}
