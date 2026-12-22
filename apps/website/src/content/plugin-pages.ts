/**
 * The Markdown of the plugin pages (website spec §2.3, §2.4), the connect guide
 * included (section 9). One string per page: the site renders it as HTML and
 * serves it as the page's Markdown twin.
 */
import { githubBlob, githubTree } from '../site/constants';
import {
  callsWords,
  countWords,
  gatewaysSentence,
  healthFootnote,
  healthOf,
  type HealthSnapshot,
  type LineFigures,
  NOT_READ,
  type PluginHealth,
  rateWords,
} from './health';
import { code, markdownTable, text } from './markdown';
import {
  GATE_WORDS,
  REASON_WORDS,
  ROW_WORDS,
  TRUST_LEVEL_HINTS,
  TRUST_LEVEL_LABELS,
  TRUST_LEVELS,
} from '@vaubaan/policy-engine';

import { connectGuidePath, siteDir, twinPathOf } from './outputs';
import {
  ACTIONS_SENTENCE,
  actionGroupsOf,
  actionsTitle,
  ALTERNATIVES_LEGEND,
  BROKER_ADMIN_TITLE,
  BROKER_DOC,
  brokerAdminSentences,
  callsOf,
  callWords,
  CARRIED_BY,
  ceilingWords,
  cellWords,
  connectKindBadge,
  connectKindCode,
  connectSentences,
  CORRESPONDENT_WORDS,
  countsOf,
  busyDayOf,
  DECLINED_WORDS,
  DEFAULT_LIMITS_INTRO,
  expiryText,
  GATE_SHORT,
  GIT_REMOTE_SENTENCE,
  grantsHeading,
  LEFT_OUT_SENTENCE,
  ledeOf,
  limitWords,
  liveActions,
  mapOf,
  MODEL_LEGEND,
  MODEL_SENTENCE,
  modelOf,
  NO_ACTION,
  NO_TOOL,
  PATH_SEPARATOR,
  PERIOD_NOTE,
  partWords,
  plural,
  retiredOf,
  RETIRED_SENTENCE,
  screenshotCredits,
  SECTION_KICKERS,
  templateHeading,
  TEMPLATE_LEGEND,
  toolsIntro,
  USE_CASES_INTRO,
  useCaseWords,
  type MapChip,
  type TypeNode,
} from '@vaubaan/plugin-page/page-data';
import type {
  ActionInfo,
  ConnectStepInfo,
  CredentialInfo,
  ExampleInfo,
  PluginInfo,
} from '@vaubaan/plugin-page/info';
import { thresholdsSentence, type ValidationThresholds } from './thresholds';

export interface PluginWithHealth extends PluginInfo {
  readonly health: PluginHealth;
}

export function withHealth(
  plugins: readonly PluginInfo[],
  snapshot: HealthSnapshot,
): PluginWithHealth[] {
  return plugins.map((p) => ({ ...p, health: healthOf(snapshot, p.id, p.version) }));
}

/** `/plugins`, `/plugins/health`, `/plugins/<id>`: the pages that carry health. */
export const PLUGIN_GROUP_PATH = /^\/plugins(\/health|\/[a-z][a-z0-9-]*)?$/;

/**
 * The Markdown of every page that carries health, by path. Built once at
 * build time with nothing read (the shape of the pages), and again at request
 * time with the collector's snapshot (`src/site/live.ts`).
 */
export function pluginGroupMarkdown(
  plugins: readonly PluginWithHealth[],
  thresholds: ValidationThresholds,
  snapshot: HealthSnapshot,
): Record<string, string> {
  const markdown: Record<string, string> = {
    '/plugins': pluginListMarkdown(plugins, thresholds),
    '/plugins/health': healthPageMarkdown(thresholds, snapshot),
  };
  for (const plugin of plugins) {
    markdown[`/plugins/${plugin.id}`] = pluginPageMarkdown(plugin, thresholds);
  }
  return markdown;
}

export function pluginPageTitle(plugin: Pick<PluginInfo, 'name'>): string {
  return `${plugin.name} plugin`;
}

