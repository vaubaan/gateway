/**
 * What a service's page shows, section by section (website spec §2.3, the "Atlas" layout),
 * as plain data every rendering reads: the HTML page (`ServicePage.tsx`, on the site and in
 * the gateway's Reference) and the site's Markdown twin (`pluginPageMarkdown`). Every
 * sentence is a fixed template over a plugin field: the words of the decision model come
 * from `@vaubaan/policy-engine` — the rows, their reasons and the sentence of what the
 * templates do with each, the gate words, the templates' names and hints —; this module
 * only places, counts and joins them. The page never says "tier" and prints no severity
 * word.
 */
import {
  GATE_WORDS,
  ROW_GATE_SENTENCES,
  ROW_WORDS,
  TRUST_LEVEL_BUDGET_FACTOR,
  TRUST_LEVEL_LABELS,
  TRUST_LEVELS,
  type GateWord,
  type Reason,
  type Row,
  type TrustLevel,
} from '@vaubaan/policy-engine';
import type { TokenExpiry } from '@vaubaan/plugin-sdk';

import type { ExampleInfo, PartInfo } from './examples';
import type {
  ActionInfo,
  ConnectStepInfo,
  CredentialInfo,
  DefaultRuleInfo,
  PluginInfo,
  ResourceTypeInfo,
  RuleConditionInfo,
} from './info';

export { actionAnchorOf, CONNECT_ANCHOR, typeAnchorOf } from './anchors';

// ---------------------------------------------------------------------------
// Small words
// ---------------------------------------------------------------------------

/** "a", "a and b", "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** "a", "a or b", "a, b, or c": the conditions of an `or` rule. */
export function orWords(items: readonly string[]): string {
  if (items.length <= 2) return items.join(' or ');
  return `${items.slice(0, -1).join(', ')}, or ${items[items.length - 1]}`;
}

