/**
 * The page data of a service (website spec §2.3, gateway spec §4.2): one loaded plugin —
 * the object `definePlugin` returns, as the gateway's registry holds it at boot and as the
 * site's generator imports it at build — reduced to plain data the page renders
 * (`ServicePage`). `pluginInfo` is the one builder; each app hands it what only it knows
 * (`ServicePageContext`): where a screenshot of the connect guide is served, and, on the
 * site, the folder and package the plugin came from.
 *
 * The page is built from the plugin's SDK 6 declaration only: its resource types, its
 * actions, the actions each tool carries (`toolActions`), its examples split by `parts()`,
 * the tools it leaves out and its credential. A plugin without resource types, actions and
 * `parts()` has no page (`null`). Nothing of the gateway is restated here: an action's row
 * and its reason, the five facts and their words, what a template writes come from
 * `@vaubaan/policy-engine` (`rowOf`, `reasonOf`, `templateRights`, the words of
 * `risk-words.ts`), the client source from the plugin SDK. Each shape below is plain,
 * serialisable data: the site's `plugins.json` writes it out as it is.
 *
 * This entry imports the plugin SDK at run time: the page itself (`.`) imports only its
 * types, so an app that renders saved data needs no SDK.
 */
import {
  isBrokeredSpec,
  NAME_FIELD,
  rootTypeOf,
  screenshotAttribution,
  screenshotLicenceWords,
  screenshotSourceHost,
  type ActionDeclaration,
  type CredentialSpec,
  type DefaultRule,
  type Facts,
  type GuideStep,
  type ResourceType,
  type ServicePlugin,
  type ServiceWord,
  type Screenshot,
  type ScreenshotLicence,
  type TokenExpiry,
  type TokenReach,
} from '@vaubaan/plugin-sdk';
import {
  gateWordOf,
  REASON_AXIS,
  reasonOf,
  rowOf,
  templateRights,
  TRUST_LEVELS,
  WHY_LABELS,
  WHY_ORDER,
  whyValue,
  type GateWord,
  type Reason,
  type Row,
  type TrustLevel,
  type WhyAxis,
} from '@vaubaan/policy-engine';
import type { Gate } from '@vaubaan/shared';

import { ExampleError, splitExamples, type ExampleInfo } from './examples';

export type { Reason, Row } from '@vaubaan/policy-engine';
export { ExampleError, splitExamples, type ExampleInfo, type PartInfo } from './examples';

/**
 * What only the app rendering the page knows (`pluginInfo`'s second argument).
 */
export interface ServicePageContext {
  /** Where the app serves a screenshot of the connect guide: the site `/plugins/<id>/connect/<file>`, the gateway `/reference/<id>/connect/<file>`. */
  readonly figureSrc: (serviceId: string, file: string) => string;
  /** The plugin's folder, from the repository root (`plugins/github`), when the app knows it. */
  readonly dir?: string;
  readonly packageName?: string;
  /** The file declaring the examples, from the repository root, when the app links it. */
  readonly examplesSource?: string | null;
  /**
   * `strict` (the default, the site's build): a declared example that does not split into
   * the plugin's declared parts throws `ExampleError`. `lenient` (a running gateway,
   * which may load a pinned plugin built elsewhere): the page shows no example instead.
   */
  readonly examples?: 'strict' | 'lenient';
  /**
   * The plugin's use cases replayed on its demo data, which only the site hands in: a
   * gateway never loads a plugin's demo (ADR plugin-sdk-6…, D7), so its Reference shows the
   * section without them (website spec §2.3 section 6).
   */
  readonly useCases?: UseCasesInfo;
}

/** A use case of the plugin's demo (`definePluginDemo`): a classic task and how often a busy day runs it. */
export interface UseCaseInfo {
  readonly id: string;
  readonly title: string;
  readonly runsPerBusyDay: number;
}

/** The use cases, and per action the calls of one busy ordinary day they make. */
export interface UseCasesInfo {
  readonly cases: readonly UseCaseInfo[];
  /** Calls a busy day makes per action id; an action no use case reaches is absent. */
  readonly busyDay: Readonly<Record<string, number>>;
}

