/**
 * The page of a service, drawn from its plugin's SDK 6 declaration, in the "Atlas" layout
 * (website spec §2.3, sections in order): the header, the model, the actions per resource
 * type, the map, a few calls, the use cases and default limits, the tools, the retired
 * actions, connecting an account. Everything comes from the page data of `page-data.ts`
 * over `PluginInfo` (`info.ts`). The public site renders it at `/plugins/<id>` and adds its
 * health and links sections; the gateway renders it at `/reference/<id>` for the plugin
 * version it runs (gateway spec §4.2). What only an app knows comes in through the props:
 * where a link of the page goes (`href`, `sourceHref`), what is above the title (`crumbs`)
 * and beside it (`titleAside`), more of the counts line (`meta`), the app's own sections
 * after connecting (`sections`) and the foot (`footer`). Nothing of either app is written
 * here.
 *
 * Static HTML, complete without scripts (spec §2.6): the template and the shape of the key
 * are CSS-only radio groups — every state is in the DOM, the radios placed before what they
 * switch so the style sheet shows one state with `:checked ~` (`plugin-page.css`). Every
 * action has an anchor `#action-<id>`, every resource type `#type-<id>` (`anchors.ts`): the
 * gateway's other pages link to them. Imports are relative so the unit tests render it.
 */
import { Fragment, type ReactNode } from 'react';

import {
  GATE_WORDS,
  REASON_WORDS,
  ROW_LABEL,
  ROW_WORDS,
  TRUST_LEVEL_BUDGET_FACTOR,
  TRUST_LEVEL_HINTS,
  TRUST_LEVEL_LABELS,
  TRUST_LEVELS,
  type Row,
  type TrustLevel,
} from '@vaubaan/policy-engine';

import { actionAnchorOf, typeAnchorOf } from './anchors';
import type { ActionInfo, ConnectStepInfo, CredentialInfo, PluginInfo } from './info';
import { Gate, Info, Inline, Mono, ServiceMark, type HrefOf } from './marks';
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
  capitalise,
  ceilingWords,
  cellSuffix,
  CONNECT_ANCHOR,
  connectKindBadge,
  connectKindCode,
  connectSentences,
  CORRESPONDENT_WORDS,
  countsOf,
  DECLINED_WORDS,
  busyDayOf,
  DEFAULT_LIMITS_INTRO,
  expiryText,
  GIT_REMOTE_SENTENCE,
  grantsHeading,
  LEFT_OUT_SENTENCE,
  ledeOf,
  limitWords,
  listWords,
  liveActions,
  mapOf,
  MODEL_LEGEND,
  MODEL_SENTENCE,
  modelOf,
  NO_ACTION,
  NO_TOOL,
  PERIOD_NOTE,
  plural,
  retiredOf,
  RETIRED_SENTENCE,
  SECTION_KICKERS,
  sectionNumbers,
  TEMPLATE_LEGEND,
  toolsCount,
  toolsIntro,
  USE_CASES_INTRO,
  useCaseWords,
  type CellValue,
  type MapChip,
  type TypeNode,
} from './page-data';

const SAME: HrefOf = (path) => path;

export { actionAnchorOf, typeAnchorOf };

/** The levels of the page's headings: the title's, then one under it for the sections, two for their parts. */
type Depth = 0 | 1;

function H({
  depth,
  level,
  id,
  children,
}: {
  depth: Depth;
  level: 1 | 2 | 3;
  id?: string;
  children: ReactNode;
}) {
  const n = level + depth;
  if (n === 1) return <h1 id={id}>{children}</h1>;
  if (n === 2) return <h2 id={id}>{children}</h2>;
  if (n === 3) return <h3 id={id}>{children}</h3>;
  return <h4 id={id}>{children}</h4>;
}

/** What every part of the page reads from the app: its heading depth and where links go. */
interface Ctx {
  readonly depth: Depth;
  readonly href: HrefOf;
  /** The address of a file of the repository (`plugins/github/src/examples.ts`); `null`: not linked. */
  readonly sourceHref: ((path: string) => string) | null;
}

