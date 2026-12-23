/**
 * The plugin catalog of the site is the repository's `plugins/` folder:
 * every plugin folder is listed, the kit (`_template`) is not, and each is
 * read through its own entry module, as the gateway reads it, then reduced to
 * the page's SDK 6 data (resource types, actions, tool actions, parts).
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import type { ServicePlugin } from '@vaubaan/plugin-sdk';
import { replayUseCases } from '@vaubaan/plugin-sdk/testing';
import {
  REASON_AXIS,
  reasonOf,
  rowOf,
  templateRights,
  TRUST_LEVEL_GATES,
  TRUST_LEVELS,
  WHY_ORDER,
  whyValue,
} from '@vaubaan/policy-engine';

import { screenshotCredits } from '@vaubaan/plugin-page/page-data';
import { ExampleError } from '@vaubaan/plugin-page/info';

import { connectSectionMarkdown } from '../../../src/content/plugin-pages';
import {
  connectFigureFiles,
  discoverPluginDirs,
  importDemo,
  importPlugin,
  loadPlugins,
  sitePluginInfo,
  useCasesOf,
  type PluginInfo,
} from '../../../src/content/plugins';
import { REPO_ROOT } from '../../../src/content/repo';
import githubDemo from '../../../../../plugins/github/src/demo.ts';

const PLUGINS = join(REPO_ROOT, 'plugins');

function byId(id: string): PluginInfo {
  const plugin = plugins.find((p) => p.id === id);
  if (!plugin) throw new Error(`no plugin '${id}'`);
  return plugin;
}

/** Written independently of the code under test: a folder with a package.json. */
function pluginFolders(): string[] {
  return readdirSync(PLUGINS)
    .filter((name) => statSync(join(PLUGINS, name)).isDirectory())
    .filter((name) => existsSync(join(PLUGINS, name, 'package.json')));
}

let plugins: PluginInfo[] = [];
let loaded: ServicePlugin[] = [];
let githubPlugin: ServicePlugin | undefined;

beforeAll(async () => {
  plugins = await loadPlugins(REPO_ROOT);
  loaded = await Promise.all(
    discoverPluginDirs(REPO_ROOT).map(async (dir) => importPlugin(REPO_ROOT, dir)),
  );
  githubPlugin = loaded.find((p) => p.id === 'github');
}, 60_000);

function github(): ServicePlugin {
  if (!githubPlugin) throw new Error('github plugin not loaded');
  return githubPlugin;
}

function loadedById(id: string): ServicePlugin {
  const plugin = loaded.find((p) => p.id === id);
  if (!plugin) throw new Error(`no plugin '${id}'`);
  return plugin;
}