export function pluginPageDescription(plugin: PluginInfo): string {
  return `${plugin.name} plugin of Vaubaan Gateway, version ${plugin.version}: ${plural(plugin.counts.types, 'kind', 'kinds')} of resource, ${plugin.counts.actions} actions, ${plugin.counts.tools} tools.`;
}

/** The links of a plugin page (section 10): connect, handbook, actions as code, source, Markdown twin. */
export function pluginLinks(
  plugin: PluginInfo,
): { readonly label: string; readonly href: string }[] {
  return [
    { label: `Connect a ${plugin.name} account`, href: connectGuidePath(plugin.id) },
    ...(plugin.docsUrl ? [{ label: `How ${plugin.name} is modelled`, href: plugin.docsUrl }] : []),
    {
      label: 'The actions, as code',
      href: githubBlob(`${siteDir(plugin)}/src/actions.yaml`),
    },
    { label: 'The plugin source', href: githubTree(siteDir(plugin)) },
    { label: 'This page as Markdown', href: twinPathOf(`/plugins/${plugin.id}`) },
  ];
}

/** An action as the twin names it: its label and its id. */
function actionWords(label: string, actionId: string): string {
  return `${text(label)} ${code(actionId)}`;
}

/** "Careful: no · Trusting: ask me · 150 a day · …" for one action. */
function templatesWords(values: MapChip['values']): string {
  return TRUST_LEVELS.map((template) => {
    const value = values.find((v) => v.template === template);
    return value ? `${TRUST_LEVEL_LABELS[template]}: ${cellWords(value)}` : '';
  })
    .filter(Boolean)
    .join(' · ');
}

/** One resource type of the model as an outline line, its rules, then its children, indented. */
function typeLines(node: TypeNode, depth: number): string[] {
  const indent = '  '.repeat(depth);
  const facts = [
    text(node.words),
    `named by its ${text(node.type.nameWord)}`,
    node.finding,
    ...(node.type.correspondent ? [CORRESPONDENT_WORDS] : []),
    `rule fields: ${node.fields.length > 0 ? node.fields.map(text).join('; ') : 'only its name'}`,
  ];
  return [
    `${indent}- ${code(node.type.id)} (${facts.join('; ')})${node.type.narrative ? ` — ${text(node.type.narrative)}` : ''}`,
    ...node.rules.map((rule, i) => `${indent}  ${i + 1}. ${rule}`),
    ...node.children.flatMap((child) => typeLines(child, depth + 1)),
  ];
}

function modelMarkdown(plugin: PluginInfo): string[] {
  const model = modelOf(plugin);
  return [
    `## ${text(model.title)}`,
    '',
    `${model.counts} ${MODEL_SENTENCE}`,
    '',
    ...(model.root ? typeLines(model.root, 0) : []),
    '',
    ...MODEL_LEGEND.map((line) => `- ${line}`),
    '',
    `- **Account**: ${text(model.account)}`,
    `- **Labels**: ${model.labels}`,
    '',
  ];
}

function actionMarkdown(action: ActionInfo): string[] {
  const row = `${ROW_WORDS[action.row]}${action.rowReason ? ` (${REASON_WORDS[action.rowReason]})` : ''}`;
  return [
    `- **${text(action.label)}** ${code(action.id)} — ${row}. ${text(action.reason)}`,
    `  - Default limit: ${limitWords(action.defaultLimit.limit, action.defaultLimit.periodSeconds)}${action.rateCeiling ? `; ${ceilingWords(action.rateCeiling)}` : ''}.`,
    `  - ${CARRIED_BY}: ${action.tools.length > 0 ? action.tools.map(code).join(', ') : NO_TOOL}.`,
  ];
}

function actionsMarkdown(plugin: PluginInfo): string[] {
  return [
    `## ${actionsTitle(plugin)}`,
    '',
    ACTIONS_SENTENCE,
    '',
    ...actionGroupsOf(plugin).flatMap((group) => [
      `### ${text(group.type.word.one)}`,
      '',
      ...(group.actions.length === 0 ? [NO_ACTION] : group.actions.flatMap(actionMarkdown)),
      '',
    ]),
  ];
}