function Section({
  id,
  n,
  kicker,
  title,
  children,
  before,
  depth,
}: {
  id: string;
  n: number;
  depth: Depth;
  kicker: string;
  title: ReactNode;
  children: ReactNode;
  /** What must precede the heading: the radios of a CSS-only toggle. */
  before?: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="pp-s">
      {before}
      <p className="pp-k">
        {n} · {kicker}
      </p>
      <H depth={depth} level={2} id={`${id}-title`}>
        {title}
      </H>
      {children}
    </section>
  );
}

/** The short id of a template in the classes the style sheet switches (`t-c`). */
const TEMPLATE_KEY: Readonly<Record<TrustLevel, string>> = {
  careful: 'c',
  trusting: 't',
  autonomous: 'a',
};

/** The class of a value the template toggle shows: `q t-c`. */
function templateClass(template: TrustLevel): string {
  return `q t-${TEMPLATE_KEY[template]}`;
}

function RowTag({ row }: { row: Row }) {
  return (
    <span className={`pp-rowtag r-${row}`} data-row={row}>
      {ROW_WORDS[row]}
    </span>
  );
}

/** Identifiers in mono, each linked to its anchor on the page when `anchor` is given. */
function MonoList({
  ids,
  anchor,
  empty,
}: {
  ids: readonly string[];
  anchor?: (id: string) => string;
  empty: string;
}) {
  if (ids.length === 0) return <>{empty}</>;
  return (
    <>
      {ids.map((id, i) => (
        <Fragment key={id}>
          {i > 0 && ', '}
          {anchor ? (
            <a href={`#${anchor(id)}`}>
              <Mono quiet>{id}</Mono>
            </a>
          ) : (
            <Mono quiet>{id}</Mono>
          )}
        </Fragment>
      ))}
    </>
  );
}

// ── 2 · The model ────────────────────────────────────────────────────────────

function TypeBox({ node, ctx }: { node: TypeNode; ctx: Ctx }) {
  const { type } = node;
  return (
    <div
      className={['pp-bx', node.root ? 'res' : '', type.finding === 'named' ? 'named' : '']
        .filter(Boolean)
        .join(' ')}
      data-type={type.id}
    >
      <div className="pp-hd">
        <b>{type.word.one}</b>
        <span className="pp-wd">{node.words}</span>
        {node.root && <span className="pp-lbl">{node.finding}</span>}
        {type.correspondent && <span className="pp-lbl corr">{CORRESPONDENT_WORDS}</span>}
        {type.narrative && <Info label={type.word.one} text={type.narrative} />}
      </div>
      <dl className="pp-tf">
        <dt>Named by</dt>
        <dd>{type.nameWord}</dd>
        <dt>Rule fields</dt>
        <dd>{node.fields.length > 0 ? node.fields.join('; ') : 'only its name'}</dd>
        {!node.root && (
          <>
            <dt>Found</dt>
            <dd>{node.finding}</dd>
          </>
        )}
      </dl>
      {node.rules.length > 0 && (
        <ol className="pp-rules" aria-label={`Default rules of ${type.word.other}`}>
          {node.rules.map((rule) => (
            <li key={rule}>
              <Inline text={rule} links={false} href={ctx.href} />
            </li>
          ))}
        </ol>
      )}
      {node.children.length > 0 && (
        <div className="pp-kids">
          {node.children.map((child) => (
            <TypeBox key={child.type.id} node={child} ctx={ctx} />
          ))}
        </div>
      )}
    </div>
  );
}

