/**
 * `definePlugin` — validate a plugin definition once, at module load.
 *
 * ADR : docs/decisions/plugin-contract-and-credential-spec.md.
 *
 * A plugin that passes `definePlugin` is well-formed by construction : id
 * grammar, semver, tool prefixes, catalog service, data-model integrity,
 * macro-actions, credential spec. The registry repeats nothing of this ; it only
 * checks what spans several plugins (unique ids, unique tool names).
 */

import { creatingToolsOf, declaresSdk6, sdk6Issues } from './sdk6-declaration.ts';
import {
  isServiceId,
  ROOT_LEVEL,
  toolPrefixFor,
  validateDataModel,
  type Resource,
} from '@vaubaan/shared';

import { levelIssues, semanticIssues } from './catalog-rules.ts';
import { levelFindings } from './level-proof.ts';
import {
  CREDENTIAL_SENTENCE_MAX_LENGTH,
  credentialSpecIssues,
  isSentence,
  type ToolWrites,
} from './credential-issues.ts';
import { accountSettingsIssues } from './account-settings.ts';
import { catalogPathIssues } from './data-model-paths.ts';
import { pathsIssues, qualifierIssues, strayQualifiers } from './paths-issues.ts';
import { isList, isRecord } from './guards.ts';
import type { ServicePlugin } from './plugin.ts';

/** Semver 2.0, pre-release allowed, no build metadata. */
export const PLUGIN_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** Upper bound of `ServicePlugin.summary` : a paragraph, not a handbook. */
export const PLUGIN_SUMMARY_MAX_LENGTH = 600;

import { HEX_COLOUR_PATTERN, SVG_PATH_DATA_PATTERN } from './mark.ts';

export { HEX_COLOUR_PATTERN, SVG_PATH_DATA_PATTERN };

/** Upper bound of one `ServicePlugin.toolTitles` entry : a headline, not a description. */
export const TOOL_TITLE_MAX_LENGTH = 60;

export class PluginDefinitionError extends Error {
  constructor(
    readonly pluginId: string,
    readonly issues: readonly string[],
  ) {
    super(`Invalid plugin definition '${pluginId}':\n  - ${issues.join('\n  - ')}`);
    this.name = 'PluginDefinitionError';
  }
}

/**
 * Every issue with a definition. Empty array = well-formed. Pure. One rule set:
 * what `definePlugin` checks at build is what a host requires of a build it loads.
 */
export function pluginIssues(plugin: ServicePlugin): string[] {
  const issues = structuralPluginIssues(plugin);
  return [...issues, ...levelProofIssues(plugin, issues)];
}

function structuralPluginIssues(plugin: ServicePlugin): string[] {
  return [
    ...identityIssues(plugin),
    ...toolIssues(plugin),
    ...toolTitleIssues(plugin),
    ...secretArgumentIssues(plugin),
    ...dataModelIssues(plugin),
    ...(dataModelIssues(plugin).length === 0 ? pathsIssues(plugin) : []),
    // A catalog's qualifiers are read against `paths` once there is one to read.
    ...(isRecord(plugin.paths) ? strayQualifiers(plugin) : []).map(
      (stray) => `catalog: ${stray}: only a service label of paths.serviceLabels qualifies a risk`,
    ),
    ...(isRecord(plugin.paths) ? qualifierIssues(plugin) : []).map((issue) => `catalog: ${issue}`),
    ...catalogIssues(plugin),
    ...credentialSpecIssues(plugin.credential, declaredToolNames(plugin), toolWrites(plugin)),
    ...accountSettingsIssues(plugin.accountSettings),
    ...settingFieldClashes(plugin),
    ...hookIssues(plugin),
    ...retiredTokenHandoutIssues(plugin),
    ...resourceCreatingToolIssues(plugin),
    ...resourceRevealingToolIssues(plugin),
    ...(Object.hasOwn(plugin, 'noAccountDataTools') ? [RETIRED_NO_ACCOUNT_DATA_TOOLS] : []),
    ...gitRemoteIssues(plugin),
    ...toolReasonIssues(plugin.unboundTools, declaredToolNames(plugin), 'unboundTools'),
    ...excludedToolIssues(plugin),
    ...sampleIssues(plugin.examples, declaredToolNames(plugin)),
    ...sdk6Issues(plugin, declaredToolNames(plugin)),
  ];
}