/** The map as one list per row: each action, its type, its reason, what each template writes. */
function mapMarkdown(plugin: PluginInfo): string[] {
  const map = mapOf(plugin);
  const lines = [
    `## ${SECTION_KICKERS.map}`,
    '',
    map.intro,
    '',
    `${TEMPLATE_LEGEND}: ${TRUST_LEVELS.map((t) => `${templateHeading(t)}: ${TRUST_LEVEL_HINTS[t]}`).join(' ')}`,
    '',
    `${GATE_SHORT.free}: ${GATE_WORDS.free}; ${GATE_SHORT.ask}: ${GATE_WORDS.ask}; ${GATE_SHORT.off}: ${GATE_WORDS.off}.`,
    '',
  ];
  for (const row of map.rows) {
    lines.push(`### ${row.word}`, '', row.gates, '');
    const items = row.cells.flatMap((cell, i) =>
      cell.map((chip) => ({ chip, column: map.columns[i]?.word.one ?? '' })),
    );
    if (items.length === 0) {
      lines.push('None.', '');
      continue;
    }
    for (const { chip, column } of items) {
      const reason = chip.rowReason ? `, ${REASON_WORDS[chip.rowReason]}` : '';
      lines.push(
        `- ${text(column)}: ${actionWords(chip.label, chip.actionId)}${reason} — ${text(chip.reason)} ${templatesWords(chip.values)}.`,
      );
    }
    lines.push('');
  }
  map.columns.forEach((type, i) => {
    lines.push(`- ${text(type.word.one)}: ${(map.sums[i] ?? []).map((s) => s.text).join(' ')}`);
  });
  lines.push('', PERIOD_NOTE, '');
  return lines;
}

function exampleMarkdown(example: ExampleInfo, plugin: PluginInfo): string {
  if (example.declined !== null) {
    return [
      `- ${code(callWords(example))}`,
      `  - ${DECLINED_WORDS}: ${text(example.declined)}`,
    ].join('\n');
  }
  return [
    `- ${code(callWords(example))}`,
    ...example.parts.map(
      (part) =>
        `  - ${text(partWords(part, plugin))}; a ${TRUST_LEVEL_LABELS.careful} label: ${GATE_SHORT[part.careful]}`,
    ),
  ].join('\n');
}

function callsMarkdown(plugin: PluginInfo): string[] {
  const calls = callsOf(plugin);
  const link =
    plugin.examplesSource && calls.total > 0
      ? ` [${calls.linkLabel}](${githubBlob(plugin.examplesSource)}).`
      : '';
  return [
    '## A few calls, split by the plugin',
    '',
    `${calls.intro}${link}`,
    '',
    ...(calls.rows.length > 0 ? [...calls.rows.map((e) => exampleMarkdown(e, plugin)), ''] : []),
  ];
}

function useCasesMarkdown(plugin: PluginInfo): string[] {
  const useCases = plugin.useCases;
  const lines = [
    `## ${SECTION_KICKERS['use-cases']}`,
    '',
    ...(useCases
      ? [USE_CASES_INTRO, '', ...useCases.cases.map((c) => `- ${text(useCaseWords(c))}`)]
      : [DEFAULT_LIMITS_INTRO]),
    '',
    markdownTable(
      useCases ? ['Action', 'A busy day', 'Default limit'] : ['Action', 'Default limit'],
      liveActions(plugin).map((action) => [
        actionWords(action.label, action.id),
        ...(useCases ? [String(busyDayOf(plugin, action.id))] : []),
        limitWords(action.defaultLimit.limit, action.defaultLimit.periodSeconds),
      ]),
    ),
    '',
  ];
  if (plugin.excludedTools.length > 0) {
    lines.push(
      LEFT_OUT_SENTENCE,
      '',
      ...plugin.excludedTools.map((tool) => `- ${code(tool.name)}: ${text(tool.reason)}`),
      '',
    );
  }
  return lines;
}

/**
 * The connect guide as Markdown, in the page's order: the kind, the administrator's
 * block of a brokered service, what the person does, how wide to grant, the steps
 * (one list per alternative, the shared steps continuing it), the permissions to
 * grant, then where, the expiry, the fields and the documentation.
 */