/**
 * One of the five facts of an action, in the gateway interface's words (style guide §2):
 * `WHY_LABELS`, `whyValue`.
 */
export interface FactInfo {
  readonly axis: WhyAxis;
  /** "Undo", "Blast radius"… */
  readonly label: string;
  /** The declared value (`irreversible`). */
  readonly value: string;
  /** The value in words (`impossible`). */
  readonly word: string;
  /** True when this fact gave the row its reason (`reasonOf`). */
  readonly movesGate: boolean;
}

/** The five facts of an action, in the order the gateway draws them (`WHY_ORDER`). */
export function factsOf(facts: Facts): FactInfo[] {
  const reason = reasonOf(facts);
  const moving = reason === null ? null : REASON_AXIS[reason];
  return WHY_ORDER.map((axis) => ({
    axis,
    label: WHY_LABELS[axis],
    value: facts[axis],
    word: whyValue(axis, facts[axis]),
    movesGate: axis === moving,
  }));
}

/** A field a label's rules may test on a resource of a type, beyond its name. */
export interface RuleFieldInfo {
  readonly name: string;
  readonly word: string;
  /** Its closed values; `null`: free text. */
  readonly values: readonly string[] | null;
}

/** One condition of a default rule, with the word of the field it tests. */
export interface RuleConditionInfo {
  readonly field: string;
  /** The field in the service's word: the type's `nameWord`, the parent's word, a field's word. */
  readonly fieldWord: string;
  /** The glob it matches, `*` any run of characters; `null` with `from`. */
  readonly glob: string | null;
  /** The key of the account's own metadata it is compared with; `null` with `glob`. */
  readonly from: string | null;
  readonly not: boolean;
}

/** A rule the plugin writes for a type when an account is connected, in its order. */
export interface DefaultRuleInfo {
  /** The label it puts a resource in. */
  readonly label: string;
  readonly operator: 'and' | 'or';
  readonly when: readonly RuleConditionInfo[];
}

/** A resource type of the plugin's tree (`resourceTypes`). */
export interface ResourceTypeInfo {
  readonly id: string;
  /** What the service calls one resource of it and several. */
  readonly word: ServiceWord;
  /** The type it hangs from; `null` on the root, the account itself. */
  readonly parent: string | null;
  /** The name of a resource in the service's word (`nameWord`, else `name`). */
  readonly nameWord: string;
  readonly fields: readonly RuleFieldInfo[];
  /** `listed` by the account's discovery, or `named` by calls only. */
  readonly finding: 'listed' | 'named';
  /** It carries a person's correspondents (`correspondentType`). */
  readonly correspondent: boolean;
  readonly narrative: string | null;
  readonly defaultRules: readonly DefaultRuleInfo[];
}

/** What a template writes for an action: the ask (`null`: no right) and the limit. */
export interface TemplateLine {
  readonly gate: Gate | null;
  /** The word class the page draws (`gateWordOf`; `off` when the template grants nothing). */
  readonly gateWord: GateWord;
  /** Calls per `periodSeconds` of the default limit; `null` when the template grants nothing. */
  readonly limit: number | null;
}

export type TemplateLines = Readonly<Record<TrustLevel, TemplateLine>>;

/** An action of the plugin (`actions`), with what the policy engine reads of it. */
export interface ActionInfo {
  readonly id: string;
  /** The one resource type it acts on. */
  readonly type: string;
  readonly label: string;
  /** The plugin's own reason: what makes it matter. */
  readonly reason: string;
  /** The five facts, as declared. */
  readonly facts: Facts;
  /** The same five facts in the gateway's words, the one that decided the row marked. */
  readonly factWords: readonly FactInfo[];
  /** `rowOf` of the policy engine. */
  readonly row: Row;
  /** `reasonOf`: the branch of the tree that decided the row; `null` in row 1. */
  readonly rowReason: Reason | null;
  readonly defaultLimit: { readonly limit: number; readonly periodSeconds: number };
  readonly rateCeiling: { readonly calls: number; readonly windowSeconds: number } | null;
  readonly deprecated: boolean;
  readonly replacedBy: string | null;
  /** Every template writes it asked, at the Careful limit (`always_asks`). */
  readonly alwaysAsks: boolean;
  /** The tools whose parts may carry it (`toolActions`), the plugin's tools first. */
  readonly tools: readonly string[];
  /** What each template writes for it (`templateRights`). */
  readonly templates: TemplateLines;
}