/**
 * The level proof (`levelFindings`, SDK 5.0.0) on a plugin that declares examples, once the
 * rest holds: its catalog, paths and samples are sound, so the proof reads what it expects.
 */
function levelProofIssues(plugin: ServicePlugin, earlier: readonly string[]): string[] {
  if (earlier.length > 0 || plugin.examples === undefined) return [];
  // Examples may be partial here (the kit's assertion and the shipped-plugins test require
  // them whole): only a permission landing off its level is refused.
  return levelFindings(plugin, plugin.examples, { requireEveryRisk: false }).map(
    (m) => `levels: ${m}`,
  );
}

/**
 * Which tools write, as their samples classify (`examples`): a tool writes
 * when one of its samples yields a `W` slice, and only reads when its samples
 * classify and none does. The git remote's push writes, its fetch reads. A
 * tool without a sample that classifies is left out: nothing is said of it.
 * A `read-write` grant whose tools all only read is refused on this.
 */
export function toolWrites(
  plugin: Pick<ServicePlugin, 'examples' | 'classify' | 'gitRemote'>,
): ToolWrites {
  const writes = new Map<string, boolean>();
  if (plugin.gitRemote) {
    writes.set(plugin.gitRemote.fetchTool, false);
    writes.set(plugin.gitRemote.pushTool, true);
  }
  if (!isRecord(plugin.examples) || typeof plugin.classify !== 'function') return writes;
  for (const [tool, calls] of Object.entries(plugin.examples)) {
    if (!isList(calls)) continue;
    for (const call of calls) {
      const slices = sampleSlices(plugin, tool, call);
      if (slices === null) continue;
      writes.set(tool, (writes.get(tool) ?? false) || slices.some((s) => s.action === 'W'));
    }
  }
  return writes;
}

/** What a plugin still declaring `noAccountDataTools` reads (SDK 5.0.0). */
export const RETIRED_NO_ACCOUNT_DATA_TOOLS =
  "noAccountDataTools: retired in SDK 5.0 with the label \"open\"; put those tools' permissions in a macro-action at level 'root' (ADR a-plugin-declares-its-resource-tree-from-root)";

/** The slices one sample classifies to; `null` when it is refused or does not classify. */
function sampleSlices(
  plugin: Pick<ServicePlugin, 'classify'>,
  tool: string,
  call: unknown,
): readonly { readonly action: string }[] | null {
  if (!isRecord(call) || !isRecord(call.args)) return null;
  const resources = isList(call.resources) ? (call.resources as Resource[]) : [];
  try {
    const outcome = plugin.classify(tool, call.args, resources);
    return 'slices' in outcome ? outcome.slices : null;
  } catch {
    // expected: a sample the classifier throws on says nothing of what the tool does.
    return null;
  }
}

/** Every tool name a plugin answers for : its MCP tools and the two tools of its git remote. */
/** A setting named like a field of the key form would be read for the other. */
function settingFieldClashes(plugin: ServicePlugin): string[] {
  const spec = plugin.credential;
  const fields = 'fields' in spec && isList(spec.fields) ? spec.fields : [];
  const names = new Set<unknown>(fields.map((field) => field.name));
  const settings: readonly unknown[] = isList(plugin.accountSettings) ? plugin.accountSettings : [];
  return settings
    .map((setting) => (isRecord(setting) ? setting.name : undefined))
    .filter((name) => typeof name === 'string' && names.has(name))
    .map((name) => `accountSettings: '${String(name)}' is also a field of the key form`);
}