export function capitalise(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

export function plural(n: number, one: string, other: string): string {
  return `${n} ${n === 1 ? one : other}`;
}

/** "5,000": a limit as the gateway's interface writes it. */
export function figure(n: number): string {
  return n.toLocaleString('en-US');
}

/** "a" or "an" before a word, by its first letter. */
function article(word: string): string {
  return /^[aeiou]/i.test(word) ? 'An' : 'A';
}

const DAY_SECONDS = 24 * 3600;

/** A period in words: "day", "7 days", "2 hours", "90 seconds". */
function periodWords(seconds: number): string {
  if (seconds === DAY_SECONDS) return 'day';
  if (seconds % DAY_SECONDS === 0) return `${seconds / DAY_SECONDS} days`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hours`;
  return `${seconds} seconds`;
}

/** "300 a day"; "300 per 7 days" for another period. */
export function limitWords(limit: number, periodSeconds: number): string {
  return periodSeconds === DAY_SECONDS
    ? `${figure(limit)} a day`
    : `${figure(limit)} per ${periodWords(periodSeconds)}`;
}

/** "at most 120 calls a minute, whatever the mission". */
export function ceilingWords(ceiling: NonNullable<ActionInfo['rateCeiling']>): string {
  const per = ceiling.windowSeconds === 60 ? 'a minute' : `in ${ceiling.windowSeconds} seconds`;
  return `at most ${plural(ceiling.calls, 'call', 'calls')} ${per}, whatever the mission`;
}

/** "Careful ×1". */
export function templateHeading(template: TrustLevel): string {
  return `${TRUST_LEVEL_LABELS[template]} ×${TRUST_LEVEL_BUDGET_FACTOR[template]}`;
}

/**
 * The section numbers of the page, in order, the model first ("3 · The map"); the retired
 * actions only when there are some. `extras` are an app's own sections after connecting an
 * account (the site's health and links), numbered on.
 */
export function sectionNumbers<E extends string = never>(
  plugin: PluginInfo,
  extras: readonly E[] = [],
): Readonly<Record<SectionId | E, number>> {
  const order: (SectionId | E)[] = [
    'model',
    'actions',
    'map',
    'examples',
    'use-cases',
    'tools',
    ...(retiredOf(plugin).length > 0 ? (['retired'] as const) : []),
    'connect',
    ...extras,
  ];
  const numbers = Object.fromEntries(order.map((id, i) => [id, i + 1]));
  return { retired: 0, ...numbers } as Record<SectionId | E, number>;
}

/** The sections every rendering of the page draws, in order (`retired` only when some). */
export type SectionId =
  'model' | 'actions' | 'map' | 'examples' | 'use-cases' | 'tools' | 'retired' | 'connect';

/** The kicker and the title of each section. */
export const SECTION_KICKERS: Readonly<Record<SectionId, string>> = {
  model: 'The model',
  actions: 'Actions',
  map: 'The map',
  examples: 'A few calls',
  'use-cases': 'Use cases and default limits',
  tools: 'Tools',
  retired: 'Retired actions',
  connect: 'Connecting an account',
};

/** The live actions: the deprecated ones are only in the retired section. */
export function liveActions(plugin: Pick<PluginInfo, 'actions'>): ActionInfo[] {
  return plugin.actions.filter((action) => !action.deprecated);
}

// ---------------------------------------------------------------------------
// 1 · The header
// ---------------------------------------------------------------------------

/** The lede: what the plugin is for, then its own description. */
export function ledeOf(plugin: PluginInfo): string {
  return `The ${plugin.name} plugin lets a Vaubaan Gateway mission use ${plugin.name} without handing the agent a credential. ${plugin.description}`.trim();
}

/** "35 actions", "61 tools and the git remote": the counts line, the gateways added by the app. */
export function countsOf(plugin: PluginInfo): string[] {
  return [
    plural(plugin.counts.actions, 'action', 'actions'),
    plural(plugin.counts.tools, 'tool', 'tools') + (plugin.gitRemote ? ' and the git remote' : ''),
  ];
}

// ---------------------------------------------------------------------------
// 2 · The model
// ---------------------------------------------------------------------------

export const MODEL_SENTENCE =
  'Each kind of resource hangs from one parent, from the account itself down. Every action acts on one kind, and a label sorts the resources of one kind by rules on the fields shown here.';

/** What a field's values are, when the service gives no closed set. */
export const FREE_TEXT = 'free text';

/** How the resources of a type are found, in words. */
export const FINDING_WORDS: Readonly<Record<ResourceTypeInfo['finding'], string>> = {
  listed: 'listed by the account',
  named: 'named by calls only',
};

/** The mark of a type that carries a person's correspondents. */
export const CORRESPONDENT_WORDS = "a person's correspondents";

/** The mark of the root, the account itself. */
export const ROOT_WORDS = 'the account itself';

/** The legend under the tree. */
export const MODEL_LEGEND: readonly string[] = [
  `${FINDING_WORDS.listed}: the gateway lists them with the account's key`,
  `${FINDING_WORDS.named}: a call names one, and the rules place it by what the call gives`,
  'rule fields: what a label’s rules may test, with their values',
  'default rules: written when an account is connected, in order, the first that matches wins',
];

/** One condition of a default rule, in words: `main`, `protection protected`, `not name …`. */
export function conditionWords(condition: RuleConditionInfo, type: ResourceTypeInfo): string {
  const field = type.fields.find((f) => f.name === condition.field);
  const negated = condition.not ? 'not ' : '';
  if (condition.from !== null) {
    return `${condition.fieldWord} ${condition.not ? 'is not' : 'is'} the account's \`${condition.from}\``;
  }
  const glob = condition.glob ?? '';
  // A name, or a value of a closed field, reads as itself: "main", "protected".
  if (condition.field === 'name' || field?.values?.includes(glob)) return `${negated}${glob}`;
  return `${negated}${condition.fieldWord} ${glob}`;
}

/** "main, release/*, or protected → protected". */
export function ruleWords(rule: DefaultRuleInfo, type: ResourceTypeInfo): string {
  const conditions = rule.when.map((condition) => conditionWords(condition, type));
  const joined = rule.operator === 'or' ? orWords(conditions) : conditions.join(' and ');
  return `${joined} → ${rule.label}`;
}

/** A resource type as the model draws it, its children nested. */
export interface TypeNode {
  readonly type: ResourceTypeInfo;
  readonly root: boolean;
  /** "branch / branches". */
  readonly words: string;
  /** "named by its name", "named by its address". */
  readonly name: string;
  /** "protection: protected, unprotected", "domain: free text". */
  readonly fields: readonly string[];
  readonly finding: string;
  /** The default rules, in order, in words. */
  readonly rules: readonly string[];
  readonly children: readonly TypeNode[];
}

export interface ModelView {
  readonly title: string;
  /** "2 kinds of resource." */
  readonly counts: string;
  readonly root: TypeNode | null;
  /** The tree said in one line, for a screen reader. */
  readonly label: string;
  /** The Account callout: what one account of the service is. */
  readonly account: string;
  /** The Labels callout. */
  readonly labels: string;
}

/** The Labels callout: what a label is, the page naming none of its own. */
export const LABELS_SENTENCE =
  "A label is a person's rules over these fields, for one kind of resource: the first rule that matches a resource puts it in its label, and the label carries the rights, made of the actions below. A resource no rule matches is Unsorted and nothing reaches it. The default rules are where a connected account starts; a person edits them like any other.";

function nodeOf(type: ResourceTypeInfo, types: readonly ResourceTypeInfo[]): TypeNode {
  return {
    type,
    root: type.parent === null,
    words: `${type.word.one} / ${type.word.other}`,
    name: `named by its ${type.nameWord}`,
    fields: type.fields.map(
      (field) => `${field.word}: ${field.values ? field.values.join(', ') : FREE_TEXT}`,
    ),
    finding: type.parent === null ? ROOT_WORDS : FINDING_WORDS[type.finding],
    rules: type.defaultRules.map((rule) => ruleWords(rule, type)),
    children: types.filter((t) => t.parent === type.id).map((t) => nodeOf(t, types)),
  };
}

export function modelOf(plugin: PluginInfo): ModelView {
  const rootType = plugin.types.find((type) => type.parent === null) ?? null;
  const root = rootType ? nodeOf(rootType, plugin.types) : null;
  const rootWord = rootType?.word.one ?? '';
  return {
    title: `How ${plugin.name} is modelled`,
    counts: `${plural(plugin.types.length, 'kind', 'kinds')} of resource.`,
    root,
    label: `Tree: ${plugin.types
      .map((t) => (t.parent === null ? t.word.one : `${t.word.one} under ${t.parent}`))
      .join('; ')}`,
    account: `One account of ${plugin.name} is one ${rootWord}: the root of the tree, the account itself. Every other resource of the account hangs from it.`,
    labels: LABELS_SENTENCE,
  };
}

// ---------------------------------------------------------------------------
// 3 · Actions
// ---------------------------------------------------------------------------

export const ACTIONS_SENTENCE =
  'An action is one thing a call can do on one kind of resource. A call is split into parts, one resource and one action each, and each part is judged on the label its resource is in; a label’s rights are made of actions.';

/** What a card says when no tool's parts carry the action. */
export const NO_TOOL = 'no tool';

/** "Carried by"; before the tools of a card. */
export const CARRIED_BY = 'Carried by';

export function actionsTitle(plugin: PluginInfo): string {
  return `What an agent does at ${plugin.name}: ${plural(plugin.counts.actions, 'action', 'actions')}`;
}

export interface ActionGroup {
  readonly type: ResourceTypeInfo;
  /** The live actions on the type, declaration order. */
  readonly actions: readonly ActionInfo[];
}

/** One group per resource type, the root first, in the tree's order. */
export function actionGroupsOf(plugin: PluginInfo): ActionGroup[] {
  const live = liveActions(plugin);
  return plugin.types.map((type) => ({
    type,
    actions: live.filter((action) => action.type === type.id),
  }));
}

/** What a group says when no live action acts on its type. */
export const NO_ACTION = 'No action acts on this kind of resource.';

// ---------------------------------------------------------------------------
// 4 · The map
// ---------------------------------------------------------------------------

/** The rows of the map, hardest to repair first. */
export const MAP_ROWS: readonly Row[] = [4, 3, 2, 1];

/** A gate in one short word, on a chip of the map; the legend gives the gateway's words beside it. */
export const GATE_SHORT: Readonly<Record<GateWord, string>> = {
  free: 'yes',
  ask: 'ask me',
  off: 'no',
};

/** The legend of the template toggle. */
export const TEMPLATE_LEGEND = 'Template';

/** What a template does with an action. */
export interface CellValue {
  readonly template: TrustLevel;
  readonly gate: GateWord;
  /** Calls a day; `null` when the template grants nothing. */
  readonly limit: number | null;
  readonly periodSeconds: number;
}

/** What follows the gate word on a chip: " · 1,000 a day", or nothing. */
export function cellSuffix(value: CellValue): string {
  return value.limit === null ? '' : ` · ${limitWords(value.limit, value.periodSeconds)}`;
}

/** "yes · 1,000 a day", "no". */
export function cellWords(value: CellValue): string {
  return `${GATE_SHORT[value.gate]}${cellSuffix(value)}`;
}

/** An action on the map: one row, one column. */
export interface MapChip {
  readonly actionId: string;
  readonly label: string;
  /** The plugin's reason, behind an (i). */
  readonly reason: string;
  readonly row: Row;
  /** The branch of the tree that put it in its row; `null` in the harmless row. */
  readonly rowReason: Reason | null;
  /** One per template. */
  readonly values: readonly CellValue[];
}

export interface MapRowView {
  readonly row: Row;
  readonly word: string;
  /** What the templates do with the row (`ROW_GATE_SENTENCES`). */
  readonly gates: string;
  /** One cell per resource type, in the tree's order. */
  readonly cells: readonly (readonly MapChip[])[];
}

export interface MapSum {
  readonly template: TrustLevel;
  readonly text: string;
}

export interface MapView {
  readonly columns: readonly ResourceTypeInfo[];
  readonly rows: readonly MapRowView[];
  /** One list per column: the sum line of each template. */
  readonly sums: readonly (readonly MapSum[])[];
  readonly intro: string;
}

function valuesOf(action: ActionInfo): CellValue[] {
  return TRUST_LEVELS.map((template) => ({
    template,
    gate: action.templates[template].gateWord,
    limit: action.templates[template].limit,
    periodSeconds: action.defaultLimit.periodSeconds,
  }));
}

function sumText(template: TrustLevel, counts: Record<GateWord, number>): string {
  const parts = [`${GATE_WORDS.free} ${counts.free}`, `${GATE_WORDS.ask} ${counts.ask}`];
  if (counts.off > 0) parts.push(`${GATE_WORDS.off} ${counts.off}`);
  return `${TRUST_LEVEL_LABELS[template]}: ${parts.join(', ')}.`;
}

export function mapOf(plugin: PluginInfo): MapView {
  const columns = plugin.types;
  const live = liveActions(plugin);
  const chip = (action: ActionInfo): MapChip => ({
    actionId: action.id,
    label: action.label,
    reason: action.reason,
    row: action.row,
    rowReason: action.rowReason,
    values: valuesOf(action),
  });
  const rows = MAP_ROWS.map((row): MapRowView => ({
    row,
    word: ROW_WORDS[row],
    gates: ROW_GATE_SENTENCES[row],
    cells: columns.map((type) =>
      live.filter((action) => action.type === type.id && action.row === row).map(chip),
    ),
  }));
  const sums = columns.map((type) => {
    const own = live.filter((action) => action.type === type.id);
    return TRUST_LEVELS.map((template) => {
      const counts: Record<GateWord, number> = { free: 0, ask: 0, off: 0 };
      for (const action of own) counts[action.templates[template].gateWord] += 1;
      return { template, text: sumText(template, counts) };
    });
  });
  return {
    columns,
    rows,
    sums,
    intro: `${plural(live.length, 'action', 'actions')} on ${plural(columns.length, 'kind', 'kinds')} of resource, in the four rows of the tree, the hardest to repair first. For the chosen template, each action gives ${GATE_SHORT.free}, ${GATE_SHORT.ask} or ${GATE_SHORT.off}, and the limit the template writes.`,
  };
}

/** The period note under the map. */
export const PERIOD_NOTE =
  "A template sets each limit to the action's default limit ×1, ×3 or ×10, sized for a day: the figures here are calls a day.";

// ---------------------------------------------------------------------------
// 5 · A few calls
// ---------------------------------------------------------------------------

/** A value of a call, shortened for a page: long strings cut, nested values kept. */
function shortValue(value: unknown): unknown {
  if (typeof value === 'string') return value.length > 48 ? `${value.slice(0, 45)}…` : value;
  if (Array.isArray(value)) {
    const shown = value.slice(0, 4).map(shortValue);
    return value.length > 4 ? [...shown, `…${value.length - 4} more`] : shown;
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shortValue(v)]));
  }
  return value;
}