export interface ToolInfo {
  readonly name: string;
  readonly title: string | null;
  readonly description: string;
  /** The actions its parts may carry (`toolActions`), in the plugin's order. */
  readonly actions: readonly string[];
}

/** A tool of the service the plugin deliberately leaves out (`excludedTools`). */
export interface ExcludedToolInfo {
  readonly name: string;
  readonly reason: string;
}

/** What the opening of a page counts; the gateways running it come from the collector. */
export interface PluginCounts {
  /** Live actions: the deprecated ones are left out. */
  readonly actions: number;
  readonly types: number;
  readonly tools: number;
  readonly excludedTools: number;
  readonly examples: number;
}

export interface CredentialFieldInfo {
  readonly label: string;
  readonly secret: boolean;
  readonly help: string | null;
}

/**
 * Where the credential comes from, one of the three ways of connecting
 * (website spec §2.3 item 9): a key the person creates at the service and
 * pastes (`api-key`, `ssh-key`), a client the gateway registers itself at the
 * service (`oauth2` with `clientRegistration`), or an OAuth broker's client
 * (`oauth2` with `broker`) — and, apart from the three, the gateway's own
 * account (`host`, the Vaubaan plugin): one click, nothing created or pasted.
 */
export type ClientSource = 'pasted-key' | 'gateway-registered' | 'broker' | 'host';

/**
 * A screenshot of the connect guide as the site shows it: copied at build beside the
 * page (`src`), its provenance line derived by the SDK (`screenshotAttribution`).
 */
export interface ConnectFigureInfo {
  /** The file name in the plugin's `docs/connect/`. */
  readonly file: string;
  /** Where the page loads it: `/plugins/<id>/connect/<file>`. */
  readonly src: string;
  readonly alt: string;
  readonly attribution: string;
  /** The documentation it comes from (`docs.github.com`), `null` for one of ours. */
  readonly sourceHost: string | null;
  readonly licence: ScreenshotLicence;
  /** The licence as people read it: "CC BY 4.0". */
  readonly licenceWords: string;
}

/** One step of the guide: the sentence, the menus to follow, its page, command and figure. */
export interface ConnectStepInfo {
  readonly do: string;
  /** The service's menu labels, in order; empty when the step has none. */
  readonly path: readonly string[];
  readonly url: string | null;
  readonly code: string | null;
  readonly figure: ConnectFigureInfo | null;
}

/**
 * One shape of the key (`alternatives` of an `api-key` spec, Vercel: one project or
 * the team): what the toggle of the connect guide says, and the steps of that shape,
 * which come before the guide's shared steps. Kept in the plugin's order, the narrowest
 * first, and the first is checked, as on the gateway's connect page (ADR
 * one-place-to-authorize-services-token-first, amendment 2026-11-14).
 */
export interface ConnectAlternativeInfo {
  readonly id: string;
  readonly label: string;
  readonly help: string | null;
  readonly steps: readonly ConnectStepInfo[];
}