function ModelSection({ plugin, n, ctx }: { plugin: PluginInfo; n: number; ctx: Ctx }) {
  const model = modelOf(plugin);
  return (
    <Section id="model" n={n} depth={ctx.depth} kicker={SECTION_KICKERS.model} title={model.title}>
      <p className="pp-intro">
        {model.counts} {MODEL_SENTENCE}
      </p>
      <div className="pp-acct" role="group" aria-label={model.label}>
        {model.root && <TypeBox node={model.root} ctx={ctx} />}
      </div>
      <ul className="pp-legend">
        {MODEL_LEGEND.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="pp-defs">
        <div className="pp-def">
          <H depth={ctx.depth} level={3}>
            Account
          </H>
          <p>{model.account}</p>
        </div>
        <div className="pp-def wide">
          <H depth={ctx.depth} level={3}>
            Labels
          </H>
          <p>{model.labels}</p>
        </div>
      </div>
    </Section>
  );
}

// ── 3 · Actions ──────────────────────────────────────────────────────────────

function ActionCard({ action }: { action: ActionInfo }) {
  return (
    <li
      id={actionAnchorOf(action.id)}
      className="pp-ac"
      data-action-id={action.id}
      data-row={action.row}
    >
      <p className="pp-al">
        <b>{action.label}</b> <Mono quiet>{action.id}</Mono>
      </p>
      <p className="pp-ar">
        <RowTag row={action.row} />
        {action.rowReason && <span className="pp-why"> {REASON_WORDS[action.rowReason]}</span>}
      </p>
      <p className="pp-ds">
        <Inline text={action.reason} links={false} />
      </p>
      <dl className="pp-facts">
        <dt>Default limit</dt>
        <dd>{limitWords(action.defaultLimit.limit, action.defaultLimit.periodSeconds)}</dd>
        {action.rateCeiling && (
          <>
            <dt>Rate ceiling</dt>
            <dd>{ceilingWords(action.rateCeiling)}</dd>
          </>
        )}
        <dt>{CARRIED_BY}</dt>
        <dd data-tools={action.tools.join(' ')}>
          <MonoList ids={action.tools} empty={NO_TOOL} />
        </dd>
      </dl>
    </li>
  );
}

function ActionsSection({ plugin, n, ctx }: { plugin: PluginInfo; n: number; ctx: Ctx }) {
  return (
    <Section
      id="actions"
      n={n}
      depth={ctx.depth}
      kicker={SECTION_KICKERS.actions}
      title={actionsTitle(plugin)}
    >
      <p className="pp-intro">{ACTIONS_SENTENCE}</p>
      {actionGroupsOf(plugin).map((group) => (
        <div
          key={group.type.id}
          id={typeAnchorOf(group.type.id)}
          className="pp-grp"
          data-type={group.type.id}
        >
          <H depth={ctx.depth} level={3}>
            {capitalise(group.type.word.one)}{' '}
            <small>{plural(group.actions.length, 'action', 'actions')}</small>
          </H>
          {group.actions.length === 0 ? (
            <p className="pp-empty">{NO_ACTION}</p>
          ) : (
            <ol className="pp-cards">
              {group.actions.map((action) => (
                <ActionCard key={action.id} action={action} />
              ))}
            </ol>
          )}
        </div>
      ))}
    </Section>
  );
}

// ── 4 · The map ──────────────────────────────────────────────────────────────

function Chip({ chip }: { chip: MapChip }) {
  return (
    <li className="pp-ch" data-action-id={chip.actionId} data-row={chip.row}>
      <p className="pp-cl">
        <a href={`#${actionAnchorOf(chip.actionId)}`}>{chip.label}</a>
        {chip.rowReason && <span className="pp-why"> {REASON_WORDS[chip.rowReason]}</span>}
        <Info label="Why it matters" text={chip.reason} code={chip.actionId} />
      </p>
      <p className="pp-cv">
        {chip.values.map((value: CellValue) => (
          <span key={value.template} className={templateClass(value.template)}>
            <Gate gate={value.gate} />
            {cellSuffix(value)}
          </span>
        ))}
      </p>
    </li>
  );
}

function MapSection({ plugin, n, ctx }: { plugin: PluginInfo; n: number; ctx: Ctx }) {
  const map = mapOf(plugin);
  const radios = TRUST_LEVELS.map((template, i) => (
    <input
      key={template}
      className="sr"
      type="radio"
      name="template"
      id={`tpl-${TEMPLATE_KEY[template]}`}
      defaultChecked={i === 0}
    />
  ));
  return (
    <Section
      id="map"
      n={n}
      depth={ctx.depth}
      kicker={SECTION_KICKERS.map}
      title={SECTION_KICKERS.map}
      before={radios}
    >
      <p className="pp-intro">{map.intro}</p>
      <div className="pp-bar">
        <fieldset>
          <legend>{TEMPLATE_LEGEND}</legend>
          {TRUST_LEVELS.map((template) => (
            <label key={template} htmlFor={`tpl-${TEMPLATE_KEY[template]}`}>
              {TRUST_LEVEL_LABELS[template]} <small>×{TRUST_LEVEL_BUDGET_FACTOR[template]}</small>
            </label>
          ))}
        </fieldset>
        <p className="pp-key">
          {(['free', 'ask', 'off'] as const).map((g) => (
            <span key={g}>
              <Gate gate={g} /> {GATE_WORDS[g]}
            </span>
          ))}
        </p>
        <p className="pp-lvdesc">
          {TRUST_LEVELS.map((template) => (
            <span key={template} className={templateClass(template)}>
              {TRUST_LEVEL_HINTS[template]}
            </span>
          ))}
        </p>
      </div>
      <div
        className="pp-gridwrap"
        role="region"
        aria-label={`${plugin.name} actions by kind of resource and row`}
        tabIndex={0}
      >
        <table className={`pp-grid c${Math.min(map.columns.length, 12)}`}>
          <caption className="sr">
            {plugin.name} actions by kind of resource and row of the tree, with what the chosen
            template does and the limit a day
          </caption>
          <thead>
            <tr>
              <th scope="col">
                <span>{ROW_LABEL}</span>
              </th>
              {map.columns.map((type) => (
                <th scope="col" key={type.id}>
                  <b>
                    <a href={`#${typeAnchorOf(type.id)}`}>{type.word.one}</a>
                  </b>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {map.rows.map((row) => (
              <tr key={row.row} className={`r-${row.row}`} data-row={row.row}>
                <th scope="row">
                  <span className="pp-rw">{row.word}</span>
                  <p>{row.gates}</p>
                </th>
                {row.cells.map((cell, i) => (
                  <td key={map.columns[i]?.id ?? i}>
                    {cell.length > 0 ? (
                      <ul className="pp-chips">
                        {cell.map((chip) => (
                          <Chip key={chip.actionId} chip={chip} />
                        ))}
                      </ul>
                    ) : (
                      <p className="pp-empty">None</p>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">
                <span className="sr">Sums</span>
              </th>
              {map.sums.map((sums, i) => (
                <td key={map.columns[i]?.id ?? i} className="pp-sum">
                  {sums.map((sum) => (
                    <span key={sum.template} className={templateClass(sum.template)}>
                      {sum.text}
                    </span>
                  ))}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="pp-foot">{PERIOD_NOTE}</p>
    </Section>
  );
}

// ── 5 · A few calls ──────────────────────────────────────────────────────────

function CallsSection({ plugin, n, ctx }: { plugin: PluginInfo; n: number; ctx: Ctx }) {
  const calls = callsOf(plugin);
  const words = new Map(plugin.types.map((type) => [type.id, type.word.one]));
  const href =
    plugin.examplesSource && ctx.sourceHref ? ctx.sourceHref(plugin.examplesSource) : null;
  return (
    <Section
      id="examples"
      n={n}
      depth={ctx.depth}
      kicker={SECTION_KICKERS.examples}
      title="A few calls, split by the plugin"
    >
      <p className="pp-intro">
        {calls.intro}
        {href && calls.total > 0 && (
          <>
            {' '}
            <a href={href}>{calls.linkLabel}</a>.
          </>
        )}
      </p>
      {calls.rows.length > 0 && (
        <div className="table-wrap">
          <table className="pp-tbl ex">
            <thead>
              <tr>
                <th scope="col">The call</th>
                <th scope="col">Its parts: kind, resource, action</th>
                <th scope="col">A {TRUST_LEVEL_LABELS.careful} label</th>
              </tr>
            </thead>
            <tbody>
              {calls.rows.map((e) => (
                <tr key={`${e.tool}#${e.sample}`} data-example={`${e.tool}#${e.sample}`}>
                  <td>
                    <Mono>{callWords(e)}</Mono>
                  </td>
                  {e.declined !== null ? (
                    <td colSpan={2} data-declined="">
                      {DECLINED_WORDS}: <Inline text={e.declined} links={false} />
                    </td>
                  ) : (
                    <>
                      <td>
                        <ul className="plain">
                          {e.parts.map((part, i) => (
                            <li key={i} data-part={`${part.type} ${part.action}`}>
                              {words.get(part.type) ?? part.type} <Mono quiet>{part.resource}</Mono>{' '}
                              ·{' '}
                              <a href={`#${actionAnchorOf(part.action)}`}>
                                <Mono quiet>{part.action}</Mono>
                              </a>
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td>
                        <ul className="plain">
                          {e.parts.map((part, i) => (
                            <li key={i}>
                              <Gate gate={part.careful} />
                            </li>
                          ))}
                        </ul>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// ── 6 · Use cases and default limits ─────────────────────────────────────────

function UseCasesSection({ plugin, n, ctx }: { plugin: PluginInfo; n: number; ctx: Ctx }) {
  const live = liveActions(plugin);
  return (
    <Section
      id="use-cases"
      n={n}
      depth={ctx.depth}
      kicker={SECTION_KICKERS['use-cases']}
      title={SECTION_KICKERS['use-cases']}
    >
      {plugin.useCases ? (
        <>
          <p className="pp-intro">{USE_CASES_INTRO}</p>
          <ul className="pp-plain" data-use-cases="">
            {plugin.useCases.cases.map((c) => (
              <li key={c.id} data-use-case={c.id}>
                {useCaseWords(c)}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="pp-intro">{DEFAULT_LIMITS_INTRO}</p>
      )}
      <div className="table-wrap">
        <table className="pp-tbl limits">
          <thead>
            <tr>
              <th scope="col">Action</th>
              {plugin.useCases && <th scope="col">A busy day</th>}
              <th scope="col">Default limit</th>
            </tr>
          </thead>
          <tbody>
            {live.map((action) => (
              <tr key={action.id} data-action-id={action.id}>
                <td>
                  <a href={`#${actionAnchorOf(action.id)}`}>{action.label}</a>{' '}
                  <Mono quiet>{action.id}</Mono>
                </td>
                {plugin.useCases && <td data-busy-day="">{busyDayOf(plugin, action.id)}</td>}
                <td>{limitWords(action.defaultLimit.limit, action.defaultLimit.periodSeconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {plugin.excludedTools.length > 0 && (
        <>
          <p>{LEFT_OUT_SENTENCE}</p>
          <ul className="pp-plain" data-excluded-tools="">
            {plugin.excludedTools.map((tool) => (
              <li key={tool.name}>
                <Mono>{tool.name}</Mono>: <Inline text={tool.reason} links={false} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}

// ── 7 · Tools ────────────────────────────────────────────────────────────────

function ToolsSection({ plugin, n, ctx }: { plugin: PluginInfo; n: number; ctx: Ctx }) {
  return (
    <Section id="tools" n={n} depth={ctx.depth} kicker={SECTION_KICKERS.tools} title="Tools">
      <p className="pp-intro">
        {plugin.tools.length === 0 ? 'This plugin exposes no tool yet.' : toolsIntro(plugin)}
      </p>
      {plugin.tools.length > 0 && (
        <>
          <p className="pp-tcount">{toolsCount(plugin)}</p>
          <div
            className="pp-tscroll"
            role="region"
            aria-label={plural(plugin.tools.length, 'tool', 'tools')}
            tabIndex={0}
          >
            <table className="pp-tbl tools">
              <thead>
                <tr>
                  <th scope="col">Tool</th>
                  <th scope="col">What it does</th>
                  <th scope="col">Actions it may carry</th>
                </tr>
              </thead>
              <tbody>
                {plugin.tools.map((tool) => (
                  <tr key={tool.name} data-tool={tool.name}>
                    <td>
                      <Mono>{tool.name}</Mono>
                    </td>
                    <td>{tool.title ?? tool.description}</td>
                    <td>
                      <MonoList ids={tool.actions} anchor={actionAnchorOf} empty="" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {plugin.gitRemote && (
        <p>
          <Inline text={GIT_REMOTE_SENTENCE} href={ctx.href} />
        </p>
      )}
    </Section>
  );
}

// ── 8 · Retired actions ──────────────────────────────────────────────────────

function RetiredSection({ plugin, n, ctx }: { plugin: PluginInfo; n: number; ctx: Ctx }) {
  const labels = new Map(plugin.actions.map((action) => [action.id, action.label]));
  return (
    <Section
      id="retired"
      n={n}
      depth={ctx.depth}
      kicker={SECTION_KICKERS.retired}
      title={SECTION_KICKERS.retired}
    >
      <p className="pp-intro">{RETIRED_SENTENCE}</p>
      <ul className="pp-plain">
        {retiredOf(plugin).map((action) => (
          <li key={action.id} id={actionAnchorOf(action.id)} data-action-id={action.id}>
            {action.label} <Mono quiet>{action.id}</Mono>
            {action.replacedBy && (
              <>
                : replaced by{' '}
                <a href={`#${actionAnchorOf(action.replacedBy)}`}>
                  {labels.get(action.replacedBy) ?? action.replacedBy}
                </a>{' '}
                <Mono quiet>{action.replacedBy}</Mono>
              </>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ── 9 · Connecting an account ────────────────────────────────────────────────

function Scopes({ scopes }: { scopes: readonly string[] }) {
  return (
    <ul className="scopes">
      {scopes.map((s) => (
        <li key={s}>
          <Mono>{s}</Mono>
        </li>
      ))}
    </ul>
  );
}

/** The menus to follow, drawn as the service's console bar; the last, where to click, stands out. */
function GuidePath({ path, service }: { path: readonly string[]; service: string }) {
  return (
    <ol className="path" aria-label={`Where to click at ${service}`}>
      <li>{service}</li>
      {path.map((segment, i) => (
        <li key={`${i}:${segment}`}>{segment}</li>
      ))}
    </ol>
  );
}

function Step({ step, service }: { step: ConnectStepInfo; service: string }) {
  return (
    <li>
      {step.path.length > 0 && <GuidePath path={step.path} service={service} />}
      <span className="step-do">{step.do}</span>
      {step.url && (
        <>
          {' '}
          (<a href={step.url}>open</a>)
        </>
      )}
      {step.code && (
        <>
          {' '}
          <Mono>{step.code}</Mono>
        </>
      )}
      {step.figure && (
        <figure className="shot">
          <img src={step.figure.src} alt={step.figure.alt} loading="lazy" />
          <figcaption>{step.figure.attribution}</figcaption>
        </figure>
      )}
    </li>
  );
}

function Steps({ steps, service }: { steps: readonly ConnectStepInfo[]; service: string }) {
  return (
    <ol className="steps">
      {steps.map((step, i) => (
        <Step key={`${i}:${step.do}`} step={step} service={service} />
      ))}
    </ol>
  );
}

/** Two to four shapes of the key: a CSS-only toggle, each panel its own steps then the shared ones. */
function Alternatives({ credential: c, service }: { credential: CredentialInfo; service: string }) {
  return (
    <div className="pp-alts">
      {c.alternatives.map((alt, i) => (
        <input
          key={alt.id}
          className="sr"
          type="radio"
          name="key-shape"
          id={`alt-${i}`}
          defaultChecked={i === 0}
        />
      ))}
      <div className="pp-bar pp-altbar">
        <fieldset>
          <legend>{ALTERNATIVES_LEGEND}</legend>
          {c.alternatives.map((alt, i) => (
            <label key={alt.id} htmlFor={`alt-${i}`}>
              {alt.label}
            </label>
          ))}
        </fieldset>
      </div>
      <div className="pp-altpanels">
        {c.alternatives.map((alt, i) => (
          <div key={alt.id} className={`pp-altpanel alt-${i}`} data-alternative={alt.id}>
            {alt.help && <p className="pp-althelp">{alt.help}</p>}
            <Steps steps={[...alt.steps, ...c.steps]} service={service} />
          </div>
        ))}
      </div>
    </div>
  );
}

function PastedKey({ plugin, credential: c }: { plugin: PluginInfo; credential: CredentialInfo }) {
  const service = plugin.name;
  return (
    <>
      {c.reach && (
        <div className="pp-reach">
          <b>{c.reach.what}</b>
          <p>
            <strong>{c.reach.grant}</strong>. {c.reach.why} {c.noChoice}
          </p>
        </div>
      )}
      {c.alternatives.length > 0 ? (
        <Alternatives credential={c} service={service} />
      ) : (
        c.steps.length > 0 && <Steps steps={c.steps} service={service} />
      )}
      {c.permissions.length > 0 && (
        <div className="table-wrap">
          <table className="pp-tbl perms">
            <thead>
              <tr>
                <th scope="col">{grantsHeading(service)}</th>
                <th scope="col">Access</th>
              </tr>
            </thead>
            <tbody>
              {c.permissions.map((p) => (
                <tr key={p.name}>
                  <td>{p.name}</td>
                  <td>{p.access}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <dl className="facts pp-facts">
        {c.createUrl && (
          <>
            <dt>Where</dt>
            <dd>
              <a href={c.createUrl}>{c.createUrl}</a>
            </dd>
          </>
        )}
        {c.expiry && (
          <>
            <dt>Expiry</dt>
            <dd>{capitalise(expiryText(c.expiry))}</dd>
          </>
        )}
        {c.fields.length > 0 && (
          <>
            <dt>The connect page asks</dt>
            <dd>{listWords(c.fields.map((f) => `${f.label}${f.secret ? ' (secret)' : ''}`))}</dd>
          </>
        )}
        {c.docsUrl && (
          <>
            <dt>The service&apos;s documentation</dt>
            <dd>
              <a href={c.docsUrl}>{c.docsUrl}</a>
            </dd>
          </>
        )}
        {plugin.manualRevocation && (
          <>
            <dt>Disconnecting</dt>
            <dd>{plugin.manualRevocation}</dd>
          </>
        )}
      </dl>
    </>
  );
}

function ConnectBlock({
  plugin,
  credential: c,
  ctx,
}: {
  plugin: PluginInfo;
  credential: CredentialInfo;
  ctx: Ctx;
}) {
  return (
    <div className="connect" data-client-source={c.clientSource}>
      <p className="connect-kind">
        <span className="connect-badge">{connectKindBadge(c)}</span>{' '}
        <small>{c.label ?? connectKindCode(c)}</small>
      </p>
      {c.clientSource === 'broker' && (
        <aside className="connect-admin" aria-labelledby={`connect-admin-${plugin.id}`}>
          <H depth={ctx.depth} level={3} id={`connect-admin-${plugin.id}`}>
            {BROKER_ADMIN_TITLE}
          </H>
          {brokerAdminSentences(c, plugin.name).map((s) => (
            <p key={s}>
              <Inline text={s} href={ctx.href} />
            </p>
          ))}
          <dl className="facts">
            <dt>OAuth provider</dt>
            <dd>
              <Mono>{c.brokerProvider ?? ''}</Mono>
            </dd>
            <dt>Scopes asked</dt>
            <dd>
              <Scopes scopes={c.scopes} />
            </dd>
          </dl>
          <p>
            <a href={ctx.href(BROKER_DOC)}>Your own OAuth broker</a>
          </p>
        </aside>
      )}
      {connectSentences(c, plugin.name).map((s) => (
        <p key={s} className="pp-intro">
          <Inline text={s} href={ctx.href} />
        </p>
      ))}
      {c.clientSource === 'gateway-registered' && c.scopes.length > 0 && (
        <dl className="facts">
          <dt>Scopes asked</dt>
          <dd>
            <Scopes scopes={c.scopes} />
          </dd>
        </dl>
      )}
      {c.clientSource === 'pasted-key' ? (
        <PastedKey plugin={plugin} credential={c} />
      ) : (
        plugin.manualRevocation && (
          <dl className="facts pp-facts">
            <dt>Disconnecting</dt>
            <dd>{plugin.manualRevocation}</dd>
          </dl>
        )
      )}
    </div>
  );
}

// ── The page ─────────────────────────────────────────────────────────────────

/** A section an app adds after connecting an account (the site: health, links); numbered on. */
export interface ServicePageSection {
  readonly id: string;
  readonly kicker: string;
  readonly title: ReactNode;
  readonly body: ReactNode;
}

export interface ServicePageProps {
  readonly plugin: PluginInfo;
  /** The level of the service's name: 1 where the page is the document (the site), 2 under an app's own title (the gateway's Reference). */
  readonly titleLevel?: 1 | 2;
  /** Where a link of the page goes: its paths are the documentation site's (`/docs/…`). The site keeps them; the gateway resolves them under `docs.url`. */
  readonly href?: HrefOf;
  /** The address of a file of the repository, to link the examples' source; none: not linked. */
  readonly sourceHref?: ((path: string) => string) | null;
  /** Above the title: the site's crumbs. */
  readonly crumbs?: ReactNode;
  /** After the title: the gateway's (i) to the docs. */
  readonly titleAside?: ReactNode;
  /** More of the counts line, after the counts (the site: the gateways running the plugin). */
  readonly meta?: readonly string[];
  /** The app's own sections after connecting an account, numbered on. */
  readonly sections?: readonly ServicePageSection[];
  /** Under the last section (the site: when it changed, its Markdown twin). */
  readonly footer?: ReactNode;
}

export function ServicePage({
  plugin,
  titleLevel = 1,
  href = SAME,
  sourceHref = null,
  crumbs,
  titleAside,
  meta = [],
  sections = [],
  footer,
}: ServicePageProps) {
  const n = sectionNumbers(plugin);
  const numberOf: Readonly<Record<string, number>> = sectionNumbers(
    plugin,
    sections.map((section) => section.id),
  );
  const ctx: Ctx = { depth: titleLevel === 1 ? 0 : 1, href, sourceHref };
  const counts = [...countsOf(plugin), ...meta];

  return (
    <div className="plugin-page" data-service={plugin.id}>
      <article>
        <header className="pp-hero">
          {crumbs && <p className="crumbs">{crumbs}</p>}
          <div className="pp-title">
            {plugin.icon && <ServiceMark path={plugin.icon} color={plugin.iconColor} />}
            <H depth={ctx.depth} level={1}>
              {plugin.name} <span className="version">{plugin.version}</span>
            </H>
            {titleAside}
          </div>
          <p className="lede">{ledeOf(plugin)}</p>
          <p className="pp-meta">
            Version <code>{plugin.version}</code> · {counts.join(' · ')}
          </p>
        </header>

        <ModelSection plugin={plugin} n={n.model} ctx={ctx} />
        <ActionsSection plugin={plugin} n={n.actions} ctx={ctx} />
        <MapSection plugin={plugin} n={n.map} ctx={ctx} />
        <CallsSection plugin={plugin} n={n.examples} ctx={ctx} />
        <UseCasesSection plugin={plugin} n={n['use-cases']} ctx={ctx} />
        <ToolsSection plugin={plugin} n={n.tools} ctx={ctx} />
        {n.retired > 0 && <RetiredSection plugin={plugin} n={n.retired} ctx={ctx} />}

        <Section
          id={CONNECT_ANCHOR}
          n={n.connect}
          depth={ctx.depth}
          kicker={SECTION_KICKERS.connect}
          title={SECTION_KICKERS.connect}
        >
          {plugin.credentials.map((c) => (
            <ConnectBlock key={c.kind + c.clientSource} plugin={plugin} credential={c} ctx={ctx} />
          ))}
        </Section>

        {sections.map((section) => (
          <Section
            key={section.id}
            id={section.id}
            n={numberOf[section.id] ?? 0}
            depth={ctx.depth}
            kicker={section.kicker}
            title={section.title}
          >
            {section.body}
          </Section>
        ))}

        {footer}
      </article>
    </div>
  );
}