export function declaredToolNames(plugin: Pick<ServicePlugin, 'tools' | 'gitRemote'>): Set<string> {
  const names = new Set<string>(isList(plugin.tools) ? plugin.tools.map((t) => t?.name) : []);
  if (plugin.gitRemote) {
    names.add(plugin.gitRemote.fetchTool);
    names.add(plugin.gitRemote.pushTool);
  }
  return names;
}

/**
 * The git remote's two tools carry the plugin's prefix, are distinct, and are
 * NOT MCP tools : listed in `tools`, an agent could call the push tool with
 * arguments of its own instead of the host's review.
 */
function gitRemoteIssues(plugin: ServicePlugin): string[] {
  const remote: unknown = plugin.gitRemote;
  if (remote === undefined) return [];
  if (!isRecord(remote)) return ['gitRemote: expected an object when present'];
  const issues: string[] = [];
  const prefix = typeof plugin.id === 'string' ? toolPrefixFor(plugin.id) : '';
  const mcp = new Set(isList(plugin.tools) ? plugin.tools.map((t) => t?.name) : []);
  for (const key of ['fetchTool', 'pushTool'] as const) {
    const name = remote[key];
    if (typeof name !== 'string' || !name.startsWith(prefix) || name.length === prefix.length) {
      issues.push(`gitRemote.${key} must be a tool name starting with '${prefix}'`);
      continue;
    }
    if (mcp.has(name)) issues.push(`gitRemote.${key} '${name}' must not be an MCP tool`);
  }
  if (remote.fetchTool === remote.pushTool) {
    issues.push('gitRemote.fetchTool and gitRemote.pushTool must differ');
  }
  for (const fn of ['repositoryOf', 'upstream', 'review'] as const) {
    if (typeof remote[fn] !== 'function') issues.push(`gitRemote.${fn}: expected a function`);
  }
  const risks = new Set((plugin.catalog?.risks ?? []).map((r) => r.id));
  const pushRisks: readonly unknown[] = Array.isArray(remote.pushRisk)
    ? remote.pushRisk
    : [remote.pushRisk];
  for (const risk of pushRisks.length > 0 ? pushRisks : [undefined]) {
    if (typeof risk !== 'string' || !risks.has(risk)) {
      issues.push(`gitRemote.pushRisk '${String(risk)}' is not a risk of the catalog`);
    }
  }
  const abilities: unknown = remote.abilities;
  if (abilities !== undefined) {
    if (!isList(abilities)) issues.push('gitRemote.abilities: expected a list when present');
    else
      abilities.forEach((ability, i) => {
        if (!isRecord(ability) || typeof ability.words !== 'string' || ability.words === '') {
          issues.push(`gitRemote.abilities[${i}]: expected { risk_id, words }`);
        } else if (typeof ability.risk_id !== 'string' || !risks.has(ability.risk_id)) {
          issues.push(
            `gitRemote.abilities[${i}].risk_id '${String(ability.risk_id)}' is not a risk of the catalog`,
          );
        }
      });
  }
  return issues;
}

/**
 * `tokenHandouts` is retired (owner decision of 2026-10-31, spec §2.4): no
 * tool hands the agent a service token. A plugin that still declares one is
 * refused, rather than loaded with a tool nothing gates any more.
 */
function retiredTokenHandoutIssues(plugin: ServicePlugin): string[] {
  return Object.hasOwn(plugin, 'tokenHandouts') ? [RETIRED_TOKEN_HANDOUTS_ISSUE] : [];
}

/** What a plugin that still declares `tokenHandouts` reads. */
export const RETIRED_TOKEN_HANDOUTS_ISSUE =
  'tokenHandouts: retired, no tool may hand the agent a service token (spec §2.4) ; remove the key and route the work through the gateway';