export interface CredentialInfo {
  readonly kind: CredentialSpec['kind'];
  readonly clientSource: ClientSource;
  /** The service the broker runs the flow at (`google`), for a brokered way only. */
  readonly brokerProvider: string | null;
  /** What the person creates, in the service's words, when the plugin says. */
  readonly label: string | null;
  readonly fields: readonly CredentialFieldInfo[];
  readonly createUrl: string | null;
  /** The guide's own steps, shared by every alternative (they follow an alternative's steps). */
  readonly steps: readonly ConnectStepInfo[];
  /** The shapes of the key, two to four when declared, each with its own steps; empty otherwise. */
  readonly alternatives: readonly ConnectAlternativeInfo[];
  readonly reach: TokenReach | null;
  /** What to grant at the service, each with the tools of the plugin that need it. */
  readonly permissions: readonly {
    readonly name: string;
    readonly access: string;
    readonly tools: readonly string[];
  }[];
  /** The service's token offers no permission choice: the plugin's sentence; `null` otherwise. */
  readonly noChoice: string | null;
  readonly expiry: TokenExpiry | null;
  readonly docsUrl: string | null;
  /** The exact scopes an `oauth2` way asks for (the broker's, for a brokered way). */
  readonly scopes: readonly string[];
  /** How the person removes the grant by hand at the service, when the gateway cannot. */
  readonly manualRevocation: string | null;
}

export interface PluginInfo {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  /** The plugin's package name, when the app knows it (the site); `null` otherwise. */
  readonly packageName: string | null;
  /** The plugin's folder, from the repository root (`plugins/github`), when the app knows it (the site). */
  readonly dir: string | null;
  readonly description: string;
  readonly icon: string | null;
  readonly iconColor: string | null;
  readonly docsUrl: string | null;
  readonly manualRevocation: string | null;
  /** The resource types, from the root down, each followed by its children in declaration order. */
  readonly types: readonly ResourceTypeInfo[];
  /** Every action, in declaration order, the deprecated ones included. */
  readonly actions: readonly ActionInfo[];
  readonly tools: readonly ToolInfo[];
  /** Tools of the service the plugin deliberately leaves out, each with its reason. */
  readonly excludedTools: readonly ExcludedToolInfo[];
  readonly counts: PluginCounts;
  /** The declared examples, split by the plugin's parts when the page is built. */
  readonly examples: readonly ExampleInfo[];
  readonly credentials: readonly CredentialInfo[];
  readonly gitRemote: boolean;
  /** The file declaring the examples, from the repository root, when the app links it. */
  readonly examplesSource: string | null;
  /** The use cases the app handed in (the site); `null` on the gateway, which never loads them. */
  readonly useCases: UseCasesInfo | null;
}

/** The resource types from the root down, depth first, children in declaration order. */
function treeOrder(types: readonly ResourceType[]): ResourceType[] {
  const root = rootTypeOf(types);
  if (!root) return [];
  const ordered: ResourceType[] = [];
  const visit = (type: ResourceType): void => {
    ordered.push(type);
    for (const child of types.filter((t) => t.parent === type.id)) visit(child);
  };
  visit(root);
  return ordered;
}

function fieldWordOf(types: readonly ResourceType[], type: ResourceType, field: string): string {
  if (field === NAME_FIELD) return type.nameWord ?? NAME_FIELD;
  if (field === type.parent) return types.find((t) => t.id === field)?.word.one ?? field;
  return type.fields?.find((f) => f.name === field)?.word ?? field;
}

function ruleInfo(
  types: readonly ResourceType[],
  type: ResourceType,
  rule: DefaultRule,
): DefaultRuleInfo {
  return {
    label: rule.label,
    operator: rule.operator,
    when: rule.when.map((condition) => ({
      field: condition.field,
      fieldWord: fieldWordOf(types, type, condition.field),
      glob: condition.glob ?? null,
      from: condition.from?.metadata ?? null,
      not: condition.not === true,
    })),
  };
}

function typeInfo(types: readonly ResourceType[], type: ResourceType): ResourceTypeInfo {
  return {
    id: type.id,
    word: { one: type.word.one, other: type.word.other },
    parent: type.parent ?? null,
    nameWord: type.nameWord ?? NAME_FIELD,
    fields: (type.fields ?? []).map((field) => ({
      name: field.name,
      word: field.word,
      values: field.values ? [...field.values] : null,
    })),
    finding: type.finding ?? 'listed',
    correspondent: type.correspondent === true,
    narrative: type.narrative ?? null,
    defaultRules: (type.defaultRules ?? []).map((rule) => ruleInfo(types, type, rule)),
  };
}