/** `github__create_pr {"repo":"acme/web",…}` */
export function callWords(example: ExampleInfo): string {
  return `${example.tool} ${JSON.stringify(shortValue(example.args))}`;
}

/** The words of a part: its type, its resource, its action. */
export function partWords(part: PartInfo, plugin: PluginInfo): string {
  const word = plugin.types.find((type) => type.id === part.type)?.word.one ?? part.type;
  return `${word} ${part.resource} · ${part.action}`;
}

/** What the page says of a call the plugin declines, before its reason. */
export const DECLINED_WORDS = 'The plugin declines it';

export interface CallsView {
  readonly total: number;
  /** The first call wholly on each type, then the first Careful leaves out, then the first declined. */
  readonly rows: readonly ExampleInfo[];
  /** The sentence before the link to the examples as code. */
  readonly intro: string;
  /** "The 42 calls, as code". */
  readonly linkLabel: string;
}

/** Whether a Careful label leaves out one of the call's parts. */
function carefulLeavesOut(example: ExampleInfo): boolean {
  return example.parts.some((part) => part.careful === 'off');
}

/**
 * The calls the page shows: for each resource type, the first declared example whose parts
 * all sit on it; then the first one Careful leaves out; then the first the plugin declines.
 */
export function callsOf(plugin: PluginInfo): CallsView {
  const all = plugin.examples;
  const chosen: ExampleInfo[] = [];
  for (const type of plugin.types) {
    const pick = all.find(
      (e) =>
        !chosen.includes(e) && e.parts.length > 0 && e.parts.every((part) => part.type === type.id),
    );
    if (pick) chosen.push(pick);
  }
  const leftOut = all.find(carefulLeavesOut);
  if (leftOut && !chosen.includes(leftOut)) chosen.push(leftOut);
  const declined = all.find((e) => e.declined !== null);
  if (declined) chosen.push(declined);
  const careful = TRUST_LEVEL_LABELS.careful;
  const picked = [
    'the first whose parts all sit on each kind of resource',
    ...(leftOut ? [`the first a ${careful} label leaves out`] : []),
    ...(declined ? ['the first the plugin declines'] : []),
  ];
  return {
    total: all.length,
    rows: chosen,
    intro:
      all.length === 0
        ? 'This plugin declares no example yet.'
        : `${plural(all.length, 'declared call', 'declared calls')}, split into parts by the plugin itself when this page was built; here ${listWords(picked)}.`,
    linkLabel: `The ${plural(all.length, 'call', 'calls')}, as code`,
  };
}