function identityIssues(plugin: ServicePlugin): string[] {
  const issues: string[] = [];
  if (typeof plugin.id !== 'string' || !isServiceId(plugin.id)) {
    issues.push(`id: expected a lowercase slug such as 'github' or 'cloudflare-dns'`);
  }
  if (typeof plugin.displayName !== 'string' || plugin.displayName.trim().length === 0) {
    issues.push('displayName: expected a non-empty string');
  }
  if (typeof plugin.version !== 'string' || !PLUGIN_VERSION_PATTERN.test(plugin.version)) {
    issues.push(`version: expected semver (MAJOR.MINOR.PATCH), got '${String(plugin.version)}'`);
  }
  if (plugin.icon !== undefined) {
    if (typeof plugin.icon !== 'string' || !SVG_PATH_DATA_PATTERN.test(plugin.icon)) {
      issues.push('icon: expected the path data of one SVG path (`M…`) when present');
    }
  }
  if (plugin.iconColor !== undefined) {
    if (typeof plugin.iconColor !== 'string' || !HEX_COLOUR_PATTERN.test(plugin.iconColor)) {
      issues.push('iconColor: expected a colour as `#RRGGBB` when present');
    }
  }
  if (plugin.summary !== undefined) {
    if (typeof plugin.summary !== 'string' || plugin.summary.trim().length === 0) {
      issues.push('summary: expected a non-empty string when present');
    } else if (plugin.summary.length > PLUGIN_SUMMARY_MAX_LENGTH) {
      issues.push(`summary: expected at most ${PLUGIN_SUMMARY_MAX_LENGTH} characters`);
    }
  }
  if (plugin.manualRevocation !== undefined) {
    if (typeof plugin.manualRevocation !== 'string' || plugin.manualRevocation.trim() === '') {
      issues.push('manualRevocation: expected a non-empty string when present');
    } else if (plugin.manualRevocation.length > PLUGIN_MANUAL_REVOCATION_MAX_LENGTH) {
      issues.push(
        `manualRevocation: expected at most ${PLUGIN_MANUAL_REVOCATION_MAX_LENGTH} characters`,
      );
    }
  }
  if (plugin.revoke !== undefined && typeof plugin.revoke !== 'function') {
    issues.push('revoke: expected a function when present');
  }
  return issues;
}

/** Upper bound of `ServicePlugin.manualRevocation` : a sentence or two. */
export const PLUGIN_MANUAL_REVOCATION_MAX_LENGTH = 400;

function toolIssues(plugin: ServicePlugin): string[] {
  if (!isList(plugin.tools)) return ['tools: expected a list of McpToolDeclaration'];
  if (typeof plugin.id !== 'string') return [];
  const issues: string[] = [];
  const prefix = toolPrefixFor(plugin.id);
  const seen = new Set<string>();
  plugin.tools.forEach((tool: unknown, i) => {
    // A definition may come from untyped code : a malformed entry is an
    // issue like any other, not a TypeError that hides the rest.
    if (!isRecord(tool) || typeof tool.name !== 'string') {
      issues.push(`tools[${i}].name: expected a string`);
      return;
    }
    const name = tool.name;
    if (!name.startsWith(prefix) || name.length === prefix.length) {
      issues.push(`tools[${i}].name '${name}' must start with '${prefix}'`);
    }
    if (seen.has(name)) issues.push(`tools[${i}].name '${name}' is declared twice`);
    seen.add(name);
    if (!isRecord(tool.inputSchema) || tool.inputSchema.type !== 'object')
      issues.push(`tools[${i}].inputSchema.type must be 'object'`);
  });
  return issues;
}

/**
 * `resourceCreatingTools` names MCP tools of the plugin, once each : the host
 * runs discovery after a successful call of one of them, so a name that is not
 * a tool would silently trigger nothing. A plugin that declares it reads the
 * created resource from the answer (`createdResources`).
 */