/** What each template writes for one action, by `templateRights` of the policy engine. */
function templatesOf(action: ActionDeclaration): TemplateLines {
  const line = (template: TrustLevel): TemplateLine => {
    const [right] = templateRights([action], template);
    return right
      ? { gate: right.gate, gateWord: gateWordOf(right.gate), limit: right.limit }
      : { gate: null, gateWord: 'off', limit: null };
  };
  const [careful, trusting, autonomous] = TRUST_LEVELS;
  return { careful: line(careful), trusting: line(trusting), autonomous: line(autonomous) };
}

function actionInfo(action: ActionDeclaration, tools: readonly string[]): ActionInfo {
  return {
    id: action.id,
    type: action.type,
    label: action.label,
    reason: action.reason,
    facts: { ...action.facts },
    factWords: factsOf(action.facts),
    row: rowOf(action.facts),
    rowReason: reasonOf(action.facts),
    defaultLimit: {
      limit: action.defaultLimit.limit,
      periodSeconds: action.defaultLimit.periodSeconds,
    },
    rateCeiling: action.rateCeiling
      ? { calls: action.rateCeiling.calls, windowSeconds: action.rateCeiling.windowSeconds }
      : null,
    deprecated: action.deprecated === true,
    replacedBy: action.replacedBy ?? null,
    alwaysAsks: action.alwaysAsks === true,
    tools,
    templates: templatesOf(action),
  };
}

/** The tool names `toolActions` knows, the plugin's tools first, then the others it names. */
function toolOrder(
  plugin: ServicePlugin,
  toolActions: Readonly<Record<string, unknown>>,
): string[] {
  const declared = plugin.tools.map((tool) => tool.name);
  return [...declared, ...Object.keys(toolActions).filter((name) => !declared.includes(name))];
}

/** The declared examples, split; none on a lenient page whose plugin does not split one. */
function examplesOf(
  plugin: ServicePlugin,
  declaration: Parameters<typeof splitExamples>[1],
  mode: ServicePageContext['examples'],
): ExampleInfo[] {
  if (mode !== 'lenient') return splitExamples(plugin, declaration);
  try {
    return splitExamples(plugin, declaration);
  } catch (err) {
    if (err instanceof ExampleError) return [];
    throw err;
  }
}

/**
 * The plain data the page shows of one plugin, loaded, so with its resource types, actions and
 * `parts()` (website spec §2.3). Throws `ExampleError` when a declared example does not split
 * into declared parts (unless the context is `lenient`): the site's build fails rather than
 * publish a page showing what the gateway would not do.
 */
export function pluginInfo(plugin: ServicePlugin, context: ServicePageContext): PluginInfo {
  const { resourceTypes, actions, toolActions } = plugin;
  const parts = plugin.parts.bind(plugin);
  const types = treeOrder(resourceTypes);
  const toolNames = toolOrder(plugin, toolActions);
  const carriers = (id: string): string[] =>
    toolNames.filter((name) => (toolActions[name] ?? []).includes(id));
  const examples = examplesOf(
    plugin,
    { resourceTypes, actions, toolActions, parts },
    context.examples,
  );
  const excludedTools = Object.entries(plugin.excludedTools ?? {}).map(([name, reason]) => ({
    name,
    reason,
  }));
  const actionInfos = actions.map((action) => actionInfo(action, carriers(action.id)));
  return {
    id: plugin.id,
    name: plugin.displayName,
    version: plugin.version,
    packageName: context.packageName ?? null,
    dir: context.dir ?? null,
    description: plugin.description ?? '',
    icon: plugin.icon ?? null,
    iconColor: plugin.iconColor ?? null,
    docsUrl: plugin.docsUrl ?? null,
    manualRevocation: plugin.manualRevocation ?? null,
    types: types.map((type) => typeInfo(resourceTypes, type)),
    actions: actionInfos,
    tools: plugin.tools.map((tool) => ({
      name: tool.name,
      title: plugin.toolTitles?.[tool.name] ?? null,
      description: tool.description,
      actions: [...(toolActions[tool.name] ?? [])],
    })),
    excludedTools,
    counts: {
      actions: actionInfos.filter((action) => !action.deprecated).length,
      types: types.length,
      tools: plugin.tools.length,
      excludedTools: excludedTools.length,
      examples: examples.length,
    },
    examples,
    credentials: [credentialInfo(plugin, context.figureSrc)],
    gitRemote: plugin.gitRemote !== undefined,
    examplesSource: context.examplesSource ?? null,
    useCases: context.useCases
      ? {
          cases: context.useCases.cases.map((c) => ({
            id: c.id,
            title: c.title,
            runsPerBusyDay: c.runsPerBusyDay,
          })),
          busyDay: { ...context.useCases.busyDay },
        }
      : null,
  };
}