// ---------------------------------------------------------------------------
// 6 · Use cases and default limits
// ---------------------------------------------------------------------------

/** Before the default limits: each action's, which a template multiplies. */
export const DEFAULT_LIMITS_INTRO =
  'The default limit of each action, which a template multiplies by 1, 3 or 10:';

/** Before the use cases, on a page the app handed them to (the site). */
export const USE_CASES_INTRO =
  'The classic tasks an agent does with this plugin, replayed on invented data when this page was built: the calls one busy ordinary day makes give each action its default limit, which a template multiplies by 1, 3 or 10.';

/** "Review a pull request · 6 a busy day". */
export function useCaseWords(c: {
  readonly title: string;
  readonly runsPerBusyDay: number;
}): string {
  return `${c.title} · ${figure(c.runsPerBusyDay)} a busy day`;
}

/** The calls of a busy day for an action, on the page that has its use cases: "0" when none reach it. */
export function busyDayOf(plugin: Pick<PluginInfo, 'useCases'>, actionId: string): number | null {
  return plugin.useCases ? (plugin.useCases.busyDay[actionId] ?? 0) : null;
}

export const LEFT_OUT_SENTENCE =
  'Left out on purpose — tools of the service this plugin does not expose:';

// ---------------------------------------------------------------------------
// 7 · Tools
// ---------------------------------------------------------------------------