function connectMarkdown(plugin: PluginInfo, c: CredentialInfo): string[] {
  const lines = [`**${connectKindBadge(c)}** — ${code(c.label ?? connectKindCode(c))}`, ''];
  if (c.clientSource === 'broker') {
    lines.push(
      `**${BROKER_ADMIN_TITLE}** (an administrator, once):`,
      '',
      ...brokerAdminSentences(c, plugin.name).map((s) => `- ${s}`),
      `- OAuth provider ${code(c.brokerProvider ?? '')}; scopes asked: ${c.scopes.map(code).join(', ')}. [Your own OAuth broker](${BROKER_DOC})`,
      '',
    );
  }
  lines.push(...connectSentences(c, plugin.name).flatMap((s) => [s, '']));
  if (c.clientSource === 'broker' || c.clientSource === 'host') return lines;
  if (c.clientSource === 'gateway-registered') {
    if (c.scopes.length > 0) lines.push(`Scopes asked: ${c.scopes.map(code).join(', ')}.`, '');
    return lines;
  }
  if (c.reach) {
    lines.push(`**${text(c.reach.what)}** — ${text(c.reach.grant)}. ${text(c.reach.why)}`, '');
  }
  if (c.alternatives.length > 0) {
    lines.push(`${ALTERNATIVES_LEGEND}:`, '');
    for (const alt of c.alternatives) {
      lines.push(`**${text(alt.label)}**${alt.help ? ` — ${text(alt.help)}` : ''}`, '');
      lines.push(...[...alt.steps, ...c.steps].flatMap((step, i) => stepMarkdown(step, i + 1)), '');
    }
  } else if (c.steps.length > 0) {
    lines.push(...c.steps.flatMap((step, i) => stepMarkdown(step, i + 1)), '');
  }
  if (c.noChoice) lines.push(text(c.noChoice), '');
  if (c.permissions.length > 0) {
    lines.push(
      markdownTable(
        [grantsHeading(plugin.name), 'Access'],
        c.permissions.map((p) => [text(p.name), p.access]),
      ),
      '',
    );
  }
  if (c.createUrl) lines.push(`Where: [${c.createUrl}](${c.createUrl})`, '');
  if (c.expiry) lines.push(`Expiry: ${expiryText(c.expiry, text)}`, '');
  if (c.fields.length > 0) {
    lines.push(
      `The connect page asks: ${c.fields.map((f) => `${text(f.label)}${f.secret ? ' (secret)' : ''}`).join(', ')}.`,
      '',
    );
  }
  if (c.docsUrl) lines.push(`The service's documentation: [${c.docsUrl}](${c.docsUrl})`, '');
  return lines;
}

/** The connect section of a plugin page as Markdown: every way of connecting, then how to disconnect. */
export function connectSectionMarkdown(plugin: PluginInfo): string {
  const lines = plugin.credentials.flatMap((c) => connectMarkdown(plugin, c));
  if (plugin.manualRevocation) lines.push(`Disconnecting: ${text(plugin.manualRevocation)}`, '');
  return lines.join('\n').trimEnd();
}

/**
 * `/plugins/<id>` as Markdown: the sections of the page in the same order
 * (website spec §2.3, 1–10), the model as an outline, the actions per type, the map as one
 * list per row.
 */