function clientSourceOf(spec: CredentialSpec): ClientSource {
  if (spec.kind === 'host') return 'host';
  if (spec.kind !== 'oauth2') return 'pasted-key';
  return isBrokeredSpec(spec) ? 'broker' : 'gateway-registered';
}

function stepInfo(
  figureSrc: ServicePageContext['figureSrc'],
  pluginId: string,
  service: string,
  screenshots: Readonly<Record<string, Screenshot>> | undefined,
  step: GuideStep,
): ConnectStepInfo {
  const shot = step.screenshot === undefined ? undefined : screenshots?.[step.screenshot];
  return {
    do: step.do,
    path: [...(step.path ?? [])],
    url: step.url ?? null,
    code: step.code ?? null,
    figure:
      step.screenshot !== undefined && shot !== undefined
        ? {
            file: step.screenshot,
            src: figureSrc(pluginId, step.screenshot),
            alt: shot.alt,
            attribution: screenshotAttribution(service, shot),
            sourceHost: screenshotSourceHost(shot),
            licence: shot.licence,
            licenceWords: screenshotLicenceWords(shot.licence),
          }
        : null,
  };
}

function credentialInfo(
  plugin: ServicePlugin,
  figureSrc: ServicePageContext['figureSrc'],
): CredentialInfo {
  const spec = plugin.credential;
  const manualRevocation = plugin.manualRevocation ?? null;
  // An `oauth2` way asks for nothing: the gateway registers its own client at the service,
  // or signs in through the OAuth broker it is enrolled with (`broker`).
  const fields = spec.kind === 'api-key' || spec.kind === 'ssh-key' ? spec.fields : [];
  const guide = spec.kind === 'api-key' ? spec.guide : undefined;
  return {
    kind: spec.kind,
    clientSource: clientSourceOf(spec),
    brokerProvider: spec.kind === 'oauth2' && isBrokeredSpec(spec) ? spec.broker.provider : null,
    label: spec.kind === 'api-key' ? (spec.label ?? null) : null,
    fields: fields.map((field) => ({
      label: field.label,
      secret: field.secret,
      help: field.help ?? null,
    })),
    createUrl: spec.kind === 'api-key' ? (spec.createUrl ?? null) : null,
    steps: guide
      ? guide.steps.map((step) =>
          stepInfo(figureSrc, plugin.id, plugin.displayName, guide.screenshots, step),
        )
      : [],
    // A key in several shapes (Vercel: one project or the team), in the plugin's order: each with its own steps.
    alternatives:
      guide && spec.kind === 'api-key'
        ? (spec.alternatives ?? []).map((alt) => ({
            id: alt.id,
            label: alt.label,
            help: alt.help ?? null,
            steps: alt.steps.map((step) =>
              stepInfo(figureSrc, plugin.id, plugin.displayName, guide.screenshots, step),
            ),
          }))
        : [],
    reach: guide?.reach ?? null,
    permissions: guide
      ? guide.permissions.map((p) => ({ name: p.name, access: p.access, tools: [...p.tools] }))
      : [],
    noChoice: guide?.noPermissionChoice ?? null,
    expiry: guide?.expiry ?? null,
    docsUrl: guide?.docsUrl ?? null,
    scopes: spec.kind === 'oauth2' ? [...spec.scopes] : [],
    manualRevocation,
  };
}