export const TOOLS_NOTE =
  "A tool's actions depend on its arguments, so a label's rights are made of the actions above, not of tools.";

export function toolsIntro(plugin: PluginInfo): string {
  return `${plural(plugin.tools.length, 'tool', 'tools')}. ${TOOLS_NOTE}`;
}

export function toolsCount(plugin: PluginInfo): string {
  return `${plural(plugin.tools.length, 'tool', 'tools')} · scroll the list`;
}

/** Under the tools of a service the gateway is also the git remote of; its link is a path of the documentation site. */
export const GIT_REMOTE_SENTENCE =
  "The instance is also the agents' git remote for this service: `git clone` and `git push` go through the gateway with the mission key, every pushed ref decided like a tool call ([git remote](/docs/missions/git-remote)).";

// ---------------------------------------------------------------------------
// 8 · Retired actions
// ---------------------------------------------------------------------------

export const RETIRED_SENTENCE =
  'Labels that allow them keep working; no template grants them, and no new label is offered them.';

/** The deprecated actions, declaration order. */
export function retiredOf(plugin: Pick<PluginInfo, 'actions'>): ActionInfo[] {
  return plugin.actions.filter((action) => action.deprecated);
}

// ---------------------------------------------------------------------------
// 9 · Connecting an account
// ---------------------------------------------------------------------------