function resourceCreatingToolIssues(plugin: ServicePlugin): string[] {
  const declared: unknown = plugin.resourceCreatingTools;
  const reader: unknown = plugin.createdResources;
  if (reader !== undefined && typeof reader !== 'function') {
    return ['createdResources: expected a function when present'];
  }
  if (declared === undefined) return [];
  if (!isList(declared) || declared.length === 0) {
    return ['resourceCreatingTools: expected a non-empty list of tool names when present'];
  }
  const mcp = new Set(isList(plugin.tools) ? plugin.tools.map((t) => t?.name) : []);
  const issues: string[] = [];
  // The host adds what a creating call made to the mission that made it, read
  // from the call's answer (ADR created-resources-join-the-mission).
  if (reader === undefined) {
    issues.push(
      'createdResources: required when resourceCreatingTools is declared (read the created resource from the answer)',
    );
  }
  const seen = new Set<unknown>();
  for (const tool of declared) {
    if (typeof tool !== 'string' || !mcp.has(tool)) {
      issues.push(`resourceCreatingTools: '${String(tool)}' is not a tool of this plugin`);
    } else if (seen.has(tool)) {
      issues.push(`resourceCreatingTools: '${tool}' is listed twice`);
    }
    seen.add(tool);
  }
  return issues;
}

/**
 * `resourceRevealingTools` names MCP tools of the plugin, once each, none of
 * them a creating tool : a creating tool already triggers the discovery, and
 * its answer adds to the mission what a revealing tool's never does.
 */
function resourceRevealingToolIssues(plugin: ServicePlugin): string[] {
  const declared: unknown = plugin.resourceRevealingTools;
  if (declared === undefined) return [];
  if (!isList(declared) || declared.length === 0) {
    return ['resourceRevealingTools: expected a non-empty list of tool names when present'];
  }
  const mcp = new Set(isList(plugin.tools) ? plugin.tools.map((t) => t?.name) : []);
  const creating = new Set<unknown>(creatingToolsOf(plugin));
  const issues: string[] = [];
  const seen = new Set<unknown>();
  for (const tool of declared) {
    if (typeof tool !== 'string' || !mcp.has(tool)) {
      issues.push(`resourceRevealingTools: '${String(tool)}' is not a tool of this plugin`);
    } else if (seen.has(tool)) {
      issues.push(`resourceRevealingTools: '${tool}' is listed twice`);
    } else if (creating.has(tool)) {
      issues.push(`resourceRevealingTools: '${tool}' is a creating tool already`);
    }
    seen.add(tool);
  }
  return issues;
}

/**
 * `secretArguments` names declared tools and, for each, arguments its input
 * schema declares : a masked name that is not an argument would mask nothing.
 */
function secretArgumentIssues(plugin: ServicePlugin): string[] {
  const masks: unknown = plugin.secretArguments;
  if (masks === undefined) return [];
  if (!isRecord(masks))
    return ['secretArguments: expected an object keyed by tool name when present'];
  const issues: string[] = [];
  const tools = isList(plugin.tools) ? plugin.tools : [];
  for (const [tool, names] of Object.entries(masks)) {
    const declared = tools.find((t) => t?.name === tool);
    if (!declared) {
      issues.push(`secretArguments['${tool}'] is not a tool of this plugin`);
      continue;
    }
    if (!Array.isArray(names) || names.length === 0) {
      issues.push(`secretArguments['${tool}']: expected a non-empty list of argument names`);
      continue;
    }
    const properties = declared.inputSchema.properties ?? {};
    for (const name of names) {
      if (typeof name !== 'string' || !Object.hasOwn(properties, name)) {
        issues.push(`secretArguments['${tool}']: '${String(name)}' is not an argument of the tool`);
      }
    }
  }
  return issues;
}

/**
 * A title names a declared tool and reads as a headline : a few words, sentence
 * case, no final period. Which tools have one is the plugin's choice.
 */
