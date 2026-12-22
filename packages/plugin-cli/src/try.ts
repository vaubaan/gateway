/**
 * `vaubaan-plugin try <tool> [<json args>]`: how the plugin splits one call, without a
 * gateway (intent "See how my plugin splits a call, without a gateway").
 *
 * The plugin is the default export of the project's `src/index.ts`, bundled by esbuild
 * first (any TypeScript the author writes), its YAML files read beside the bundle. The call
 * is split by the plugin's `parts()`:
 *
 *   resources  `--resources ref[:env],…`, else those of the tool's first example
 *   arguments  the JSON given, else the tool's first example's
 *   account    the form fields and settings of the tool's first example, if it gives any
 *
 * It prints each part (resource type, resource, action), what the call creates, and what the
 * declaration finds wrong with them; or the split's refusal, its reason as the plugin wrote
 * it. It decides nothing: which parts a mission allows is the gateway's. Exit 0 when the call
 * splits into parts the declaration accepts, 1 when the split declines it or a part is wrong.
 */

import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { build } from 'esbuild';

import {
  partIssues,
  samplePartsAccount,
  type Resource,
  type ServicePlugin,
} from '@vaubaan/plugin-sdk';

import { ArchiveError } from './archive.ts';

export interface TryOptions {
  readonly pluginDir: string;
  readonly tool: string;
  /** The call's arguments as JSON; the tool's first example's when absent. */
  readonly args?: string;
  /** `ref[:env]`, comma separated. */
  readonly resources?: string;
}

export interface TryReport {
  readonly lines: readonly string[];
  /** The split gave parts, and the declaration finds nothing wrong with them. */
  readonly split: boolean;
}

/** An SDK 6 plugin: its split and the declaration its parts are checked against. */
export type SplittingPlugin = ServicePlugin &
  Required<Pick<ServicePlugin, 'parts' | 'resourceTypes' | 'actions' | 'toolActions'>>;

function isPlugin(value: unknown): value is SplittingPlugin {
  if (typeof value !== 'object' || value === null) return false;
  const plugin = value as Partial<Record<keyof ServicePlugin, unknown>>;
  return (
    typeof plugin.id === 'string' &&
    typeof plugin.parts === 'function' &&
    Array.isArray(plugin.resourceTypes) &&
    Array.isArray(plugin.actions) &&
    typeof plugin.toolActions === 'object' &&
    plugin.toolActions !== null
  );
}

/**
 * The project's plugin: the default export of `src/index.ts`, bundled into a folder of
 * its own with the YAML files beside it (the plugin may read them next to the module),
 * imported, then removed.
 */
export async function loadProjectPlugin(pluginDir: string): Promise<SplittingPlugin> {
  const entry = join(pluginDir, 'src', 'index.ts');
  if (!existsSync(entry))
    throw new ArchiveError(`${entry} is missing: run this in a plugin project`);
  const out = mkdtempSync(join(tmpdir(), 'vaubaan-plugin-try-'));
  try {
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      write: false,
      logLevel: 'silent',
      banner: {
        js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
      },
    });
    const [bundle] = result.outputFiles;
    if (!bundle) throw new ArchiveError('esbuild wrote nothing');
    writeFileSync(join(out, 'index.mjs'), bundle.contents);
    for (const name of readdirSync(join(pluginDir, 'src'))) {
      if (name.endsWith('.yaml')) copyFileSync(join(pluginDir, 'src', name), join(out, name));
    }
    const module = (await import(pathToFileURL(join(out, 'index.mjs')).href)) as {
      default?: unknown;
    };
    if (!isPlugin(module.default)) {
      throw new ArchiveError(
        `${entry} has no SDK 6 plugin as its default export (definePlugin({...}) with parts)`,
      );
    }
    return module.default;
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

function parseResources(spec: string, service: string): Resource[] {
  return spec
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => {
      const at = part.lastIndexOf(':');
      const ref = at < 0 ? part : part.slice(0, at);
      const env = at < 0 ? null : part.slice(at + 1);
      return { service, ref, env, displayName: ref };
    });
}

function parseArgs(json: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new ArchiveError(`the arguments are not JSON: ${json}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ArchiveError('the arguments must be a JSON object ({"workspace": "ws-1"})');
  }
  return parsed as Record<string, unknown>;
}

function describeResource(resource: Resource): string {
  return resource.env ? `${resource.ref} (${resource.env})` : resource.ref;
}

/** Runs the plugin's split on one call. */
export function tryCall(
  plugin: SplittingPlugin,
  options: Omit<TryOptions, 'pluginDir'>,
): TryReport {
  const { tool } = options;
  if (!plugin.tools.some((declared) => declared.name === tool)) {
    throw new ArchiveError(
      `${plugin.id} has no tool ${tool}; its tools: ${plugin.tools.map((t) => t.name).join(', ')}`,
    );
  }
  const example = plugin.examples?.[tool]?.[0];
  const args = options.args !== undefined ? parseArgs(options.args) : (example?.args ?? {});
  const resources =
    options.resources !== undefined
      ? parseResources(options.resources, plugin.id)
      : [...(example?.resources ?? [])];
  const account = example === undefined ? undefined : samplePartsAccount(example);

  const lines = [
    `tool      ${tool}`,
    `args      ${JSON.stringify(args)}`,
    `resources ${resources.length === 0 ? '(none)' : resources.map(describeResource).join(', ')}`,
  ];
  const outcome = plugin.parts(tool, args, resources, account);
  if ('declined' in outcome) {
    lines.push(`declined  ${outcome.declined}`);
    if (outcome.unknown !== undefined) {
      lines.push(`unknown   ${outcome.unknown.type} '${outcome.unknown.ref}'`);
    }
    return { lines, split: false };
  }
  lines.push(
    `parts     ${
      outcome.parts
        .map((part) => `${part.type} ${part.resource}  ${part.action}`)
        .join('\n          ') || '(none)'
    }`,
  );
  if (outcome.creates !== undefined) {
    lines.push(`creates   ${JSON.stringify(outcome.creates)}`);
  }
  const findings = partIssues(outcome, tool, plugin);
  for (const finding of findings) lines.push(`finding   ${finding}`);
  return { lines, split: findings.length === 0 };
}

export async function tryProjectCall(options: TryOptions): Promise<TryReport> {
  return tryCall(await loadProjectPlugin(options.pluginDir), options);
}