export function pluginPageMarkdown(
  plugin: PluginWithHealth,
  thresholds: ValidationThresholds,
): string {
  const lines: string[] = [
    `# ${pluginPageTitle(plugin)}`,
    '',
    text(ledeOf(plugin)),
    '',
    `Version ${code(plugin.version)} · ${[...countsOf(plugin), gatewaysSentence(plugin.health, thresholds.windowDays)].join(' · ')}`,
    '',
    ...modelMarkdown(plugin),
    ...actionsMarkdown(plugin),
    ...mapMarkdown(plugin),
    ...callsMarkdown(plugin),
    ...useCasesMarkdown(plugin),
    '## Tools',
    '',
  ];
  if (plugin.tools.length === 0) {
    lines.push('This plugin exposes no tool yet.', '');
  } else {
    lines.push(
      toolsIntro(plugin),
      '',
      markdownTable(
        ['Tool', 'What it does', 'Actions it may carry'],
        plugin.tools.map((tool) => [
          code(tool.name),
          text(tool.title ?? tool.description),
          tool.actions.map(code).join(', '),
        ]),
      ),
      '',
    );
  }
  if (plugin.gitRemote) lines.push(GIT_REMOTE_SENTENCE, '');

  const retired = retiredOf(plugin);
  if (retired.length > 0) {
    const labels = new Map(plugin.actions.map((action) => [action.id, action.label]));
    lines.push(
      `## ${SECTION_KICKERS.retired}`,
      '',
      RETIRED_SENTENCE,
      '',
      ...retired.map(
        (r) =>
          `- ${actionWords(r.label, r.id)}${r.replacedBy ? `: replaced by ${actionWords(labels.get(r.replacedBy) ?? r.replacedBy, r.replacedBy)}` : ''}`,
      ),
      '',
    );
  }

  lines.push(
    '## Connecting an account',
    '',
    connectSectionMarkdown(plugin),
    '',
    '## Health',
    '',
    gatewaysSentence(plugin.health, thresholds.windowDays),
    '',
    versionsTable(plugin.health),
    '',
    validatedSentence(thresholds),
    '',
    healthFootnote(thresholds.windowDays),
    '',
    '## Links',
    '',
    // The twin is this text: it names the page it repeats instead.
    ...pluginLinks(plugin).map((l) =>
      l.href === twinPathOf(`/plugins/${plugin.id}`)
        ? `- The page: [/plugins/${plugin.id}](/plugins/${plugin.id})`
        : `- [${l.label}](${l.href})`,
    ),
    '',
  );
  return lines.join('\n').trimEnd() + '\n';
}

export function validatedSentence(thresholds: ValidationThresholds): string {
  return `A version is marked validated by the community with ${thresholdsSentence(thresholds)}; a gateway shows that mark on the accounts of this service. The figures are refreshed at most hourly ([what they mean](/plugins/health)). It is a community signal, not a security guarantee.`;
}

/**
 * One step of the guide: its menu path in bold ("**Settings › Tokens**"), the
 * sentence, its page as a link, its command as code; its screenshot as an image
 * with the provenance line under it.
 */
function stepMarkdown(step: ConnectStepInfo, n: number): string[] {
  const path =
    step.path.length > 0 ? `**${step.path.map(text).join(` ${PATH_SEPARATOR} `)}** — ` : '';
  const where = step.url ? ` ([open](${step.url}))` : '';
  const command = step.code ? ` ${code(step.code)}` : '';
  const lines = [`${n}. ${path}${text(step.do)}${where}${command}`];
  if (step.figure) {
    lines.push(
      '',
      `   ![${text(step.figure.alt)}](${step.figure.src})`,
      `   *${text(step.figure.attribution)}*`,
      '',
    );
  }
  return lines;
}

/** The figures of a line, in the columns Gateways | Calls | Success. */
export function figureCells(line: LineFigures): string[] {
  return [countWords(line.gateways), callsWords(line.calls), rateWords(line.successRate)];
}

/** The last versions the collector knows, newest first, or why there is none. */
export function versionsTable(health: PluginHealth): string {
  if (health.versions.length === 0) {
    const unread = health.minors[0]?.calls === NOT_READ && health.gateways === NOT_READ;
    return unread
      ? 'No figure: the collector did not answer when this page was rendered; the site tries again within the hour.'
      : 'No version of this plugin has reported a call or a gateway yet.';
  }
  return markdownTable(
    ['Version', 'Gateways', 'Calls', 'Success', 'Validated'],
    health.versions.map((line) => [
      code(line.label),
      ...figureCells(line),
      line.validated ? 'validated' : '',
    ]),
  );
}

