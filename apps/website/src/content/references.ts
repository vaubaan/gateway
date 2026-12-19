/**
 * The generated references of the docs (website spec §2.2), each built from
 * the source that owns its facts, never written by hand:
 *
 * - `/docs/reference/refusals` — the refusal codes (`REFUSAL_CODES` of
 *   `@vaubaan/shared`), what happened and what the agent does (the table of
 *   the agent bootstrap every instance serves), the fields and the hint of
 *   each (the builders of `@vaubaan/gateway-core`), and what the person does
 *   (`PERSON_NEXT`, the one part written here, keyed by code so a new code
 *   fails to compile until it has its sentence);
 * - `/docs/reference/trust-levels` — the rows by trust level, from the
 *   policy engine (`TRUST_LEVEL_GATES`, `ROW_WORDS`, the reasons and the
 *   budget factors);
 * - `/docs/reference/words` — the interface's words and the protocol's, from
 *   the vocabulary of the gateway spec (§0 and §0 bis) frozen as the product
 *   speaks it today (`WORDS_SOURCE`), until the interface takes the spec's
 *   target words;
 * - `/docs/reference/for-agents` — the agent bootstrap itself, as every
 *   instance serves it at `/agent-bootstrap.md`.
 *
 * A source whose shape changes makes the reader throw: the build fails
 * rather than publish a page that lost a row.
 */
import {
  AUTH_FAILURE_REASONS,
  AUTH_REQUIRED_HTTP_STATUS,
  AUTH_REQUIRED_RPC_CODE,
  REFUSAL_RPC_CODE,
  refusalToRpcError,
  refuse,
  type AuthFailureReason,
  type Refusal,
} from '@vaubaan/gateway-core';
import {
  GATE_WORDS,
  gateWordOf,
  REASON_WORDS,
  REASONS,
  ROW_OF_REASON,
  ROW_WORDS,
  TREE_LEGEND,
  TRUST_LEVEL_BUDGET_FACTOR,
  TRUST_LEVEL_GATES,
  TRUST_LEVEL_HINTS,
  TRUST_LEVEL_LABELS,
  TRUST_LEVELS,
  type Row,
} from '@vaubaan/policy-engine';
import { REFUSAL_CODES, type RefusalCode } from '@vaubaan/shared';

import { cellsOf, markdownTable, rewriteRelativeLinks, sectionsOf, splitTitle } from './markdown';
import { readRepoFile } from './repo';

/** The agent bootstrap, served by every instance at `/agent-bootstrap.md`. */
export const AGENT_BOOTSTRAP = 'apps/gateway/src/app/agent-bootstrap.md/content.md';
/** Its section on refusals: the table of codes, then the table of the 401 reasons. */
export const BOOTSTRAP_REFUSALS_SECTION = '5. When a call is refused';
export const ERRORS_SOURCE = 'packages/gateway-core/src/errors.ts';
export const GATEWAY_SPEC = 'docs/spec/vaubaan-gateway.md';
/**
 * The spec's §0 and §0 bis as of `SPEC_AS_BUILT`: the spec now holds the target words, which the
 * interface does not speak yet, so the words page reads this frozen copy until it does.
 */
export const WORDS_SOURCE = 'apps/website/src/content/words-as-built.md';
/** The commit whose spec still describes the product as built (trust levels, today's words). */
export const SPEC_AS_BUILT = '8413ab23d0caf964c27b1708ab688c7ad2c984f2';
/** Its shared words, the `- **word** —` list. */
export const VOCABULARY_SECTION = '0. Vocabulary';
/** Its two-column table, interface word → protocol word. */
export const INTERFACE_WORDS_SECTION = '0 bis. Interface words';
const RISK_MODEL = 'docs/spec/gateway-risk-model.md';