function toolTitleIssues(plugin: ServicePlugin): string[] {
  const titles: unknown = plugin.toolTitles;
  if (titles === undefined) return [];
  if (!isRecord(titles)) return ['toolTitles: expected an object keyed by tool name when present'];
  const tools = declaredToolNames(plugin);
  const issues: string[] = [];
  for (const [tool, title] of Object.entries(titles)) {
    if (!tools.has(tool)) issues.push(`toolTitles['${tool}'] is not a tool of this plugin`);
    if (typeof title !== 'string' || title.trim().length === 0) {
      issues.push(`toolTitles['${tool}']: expected a non-empty string`);
      continue;
    }
    if (title !== title.trim() || /\s{2,}|[\r\n]/.test(title)) {
      issues.push(`toolTitles['${tool}']: expected a single line without surrounding spaces`);
    }
    if (title.length > TOOL_TITLE_MAX_LENGTH) {
      issues.push(`toolTitles['${tool}']: expected at most ${TOOL_TITLE_MAX_LENGTH} characters`);
    }
    if (/[.!]$/.test(title)) issues.push(`toolTitles['${tool}']: a title has no final period`);
    if (!/^[A-Z]/.test(title)) {
      issues.push(`toolTitles['${tool}']: a title starts with a capital letter`);
    }
  }
  return issues;
}

function dataModelIssues(plugin: ServicePlugin): string[] {
  if (!plugin.dataModel || typeof plugin.dataModel !== 'object') return ['dataModel: missing'];
  const issues: string[] = [];
  if (plugin.dataModel.service !== plugin.id) {
    issues.push(`dataModel.service '${plugin.dataModel.service}' must equal the plugin id`);
  }
  issues.push(...validateDataModel(plugin.dataModel).map((m) => `dataModel: ${m}`));
  return issues;
}

/**
 * The catalog rules of `semanticIssues` — fallback, wildcards, macro-actions
 * and their base budgets. This is the only validation a catalog written in
 * TypeScript goes through, so everything that must hold for every catalog
 * lives there, not in the YAML parser. Then every live pattern walked on the
 * plugin's data model (`catalogPathIssues`) : a pattern off the model
 * matches nothing, silently. Walked only on a model that is itself sound,
 * whose own issues `dataModelIssues` reports.
 */
function catalogIssues(plugin: ServicePlugin): string[] {
  if (!plugin.catalog || typeof plugin.catalog !== 'object') {
    return ['catalog: missing — load it with loadCatalogFile(catalogPathNextTo(import.meta.url))'];
  }
  const issues: string[] = [];
  if (plugin.catalog.service !== plugin.id) {
    issues.push(`catalog.service '${plugin.catalog.service}' must equal the plugin id`);
  }
  issues.push(...semanticIssues(plugin.catalog).map((m) => `catalog: ${m}`));
  if (isRecord(plugin.paths) && isList(plugin.paths.grant)) {
    const tree = [ROOT_LEVEL, ...plugin.paths.grant];
    issues.push(
      ...levelIssues(plugin.catalog, tree)
        .filter((m) => m.includes('neither'))
        .map((m) => `catalog: ${m}`),
    );
  }
  if (isList(plugin.catalog.risks) && dataModelIssues(plugin).length === 0) {
    issues.push(...catalogPathIssues(plugin).map((m) => `catalog: ${m}`));
  }
  return issues;
}

function hookIssues(plugin: ServicePlugin): string[] {
  const issues: string[] = [];
  for (const fn of ['classify', 'execute', 'discoverResources'] as const) {
    if (typeof plugin[fn] !== 'function') issues.push(`${fn}: expected a function`);
  }
  if (plugin.refresh !== undefined && typeof plugin.refresh !== 'function') {
    issues.push('refresh: expected a function when present');
  }
  if (plugin.missionCard !== undefined && typeof plugin.missionCard !== 'function') {
    issues.push('missionCard: expected a function when present');
  }
  return issues;
}

