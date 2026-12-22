/**
 * The page of a service (website spec §2.3, gateway spec §4.2), as `@vaubaan/plugin-page`
 * builds and draws it for both apps from the plugin's SDK 6 declaration only: the page data
 * (the model, the actions, the map and its template toggle, the calls split by `parts()`, the
 * connect guide) and the HTML `ServicePage` renders from it, the anchors the gateway's pages
 * link to, and what an app hands in. Every plugin of the repository is loaded as the gateway
 * loads it (`load.ts`); the site's own sections and its Markdown twin are tested in
 * `apps/website`. The titles of the third block restate the acceptance of the intent "Read
 * on the service's page which action each tool needs".
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';

import type { ServicePlugin } from '@vaubaan/plugin-sdk';
import {
  GATE_WORDS,
  REASON_WORDS,
  reasonOf,
  ROW_GATE_SENTENCES,
  ROW_WORDS,
  rowOf,
  templateRights,
  TRUST_LEVEL_BUDGET_FACTOR,
  TRUST_LEVEL_HINTS,
  TRUST_LEVELS,
} from '@vaubaan/policy-engine';
import { serviceMarkColors } from '@vaubaan/shared/service-mark';

import { actionAnchorOf, typeAnchorOf } from '../../src/anchors';
import { carefulGateOf } from '../../src/examples';
import { pluginInfo, type PluginInfo, type ServicePageContext } from '../../src/info';
import { discoverPluginDirs, importPlugin } from '../../src/load';
import { ServiceMark } from '../../src/marks';
import * as pageData from '../../src/page-data';
import {
  BROKER_DOC,
  brokerAdminSentences,
  callsOf,
  connectSentences,
  GATE_SHORT,
  MAP_ROWS,
  mapOf,
  modelOf,
  ruleWords,
  SECTION_KICKERS,
} from '../../src/page-data';
import { ServicePage, type ServicePageProps } from '../../src/ServicePage';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const CONTEXT: ServicePageContext = {
  figureSrc: (id, file) => `/shots/${id}/${file}`,
};

let loaded: ServicePlugin[] = [];
let plugins: PluginInfo[] = [];

beforeAll(async () => {
  loaded = await Promise.all(
    discoverPluginDirs(REPO_ROOT).map(async (dir) => importPlugin(REPO_ROOT, dir)),
  );
  plugins = loaded
    .map((plugin) => {
      const info = pluginInfo(plugin, {
        ...CONTEXT,
        dir: `plugins/${plugin.id}`,
        examplesSource: `plugins/${plugin.id}/src/examples.ts`,
      });
      if (!info) throw new Error(`${plugin.id}: no page`);
      return info;
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}, 60_000);

function byId(id: string): PluginInfo {
  const plugin = plugins.find((p) => p.id === id);
  if (!plugin) throw new Error(`no plugin '${id}'`);
  return plugin;
}

function loadedById(id: string): ServicePlugin {
  const plugin = loaded.find((p) => p.id === id);
  if (!plugin) throw new Error(`no plugin '${id}'`);
  return plugin;
}

function render(props: ServicePageProps): string {
  return renderToStaticMarkup(<ServicePage {...props} />);
}

const pages = new Map<string, string>();
function html(id: string): string {
  const known = pages.get(id);
  if (known) return known;
  const page = render({ plugin: byId(id), sourceHref: (path) => `source:${path}` });
  pages.set(id, page);
  return page;
}

/** The HTML of one section of the page, by its id. */
function section(page: string, id: string): string {
  const start = page.indexOf(`<section id="${id}"`);
  if (start < 0) throw new Error(`no section '${id}'`);
  return page.slice(start, page.indexOf('</section>', start));
}