/** A generated docs page before it is framed (`build-site.ts` adds the title and the MDX file). */
export interface ReferenceDoc {
  /** Where its MDX file goes, from `content/docs`. */
  readonly file: string;
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly body: string;
  readonly sources: readonly string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Refusals
// ─────────────────────────────────────────────────────────────────────────────

/** One row of a bootstrap table: the code (or reason), what happened, what the agent does. */
export interface BootstrapRow {
  readonly code: string;
  readonly happened: string;
  readonly agentDoes: string;
}

/** The tables of a Markdown text, each as its rows of cells (header and rule left out). */
function tablesOf(markdown: string): string[][][] {
  const tables: string[][][] = [];
  let current: string[] | null = null;
  for (const line of [...markdown.split('\n'), '']) {
    if (line.startsWith('|')) (current ??= []).push(line);
    else if (current) {
      tables.push(current.slice(2).map(cellsOf));
      current = null;
    }
  }
  return tables;
}

function rowsOf(table: string[][] | undefined, what: string): BootstrapRow[] {
  if (!table) throw new Error(`${AGENT_BOOTSTRAP}: no table of ${what} in §5`);
  return table.map(([code = '', happened = '', agentDoes = '']) => ({
    code: code.replace(/`/g, '').trim(),
    happened,
    agentDoes,
  }));
}

/**
 * The two tables of the bootstrap's §5: the refusal codes, and the reasons of a
 * 401 for a key that stopped working. Throws when the section or a table is gone.
 */
export function parseBootstrapRefusals(bootstrap: string): {
  readonly refusals: BootstrapRow[];
  readonly authFailures: BootstrapRow[];
} {
  const section = sectionsOf(bootstrap).find((s) => s.heading === BOOTSTRAP_REFUSALS_SECTION);
  if (!section) throw new Error(`${AGENT_BOOTSTRAP}: no "## ${BOOTSTRAP_REFUSALS_SECTION}"`);
  const [codes, reasons] = tablesOf(section.text);
  return {
    refusals: rowsOf(codes, 'refusal codes'),
    authFailures: rowsOf(reasons, '401 reasons'),
  };
}

/** What the person does next, per code: the only part of the page written here. */
export const PERSON_NEXT: Readonly<Record<RefusalCode, string>> = {
  'resource-unsorted':
    "Open the link, or **Waiting for you** (a user of the account answers, at most ten requests to sort a resource, add a label or grant an action per mission a day): pick the label the resource goes to and a rule for it alone is written, or write a broader one on the account's rules page. It may land in a label the mission does not hold: the agent's next call then asks for that label.",
  'label-not-in-mission':
    'Open the link, or **Waiting for you**: a yes adds that label to the mission, as an edit would; only a user of every account of the mission gives it. The label may be of an account of the same service the mission does not hold: a yes then brings the account too, and whoever is not a user of it no longer reaches the mission. With no link, an account disconnected took its labels out of the mission: add a label of the account that replaces it with **Edit mission**.',
  'action-not-granted':
    "Open the link, or **Waiting for you** (a user of the label's account answers): the request names the label and the action, and the other missions holding the label, which the new right reaches too. Set its limit, period and ask, or refuse. Grant it only if the task needs it; a user of the account changes it later on the account's rules page.",
  'limit-reached':
    "Open the link, or **Waiting for you** (a user of the account answers): reset the counter, or let the period end. A limit for good is the label's: a user of the account changes it on the account's rules page.",
  'approval-required':
    'Open the link, or **Waiting for you**: the request shows the exact call. Approve it or refuse it; unanswered, it closes when it expires. An approval is used once, for that call with those arguments.',
  'account-ambiguous':
    'Nothing: the agent calls again naming the resource it means. A mission may hold several accounts of one service (one GitHub repository per key, say); each call runs with the account of the resource it names.',
  'rate-limited':
    "Nothing: the agent waits and retries. The ceiling is the plugin's, set to protect the service's API, per account and action whatever the mission; no one raises it, and it counts against no limit.",
  'creation-outside-mission':
    'Nothing, unless the agent asks you. The new resource would land in a label its mission does not pick, or in Unsorted: once created, the mission could not reach it. If that is meant, the agent sends the call again confirmed; to let missions reach such names, add a rule under **Labels** that sorts them into a label the mission picks.',
  'account-unavailable':
    "The account's owner opens it under **Accounts** and reconnects it. Its missions work again with the keys they have.",
  'mission-revoked':
    'The mission was revoked: it never runs again (a mission has no end of its own). Duplicate it into a new mission.',
  'wrong-credential-kind':
    "Give the agent the mission's key from the setup kit, and point it at the instance's `/mcp`. Your browser session never opens that door.",
  'tool-unavailable':
    'If the task needs that tool, connect an account of the service that runs it (the hint names which: for Vercel, a key scoped to the team rather than one project) and add it to the mission.',
  'call-declined':
    'Nothing, usually: the plugin said what was wrong with the call and the agent corrects it. If it keeps being declined, read the reason under **Activity**.',
};

/**
 * One refusal per code, from the gateway's own builders, with the two worked
 * projects' permissions. `action-not-granted` takes its hint from the policy
 * engine (`evaluateCall`), so its example hint is left out.
 */
const EXAMPLES: Readonly<Record<RefusalCode, Refusal>> = {
  'resource-unsorted': refuse.resourceUnsorted({
    cited_ref: 'acme/billing',
    account: { id: 'acc_02', name: 'acme' },
    allowed_resources: [{ ref: 'acme/web', labels: [], display_name: null }],
    request: { id: 'req_01', url: 'https://your-domain/r/req_01' },
    hint: "Resource 'acme/billing' is in Unsorted on account 'acme': no rule of the account sorts it. A request to sort it was raised: give https://your-domain/r/req_01 to the human.",
  }),
  'label-not-in-mission': refuse.labelNotInMission({
    cited_ref: 'acme/billing',
    account: { id: 'acc_02', name: 'acme' },
    allowed_resources: [{ ref: 'acme/web', labels: [], display_name: null }],
  }),
  'action-not-granted': refuse.actionNotGranted({
    missing_risks: ['github.merge-protected'],
    executed_slices: [],
    hint: '',
    request: {
      request_id: 'req_02',
      request_url: 'https://your-domain/r/req_02',
      label: 'release branches',
    },
  }),
  'limit-reached': refuse.limitReached({
    risk_id: 'gmail[partners].draft-to',
    quota: 20,
    consumed: 20,
    period_end: '2026-11-21T00:00:00Z',
    request_id: 'req_03',
    request_url: 'https://your-domain/r/req_03',
  }),
  'approval-required': refuse.approvalRequired({
    risk_id: 'vercel[prod].deploy',
    fingerprint: 'sha256:3f9a…',
    request_id: 'req_04',
    request_url: 'https://your-domain/r/req_04',
    expires_at: '2026-11-20T18:00:00Z',
    approval_valid_seconds: 600,
  }),
  'account-ambiguous': refuse.accountAmbiguous({
    service: 'github',
    service_label: 'GitHub',
    names_several: false,
    accounts: [
      {
        id: 'acc_02',
        name: 'acme web',
        resources: [{ ref: 'acme/web', labels: [], display_name: null }],
      },
      {
        id: 'acc_04',
        name: 'acme api',
        resources: [{ ref: 'acme/api', labels: [], display_name: null }],
      },
    ],
  }),
  'rate-limited': refuse.rateLimited({
    risk_id: 'notion.page-create',
    limit: { max: 10, window_seconds: 60 },
    retry_after_seconds: 12,
  }),
  'creation-outside-mission': refuse.creationOutsideMission({
    created: { type: 'branch', type_word: 'branch', parent: 'acme/app', name: 'try-this' },
    label: null,
  }),
  'account-unavailable': refuse.accountUnavailable({
    account: { id: 'acc_03', name: 'me@example.com' },
    status: 'expired',
    users: ['me@example.com'],
  }),
  'mission-revoked': refuse.missionRevoked(),
  'wrong-credential-kind': refuse.wrongCredentialKind({
    door: 'execution',
    presented: 'human-session',
    expected: 'mission-token',
  }),
  'tool-unavailable': refuse.toolUnavailable({
    tool: 'vercel__get_runtime_logs',
    account: { id: 'acc_05', name: 'acme-app' },
    reason:
      "Vercel's MCP server does not accept a key scoped to one project (it answers 401 invalid_token), and this account is scoped to one project.",
    next: 'A Vercel account scoped to the team (token Scope = the team, All Projects) runs it; ask the human for one if the task needs this tool.',
  }),
  'call-declined': refuse.callDeclined({
    tool: 'vercel__web_fetch_vercel_url',
    account: { id: 'acc_05', name: 'acme-app' },
    reason: 'url: a deployment URL names no port.',
  }),
};

/** The example refusal of a code, as the gateway builds it. */
export function exampleRefusal(code: RefusalCode): Refusal {
  return EXAMPLES[code];
}

/** The fields a refusal of `code` carries besides `code` and `hint`. */
export function refusalFields(code: RefusalCode): string[] {
  return Object.keys(exampleRefusal(code)).filter((key) => key !== 'code' && key !== 'hint');
}

function byCode(rows: readonly BootstrapRow[], codes: readonly string[], what: string) {
  const found = new Map(rows.map((row) => [row.code, row]));
  const missing = codes.filter((c) => !found.has(c));
  const extra = rows.map((r) => r.code).filter((c) => !codes.includes(c));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `${AGENT_BOOTSTRAP} §5: the ${what} table differs from the gateway's (missing: ${missing.join(', ') || 'none'}; unknown: ${extra.join(', ') || 'none'})`,
    );
  }
  return (code: string): BootstrapRow => found.get(code) as BootstrapRow;
}

/** The page's Markdown, from the bootstrap's text. */
export function refusalsMarkdown(bootstrap: string): string {
  const { refusals, authFailures } = parseBootstrapRefusals(bootstrap);
  const refusal = byCode(refusals, REFUSAL_CODES, 'refusal codes');
  const reason = byCode(authFailures, AUTH_FAILURE_REASONS, '401 reasons');
  const sample = exampleRefusal('approval-required');
  const rpc = refusalToRpcError(1, sample);

  const out: string[] = [
    `A refusal is how Vaubaan Gateway answers a call it will not run: a JSON-RPC error with code \`${REFUSAL_RPC_CODE}\` whose \`data\` carries the refusal's \`code\`, the fields of that code and a \`hint\` telling the agent what to do. Nothing was executed and nothing is held: the gateway never keeps a call waiting.`,
    '',
    "This page lists every code with what the agent does and what you, the person behind the mission, do next. It is generated from the gateway: the codes and fields from its builders, the agent's side from the [reference for agents](/docs/reference/for-agents) every instance serves.",
    '',
    markdownTable(
      ['Code', 'What happened'],
      REFUSAL_CODES.map((code) => [`[\`${code}\`](#${code})`, refusal(code).happened]),
    ),
    '',
    'A refusal as the agent receives it:',
    '',
    '```json',
    JSON.stringify(rpc, null, 2),
    '```',
    '',
    '**The agent never works around a refusal**: no other tool, no other key, no direct access to the service, no splitting an action to slip under a limit. A link in a refusal (`request_url`) is for you: only a validator of the account it touches, signed in, can answer it, and the same request is under **Waiting for you**.',
  ];
  for (const code of REFUSAL_CODES) {
    const row = refusal(code);
    const example = exampleRefusal(code);
    out.push(
      '',
      `## \`${code}\``,
      '',
      `**What happened.** ${row.happened}`,
      '',
      `**What the agent does.** ${row.agentDoes}`,
      '',
      `**What you do.** ${PERSON_NEXT[code]}`,
      '',
      `**Fields**: ${['code', ...refusalFields(code), 'hint'].map((f) => `\`${f}\``).join(', ')}.`,
    );
    if (example.hint !== '') {
      out.push('', 'Example hint:', '', `> ${example.hint}`);
    }
  }
  out.push(
    '',
    '## When the key itself stops working',
    '',
    `An HTTP ${AUTH_REQUIRED_HTTP_STATUS} with JSON-RPC code \`${AUTH_REQUIRED_RPC_CODE}\` is not a refusal: the key is unknown or malformed. When \`error.data.reason\` is set, the key authenticated before and no longer does; the mission may still be running for its other holders.`,
    '',
    markdownTable(
      ['Reason', 'What happened', 'What the agent does'],
      AUTH_FAILURE_REASONS.map((r: AuthFailureReason) => [
        `\`${r}\``,
        reason(r).happened,
        reason(r).agentDoes,
      ]),
    ),
  );
  return out.join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// Rows by trust level
// ─────────────────────────────────────────────────────────────────────────────

/** The rows, hardest to repair first, as the interface lists them. */
const ROWS_WORST_FIRST: readonly Row[] = [4, 3, 2, 1];

function gateCell(row: Row, level: (typeof TRUST_LEVELS)[number]): string {
  const gate = TRUST_LEVEL_GATES[level][row];
  return gate === null ? GATE_WORDS.off : `${GATE_WORDS[gateWordOf(gate)]} (\`${gate}\`)`;
}

export function trustLevelsMarkdown(): string {
  const levels = TRUST_LEVELS.map((level) => TRUST_LEVEL_LABELS[level]);
  return [
    "A trust level is what an account's owners set a macro-action to when they open it on a label; from the row of each permission, it decides whether that permission runs freely, asks first or is left out, and it multiplies the limits. This page is generated from the gateway's policy engine; why the model works this way is explained in [how a permission is decided](/docs/concepts/permissions).",
    '',
    '## The matrix',
    '',
    markdownTable(
      ['Row', ...levels],
      ROWS_WORST_FIRST.map((row) => [
        `${row}. ${ROW_WORDS[row]}`,
        ...TRUST_LEVELS.map((level) => gateCell(row, level)),
      ]),
    ),
    '',
    "It only pre-fills the label: every line stays editable on the account's rules page, and the label stores the explicit list of permissions. A mission picks labels and carries no trust level.",
    '',
    '## The levels',
    '',
    markdownTable(
      ['Trust level', 'What it does', 'Limits'],
      TRUST_LEVELS.map((level) => [
        TRUST_LEVEL_LABELS[level],
        TRUST_LEVEL_HINTS[level],
        `×${TRUST_LEVEL_BUDGET_FACTOR[level]}`,
      ]),
    ),
    '',
    "The limits are the macro-action's base limits (per period and per minute) multiplied; the per-minute rate stays under the ceiling the service's catalog declares for the permission.",
    '',
    '## How a permission gets its row',
    '',
    `${TREE_LEGEND} The first reason that answers is the one shown beside the permission.`,
    '',
    markdownTable(
      ['Reason', 'Row'],
      REASONS.map((reason) => [
        REASON_WORDS[reason],
        `${ROW_OF_REASON[reason]}. ${ROW_WORDS[ROW_OF_REASON[reason]]}`,
      ]),
    ),
    '',
    `The model, normative: [gateway-risk-model §4.6](https://github.com/vaubaan/gateway/blob/${SPEC_AS_BUILT}/${RISK_MODEL}#46-macro-actions-and-trust-levels).`,
  ].join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// Words
// ─────────────────────────────────────────────────────────────────────────────

export interface Vocabulary {
  /** The words the interface, the code and the protocol share. */
  readonly same: readonly string[];
  /** Interface word → protocol word, as spec §0 bis pairs them. */
  readonly pairs: readonly (readonly [string, string])[];
}

/**
 * The vocabulary of the gateway spec: its shared words (§0) and its two-column table (§0 bis,
 * out of §0 so the harness does not read each row as a term).
 */
export function parseVocabulary(spec: string): Vocabulary {
  const sections = sectionsOf(spec);
  const sectionText = (heading: string): string => {
    const section = sections.find((s) => s.heading === heading);
    if (!section) throw new Error(`${WORDS_SOURCE}: no "## ${heading}"`);
    return section.text;
  };
  const same = [...sectionText(VOCABULARY_SECTION).matchAll(/^- \*\*([a-z]+)\*\* — /gm)].map(
    (m) => m[1] ?? '',
  );
  if (same.length === 0) {
    throw new Error(`${WORDS_SOURCE} §0: the vocabulary changed shape; update the site's reader`);
  }
  const [table] = tablesOf(sectionText(INTERFACE_WORDS_SECTION));
  if (!table || table.some((row) => row.length !== 2)) {
    throw new Error(
      `${WORDS_SOURCE} §0 bis: the interface words changed shape; update the site's reader`,
    );
  }
  return { same, pairs: table.map(([a = '', b = '']) => [a, b] as const) };
}

export function wordsMarkdown(spec: string): string {
  const { same, pairs } = parseVocabulary(spec);
  return [
    `The words of Vaubaan Gateway come in two sets: the interface speaks to people, the protocol to agents and code. ${same.map((w) => `**${w}**`).join(', ')} are the same in both; for the others, tool names, refusal codes, permission ids, API fields and configuration keys keep the protocol's word.`,
    '',
    'Use the first column when you talk to a person and the second when you read or write JSON. What each word means: [concepts](/docs/concepts).',
    '',
    markdownTable(['In the interface', 'In the protocol, the code and the spec'], pairs),
    '',
    `Generated from the vocabulary of the [gateway spec](https://github.com/vaubaan/gateway/blob/${SPEC_AS_BUILT}/${GATEWAY_SPEC}#0-bis-interface-words), as the product speaks it today.`,
  ].join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// For agents
// ─────────────────────────────────────────────────────────────────────────────

export function forAgentsMarkdown(bootstrap: string): string {
  const { rest } = splitTitle(bootstrap);
  return [
    'This page is the reference an agent holding a mission key works from: how to reach an instance, what a mission lets it do, what each refusal means and how to propose a mission. Every instance serves the same text at `/agent-bootstrap.md`; an agent can fetch it there, or here as Markdown at `/docs/reference/for-agents.md`.',
    '',
    rewriteRelativeLinks(rest.trim(), AGENT_BOOTSTRAP),
  ].join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────

/** The generated references, read from the repository. */
export function referenceDocs(): ReferenceDoc[] {
  const bootstrap = readRepoFile(AGENT_BOOTSTRAP);
  const words = readRepoFile(WORDS_SOURCE);
  return [
    {
      file: 'reference/refusals.mdx',
      path: '/docs/reference/refusals',
      title: 'Refusals',
      description: `Every code the gateway refuses a call with (${REFUSAL_CODES.length}), what happened, what the agent does and what the person does next.`,
      body: refusalsMarkdown(bootstrap),
      sources: [ERRORS_SOURCE, 'packages/shared/src/refusal.ts', AGENT_BOOTSTRAP],
    },
    {
      file: 'reference/trust-levels.mdx',
      path: '/docs/reference/trust-levels',
      title: 'Rows by trust level',
      description:
        'What Careful, Trusting and Autonomous do with each row of permissions, the limits they give, and how a permission gets its row.',
      body: trustLevelsMarkdown(),
      sources: [
        'packages/policy-engine/src/trust-level.ts',
        'packages/policy-engine/src/risk-words.ts',
      ],
    },
    {
      file: 'reference/words.mdx',
      path: '/docs/reference/words',
      title: 'Words',
      description:
        "The interface's words and the protocol's: what an agent, a log or the API calls each thing a person sees.",
      body: wordsMarkdown(words),
      sources: [WORDS_SOURCE],
    },
    {
      file: 'reference/for-agents.mdx',
      path: '/docs/reference/for-agents',
      title: 'For agents',
      description:
        'The reference every instance serves to agents at /agent-bootstrap.md: endpoint, discovery, limits, refusals, proposing a mission, git.',
      body: forAgentsMarkdown(bootstrap),
      sources: [AGENT_BOOTSTRAP],
    },
  ];
}