/**
 * The docs page of the OAuth broker, as a path of the documentation site: each app resolves
 * it (`ServicePage`'s `href`), the site as it is, the gateway under its `docs.url`.
 */
export const BROKER_DOC = '/docs/operations/oauth-broker';

/** Every step of a way of connecting: each alternative's, then the shared ones. */
export function allSteps(c: Pick<CredentialInfo, 'steps' | 'alternatives'>): ConnectStepInfo[] {
  return [...c.alternatives.flatMap((alt) => alt.steps), ...c.steps];
}

/** The expiry of a pasted key, after "Expiry:"; `escape` is the twin's Markdown escape, none for HTML. */
export function expiryText(
  expiry: TokenExpiry,
  escape: (value: string) => string = (value) => value,
): string {
  switch (expiry.kind) {
    case 'service-reports':
      return 'the service tells the gateway the date, and the account page warns before it.';
    case 'person-types':
      return `about ${expiry.recommendedDays} days, chosen at the service; the service does not tell the gateway the date.`;
    case 'none':
      return escape(expiry.reason);
  }
}

/** Between two menu labels of a path, in the twin. */
export const PATH_SEPARATOR = '›';

/** The legend of the alternatives' toggle. */
export const ALTERNATIVES_LEGEND = 'Choose one';

/**
 * The three ways of connecting, numbered so a reader learns there are only three (website
 * spec §2.3 item 9): the badge that opens the section, by client source. An `ssh-key` way is
 * the first kind, its key pair said by `connectSentences`.
 */
export const CONNECT_KINDS: Readonly<
  Record<
    Exclude<CredentialInfo['clientSource'], 'host'>,
    { readonly n: 1 | 2 | 3; readonly words: string }
  >