/** A record tool → one sentence (`unboundTools`): every key a tool of the plugin. */
function toolReasonIssues(reasons: unknown, tools: ReadonlySet<unknown>, label: string): string[] {
  if (reasons === undefined) return [];
  if (!isRecord(reasons)) return [`${label}: expected a record tool → reason`];
  const issues: string[] = [];
  for (const [tool, reason] of Object.entries(reasons)) {
    if (!tools.has(tool)) issues.push(`${label}: '${tool}' is not a tool of this plugin`);
    if (!isSentence(reason, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      issues.push(`${label}.${tool}: expected one sentence saying why`);
    }
  }
  return issues;
}

/**
 * `excludedTools` names tools of the service the plugin deliberately does not
 * expose, one sentence each : a name the plugin also declares would be exposed
 * and excluded at once.
 */
function excludedToolIssues(plugin: ServicePlugin): string[] {
  const excluded: unknown = plugin.excludedTools;
  if (excluded === undefined) return [];
  if (!isRecord(excluded)) return ['excludedTools: expected a record tool → reason'];
  const declared = declaredToolNames(plugin);
  const issues: string[] = [];
  for (const [tool, reason] of Object.entries(excluded)) {
    if (declared.has(tool)) {
      issues.push(
        `excludedTools: '${tool}' is a declared tool of this plugin, it cannot be excluded`,
      );
    }
    if (!isSentence(reason, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      issues.push(`excludedTools.${tool}: expected one sentence saying why`);
    }
  }
  return issues;
}

/**
 * The shape of a sample set : a record tool → non-empty list of samples, each
 * with an `args` object, `resources` a list and `expectDenied` a boolean when
 * present, and every key a tool of the plugin. Whether a sample classifies
 * into covered slices is the test kit's (`assertCatalogCoverage`), not a
 * load-time check.
 */
function sampleIssues(samples: unknown, tools: ReadonlySet<unknown>): string[] {
  const label = 'examples';
  if (samples === undefined) return [];
  if (!isRecord(samples)) return [`${label}: expected a record tool → sample calls`];
  const issues: string[] = [];
  for (const [tool, calls] of Object.entries(samples)) {
    if (!tools.has(tool)) issues.push(`${label}: '${tool}' is not a tool of this plugin`);
    if (!isList(calls) || calls.length === 0) {
      issues.push(`${label}.${tool}: expected a non-empty list of sample calls`);
      continue;
    }
    calls.forEach((call: unknown, i) => {
      const at = `${label}.${tool}[${i}]`;
      if (!isRecord(call) || !isRecord(call.args)) {
        issues.push(`${at}.args: expected an object`);
        return;
      }
      if (call.resources !== undefined && !isList(call.resources)) {
        issues.push(`${at}.resources: expected a list when present`);
      }
      if (call.expectDenied !== undefined && typeof call.expectDenied !== 'boolean') {
        issues.push(`${at}.expectDenied: expected a boolean when present`);
      }
    });
  }
  return issues;
}

/**
 * Validate and freeze a plugin definition. Throws `PluginDefinitionError`
 * with every issue, so a broken plugin fails at import time, not at the
 * first call. An SDK 6 plugin's catalog is built without its qualifiers.
 */
export function definePlugin<P extends ServicePlugin>(definition: P): P {
  const issues = pluginIssues(definition);
  if (issues.length > 0) throw new PluginDefinitionError(String(definition.id), issues);
  return Object.freeze(declaresSdk6(definition) ? withoutQualifiers(definition) : definition);
}

/**
 * The plugin with a catalog whose risks lose `acceptable_in_envs` and `vector_overrides`
 * (handbook plugin-sdk-6-porting, "Qualified rights"): an SDK 6 plugin declares no service
 * label, so no 5.x reader (mission lines, catalog view, plugin page, site) may describe it
 * qualified. The words stay in `src/risk-catalog.yaml`, the record `assertQualifiers` reads.
 */
function withoutQualifiers<P extends ServicePlugin>(plugin: P): P {
  const risks = plugin.catalog.risks;
  if (!risks.some((r) => r.acceptable_in_envs !== undefined || r.vector_overrides !== undefined)) {
    return plugin;
  }
  return {
    ...plugin,
    catalog: {
      ...plugin.catalog,
      risks: risks.map((risk) => {
        const { acceptable_in_envs: _envs, vector_overrides: _overrides, ...rest } = risk;
        return rest;
      }),
    },
  };
}