describe('the plugin catalog of the site', () => {
  it('lists every plugin folder of the repository but the kit', () => {
    const expected = pluginFolders()
      .filter((name) => name !== '_template')
      .map((name) => `plugins/${name}`)
      .sort();
    expect(discoverPluginDirs(REPO_ROOT)).toEqual(expected);
    expect(expected.length).toBeGreaterThan(0);
  });

  it('leaves out _template', () => {
    expect(pluginFolders()).toContain('_template');
    expect(discoverPluginDirs(REPO_ROOT)).not.toContain('plugins/_template');
    expect(plugins.map((p) => p.dir)).not.toContain('plugins/_template');
  });

  it('loads one plugin per folder, with its resource types, its actions and its connect way', () => {
    expect(plugins.map((p) => p.dir).sort()).toEqual(discoverPluginDirs(REPO_ROOT));
    expect(new Set(plugins.map((p) => p.id)).size).toBe(plugins.length);
    for (const plugin of plugins) {
      const source = loadedById(plugin.id);
      expect(plugin.version, plugin.id).toMatch(/^\d+\.\d+\.\d+/);
      expect(plugin.name, plugin.id).not.toBe('');
      expect(plugin.credentials.length, plugin.id).toBeGreaterThan(0);
      expect(plugin.types.map((t) => t.id).sort(), plugin.id).toEqual(
        (source.resourceTypes ?? []).map((t) => t.id).sort(),
      );
      expect(
        plugin.types.filter((t) => t.parent === null),
        plugin.id,
      ).toHaveLength(1);
      expect(
        plugin.actions.map((a) => a.id),
        plugin.id,
      ).toEqual((source.actions ?? []).map((a) => a.id));
      const types = new Set(plugin.types.map((t) => t.id));
      for (const action of plugin.actions) {
        expect(action.id.startsWith(`${plugin.id}.`), action.id).toBe(true);
        expect(types.has(action.type), action.id).toBe(true);
        expect([1, 2, 3, 4]).toContain(action.row);
        expect(action).not.toHaveProperty('severity');
      }
    }
  });

  it('exposes per action the five facts, the row and its reason of the policy engine', () => {
    for (const plugin of plugins) {
      for (const action of plugin.actions) {
        expect(action.row, action.id).toBe(rowOf(action.facts));
        expect(action.rowReason, action.id).toBe(reasonOf(action.facts));
        expect(action.factWords.map((f) => f.axis)).toEqual(WHY_ORDER);
        for (const fact of action.factWords) {
          expect(fact.word, `${action.id} ${fact.axis}`).toBe(whyValue(fact.axis, fact.value));
        }
        const moving = action.rowReason === null ? null : REASON_AXIS[action.rowReason];
        expect(action.factWords.filter((f) => f.movesGate).map((f) => f.axis)).toEqual(
          moving === null ? [] : [moving],
        );
      }
    }
  });

  it('carries the default limit and the rate ceiling each action declares', () => {
    for (const source of loaded) {
      const info = byId(source.id);
      for (const declared of source.actions ?? []) {
        const action = info.actions.find((a) => a.id === declared.id)!;
        expect(action.defaultLimit, declared.id).toEqual(declared.defaultLimit);
        expect(action.rateCeiling, declared.id).toEqual(declared.rateCeiling ?? null);
        expect(action.deprecated, declared.id).toBe(declared.deprecated === true);
        expect(action.replacedBy, declared.id).toBe(declared.replacedBy ?? null);
      }
    }
  });

  it('writes what each template gives each live action, from the policy engine', () => {
    for (const plugin of plugins) {
      const live = plugin.actions.filter((a) => !a.deprecated);
      for (const template of TRUST_LEVELS) {
        const rights = templateRights(
          live.map((a) => ({ id: a.id, facts: a.facts, defaultLimit: a.defaultLimit })),
          template,
        );
        for (const action of live) {
          const line = action.templates[template];
          const right = rights.find((r) => r.action === action.id);
          expect(line.gate, `${action.id} ${template}`).toBe(
            TRUST_LEVEL_GATES[template][action.row],
          );
          expect(line.limit, `${action.id} ${template}`).toBe(right?.limit ?? null);
        }
      }
    }
  });

  it('carries the icon, its colour and the tools left out', () => {
    const github = byId('github');
    expect(github.icon).not.toBeNull();
    expect(github.iconColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
    // GitHub leaves no tool out since its CI acts (risk model §7.2bis) ; Google Drive does.
    expect(github.excludedTools).toEqual([]);
    const drive = byId('google-drive');
    expect(drive.excludedTools.length).toBeGreaterThan(0);
    for (const tool of drive.excludedTools) {
      expect(drive.tools.map((t) => t.name)).not.toContain(tool.name);
      expect(tool.reason).not.toBe('');
    }
  });

  it('says where the credential comes from: a pasted key, a client the gateway registers, a broker', () => {
    expect(byId('github').credentials[0]).toMatchObject({
      kind: 'api-key',
      clientSource: 'pasted-key',
      brokerProvider: null,
    });
    expect(byId('ssh').credentials[0]?.clientSource).toBe('pasted-key');
    expect(byId('miro').credentials[0]).toMatchObject({
      kind: 'oauth2',
      clientSource: 'gateway-registered',
      brokerProvider: null,
    });
    const calendar = byId('google-calendar').credentials[0];
    expect(calendar).toMatchObject({
      kind: 'oauth2',
      clientSource: 'broker',
      brokerProvider: 'google',
    });
    expect(calendar?.scopes).toHaveLength(2);
    const section = (id: string) => connectSectionMarkdown(byId(id));
    expect(section('google-calendar')).toMatch(
      /^\*\*3 of 3 · you sign in through an OAuth broker\*\*/,
    );
    expect(section('google-calendar')).toMatch(/OAuth broker/);
    expect(section('google-calendar')).toContain('`google`');
    expect(section('google-calendar')).not.toMatch(/registers/);
    expect(section('miro')).toMatch(/^\*\*2 of 3 · you sign in and allow the gateway/);
    expect(section('miro')).toMatch(/The gateway registers its own client at the service/);
    expect(section('github')).toMatch(/^\*\*1 of 3 · a key you create and paste\*\*/);
    expect(section('ssh')).toMatch(/^\*\*1 of 3 · a key you create and paste\*\*/);
    expect(section('ssh')).toMatch(/key pair/);
  });

  it('splits the declared examples at build with parts(): a GitHub push is a write on its branch', () => {
    const push = byId('github').examples.filter((e) => e.tool === 'github__push_files');
    expect(push.length).toBeGreaterThan(0);
    for (const example of push) {
      expect(example.declined).toBeNull();
      expect(example.parts.map((p) => [p.type, p.action])).toContainEqual([
        'branch',
        'github.branch-write',
      ]);
    }
    // Every example of every plugin is split by its own plugin, or declined with its reason.
    for (const source of loaded) {
      const info = byId(source.id);
      const declared = Object.values(source.examples ?? {}).reduce((n, s) => n + s.length, 0);
      expect(info.examples, source.id).toHaveLength(declared);
      for (const example of info.examples) {
        if (example.declined === null)
          expect(example.parts.length, example.tool).toBeGreaterThan(0);
        else expect(example.parts, example.tool).toEqual([]);
      }
    }
  });

  it('fails the build when the plugin declines a sample not marked to be declined, or parts() throws', () => {
    const declining = {
      ...github(),
      examples: { github__list_branches: [{ args: {} }] },
      parts: () => ({ declined: 'no' }),
    } satisfies ServicePlugin;
    expect(() => sitePluginInfo(declining, 'plugins/github', 'x')).toThrow(ExampleError);
    expect(() => sitePluginInfo(declining, 'plugins/github', 'x')).toThrow(
      /the plugin declined it \(no\)/,
    );
    const throwing = {
      ...github(),
      examples: { github__list_branches: [{ args: {} }] },
      parts: () => {
        throw new Error('boom');
      },
    } satisfies ServicePlugin;
    expect(() => sitePluginInfo(throwing, 'plugins/github', 'x')).toThrow(/parts\(\) threw/);
  });

  it('names the plugin, the tool and the sample when the build fails', () => {
    const base = github();
    const second = {
      ...base,
      examples: { github__list_branches: [{ args: {} }, { args: { nowhere: true } }] },
      parts: (
        tool: string,
        args: Readonly<Record<string, unknown>>,
        resources: Parameters<NonNullable<ServicePlugin['parts']>>[2],
        account: Parameters<NonNullable<ServicePlugin['parts']>>[3],
      ) =>
        args['nowhere'] === true
          ? { declined: 'nowhere' }
          : base.parts(tool, args, resources, account),
    } satisfies ServicePlugin;
    expect(() => sitePluginInfo(second, 'plugins/github', 'x')).toThrow(
      /plugin 'github'[\s\S]*'github__list_branches' sample #2: the plugin declined it \(nowhere\)/,
    );
  });

  it('has no page for a plugin without resource types, actions or parts()', () => {
    // Values read at run time: the SDK 6 types require all three, the page still checks.
    const lacking = (plugin: object): ServicePlugin => plugin as unknown as ServicePlugin;
    const { parts, ...withoutParts } = github();
    void parts;
    expect(sitePluginInfo(lacking(withoutParts), 'plugins/github', 'x')).toBeNull();
    expect(
      sitePluginInfo(lacking({ ...github(), actions: undefined }), 'plugins/github', 'x'),
    ).toBeNull();
    expect(
      sitePluginInfo(lacking({ ...github(), resourceTypes: undefined }), 'plugins/github', 'x'),
    ).toBeNull();
  });

  it('opens each page with the counts: 35 GitHub actions, the retired left out', () => {
    const source = github();
    const live = (source.actions ?? []).filter((a) => a.deprecated !== true);
    expect(live).toHaveLength(35);
    expect(byId('github').counts).toMatchObject({
      actions: 35,
      types: 2,
      tools: source.tools.length,
    });
  });

  it('says which actions each tool may carry, from toolActions', () => {
    for (const source of loaded) {
      const info = byId(source.id);
      for (const tool of info.tools) {
        expect(tool.actions, tool.name).toEqual(source.toolActions?.[tool.name] ?? []);
      }
    }
    const push = byId('github').tools.find((t) => t.name === 'github__push_files');
    expect(push?.actions).toContain('github.branch-write');
  });

  it('takes the three new plugins through every path: examples, tool actions, the connect way', () => {
    for (const id of ['axonaut', 'asana', 'outlook']) {
      const plugin = byId(id);
      expect(plugin.examples.length, id).toBeGreaterThan(0);
      expect(
        plugin.tools.every((t) => t.actions.length > 0),
        id,
      ).toBe(true);
      expect(plugin.types.length, id).toBeGreaterThan(0);
    }
    expect(byId('axonaut').credentials[0]?.clientSource).toBe('pasted-key');
    expect(byId('asana').credentials[0]?.clientSource).toBe('pasted-key');
    expect(byId('outlook').credentials[0]).toMatchObject({
      kind: 'oauth2',
      clientSource: 'broker',
    });
  });

  it('gives a pasted key’s permissions with the tools that need each, and the manual revocation', () => {
    const github = byId('github');
    const way = github.credentials[0];
    expect(way?.permissions.length).toBeGreaterThan(0);
    // A permission may serve the git remote's operations (`github__git_fetch`), not only MCP tools.
    for (const permission of way?.permissions ?? []) {
      expect(permission.tools.length, permission.name).toBeGreaterThan(0);
    }
    const contents = way?.permissions.find((p) => p.tools.includes('github__get_file_contents'));
    expect(contents).toBeDefined();
    expect(way?.steps.length).toBeGreaterThan(0);
    expect(way?.reach).not.toBeNull();
    expect(way?.expiry).not.toBeNull();
    expect(way?.docsUrl).toMatch(/^https:/);
    for (const plugin of plugins) {
      expect(plugin.credentials[0]?.manualRevocation, plugin.id).toBe(plugin.manualRevocation);
    }
  });

  it('carries no experimental state (docs/handbook/plugin-sdk.md)', () => {
    for (const plugin of plugins) expect(plugin, plugin.id).not.toHaveProperty('experimental');
  });

  it('the connect guide of a token way says how wide to grant, the steps and the expiry', () => {
    const tokenWays = plugins.filter((p) => p.credentials.some((c) => c.kind === 'api-key'));
    expect(tokenWays.length).toBeGreaterThan(0);
    for (const plugin of tokenWays) {
      const page = connectSectionMarkdown(plugin);
      // The reach, headed by what it is: "**Repository access** — All repositories. …".
      expect(page, plugin.id).toMatch(/^\*\*.+\*\* — .+\. .*mission/m);
      expect(page, plugin.id).toMatch(/^1\. /m);
      expect(page, plugin.id).toMatch(/^Expiry: /m);
      expect(page, plugin.id).not.toMatch(/and no more/);
    }
  });

  it('every step of a token guide carries its menu path, written in bold in the twin', () => {
    const github = byId('github');
    const steps = github.credentials[0]?.steps ?? [];
    expect(steps.some((step) => step.path.includes('Developer settings'))).toBe(true);
    expect(connectSectionMarkdown(github)).toMatch(
      /^\d+\. \*\*Settings › Developer settings › Personal access tokens › .+\*\* — /m,
    );
  });

  it('a screenshot is copied beside the page, shown with its provenance line and credited', () => {
    const cloudflare = byId('cloudflare-dns');
    const figure = cloudflare.credentials[0]?.steps.find((step) => step.figure)?.figure;
    expect(figure).toMatchObject({
      src: '/plugins/cloudflare-dns/connect/create-token.webp',
      sourceHost: 'developers.cloudflare.com',
      licence: 'CC-BY-4.0',
      attribution: 'Cloudflare DNS docs, 2026-11 · from developers.cloudflare.com (CC BY 4.0)',
    });
    expect(connectFigureFiles(cloudflare)).toEqual([
      [
        'plugins/cloudflare-dns/connect/create-token.webp',
        'plugins/cloudflare-dns/docs/connect/create-token.webp',
      ],
    ]);
    const twin = connectSectionMarkdown(cloudflare);
    expect(twin).toContain('![The Create Token form');
    expect(twin).toContain('(/plugins/cloudflare-dns/connect/create-token.webp)');
    expect(twin).toContain(
      '*Cloudflare DNS docs, 2026-11 · from developers.cloudflare.com (CC BY 4.0)*',
    );
    expect(screenshotCredits(plugins)).toBe(
      "Screenshots on these pages come from the services' own documentation where its licence allows it: Cloudflare DNS docs, developers.cloudflare.com (CC BY 4.0).",
    );
    expect(screenshotCredits([byId('github')])).toBeNull();
  });

  it('keeps the shapes of a key apart: each alternative its own steps, the guide’s steps shared', async () => {
    const vercel = byId('vercel');
    const c = vercel.credentials[0]!;
    const plugin = await importPlugin(REPO_ROOT, 'plugins/vercel');
    const spec = plugin.credential;
    if (spec.kind !== 'api-key') throw new Error('vercel: expected an api-key way');
    expect(c.alternatives.map((a) => a.id)).toEqual((spec.alternatives ?? []).map((a) => a.id));
    expect(c.alternatives.length).toBeGreaterThanOrEqual(2);
    for (const [i, alt] of c.alternatives.entries()) {
      expect(alt.steps.map((s) => s.do)).toEqual(spec.alternatives![i]!.steps.map((s) => s.do));
      expect(alt.label).toBe(spec.alternatives![i]!.label);
    }
    expect(c.steps.map((s) => s.do)).toEqual(spec.guide.steps.map((s) => s.do));
    // A key of one shape has no alternative.
    expect(byId('github').credentials[0]?.alternatives).toEqual([]);
  });
});

describe('the model of a plugin page', () => {
  it('is the plugin’s own resource types: words, parent, name word, fields, finding, default rules', () => {
    for (const source of loaded) {
      const info = byId(source.id);
      for (const declared of source.resourceTypes ?? []) {
        const type = info.types.find((t) => t.id === declared.id)!;
        expect(type.word, declared.id).toEqual(declared.word);
        expect(type.parent, declared.id).toBe(declared.parent ?? null);
        // Absent: `listed` (the SDK's own default).
        expect(type.finding, declared.id).toBe(declared.finding ?? 'listed');
        expect(type.correspondent, declared.id).toBe(declared.correspondent === true);
        expect(
          type.fields.map((f) => f.name),
          declared.id,
        ).toEqual((declared.fields ?? []).map((f) => f.name));
        expect(
          type.defaultRules.map((r) => r.label),
          declared.id,
        ).toEqual((declared.defaultRules ?? []).map((r) => r.label));
      }
    }
  });

  it('orders the types from the root, each parent before its children', () => {
    for (const plugin of plugins) {
      const seen = new Set<string>();
      for (const type of plugin.types) {
        if (type.parent !== null) expect(seen.has(type.parent), type.id).toBe(true);
        seen.add(type.id);
      }
    }
  });

  it('points at the file that declares the examples', () => {
    for (const plugin of plugins) {
      if (plugin.examplesSource === null) continue;
      expect(existsSync(join(REPO_ROOT, plugin.examplesSource)), plugin.id).toBe(true);
    }
    expect(byId('github').examplesSource).toBe('plugins/github/src/examples.ts');
  });
});

describe('the use cases, the site’s alone (website spec §2.3 section 6)', () => {
  it('every plugin page carries the use cases of its demo, replayed with the test kit: a busy day per action', async () => {
    for (const plugin of plugins) {
      const demo = await importDemo(REPO_ROOT, `plugins/${plugin.id}`);
      expect(demo, plugin.id).not.toBeNull();
      expect(
        plugin.useCases?.cases.map((c) => c.id),
        plugin.id,
      ).toEqual(demo?.useCases.map((c) => c.id));
    }
    const replay = replayUseCases(github(), githubDemo);
    const expected = Object.fromEntries(
      replay.volumes.filter((v) => v.busyDay > 0).map((v) => [v.action, v.busyDay]),
    );
    expect(byId('github').useCases?.busyDay).toEqual(expected);
    expect(Object.keys(expected).length).toBeGreaterThan(0);
  });

  it('refuses to build a page whose use cases do not replay', () => {
    const broken = {
      ...githubDemo,
      useCases: [
        {
          id: 'nothing',
          title: 'A call to no tool',
          runsPerBusyDay: 1,
          calls: [{ tool: 'github__nope', args: {} }],
        },
      ],
    };
    expect(() => useCasesOf(github(), broken)).toThrow(/its use cases do not replay/);
  });
});