/** `/plugins`: every plugin, two rows each: the minor of this release, then the latest other one. */
export function pluginListMarkdown(
  plugins: readonly PluginWithHealth[],
  thresholds: ValidationThresholds,
): string {
  return [
    '# Plugins',
    '',
    `A plugin teaches Vaubaan Gateway one service: its kinds of resource and their actions, how to split a call into parts, how to execute it, how to connect an account. ${plugins.length} plugins ship with the gateway; this list is generated from the repository's \`plugins/\` folder.`,
    '',
    'Each plugin has a row for the minor version it ships at in this release, then one for the most recent other minor the community collector knows, if any; a minor adds up its patch versions.',
    '',
    markdownTable(
      ['Plugin', 'Version', 'Gateways', 'Calls', 'Success'],
      plugins.flatMap((p) =>
        p.health.minors.map((line, index) => [
          `[${p.name}](/plugins/${p.id})`,
          index === 0 ? `${code(line.label)} (this release)` : code(line.label),
          ...figureCells(line),
        ]),
      ),
    ),
    '',
    `${healthFootnote(thresholds.windowDays)} Refreshed at most hourly: [how it is measured](/plugins/health).`,
    '',
    `Write a plugin for another service: [the plugin author's guide](/docs/plugins-guide), with the published kit (\`npx @vaubaan/plugin-cli init\`). Every plugin as data: [/plugins.json](/plugins.json).`,
    '',
    ...creditLines(plugins),
  ].join('\n');
}

/** The credits line of the screenshots, generated from the declarations; nothing when none. */
function creditLines(plugins: readonly PluginInfo[]): string[] {
  const credits = screenshotCredits(plugins);
  return credits ? [text(credits), ''] : [];
}

/** "2026-11-01 15:00 UTC" */
function utcMinute(iso: string): string {
  return `${iso.slice(0, 16).replace('T', ' ')} UTC`;
}

/** `/plugins/health`: what the figures mean, and when they were read. */
export function healthPageMarkdown(
  thresholds: ValidationThresholds,
  snapshot: HealthSnapshot,
): string {
  const when = snapshot.fetchedAt
    ? `The figures on the plugin pages were read from the collector at ${utcMinute(snapshot.fetchedAt)}; they are read again at most once an hour.`
    : 'The collector could not be read, so the plugin pages show "not read"; the site tries again within the hour.';
  return [
    '# Plugin health',
    '',
    `Plugin health says, per plugin version, how many gateways run it, how many calls they reported and how many of those worked, as sent by the instances whose operators turned community telemetry on. The figures are on the [plugin list](/plugins) and on each plugin's page.`,
    '',
    when,
    '',
    '## What the figures are',
    '',
    `- **Calls**: the calls a plugin executed, over the last ${thresholds.windowDays} days, as reported by the instances that share plugin health (one report per call, nothing of the call itself).`,
    `- **Gateways**: the distinct gateways whose daily profile listed the plugin version, over the same window. Only instances that also share usage statistics send a profile, so the figure is a lower bound. A gateway is counted by a random identifier it keeps, sent with that profile only and never with a call, which its administrator can regenerate.`,
    "- **Success**: the share of calls that worked, leaving out calls refused because the service rejected the credential: a revoked or expired token is the user's configuration, not the plugin. Every other failure counts against it, including a service refusing a call the agent got wrong: the rate measures calls that worked, not the plugin's code alone.",
    `- **Validated**: a version with ${thresholdsSentence(thresholds)}. It is the collector's verdict, and what a gateway shows as "validated by the community" on the accounts of that service. The site shows every version's figures whatever their number; validated is only a mark.`,
    '- A minor version (`4.0`) adds up the calls of its patch versions (`4.0.1`, `4.0.2`); its gateways are counted once each, even one that moved from one patch to the next.',
    '',
    '## How it is read',
    '',
    '- The site reads the collector when a page is served and keeps what it read for an hour. When the collector does not answer, a figure reads "not read" — never a guess — and the next render tries again; calls and gateways come from two separate reads, so one can be read without the other.',
    `- Telemetry is off on every instance unless its operator turns it on; what an instance sends is listed on the [trust center](/trust#what-leaves-an-instance).`,
    "- Anyone can send reports, so a determined party could skew a plugin's figures; the thresholds and a global ingestion limit raise the cost, they do not remove it. The status is a community signal, not a security guarantee.",
    `- The thresholds live in one SQL function of the collector, [\`plugin_validation_thresholds()\`](${githubBlob('deploy/collector/schema.sql')}), published in the [collector's README](${githubBlob('deploy/collector/README.md')}#published-thresholds).`,
    '',
    healthFootnote(thresholds.windowDays),
    '',
  ].join('\n');
}
