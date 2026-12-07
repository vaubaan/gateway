/**
 * The service reference of the web interface (spec §4.2 "Services"): what
 * each shipped plugin connects to, its data model, its risk catalog, its
 * tools and its macro-actions, each risk with what every trust level gives it.
 *
 * Everything here is a read-only projection of the plugin registry — the
 * single service list. Nothing is written per service: a plugin added to
 * the registry has its page, a catalog entry added to a plugin has its card.
 * Pure: no IO, no store, no credential; the pages add the session and the
 * community validation status.
 */
import { parseSlice } from '@vaubaan/policy-engine';
import {
  labelledLevels,
  readsLabelsOnPath,
  type PluginRegistry,
  type RegisteredPlugin,
  type ServiceIcon,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';
import type {
  CredentialKind,
  DataModel,
  DataModelCardinality,
  DataModelEntity,
  Gate,
  MacroAction,
  McpToolDeclaration,
  RateLimit,
  RiskEntry,
  RiskId,
  Slice,
  SliceSegment,
} from '@vaubaan/shared';
import { parseRiskId } from '@vaubaan/shared/risk-id';

import {
  enumerateCatalog,
  groupVariants,
  patternsOf,
  RISK_KIND_GROUPS,
  type RiskFamily,
} from '../missions/catalog-view';
import {
  expandMacroAction,
  macroActionsOf,
  TRUST_LEVELS,
  type Row,
  type TrustLevel,
} from '../missions/macro-actions';
import { RISK_KINDS, type RiskKind } from '@vaubaan/policy-engine';

import { alphabetical } from '../alphabetical';
import { type CatalogRisk } from '../missions/model';
import { macroActionAnchor, riskAnchor } from './links';
import { hasSeveralPlanes, OTHER_PLANE, planesOfPatterns, planesOfToolName } from './planes';

// ─────────────────────────────────────────────────────────────────────────────
// The index: one card per shipped plugin
// ─────────────────────────────────────────────────────────────────────────────

export interface ServiceCounts {
  /** Catalog entries (the fallback included). */
  readonly risks: number;
  /** Explicit ids: an env-scoped entry counts once per environment. */
  readonly risk_ids: number;
  /** The catalog's macro-actions, "Anything else" not counted. */
  readonly macro_actions: number;
  readonly tools: number;
}

export interface ServiceCard {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  /** One line: what it connects to. */
  readonly description: string | null;
  /** The service's mark, path and colour (`serviceIconOf`); `null` when the plugin declares no icon. */
  readonly icon: ServiceIcon | null;
  /** The primary way of connecting. */
  readonly credential_kind: CredentialKind;
  readonly counts: ServiceCounts;
  /** The planes of the data model, declaration order (`db`, `storage`, …). */
  readonly plane_slugs: readonly string[];
  /** Every environment an entry of the catalog can be accepted in, catalog order. */
  readonly envs: readonly string[];
}

function countsOf({ plugin }: RegisteredPlugin, risks: readonly CatalogRisk[]): ServiceCounts {
  return {
    risks: plugin.catalog.risks.length,
    risk_ids: risks.length,
    macro_actions: plugin.catalog.macro_actions?.length ?? 0,
    tools: plugin.tools.length,
  };
}

/** Every environment the catalog names, in the order it first names them. */
function catalogEnvs(entries: readonly RiskEntry[]): string[] {
  return [...new Set(entries.flatMap((entry) => entry.acceptable_in_envs ?? []))];
}

function cardOf(registered: RegisteredPlugin, risks: readonly CatalogRisk[]): ServiceCard {
  const { plugin } = registered;
  return {
    id: plugin.id,
    name: plugin.displayName,
    version: plugin.version,
    description: plugin.description ?? null,
    // `serviceIconOf` of the SDK, spelled out: this module reaches a client
    // component (service-view imports a note from it), and a value import of
    // the SDK would pull the server-only packages behind it into the browser.
    icon: plugin.icon ? { path: plugin.icon, color: plugin.iconColor ?? null } : null,
    credential_kind: plugin.credential.kind,
    counts: countsOf(registered, risks),
    plane_slugs: plugin.dataModel.planes.map((plane) => plane.slug),
    envs: catalogEnvs(plugin.catalog.risks),
  };
}

/** The shipped plugins, alphabetical by name. */
export function serviceCards(registry: PluginRegistry): ServiceCard[] {
  return alphabetical(
    registry
      .all()
      .map((registered) => cardOf(registered, enumerateCatalog(registered.plugin.catalog))),
    (card) => card.name,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// The data model as a tree
// ─────────────────────────────────────────────────────────────────────────────

/** How a cardinality reads (risk model §2.1). */
export const CARDINALITY_WORDS: Readonly<Record<DataModelCardinality, string>> = {
  one: 'exactly one, named',
  bounded: 'a finite, known set',
  unbounded: 'an unknown number, possibly all',
};

export interface EntityNode {
  readonly name: string;
  readonly description: string;
  readonly cardinalities: readonly DataModelCardinality[];
  /** A label sits on this entity, the service's or a person's (`paths`). */
  readonly carries_labels: boolean;
  readonly children: readonly EntityNode[];
}

export interface PlaneTree {
  readonly slug: string;
  readonly description: string | null;
  readonly roots: readonly EntityNode[];
  readonly entity_count: number;
}

function nodeOf(
  entity: DataModelEntity,
  all: readonly DataModelEntity[],
  labelled: ReadonlySet<string>,
): EntityNode {
  return {
    name: entity.name,
    description: entity.description,
    cardinalities: entity.cardinalities,
    carries_labels: labelled.has(entity.name),
    children: all
      .filter((e) => e.parent === entity.name)
      .map((child) => nodeOf(child, all, labelled)),
  };
}

/**
 * Each plane as a containment tree, declaration order kept among siblings; `labelled`
 * names the entities a label sits on (`labelledLevels` of the plugin's `paths`).
 */
export function dataModelTrees(model: DataModel, labelled: ReadonlySet<string>): PlaneTree[] {
  return model.planes.map((plane) => ({
    slug: plane.slug,
    description: plane.description ?? null,
    roots: plane.entities
      .filter((entity) => entity.parent === null)
      .map((entity) => nodeOf(entity, plane.entities, labelled)),
    entity_count: plane.entities.length,
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// The environment: who carries it, where a call gets it from
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Where the environment of a call comes from (risk model §6): the call itself
 * (the plugin derives it), the label the account owner puts on the
 * resource, or nowhere because no risk of the catalog depends on it.
 */
export type EnvironmentSource = 'call' | 'resource-label' | 'none';

export interface EnvironmentReference {
  readonly source: EnvironmentSource;
  /** Every environment an entry of the catalog can be accepted in, catalog order. */
  readonly envs: readonly string[];
  /** `plane.entity` of each level a label sits on (`paths`: service and user labels). */
  readonly carriers: readonly string[];
  /** The rule in one or two sentences. */
  readonly explanation: string;
}

const ENVIRONMENT_EXPLANATIONS: Readonly<Record<EnvironmentSource, string>> = {
  call: 'The environment is read from each call: the plugin derives it from what the call names, whatever label the resource carries. A permission tied to an environment is held once per environment, and a call counts against the one it touches.',
  'resource-label':
    'The environment is the label the owner of the account puts on each resource. A permission tied to an environment is held once per label, and is refused on a resource that has no label or a label the permission does not list.',
  none: 'No permission of this service depends on an environment: each is held once, whatever the resource.',
};

/** `plane.entity` of each level the plugin's labels sit on, service's or person's. */
function labelCarriers(plugin: ServicePlugin): string[] {
  const labelled = new Set(labelledLevels(plugin.paths));
  return plugin.dataModel.planes.flatMap((plane) =>
    plane.entities.filter((e) => labelled.has(e.name)).map((e) => `${plane.slug}.${e.name}`),
  );
}

function environmentOf({ plugin }: RegisteredPlugin): EnvironmentReference {
  const envs = catalogEnvs(plugin.catalog.risks);
  const source: EnvironmentSource =
    envs.length === 0 ? 'none' : readsLabelsOnPath(plugin.paths) ? 'call' : 'resource-label';
  return {
    source,
    envs,
    carriers: labelCarriers(plugin),
    explanation: ENVIRONMENT_EXPLANATIONS[source],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// A slice pattern in plain words
// ─────────────────────────────────────────────────────────────────────────────

function qualifierWords(segment: Exclude<SliceSegment, { kind: 'name' }>): string {
  switch (segment.kind) {
    case 'wild-one':
      return 'any one';
    case 'wild-rec':
      return 'any';
    case 'ident':
      return segment.value;
    case 'list':
      return segment.values.join(', ');
  }
}

/** `repo[**].branch[main,master].file[**]` → `repo (any) › branch (main, master) › file (any)`. */
function pathWords(path: Slice['path']): string {
  const parts: string[] = [];
  for (const segment of path) {
    if (segment.kind === 'name') {
      parts.push(segment.value);
      continue;
    }
    const words = qualifierWords(segment);
    const last = parts.length - 1;
    // A qualifier follows the name it qualifies; one with no name before it stands alone.
    if (last >= 0 && !parts[last]?.endsWith(')')) parts[last] = `${parts[last]} (${words})`;
    else parts.push(segment.kind === 'wild-rec' ? 'anything below' : `(${words})`);
  }
  return parts.join(' › ');
}

/**
 * What a catalog pattern matches, in words: the action, then the path over
 * the data model with each identifier in parentheses. A mechanical reading of
 * the pattern — nothing is added that the pattern does not say. A pattern that
 * does not parse is returned as it is written.
 */
export function describePattern(pattern: string): string {
  let slice: Slice;
  try {
    slice = parseSlice(pattern);
  } catch {
    // expected: a pattern that does not parse is shown as written (see the doc comment)
    return pattern;
  }
  const action = slice.action === 'R' ? 'Read' : 'Write';
  const [only] = slice.path;
  if (slice.path.length === 1 && only?.kind === 'wild-rec') {
    return `${action} anything in ${slice.service}`;
  }
  return `${action}: ${pathWords(slice.path)}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// The risk catalog
// ─────────────────────────────────────────────────────────────────────────────

export interface PatternReference {
  /** The slice pattern as the catalog writes it. */
  readonly pattern: string;
  readonly words: string;
}

/** One catalog entry: what a human reads before accepting it. */
export interface RiskReference extends RiskFamily {
  readonly anchor: string;
  /** The kind of its worst variant (read, write, destructive): where the entry is listed. */
  readonly kind: RiskKind;
  /** Accepted per environment (`acceptable_in_envs`), or once for the account. */
  readonly env_scoped: boolean;
  readonly envs: readonly string[];
  /** True when at least one environment changes an axis of the vector. */
  readonly vector_varies: boolean;
  readonly patterns: readonly PatternReference[];
  readonly replaced_by: RiskId | null;
  readonly rate_ceiling_per_minute: number | null;
  /** The planes of the data model its patterns reach (`planes.ts`); `['other']` when none. */
  readonly planes: readonly string[];
  /** The macro-action it belongs to; `null` for a retired entry, in none. */
  readonly macro_action: MacroActionTag | null;
  /** Per trust level, what each variant gets there, variant order. */
  readonly at_trust_level: Readonly<Record<TrustLevel, readonly TrustLevelCell[]>>;
}

/** A macro-action as a risk names it: enough to print its tag and link to it. */
export interface MacroActionTag {
  readonly id: string;
  readonly label: string;
  readonly anchor: string;
}

/** What one variant of a risk gets at one trust level: its line, or `null` when the trust level leaves it out. */
export interface TrustLevelCell {
  readonly risk: CatalogRisk;
  /** The row of the variant: what chose the gate of its line. */
  readonly row: Row;
  readonly line: {
    readonly quota: number;
    readonly rate_limit: RateLimit;
    readonly gate: Gate;
  } | null;
}

export interface RiskReferenceGroup {
  readonly kind: RiskKind;
  readonly title: string;
  readonly hint: string;
  readonly entries: readonly RiskReference[];
}

/** What an entry is read against, besides itself: the model and the macro-actions. */
interface CatalogContext {
  readonly model: DataModel;
  readonly macroActions: readonly MacroActionReference[];
  /** Per explicit id, per trust level: its line, `null` when left out. */
  readonly cells: ReadonlyMap<RiskId, Readonly<Record<TrustLevel, TrustLevelCell['line']>>>;
}

function worstKind(variants: readonly CatalogRisk[]): RiskKind {
  const ranks = variants.map((risk) => RISK_KINDS.indexOf(risk.kind));
  return RISK_KINDS[Math.max(0, ...ranks)] ?? 'write';
}

function riskReferenceOf(
  entry: RiskEntry,
  family: RiskFamily,
  context: CatalogContext,
): RiskReference {
  return {
    planes: planesOfPatterns(context.model, patternsOf(entry)),
    macro_action: (() => {
      const action = context.macroActions.find((candidate) =>
        candidate.risk_ids.includes(entry.id),
      );
      return action ? { id: action.id, label: action.label, anchor: action.anchor } : null;
    })(),
    at_trust_level: Object.fromEntries(
      TRUST_LEVELS.map((trustLevel) => [
        trustLevel,
        family.variants.map((risk) => ({
          risk,
          row: risk.row,
          line: context.cells.get(risk.risk_id)?.[trustLevel] ?? null,
        })),
      ]),
    ) as Record<TrustLevel, TrustLevelCell[]>,
    ...family,
    anchor: riskAnchor(entry.id),
    kind: worstKind(family.variants),
    env_scoped: family.variants.some((risk) => risk.env !== null),
    envs: family.variants.flatMap((risk) => (risk.env === null ? [] : [risk.env])),
    vector_varies: Object.keys(entry.vector_overrides ?? {}).length > 0,
    patterns: patternsOf(entry).map((pattern) => ({ pattern, words: describePattern(pattern) })),
    replaced_by: entry.replaced_by ?? null,
    rate_ceiling_per_minute: entry.infra_limits?.calls_per_minute_max ?? null,
  };
}

/**
 * The catalog as the reference lists it: reads, writes, irreversible writes.
 * Unlike the editor's `groupByKind`, an entry is never split: it is listed
 * once, under the kind of its worst variant, so its anchor is unique.
 */
function riskGroupsOf(
  entries: readonly RiskEntry[],
  risks: readonly CatalogRisk[],
  context: CatalogContext,
): RiskReferenceGroup[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const references = groupVariants(risks).flatMap((family) => {
    const entry = byId.get(family.base_id);
    return entry ? [riskReferenceOf(entry, family, context)] : [];
  });
  return RISK_KINDS.map((kind) => ({
    kind,
    ...RISK_KIND_GROUPS[kind],
    entries: references.filter((reference) => reference.kind === kind),
  })).filter((group) => group.entries.length > 0);
}

// ─────────────────────────────────────────────────────────────────────────────
// Macro-actions, at every trust level
// ─────────────────────────────────────────────────────────────────────────────

export interface MacroActionReference {
  readonly id: string;
  readonly anchor: string;
  readonly label: string;
  readonly description: string;
  /** Its catalog entries, unqualified, catalog order. */
  readonly risk_ids: readonly RiskId[];
}

/**
 * Every macro-action against the whole catalog, every environment reached and
 * every risk held: what each trust level writes for each explicit id. What a mission
 * gets is this bounded by the creator's authority and by the resources
 * selected.
 */
function trustLevelCellsOf(
  actions: readonly MacroAction[],
  risks: readonly CatalogRisk[],
): Map<RiskId, Record<TrustLevel, TrustLevelCell['line']>> {
  const whole = {
    risks,
    authority: risks.map((risk) => risk.risk_id),
    derives_env: true,
  };
  const cells = new Map<RiskId, Record<TrustLevel, TrustLevelCell['line']>>();
  for (const action of actions) {
    for (const trustLevel of TRUST_LEVELS) {
      const { lines, left_out } = expandMacroAction(whole, action, trustLevel, []);
      for (const line of lines) {
        const row = cells.get(line.risk_id) ?? { careful: null, trusting: null, autonomous: null };
        row[trustLevel] = { quota: line.quota, rate_limit: line.rate_limit, gate: line.gate };
        cells.set(line.risk_id, row);
      }
      for (const out of left_out) {
        if (!cells.has(out.risk_id)) {
          cells.set(out.risk_id, { careful: null, trusting: null, autonomous: null });
        }
      }
    }
  }
  return cells;
}

function macroActionReferenceOf(action: MacroAction): MacroActionReference {
  return {
    id: action.id,
    anchor: macroActionAnchor(action.id),
    label: action.label,
    description: action.description,
    risk_ids: action.entries.map((entry) => entry.risk_id),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tools
// ─────────────────────────────────────────────────────────────────────────────

export interface ToolReference {
  readonly name: string;
  readonly description: string;
  readonly required: readonly string[];
  readonly optional: readonly string[];
  /** The plane its name files it under (`planes.ts`); `['other']` when the name says none. */
  readonly planes: readonly string[];
}

function toolReferenceOf(tool: McpToolDeclaration, model: DataModel): ToolReference {
  const required = tool.inputSchema.required ?? [];
  return {
    planes: planesOfToolName(model, tool.name),
    name: tool.name,
    description: tool.description,
    required,
    optional: Object.keys(tool.inputSchema.properties ?? {}).filter(
      (name) => !required.includes(name),
    ),
  };
}

/**
 * Why the reference does not say which risks a tool touches: the plugin
 * classifies a call from its arguments (the branch written, the environment
 * named, one row or all of them), and declares no static tool-to-risk table.
 * The page says so instead of guessing.
 */
export const TOOL_RISKS_NOTE =
  'Which permissions a call needs depends on its arguments: the same tool can need a mild one on one resource and a severe one on another, and the plugin decides call by call. A plugin declares no table of the permissions of each tool, so none is shown here; the list of permissions is the complete list of what any call can need. For the same reason an agent is listed every tool of the services its mission uses, and a listed tool can still be refused when it is called: what a given mission can call is answered precisely by the catalog endpoint of the execution door, not by the tool list.';

// ─────────────────────────────────────────────────────────────────────────────
// The whole page
// ─────────────────────────────────────────────────────────────────────────────

export interface ServiceReference extends ServiceCard {
  /** The plain-words paragraph (`ServicePlugin.summary`); `null` when the plugin ships none. */
  readonly summary: string | null;
  readonly docs_url: string | null;
  readonly catalog_version: number | null;
  readonly catalog_date: string | null;
  readonly planes: readonly PlaneTree[];
  /**
   * The planes a reader can slice the page by, with what each holds; empty
   * when the model has one plane only (no plane control is then shown).
   * `other` comes last, and only when something is filed there.
   */
  readonly plane_filters: readonly PlaneFilter[];
  readonly environment: EnvironmentReference;
  readonly risk_groups: readonly RiskReferenceGroup[];
  /** The macro-actions a creator ticks, "Anything else" last. */
  readonly macro_actions: readonly MacroActionReference[];
  readonly tools: readonly ToolReference[];
}

export interface PlaneFilter {
  readonly slug: string;
  readonly description: string | null;
  /** Catalog entries and tools filed under this plane. */
  readonly risks: number;
  readonly tools: number;
}

/** How the page explains the `other` plane, and how tools are filed. */
export const OTHER_PLANE_NOTE =
  'The parts of a service: a permission is filed under the part of the first thing its pattern names that one part alone declares. A tool declares no pattern: it is filed under a part only when its name contains the name of such a thing. Whatever names none — a permission over the whole service, a tool whose name says nothing — is under "other" rather than guessed.';

function planeFiltersOf(
  model: DataModel,
  groups: readonly RiskReferenceGroup[],
  tools: readonly ToolReference[],
): PlaneFilter[] {
  if (!hasSeveralPlanes(model)) return [];
  const entries = groups.flatMap((group) => group.entries);
  const filterOf = (slug: string, description: string | null): PlaneFilter => ({
    slug,
    description,
    risks: entries.filter((entry) => entry.planes.includes(slug)).length,
    tools: tools.filter((tool) => tool.planes.includes(slug)).length,
  });
  const other = filterOf(OTHER_PLANE, null);
  return [
    ...model.planes.map((plane) => filterOf(plane.slug, plane.description ?? null)),
    ...(other.risks + other.tools > 0 ? [other] : []),
  ];
}

export function serviceReferenceOf(registered: RegisteredPlugin): ServiceReference {
  const { plugin } = registered;
  const risks = enumerateCatalog(plugin.catalog);
  const model = plugin.dataModel;
  const actions = macroActionsOf(plugin.catalog);
  const macroActions = actions.map(macroActionReferenceOf);
  const cells = trustLevelCellsOf(actions, risks);
  const riskGroups = riskGroupsOf(plugin.catalog.risks, risks, {
    model,
    macroActions,
    cells,
  });
  const tools = plugin.tools.map((tool) => toolReferenceOf(tool, model));
  return {
    ...cardOf(registered, risks),
    summary: plugin.summary ?? null,
    docs_url: plugin.docsUrl ?? null,
    catalog_version: plugin.catalog.catalog_version ?? null,
    catalog_date: plugin.catalog.catalog_date ?? null,
    planes: dataModelTrees(model, new Set(labelledLevels(plugin.paths))),
    plane_filters: planeFiltersOf(model, riskGroups, tools),
    environment: environmentOf(registered),
    risk_groups: riskGroups,
    macro_actions: macroActions,
    tools,
  };
}

/** The reference of one service, or `null` when no plugin has that id. */
export function serviceReference(
  registry: PluginRegistry,
  serviceId: string,
): ServiceReference | null {
  const registered = registry.get(serviceId);
  return registered ? serviceReferenceOf(registered) : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Explaining the risks of an existing policy
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Looks up the catalog row of any explicit risk id, for the pages that list a
 * persisted policy (a mission, a share). Each service's catalog is enumerated
 * once. `null` for an id no shipped catalog declares: the page then shows the
 * bare id.
 */
export function riskExplainer(registry: PluginRegistry): (riskId: RiskId) => CatalogRisk | null {
  const cache = new Map<string, ReadonlyMap<RiskId, CatalogRisk>>();
  return (riskId) => {
    const service = parseRiskId(riskId)?.service;
    if (!service) return null;
    let rows = cache.get(service);
    if (!rows) {
      const registered = registry.get(service);
      rows = new Map(
        (registered ? enumerateCatalog(registered.plugin.catalog) : []).map((risk) => [
          risk.risk_id,
          risk,
        ]),
      );
      cache.set(service, rows);
    }
    return rows.get(riskId) ?? null;
  };
}

/**
 * Whether a resource of this service needs an environment label: its catalog names
 * environments and its plugin does not read the environment from the call itself.
 */
export function needsEnvLabels(registry: PluginRegistry, service: string): boolean {
  const plugin = registry.get(service)?.plugin;
  if (!plugin || readsLabelsOnPath(plugin.paths)) return false;
  return enumerateCatalog(plugin.catalog).some((risk) => risk.env !== null);
}