> = {
  'pasted-key': { n: 1, words: 'a key you create and paste' },
  'gateway-registered': { n: 2, words: 'you sign in and allow the gateway (its own client)' },
  broker: { n: 3, words: 'you sign in through an OAuth broker' },
};

/** "1 of 3 · a key you create and paste". */
export function connectKindBadge(c: Pick<CredentialInfo, 'clientSource'>): string {
  // The gateway's own account is none of the three: nothing comes from a service.
  if (c.clientSource === 'host') return 'One click · your own account on the gateway';
  const kind = CONNECT_KINDS[c.clientSource];
  return `${kind.n} of 3 · ${kind.words}`;
}

/** The declaration in code words, beside the badge: `api-key · fine-grained personal access token`. */
export function connectKindCode(c: CredentialInfo): string {
  switch (c.clientSource) {
    case 'host':
      return 'host';
    case 'broker':
      return `oauth2 · broker · ${c.brokerProvider ?? ''}`;
    case 'gateway-registered':
      return 'oauth2 · clientRegistration';
    case 'pasted-key':
      return c.label ? `${c.kind} · ${c.label}` : c.kind;
  }
}

/** The sentences that open the connect block: what the person does, by where the credential comes from. */
export function connectSentences(c: CredentialInfo, service: string): string[] {
  switch (c.clientSource) {
    case 'host':
      return [
        `Nothing to create or paste: one click, “Connect”, on the connect screen of ${service}. The account is the person's own place on the gateway; it holds no secret and is never shared.`,
      ];
    case 'broker':
      return [
        `${service} signs in through the client of an OAuth broker: nothing is created or pasted, the person signs in at ${service} and allows the gateway.`,
      ];
    case 'gateway-registered':
      return [
        `The person signs in at ${service} and allows the gateway; nothing is created or pasted. The gateway registers its own client at the service the first time someone connects, one per instance.`,
      ];
    case 'pasted-key': {
      if (c.kind === 'ssh-key') {
        return [
          'The instance generates a key pair; the person installs its public key on the host. Nothing secret is pasted.',
        ];
      }
      const label = c.label ?? 'key';
      return [
        `${article(label)} ${label} the person creates at ${service} and pastes once; nobody declares anything beforehand.`,
      ];
    }
  }
}

/** The heading of the grants to give at the service. */
export function grantsHeading(service: string): string {
  return `Permission at ${service}`;
}

/** The title of the administrator's block a brokered service opens with. */
export const BROKER_ADMIN_TITLE = 'Before anyone connects';

/** What an administrator does once, before anyone connects a brokered service. */
export function brokerAdminSentences(c: CredentialInfo, service: string): string[] {
  return [
    `The instance must be enrolled with an OAuth broker serving the service \`${c.brokerProvider ?? ''}\`; an administrator sets it up once, for everyone on the instance. Until then ${service} reads "not configured" on the connect screen.`,
    'Two ways to get one: enrol with a broker someone else operates, or run the published broker image with your own client at the service.',
    "The gateway's pages tell whether the broker is attested.",
  ];
}

/**
 * The credits of the screenshots on the plugin pages, one per documentation and licence
 * ("GitHub docs, docs.github.com (CC BY 4.0)"), generated from the declarations; `null` when
 * no page shows one taken from someone else's documentation.
 */
export function screenshotCredits(plugins: readonly PluginInfo[]): string | null {
  const credits = new Map<string, string>();
  for (const plugin of plugins) {
    for (const c of plugin.credentials) {
      for (const step of allSteps(c)) {
        const shot = step.figure;
        if (!shot || shot.sourceHost === null || shot.licence === 'ours') continue;
        const key = `${shot.sourceHost} ${shot.licence}`;
        if (!credits.has(key)) {
          credits.set(key, `${plugin.name} docs, ${shot.sourceHost} (${shot.licenceWords})`);
        }
      }
    }
  }
  if (credits.size === 0) return null;
  return `Screenshots on these pages come from the services' own documentation where its licence allows it: ${listWords([...credits.values()])}.`;
}