/** Text without tags, entities decoded: what a reader sees. */
function words(fragment: string): string {
  return fragment
    .replace(/<wbr\/?>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ');
}

/** The row of the limits table of one action, by its `data-action-id`. */
function byAnchorRow(page: string, actionId: string): string {
  const start = page.indexOf(`data-action-id="${actionId}"`);
  if (start < 0) throw new Error(`no row for ${actionId}`);
  return page.slice(start, page.indexOf('</tr>', start));
}

/** The HTML of one element with an id, up to the end of its first closing tag of that name. */
function byAnchor(page: string, id: string, tag: string): string {
  const start = page.indexOf(` id="${id}"`);
  if (start < 0) throw new Error(`no element #${id}`);
  return page.slice(start, page.indexOf(`</${tag}>`, start));
}

const ORDER = [
  'model',
  'actions',
  'map',
  'examples',
  'use-cases',
  'tools',
  'retired',
  'connect',
] as const;

describe('the page, in its sections', () => {
  it('draws every section in order, numbered from the model, retired before connecting, and nothing of an app', () => {
    const page = html('github');
    const at = ORDER.map((id) => page.indexOf(`<section id="${id}"`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const kickers = [...page.matchAll(/<p class="pp-k">(\d+) · ([^<]+)<\/p>/g)].map(
      (m) => `${m[1]} ${m[2]}`,
    );
    expect(kickers).toEqual([
      '1 The model',
      '2 Actions',
      '3 The map',
      '4 A few calls',
      '5 Use cases and default limits',
      '6 Tools',
      '7 Retired actions',
      '8 Connecting an account',
    ]);
    expect(page).not.toContain('<section id="health"');
    expect(page).not.toContain('vaubaan.com');
    expect(page).not.toContain('github.com/vaubaan');
  });

  it('numbers the sections without a gap when there is no retired action', () => {
    const page = html('supabase');
    expect(page).not.toContain('<section id="retired"');
    expect(page).toContain('<p class="pp-k">7 · Connecting an account</p>');
  });

  it('the header: mark, name, version, description and the counts line of actions and tools', () => {
    const github = byId('github');
    const live = github.actions.filter((a) => !a.deprecated).length;
    const hero = html('github').slice(0, html('github').indexOf('<section'));
    expect(hero).toContain('class="pp-svc"');
    expect(words(hero)).toContain(`GitHub ${github.version}`);
    expect(words(hero)).toContain(github.description);
    expect(live).toBe(github.actions.length - 2);
    expect(words(hero)).toContain(
      `${live} actions · ${github.tools.length} tools and the git remote`,
    );
  });

  it('never says "tier" nor "severity", for any plugin', () => {
    for (const plugin of plugins) {
      const page = words(html(plugin.id));
      expect(page, plugin.id).not.toMatch(/\btiers?\b/i);
      expect(page, plugin.id).not.toMatch(/\bseverity\b/i);
    }
  });
});

describe('what an app hands the page', () => {
  it('numbers its own sections after connecting, and puts its crumbs, aside, meta and foot in place', () => {
    const page = render({
      plugin: byId('github'),
      crumbs: <a href="/list">List</a>,
      titleAside: <span id="aside">(i)</span>,
      meta: ['3 gateways'],
      sections: [
        { id: 'health', kicker: 'Health', title: 'Health', body: <p>fine</p> },
        { id: 'links', kicker: 'Links', title: 'Links', body: <p>here</p> },
      ],
      footer: <p id="foot">foot</p>,
    });
    expect(page).toContain('<p class="crumbs"><a href="/list">List</a></p>');
    expect(page).toMatch(/<\/h1><span id="aside">/);
    expect(words(page)).toMatch(/and the git remote · 3 gateways/);
    expect(page).toContain('<p class="pp-k">9 · Health</p>');
    expect(page).toContain('<p class="pp-k">10 · Links</p>');
    expect(page.indexOf('id="foot"')).toBeGreaterThan(page.indexOf('<section id="links"'));
  });

  it('puts the name one level down under an app’s own title, and the sections with it', () => {
    const page = render({ plugin: byId('supabase'), titleLevel: 2 });
    expect(page).not.toMatch(/<h1[ >]/);
    expect(page).toMatch(/<h2[^>]*>Supabase <span class="version">/);
    expect(page).toContain('<h3 id="map-title">The map</h3>');
    expect(page).toMatch(/<h4>[^<]*Account[^<]*<\/h4>/);
  });

  it('sends every link of the page through the app: the documentation and the source', () => {
    const resolved = render({
      plugin: byId('google-calendar'),
      href: (path) => `https://docs.example${path}`,
    });
    expect(resolved).toContain(`href="https://docs.example${BROKER_DOC}"`);
    expect(resolved).not.toContain(`href="${BROKER_DOC}"`);
    const github = render({ plugin: byId('github'), href: (path) => `docs:${path}` });
    expect(section(github, 'tools')).toContain('href="docs:/docs/missions/git-remote"');
    // Without a source address, the examples' file is not linked.
    expect(section(github, 'examples')).not.toContain('examples.ts"');
    expect(section(html('github'), 'examples')).toContain(
      'href="source:plugins/github/src/examples.ts"',
    );
  });

  it('serves the connect guide’s screenshots where the app says', () => {
    const connect = section(html('cloudflare-dns'), 'connect');
    expect(connect).toMatch(/<img src="\/shots\/cloudflare-dns\/[^"]+"/);
  });
});

describe('the anchors other pages link to', () => {
  it('gives every action one #action-<id> and every resource type one #type-<id>', () => {
    for (const plugin of plugins) {
      const page = html(plugin.id);
      const ids = [...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!);
      for (const action of plugin.actions) {
        expect(
          ids.filter((id) => id === actionAnchorOf(action.id)),
          `${plugin.id}: ${action.id}`,
        ).toHaveLength(1);
      }
      for (const type of plugin.types) {
        expect(
          ids.filter((id) => id === typeAnchorOf(type.id)),
          `${plugin.id}: ${type.id}`,
        ).toHaveLength(1);
      }
      expect(new Set(ids).size, `${plugin.id}: ids are unique`).toBe(ids.length);
    }
  });

  it('links every chip, call part and tool action to an anchor of the page', () => {
    for (const plugin of plugins) {
      const page = html(plugin.id);
      const ids = new Set([...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!));
      for (const m of page.matchAll(/href="#([^"]+)"/g)) {
        expect(ids.has(m[1]!), `${plugin.id}: #${m[1]}`).toBe(true);
      }
    }
  });
});

describe('the intent "Read on the service’s page which action each tool needs"', () => {
  it('the model shows the resource types from the root, each with its rule fields, whether it is listed or named by calls, and its default rules: GitHub’s branch shows `protection` and its rule placing `main` in `protected`', () => {
    const github = byId('github');
    const model = section(html('github'), 'model');
    expect(words(model)).toContain('2 kinds of resource.');
    // The root box holds its children: the branch box sits inside the repository's.
    const root = model.indexOf('data-type="repository"');
    const branch = model.indexOf('data-type="branch"');
    expect(root).toBeGreaterThan(0);
    expect(branch).toBeGreaterThan(root);
    const box = words(model.slice(branch));
    expect(box).toContain('branch branch / branches');
    expect(box).toContain('Rule fields protection: protected, unprotected');
    expect(box).toContain('Found listed by the account');
    const type = github.types.find((t) => t.id === 'branch')!;
    expect(ruleWords(type.defaultRules[0]!, type)).toBe(
      'main, release/*, or protected → protected',
    );
    expect(box).toContain('main, release/*, or protected → protected');
    // A type named by calls says so, and a correspondent type is marked.
    const gmail = words(section(html('gmail'), 'model'));
    expect(gmail).toContain('Found named by calls only');
    expect(gmail).toContain("a person's correspondents");
    expect(gmail).toContain('domain: free text');
    // Each narrative is behind an (i), in the DOM.
    for (const t of github.types) expect(words(model)).toContain(t.narrative!);
    // The Account and Labels callouts: what one account is, and that a label is a person's rules.
    expect(words(model)).toContain('One account of GitHub is one whole repository');
    expect(words(model)).toContain("A label is a person's rules over these fields");
    expect(modelOf(github).root?.children.map((c) => c.type.id)).toEqual(['branch']);
  });

  it('the actions are grouped by resource type, the root first; each card gives its row and reason, the plugin’s reason, its default limit a day, its rate ceiling, and the tools that may carry it: GitHub’s "Write on a branch" names github__push_files', () => {
    const github = byId('github');
    const actions = section(html('github'), 'actions');
    expect(words(actions)).toContain(
      `What an agent does at GitHub: ${github.counts.actions} actions`,
    );
    const groups = [...actions.matchAll(/class="pp-grp" data-type="([^"]+)"/g)].map((m) => m[1]);
    expect(groups).toEqual(github.types.map((t) => t.id));
    const card = byAnchor(actions, actionAnchorOf('github.branch-write'), 'li');
    const action = github.actions.find((a) => a.id === 'github.branch-write')!;
    expect(words(card)).toContain('Write on a branch');
    expect(words(card)).toContain(ROW_WORDS[rowOf(action.facts)]);
    const reason = reasonOf(action.facts);
    if (reason) expect(words(card)).toContain(REASON_WORDS[reason]);
    expect(words(card)).toContain(
      `Default limit ${action.defaultLimit.limit.toLocaleString('en-US')} a day`,
    );
    expect(words(card)).toContain(
      `Rate ceiling at most ${action.rateCeiling!.calls} calls a minute, whatever the mission`,
    );
    expect(card).toMatch(/data-tools="[^"]*\bgithub__push_files\b/);
    expect(words(card)).toContain('github__push_files');
    // Every card, in every plugin, in declaration order within its group, the retired left out.
    for (const plugin of plugins) {
      const page = section(html(plugin.id), 'actions');
      const cards = [...page.matchAll(/data-action-id="([^"]+)"/g)].map((m) => m[1]);
      const expected = plugin.types.flatMap((t) =>
        plugin.actions.filter((a) => a.type === t.id && !a.deprecated).map((a) => a.id),
      );
      expect(cards, plugin.id).toEqual(expected);
      for (const a of plugin.actions.filter((x) => !x.deprecated)) {
        const tools = Object.entries(loadedById(plugin.id).toolActions ?? {})
          .filter(([, ids]) => ids.includes(a.id))
          .map(([tool]) => tool);
        expect([...a.tools].sort(), `${plugin.id}: ${a.id}`).toEqual(tools.sort());
      }
    }
    // A row-1 action prints no reason word.
    const harmless = github.actions.find((a) => !a.deprecated && rowOf(a.facts) === 1)!;
    expect(byAnchor(actions, actionAnchorOf(harmless.id), 'li')).not.toContain('pp-why');
  });

  it('the map has one column per resource type and one toggle, the template; no service-label toggle, no macro-action and no permission word is left on the page', () => {
    for (const plugin of plugins) {
      const map = section(html(plugin.id), 'map');
      const columns = [...map.matchAll(/<th scope="col"><b><a href="#type-([^"]+)"/g)].map(
        (m) => m[1],
      );
      expect(columns, plugin.id).toEqual(plugin.types.map((t) => t.id));
      expect(
        [...map.matchAll(/type="radio" id="[^"]+" name="([^"]+)"/g)].map((m) => m[1]),
        plugin.id,
      ).toEqual(['template', 'template', 'template']);
      const page = html(plugin.id);
      expect(page, plugin.id).not.toContain('name="map-env"');
      expect(page, plugin.id).not.toMatch(/data-macro-action|id="macro-|id="risk-|data-risk-id/);
    }
    // No fixed sentence of the page speaks of permissions, macro-actions, planes or slices:
    // what the page writes itself is in the action's words (the grants at the service aside).
    const fixed = Object.entries(pageData)
      .filter(([name, value]) => typeof value === 'string' && name !== 'grantsHeading')
      .map(([, value]) => value as string);
    fixed.push(...Object.values(SECTION_KICKERS), ...pageData.MODEL_LEGEND);
    for (const text of fixed) {
      expect(text).not.toMatch(
        /permission|macro-action|anything else|trust level|\bplanes?\b|slice/i,
      );
    }
    const github = byId('github');
    const labels = words(section(html('github'), 'map').split('</thead>')[0]!);
    expect(labels).toContain('Template Careful ×1 Trusting ×3 Autonomous ×10');
    for (const template of TRUST_LEVELS) {
      expect(words(section(html('github'), 'map'))).toContain(TRUST_LEVEL_HINTS[template]);
    }
    expect(section(html('github'), 'map')).toContain(
      'type="radio" id="tpl-c" name="template" checked=""',
    );
    expect(mapOf(github).columns.map((c) => c.id)).toEqual(['repository', 'branch']);
  });

  it('the map: four rows hardest to repair first, each named and explained by the policy engine, each chip what the template writes, a sum line per type', () => {
    const github = byId('github');
    const map = mapOf(github);
    expect(map.rows.map((r) => r.row)).toEqual(MAP_ROWS);
    for (const row of map.rows) {
      expect(row.word).toBe(ROW_WORDS[row.row]);
      expect(row.gates).toBe(ROW_GATE_SENTENCES[row.row]);
    }
    const live = github.actions.filter((a) => !a.deprecated);
    const chips = map.rows.flatMap((r) => r.cells.flat());
    expect(chips.map((c) => c.actionId).sort()).toEqual(live.map((a) => a.id).sort());
    for (const template of TRUST_LEVELS) {
      const rights = templateRights(
        live.map((a) => ({ id: a.id, facts: a.facts, defaultLimit: a.defaultLimit })),
        template,
      );
      for (const chip of chips) {
        const value = chip.values.find((v) => v.template === template)!;
        const right = rights.find((r) => r.action === chip.actionId);
        expect(value.limit, `${chip.actionId} ${template}`).toBe(right?.limit ?? null);
        if (right)
          expect(right.limit).toBe(
            live.find((a) => a.id === chip.actionId)!.defaultLimit.limit *
              TRUST_LEVEL_BUDGET_FACTOR[template],
          );
      }
    }
    const html_ = section(html('github'), 'map');
    expect(words(html_)).toContain(`Careful: ${GATE_WORDS.free}`);
    expect(html_.match(/<td class="pp-sum">/g)).toHaveLength(github.types.length);
    expect(words(html_)).toContain('the figures here are calls a day');
  });

  it('"A few calls" shows each chosen declared example split by the plugin’s parts (type, resource, action) and what a Careful label does with each; an example the plugin declines shows its reason', () => {
    const github = byId('github');
    const calls = callsOf(github);
    // One per resource type whose parts all sit on it, then the first Careful leaves out, then a declined one.
    for (const type of github.types) {
      expect(
        calls.rows.some((e) => e.parts.length > 0 && e.parts.every((p) => p.type === type.id)),
        type.id,
      ).toBe(true);
    }
    expect(calls.rows.some((e) => e.parts.some((p) => p.careful === 'off'))).toBe(true);
    const declined = calls.rows.find((e) => e.declined !== null)!;
    expect(declined).toBeDefined();
    const page = section(html('github'), 'examples');
    const row = page.slice(page.indexOf(`data-example="${declined.tool}#${declined.sample}"`));
    expect(words(row.slice(0, row.indexOf('</tr>')))).toContain(
      `The plugin declines it: ${declined.declined}`,
    );
    // Every shown part names its type, its resource and its action, and Careful's gate.
    const plugin = loadedById('github');
    const actions = new Map((plugin.actions ?? []).map((a) => [a.id, a]));
    for (const example of calls.rows.filter((e) => e.declined === null)) {
      const tr = page.slice(page.indexOf(`data-example="${example.tool}#${example.sample}"`));
      const cell = tr.slice(0, tr.indexOf('</tr>'));
      for (const part of example.parts) {
        expect(cell).toContain(`data-part="${part.type} ${part.action}"`);
        expect(words(cell)).toContain(part.resource);
        expect(part.careful).toBe(carefulGateOf(actions.get(part.action)!));
        expect(words(cell)).toContain(GATE_SHORT[part.careful]);
      }
    }
    // The parts are the plugin's own: the first sample of push_files, as parts() splits it.
    const sample = plugin.examples!['github__push_files']![0]!;
    const outcome = plugin.parts!('github__push_files', sample.args, sample.resources ?? []);
    const shown = github.examples.find((e) => e.tool === 'github__push_files' && e.sample === 1)!;
    expect('parts' in outcome && outcome.parts.map((p) => [p.type, p.resource, p.action])).toEqual(
      shown.parts.map((p) => [p.type, p.resource, p.action]),
    );
  });

  it('section 6 is "Use cases and default limits", with each action’s default limit and the tools left out; retired actions name their replacement', () => {
    const page = section(html('google-drive'), 'use-cases');
    expect(page).toContain('<p class="pp-k">5 · Use cases and default limits</p>');
    expect(page).toContain('data-excluded-tools');
    for (const tool of byId('google-drive').excludedTools) expect(words(page)).toContain(tool.name);
    expect(section(html('github'), 'use-cases')).not.toContain('data-excluded-tools');
    const github = byId('github');
    const limits = section(html('github'), 'use-cases');
    for (const action of github.actions.filter((a) => !a.deprecated)) {
      expect(limits).toContain(`data-action-id="${action.id}"`);
    }
    // Retired: each deprecated action, its label, and the action that takes its place.
    const base = loadedById('github');
    const renamed: ServicePlugin = {
      ...base,
      actions: (base.actions ?? []).map((a) =>
        a.id === 'github.read-code'
          ? { ...a, deprecated: true, replacedBy: 'github.branch-write' }
          : a,
      ),
    };
    const info = pluginInfo(renamed, CONTEXT)!;
    const retired = section(render({ plugin: info }), 'retired');
    const item = byAnchor(retired, actionAnchorOf('github.read-code'), 'li');
    expect(words(item)).toContain('replaced by Write on a branch');
    expect(item).toContain(`href="#${actionAnchorOf('github.branch-write')}"`);
    expect(words(retired)).toContain(
      'Labels that allow them keep working; no template grants them',
    );
  });

  it('section 6 on the site: each use case the app hands in, how often a busy day runs it, and the calls a busy day makes per action beside its default limit', () => {
    const github = loadedById('github');
    const read = github.actions?.[0]?.id ?? '';
    const info = pluginInfo(github, {
      ...CONTEXT,
      useCases: {
        cases: [{ id: 'fix-a-bug', title: 'Fix a bug on its own branch', runsPerBusyDay: 6 }],
        busyDay: { [read]: 42 },
      },
    })!;
    const page = section(render({ plugin: info }), 'use-cases');
    expect(page).toContain('data-use-case="fix-a-bug"');
    expect(words(page)).toContain('Fix a bug on its own branch · 6 a busy day');
    expect(words(page)).toContain('A busy day');
    expect(byAnchorRow(page, read)).toContain('<td data-busy-day="">42</td>');
    // An action no use case reaches reads 0, not blank.
    const other = github.actions?.find((a) => a.id !== read && a.deprecated !== true)?.id ?? '';
    expect(byAnchorRow(page, other)).toContain('<td data-busy-day="">0</td>');
  });

  it('section 6 on the gateway, handed no use case (it never loads a demo): the default limits and the tools left out only, no placeholder', () => {
    const page = section(html('github'), 'use-cases');
    expect(byId('github').useCases).toBeNull();
    expect(page).not.toContain('data-use-cases');
    expect(page).not.toContain('data-busy-day');
    expect(words(page)).not.toContain('A busy day');
    expect(words(page)).toContain(pageData.DEFAULT_LIMITS_INTRO);
  });

  it('a plugin without resource types, actions and parts has no page', () => {
    const github = loadedById('github');
    for (const missing of ['resourceTypes', 'actions', 'toolActions', 'parts'] as const) {
      const without: ServicePlugin = { ...github, [missing]: undefined };
      expect(pluginInfo(without, CONTEXT), missing).toBeNull();
    }
  });
});

describe('the tools', () => {
  it('a scrolling, focusable, labelled box, each tool with the actions it may carry, linked', () => {
    const github = byId('github');
    const page = section(html('github'), 'tools');
    expect(words(page)).toContain(`${github.tools.length} tools · scroll the list`);
    expect(page).toContain(
      `class="pp-tscroll" role="region" aria-label="${github.tools.length} tools" tabindex="0"`,
    );
    expect(words(page)).toContain("a label's rights are made of the actions above, not of tools");
    const row = page.slice(page.indexOf('data-tool="github__push_files"'));
    expect(row.slice(0, row.indexOf('</tr>'))).toContain(
      `href="#${actionAnchorOf('github.branch-write')}"`,
    );
    expect(words(page)).toContain('git remote');
  });
});

describe('9 · connecting an account', () => {
  it('opens with the kind badge, one of three, for every way', () => {
    const badge = (id: string) =>
      /class="connect-badge">([^<]*)</.exec(section(html(id), 'connect'))?.[1];
    expect(badge('github')).toBe('1 of 3 · a key you create and paste');
    expect(badge('ssh')).toBe('1 of 3 · a key you create and paste');
    expect(badge('miro')).toBe('2 of 3 · you sign in and allow the gateway (its own client)');
    expect(badge('google-calendar')).toBe('3 of 3 · you sign in through an OAuth broker');
  });

  it('a pasted key: the intro, the reach box headed by what it is, the grants without a "For" column', () => {
    const github = byId('github');
    const c = github.credentials[0]!;
    expect(connectSentences(c, 'GitHub')).toEqual([
      `A ${c.label} the person creates at GitHub and pastes once; nobody declares anything beforehand.`,
    ]);
    const page = section(html('github'), 'connect');
    expect(page).toContain(`<div class="pp-reach"><b>${c.reach!.what}</b>`);
    expect(words(page)).toContain('Permission at GitHub Access');
    expect(page).not.toMatch(/<th scope="col">For<\/th>/);
    expect(words(page)).not.toMatch(/\bfor github__/);
    expect(page).toMatch(/<dt>Where<\/dt>.*<dt>Expiry<\/dt>.*<dt>The connect page asks<\/dt>/);
    expect(page).toContain('<dt>Disconnecting</dt>');
  });

  it('alternatives: a CSS-only toggle, first checked, each panel its own steps then the shared ones', () => {
    const vercel = byId('vercel');
    const c = vercel.credentials[0]!;
    const page = section(html('vercel'), 'connect');
    expect(page).toContain('id="alt-0" name="key-shape" checked=""');
    expect(page).toContain('id="alt-1" name="key-shape"/>');
    expect(words(page)).toContain(`Choose one ${c.alternatives.map((a) => a.label).join(' ')}`);
    const panels = [...page.matchAll(/<div class="pp-altpanel alt-(\d)"[^>]*>(.*?)<\/ol><\/div>/g)];
    expect(panels).toHaveLength(c.alternatives.length);
    panels.forEach((m, i) => {
      const alt = c.alternatives[i]!;
      const steps = [...m[2]!.matchAll(/<span class="step-do">([^<]*)<\/span>/g)].map((s) => s[1]);
      expect(steps).toEqual([...alt.steps, ...c.steps].map((s) => s.do.replace(/'/g, '&#x27;')));
    });
    expect(section(html('github'), 'connect')).not.toContain('key-shape');
  });

  it('draws each step’s menu path as a bar after the service’s name, and the screenshot with its provenance line', () => {
    const connect = section(html('github'), 'connect');
    const bars = [...connect.matchAll(/<ol class="path"[^>]*>(.*?)<\/ol>/g)].map((m) => m[1] ?? '');
    const menus = bars.flatMap((bar) => [...bar.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]));
    expect(menus).toEqual(expect.arrayContaining(['Settings', 'Developer settings']));
    expect(connect).toContain(
      '<ol class="path" aria-label="Where to click at GitHub"><li>GitHub</li>',
    );
    const cloudflare = section(html('cloudflare-dns'), 'connect');
    const figures = [...cloudflare.matchAll(/<figure class="shot">(.*?)<\/figure>/g)];
    expect(figures).toHaveLength(1);
    expect(figures[0]![1]).toContain(
      '<figcaption>Cloudflare DNS docs, 2026-11 · from developers.cloudflare.com (CC BY 4.0)</figcaption>',
    );
  });

  it('a brokered service starts with the administrator’s block and is never a registered client', () => {
    for (const id of ['google-calendar', 'outlook']) {
      const plugin = byId(id);
      const c = plugin.credentials[0]!;
      expect(c.clientSource, id).toBe('broker');
      const all = [
        ...brokerAdminSentences(c, plugin.name),
        ...connectSentences(c, plugin.name),
      ].join(' ');
      expect(all).toContain(`\`${c.brokerProvider}\``);
      expect(all).toContain('attested');
      expect(all).not.toMatch(/regist/);
    }
    const connect = section(html('google-calendar'), 'connect');
    expect(connect).toContain('Before anyone connects');
    expect(connect.indexOf('connect-admin')).toBeLessThan(
      connect.indexOf('signs in through the client'),
    );
    expect(connect).toContain(`href="${BROKER_DOC}"`);
    for (const scope of byId('google-calendar').credentials[0]!.scopes) {
      expect(words(connect)).toContain(scope);
    }
    expect(section(html('miro'), 'connect')).not.toContain('connect-admin');
    expect(words(section(html('miro'), 'connect'))).toContain('registers its own client');
  });
});

describe('ServiceMark', () => {
  const PATH = 'M0 0h24v24H0z';

  it('draws the path in the brand colour, the dark theme by the shared rule', () => {
    const html = renderToStaticMarkup(<ServiceMark path={PATH} color="#635BFF" />);
    expect(html).toContain(`d="${PATH}"`);
    expect(html).toContain('--mark-color:#635BFF');
    expect(html).toContain('--mark-color-dark:#635BFF');
  });

  it('hands a near-black brand to the ink in the dark theme', () => {
    expect(serviceMarkColors('#181717').dark).toBeNull();
    const html = renderToStaticMarkup(<ServiceMark path={PATH} color="#181717" />);
    expect(html).toContain('--mark-color:#181717');
    expect(html).toContain('--mark-color-dark:var(--ink)');
  });

  it('keeps the ink without a colour, and has a small size for lists', () => {
    const html = renderToStaticMarkup(<ServiceMark path={PATH} color={null} size="sm" />);
    expect(html).not.toContain('--mark-color');
    expect(html).toContain('class="pp-svc pp-svc-sm"');
    expect(html).toContain('width="16"');
  });
});

describe('the style sheet', () => {
  const css = readFileSync(join(REPO_ROOT, 'packages/plugin-page/src/plugin-page.css'), 'utf8');
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');

  it('declares no colour: every value is a --pp-* property an app maps to its tokens', () => {
    expect(rules).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(rules).not.toMatch(/\b(rgba?|hsla?|oklch)\(/);
    const vars = new Set([...rules.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]!));
    for (const name of vars) {
      expect(name.startsWith('--pp-') || name.startsWith('--mark-color'), name).toBe(true);
    }
  });

  it('scopes every rule under .plugin-page, so nothing leaks into the app around it', () => {
    const selectors = [...rules.matchAll(/(?:^|[{};])\s*([^{}@;]+)\{/g)]
      .map((m) => m[1]!.trim())
      // Split at the commas between selectors, not those inside `:is(…)`.
      .flatMap((s) => s.split(/,(?![^(]*\))/))
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    expect(selectors.length).toBeGreaterThan(100);
    const scoped =
      /^(:root:not\(\[data-theme='light'\]\) |:root\[data-theme='dark'\] )?\.plugin-page\b/;
    for (const selector of selectors) expect(selector, selector).toMatch(scoped);
  });

  it('writes the template toggle and every alternative a plugin may need', () => {
    for (const key of ['c', 't', 'a']) expect(css).toContain(`#tpl-${key}:checked ~ * .q.t-${key}`);
    for (let i = 0; i < 4; i += 1) expect(css).toContain(`#alt-${i}:checked`);
  });
});
