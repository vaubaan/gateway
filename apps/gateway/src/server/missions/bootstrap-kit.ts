/**
 * Bootstrap kit shown after a mission is issued (spec §4.4): three numbered
 * snippets and a verification command.
 *
 *   1. the environment variable carrying the mission key (the secret is in
 *      it only when the kit is built right after issuance or rotation; a
 *      revisited page gets the masked prefix);
 *   2. the client's MCP configuration: the instance URL and the Authorization
 *      header by reference to the variable, never the secret itself;
 *   3. the instruction block for the agent: whose token it holds (every token
 *      of a mission has one holder), accounts, resource refs, accepted
 *      risks, budget, what to do on each structured refusal and when the
 *      token itself stops working, and a short "missions prepared by an agent" section — what the
 *      `vaubaan__*` tools do, and that they never lift a refusal;
 *   4. when the mission holds repositories of a service the instance is a
 *      git remote of (spec §4.1 ter): git's configuration — a credential
 *      helper that reads the variable (never `store` or `cache`, never the
 *      key in a URL) and, per service, the recommended `insteadOf` rewrite
 *      of its URLs to `<instance>/git/<service>/` — and the remote of each
 *      repository;
 *   +  `curl … tools/list`.
 *
 * Pure: the instance URL comes from the configuration (`public_url`), nothing
 * is hard-coded but the path of the MCP door on this instance.
 */
import { AUTH_FAILURE_REASONS, type AuthFailureReason } from '@vaubaan/gateway-core';
import { REFUSAL_CODES, type MissionPolicyEntry, type RefusalCode } from '@vaubaan/shared';

import { MISSION_LASTS, periodPhrase } from '../../lib/missions/summary';
import { maskedToken } from './token';

/** The variable every snippet refers to. */
export const MISSION_TOKEN_ENV = 'VAUBAAN_MISSION_TOKEN';
/** Path of the execution MCP door on the instance (`src/app/mcp/route.ts`). */
export const EXECUTION_DOOR_PATH = '/mcp';
/** Name of the server entry in the client's MCP configuration. */
export const MCP_SERVER_NAME = 'vaubaan';
/** Optional HTTP header carrying a free-form agent label (audit attribution only). */
export const AGENT_LABEL_HEADER = 'X-Vaubaan-Agent';
/** Key of the same label inside `params._meta` of one `tools/call`; wins over the header. */
export const AGENT_LABEL_META_KEY = 'agent';
/**
 * The shape of an agent label, stated once: the execution door checks it
 * (`server/execution/request-meta.ts`) and the kit tells the agents.
 * ASCII letters and digits, plus these characters after the first one.
 */
export const AGENT_LABEL_MAX_LENGTH = 64;
export const AGENT_LABEL_PUNCTUATION = '._-:/@+';

export interface KitResource {
  readonly ref: string;
  readonly env: string | null;
}

export interface KitAccount {
  readonly service_label: string;
  readonly display_name: string;
  /** What the mission reaches now. */
  readonly resources: readonly KitResource[];
  /** The one label the mission picks on it, as a person reads it. */
  readonly holds?: string | null;
  /** That one label is root, the account itself. Absent: false. */
  readonly holds_root?: boolean;
  /**
   * The labels the mission picks on it, only when it picks several: each with its word and
   * what the rules put in it now. Absent with one label.
   */
  readonly holdings?: readonly KitHolding[];
}

export interface KitHolding {
  readonly label: string;
  readonly resources: readonly KitResource[];
  /** The label it holds now and later, as a person reads it; `null` for none. */
  readonly holds: string | null;
  /** It is root, the account itself. Absent: false. */
  readonly root?: boolean;
}

export interface KitPolicyLine extends MissionPolicyEntry {
  readonly label: string;
  /** The label it is a right of, when its account has several picked; absent otherwise. */
  readonly holding?: string;
}

export interface BootstrapKitInput {
  /** `InstanceConfig.publicUrl`, as an origin (plus sub-path), no trailing slash. */
  readonly instanceUrl: string;
  readonly mission: {
    /** The mission's id: where its Claude Desktop file is served. Absent: no such step. */
    readonly id?: string;
    readonly name: string;
  };
  readonly accounts: readonly KitAccount[];
  readonly policy: readonly KitPolicyLine[];
  /** The secret right after issuance or rotation; the prefix on a revisited page. */
  readonly token: { readonly secret: string } | { readonly prefix: string };
  /** The git remotes, one per service whose repositories the mission holds; absent or empty: none. */
  readonly git?: readonly KitGitRemote[] | null;
}

/** The git remote of one service. */
export interface KitGitRemote {
  /** `<public_url>/git/<service>/`. */
  readonly base: string;
  /** The service's own git URL prefix the kit rewrites to `base` (from the plugin), or none. */
  readonly insteadOf: string | null;
  /** The resource refs it serves for this mission (`acme/app`). */
  readonly repositories: readonly string[];
}

export interface BootstrapKit {
  readonly endpoint: string;
  /** 1. */
  readonly env: string;
  /** 2. */
  readonly mcp_json: string;
  /**
   * One line that adds the mission to Claude Code (ADR
   * mission-key-reaches-an-agent-through-its-own-secret-store): `claude mcp add` at its
   * default scope, which writes the key in `~/.claude.json`, outside the project.
   */
  readonly claude_code: string;
  /**
   * The same for Codex (`codexLine`): one line that appends a table to
   * `~/.codex/config.toml`, the key in its header, and changes nothing when run again.
   */
  readonly codex: string;
  /**
   * Where the file Claude Desktop installs is served (`/missions/<id>/claude-desktop.mcpb`,
   * no key inside); `null` when the kit was built without the mission's id.
   */
  readonly claude_desktop: string | null;
  /** 3. */
  readonly agent_instructions: string;
  /**
   * The short form of 3, handed in the MCP handshake (spec §4.4): under
   * `SHORT_INSTRUCTIONS_MAX` characters whatever the mission holds.
   */
  readonly agent_instructions_short: string;
  /** 4. git's configuration and the remotes; `null` when the mission has no repository the instance serves. */
  readonly git: string | null;
  /** Verification command. */
  readonly verify: string;
  /** False when the kit only carries the masked prefix. */
  readonly reveals_secret: boolean;
}

const NEVER_WORK_AROUND =
  'Never work around a refusal: no other tool, no other key, no direct access to the service, no splitting of an action to slip under a limit.';

/** What the agent does when its task needs an account the mission does not hold (spec §3.3 bis). */
export const ACCOUNT_REQUEST_LINE =
  'A resource of an account the mission does not hold is asked for by calling on it: a refusal with a `request_url` asks to add its label, and its account with it. No such URL: tell the person which service and why. Do not look for another way in.';

/**
 * What the agent does on each structured refusal (spec §4.1). Keyed by the
 * closed set of codes, so a new code fails to compile until it has its line.
 */
export const REFUSAL_GUIDANCE: Readonly<Record<RefusalCode, string>> = {
  'resource-unsorted':
    'the resource the call cites is in Unsorted: no rule of its account sorts it, so no mission reaches it. When the refusal carries a `request_url`, a request to sort it was raised: only if your task needs it, give that URL to the human and follow it with `vaubaan__request` (a `timeout_seconds` to wait for the answer, a `reason` to tell the person why you need it); a user of the account puts it in a label. Send the call again after a yes: it may land in a label this mission does not hold, and the refusal then asks to add that label. A `request_url` of `null`: no request was raised (the hint says why); tell the human.',
  'label-not-in-mission':
    "the label the resource is in is not one of this mission's (of one of its accounts, or of an account of the same service the mission does not hold), or the account was disconnected and its labels left the mission (`allowed_resources` empty; keep using the other accounts). When the refusal carries a `request_url`, a request to add that label (`label` names it) was raised: only if your task needs it, give that URL to the human and follow it with `vaubaan__request`; a user of the account who reaches the mission answers it. Send the call again after a yes. A `request_url` of `null`: no request was raised (the hint says why); use one of the refs listed (`allowed_resources`), or tell the human.",
  'action-not-granted':
    'the label the call reached does not allow this action. Do not look for another way to obtain the same effect. When the refusal carries a `request_url`, a request to grant that action to the label was raised: only if the assigned task requires it, give that URL to the human and follow it with `vaubaan__request` (a `timeout_seconds` to wait for the answer, a `reason` to tell the person why you need it); a user of the account may grant it, for every mission holding the label. Send the call again after a yes. A `request_url` of `null` means no request was raised (the mission reached its daily cap of requests): tell the human.',
  'limit-reached':
    "the mission reached the label's limit for that action this period. Stop that kind of action, give `request_url` to the human — a request to reset the counter was raised for a user of the account — and continue with work that does not need it. Do not retry in a loop.",
  'approval-required':
    'the account asks a user’s yes first for this action. Nothing was executed. Give `request_url` to the human, then call `vaubaan__request` with that URL and a `timeout_seconds` to wait (alone, it reads the state once; with a `reason`, it tells the person why) instead of replaying: once granted, replay the call with exactly the same arguments within `approval_valid_seconds`; any change asks again. Refused or expired: do not replay.',
  'account-ambiguous':
    'the mission holds several accounts of this service and the call does not say which one: it names no resource, or resources of two accounts. `accounts` lists each one with the resources the mission reaches on it. Call again naming one resource of the account you mean, or add the argument `vaubaan_account` with its name or id (a list, a search or a creation names no resource); one call per account when you need several.',
  'rate-limited':
    "the plugin's rate ceiling for that action on this account is reached, whatever the mission. Wait `retry_after_seconds`, then retry once; nothing was counted and no request was raised.",
  'creation-outside-mission':
    'the call would create a resource (`created`: its type, parent and name) that the account’s rules put in a label this mission does not hold, or in Unsorted (`label: null`): once created, you could not reach it. If that is what you want, send the same call again with `vaubaan_confirm_create: true`; that grants nothing, and the limit and approval still apply. Nothing was counted and no request was raised.',
  'account-unavailable':
    'the account behind this call needs reconnecting (its credential expired), or no user is left on it (`status: without-user`, `users` empty). Nothing you can do fixes it: tell one of the account’s users (`users`), or the human when none is left.',
  'mission-revoked':
    'the mission was revoked: nothing brings it back. Stop calling with this key and report to the human: a new mission is needed.',
  'wrong-credential-kind':
    'this key was presented on the wrong door. A mission key only opens the execution endpoint above; do not send it anywhere else.',
  'tool-unavailable':
    'the account behind this call cannot run this tool, whatever the mission allows (the way it was connected, for instance). Nothing was consumed. Use another account of the mission that runs it if there is one, else tell the human which account the tool needs (`hint`); do not retry through this account.',
  'call-declined':
    'the plugin declined the call itself (`reason`): an argument it cannot read, a target outside the mission, a guard that did not hold; the service did not fail. Change what the reason names and call again, or stop this action; the same call gets the same answer.',
};

/**
 * What the agent does when its token stops authenticating (HTTP 401 with
 * `error.data.reason`). Not refusals: the mission may be serving its other
 * holders. Keyed by the closed set of reasons, so a new one fails to compile
 * until it has its line.
 */
export const TOKEN_STOPPED_GUIDANCE: Readonly<Record<AuthFailureReason, string>> = {
  'token-rotated':
    'this key was replaced by a new one of the same name. Ask the human who gave you this key for the new one; do not look for another key.',
  'token-revoked':
    'this key was revoked by a user of the mission. The mission may still be running for others. Stop, and tell the human.',
  'token-expired':
    'this key reached the expiry chosen for it (the message says when). Ask the human who gave you this key for a new one; do not look for another key.',
};

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function resourceLine(resource: KitResource): string {
  return resource.env ? `\`${resource.ref}\` (${resource.env})` : `\`${resource.ref}\``;
}

/** A label the mission picks: what the account's rules put in it now, and later. */
function withLabel(label: string, resources: readonly KitResource[], root = false): string {
  if (root) {
    return `the label "${label}": the tools of the account as a whole (creations, lists across resources, repository-wide tools).`;
  }
  const known = resources.length === 0 ? 'none known yet' : resources.map(resourceLine).join(', ');
  return `the label "${label}" (now: ${known}); a resource the account's rules put in it later is reached too, one they move out of it no longer is.`;
}

/**
 * Where a created resource lands (ADR each-label-carries-its-rights-a-mission-picks-labels):
 * said once, under the accounts.
 */
export const CREATED_RESOURCES_LINE =
  "A resource this mission creates through the gateway lands where the account's rules place it: from your next call on, the mission reaches it when that label is one it picks; otherwise a call that cites it is refused `label-not-in-mission` (or `resource-unsorted` when no rule sorts it), which asks for it.";

/** "per day", or "in total" for a right whose period is not known. */
function quotaPeriodPhrase(entry: KitPolicyLine): string {
  return entry.period_seconds === undefined ? 'in total' : periodPhrase(entry.period_seconds);
}

function policyLine(entry: KitPolicyLine): string {
  const gate =
    entry.gate === 'approval' ? 'asks a user of the account first, each time' : 'runs freely';
  const where = entry.holding ? ` (label "${entry.holding}")` : '';
  return `- \`${entry.risk_id}\`${where} — ${entry.label}: ${entry.quota} ${quotaPeriodPhrase(entry)}, ${gate}`;
}

/** What labels mean for the agent: said once, when an account has several picked. */
export const HOLDINGS_LINE =
  "Where the mission picks several labels of an account, each label has its own permissions and limits, set by the account's users. A call is judged by the label of what it names, and one that names no resource by the built-in label of the account (its root); a call naming resources of several labels must be allowed by each, asks first if any of them asks first, and counts against the limits of each.";

/** The labels of an account, one line each. */
function setLines(sets: readonly KitHolding[]): string[] {
  return sets.map(
    (set) => `  - ${withLabel(set.holds ?? set.label, set.resources, set.root === true)}`,
  );
}

/**
 * The "missions prepared by an agent" section of the instruction block (ADR
 * platform-management-is-a-plugin-on-the-execution-door): an executing agent
 * must know what the `vaubaan__*` tools are, and that nothing there lifts a
 * refusal.
 */
export function preparedMissionsSection(): string[] {
  return [
    '### Missions prepared by an agent',
    "When this mission holds a Vaubaan account, the `vaubaan__*` tools read the person's accounts and missions and create missions, replace keys or stop missions in the person's name, within what the person may allow and what this mission accepts. A mission you create there never holds a Vaubaan account, and this mission never replaces its own key or stops itself.",
    "They do not lift a refusal: answering what an agent asks, raising a limit, letting a permission run freely, connecting an account or giving access to it are done by the human in the web interface, and by nobody else. Do not create yourself a wider mission in order to get past a refusal: the mission would appear under the person's name, marked as prepared by this mission.",
  ];
}

/**
 * The label section of the instructions (spec §7.9): how an orchestrator
 * hands its configuration to sub-agents, and how each says who it is.
 */
function agentLabelGuidance(): string[] {
  const punctuation = [...AGENT_LABEL_PUNCTUATION].map((c) => `\`${c}\``).join(' ');
  return [
    '### Sub-agents and agent labels',
    `- An orchestrator hands its sub-agents this MCP configuration as is: same endpoint, same \`${MISSION_TOKEN_ENV}\`. A key is a name given on the mission (a person's key, a machine's), not an agent: there is no key per agent, and nothing to request for a new one.`,
    `- So that the activity tells who did what, each agent names itself with a label. A sub-agent started with its own copy of the configuration adds the header \`${AGENT_LABEL_HEADER}: <label>\` next to \`Authorization\`. An orchestrator that sends the calls itself on behalf of several agents sets \`_meta.${AGENT_LABEL_META_KEY}\` on each \`tools/call\` instead; on a call that carries both, \`_meta.${AGENT_LABEL_META_KEY}\` wins.`,
    `- A label is 1 to ${AGENT_LABEL_MAX_LENGTH} characters: letters, digits and ${punctuation}, starting with a letter or a digit (\`planner\`, \`sub-agent-2\`, \`team/reviewer\`). Anything else is ignored: the call is served, unlabelled.`,
    '- A label is attribution only. It changes nothing about what is allowed or counted, it reserves no share of the limits, and it is not an identity: never put a secret in it. The identity of a call is the name of its key, which you cannot change.',
  ];
}

/** The inline credential helper: prints the key from the variable when git asks; stores nothing. */
export function gitCredentialHelper(): string {
  return `!f() { echo username=mission; echo "password=$${MISSION_TOKEN_ENV}"; }; f`;
}

function gitSnippet(remotes: readonly KitGitRemote[]): string {
  const origins = [...new Set(remotes.map((git) => new URL(git.base).origin))];
  const lines = [
    '# The gateway is your git remote and the mission key is the password.',
    '# The helper reads the variable each time: the key is never written to disk.',
    ...origins.flatMap((origin) => [
      `git config --global ${shellQuote(`credential.${origin}.helper`)} \\`,
      `  ${shellQuote(gitCredentialHelper())}`,
    ]),
  ];
  for (const git of remotes) {
    if (git.insteadOf) {
      lines.push(
        `# Recommended: ${git.insteadOf} URLs (submodules, scripts) go through the gateway too.`,
        `git config --global ${shellQuote(`url.${git.base}.insteadOf`)} ${shellQuote(git.insteadOf)}`,
      );
    }
  }
  for (const git of remotes) {
    lines.push(
      ...git.repositories.map((ref) => `git clone ${shellQuote(`${git.base}${ref}.git`)}`),
    );
  }
  return lines.join('\n');
}

/** The remotes that serve at least one repository of the mission. */
function servedRemotes(git: readonly KitGitRemote[] | null | undefined): readonly KitGitRemote[] {
  return (git ?? []).filter((remote) => remote.repositories.length > 0);
}

/** The "Git" section of the instruction block. */
function gitSection(remotes: readonly KitGitRemote[]): string[] {
  const urls = remotes.flatMap((git) => git.repositories.map((ref) => `\`${git.base}${ref}.git\``));
  return [
    '### Git',
    `- This gateway is your git remote: ${urls.join(', ')}. Clone, fetch and push there with plain git; the mission key is the password (any user name). You need no other credential, and must not look for one.`,
    '- A push is decided ref by ref, every ref of it, with the permissions above: which branches and tags, deletions, rewrites (force-push), and changes to CI workflow files. One push is one action: if one ref is refused, the whole push is.',
    '- A refused push prints the reason on `remote: Vaubaan:` lines. When the reason carries a URL (an approval, a limit to raise), hand it to the human, wait, then push exactly the same commits again: an approval covers those commits only; a changed commit asks again.',
    '- If git says a ref is stale or not a fast-forward, someone pushed first: fetch, rebase or merge, push again.',
    '- Git LFS is not served through the gateway.',
  ];
}

function agentInstructions(input: BootstrapKitInput, endpoint: string): string {
  const { mission } = input;
  const gitRemotes = servedRemotes(input.git);
  const accounts = input.accounts.flatMap((c) => {
    if (c.holdings && c.holdings.length > 1) {
      return [`- ${c.service_label} "${c.display_name}" — in labels:`, ...setLines(c.holdings)];
    }
    if (c.holds) {
      return `- ${c.service_label} "${c.display_name}" — ${withLabel(c.holds, c.resources, c.holds_root === true)}`;
    }
    const resources =
      c.resources.length === 0
        ? 'no resource (tools of the account itself only)'
        : c.resources.map(resourceLine).join(', ');
    return `- ${c.service_label} "${c.display_name}" — ${resources}`;
  });
  const refusals = REFUSAL_CODES.map((code) => `- \`${code}\` — ${REFUSAL_GUIDANCE[code]}`);
  const stopped = AUTH_FAILURE_REASONS.map(
    (reason) => `- \`${reason}\` — ${TOKEN_STOPPED_GUIDANCE[reason]}`,
  );
  return [
    `## Vaubaan mission "${mission.name}"`,
    '',
    `You reach the company's cloud accounts only through the Vaubaan Gateway MCP server \`${MCP_SERVER_NAME}\` (${endpoint}), authenticated by the mission key in \`${MISSION_TOKEN_ENV}\`. You hold no credential of those services and must not look for one. Sub-agents use the same MCP configuration and the same key: the limits below are shared, they are not multiplied.`,
    '',
    '### Whose key this is',
    `- This key has a name, and every call you make with it is recorded under that name in the activity of the mission. \`GET ${endpoint}/catalog\` tells you which (\`token.holder\`) and who created the mission (\`mission.creator\`).`,
    '- Other people or machines may work on this mission with their own keys. The limits are one for all of them: what they use is used for you too.',
    '- What you ask (more room after a limit, a yes before an action) is answered by a user of the account it touches, whoever holds the key that asked.',
    '',
    ...agentLabelGuidance(),
    '',
    '### Accounts and resources you may touch',
    ...accounts,
    CREATED_RESOURCES_LINE,
    ...(input.accounts.some((c) => (c.holdings?.length ?? 0) > 1) ? [HOLDINGS_LINE] : []),
    '',
    `### Permissions and limits (each restarts with its own period; the mission ${MISSION_LASTS})`,
    ...input.policy.map(policyLine),
    '',
    'Anything else is refused. Call `tools/list` to see the tools this mission makes callable.',
    ACCOUNT_REQUEST_LINE,
    '',
    '### When a call is refused',
    'A refusal is a structured error with a `code` and a `hint`. Read the hint, then:',
    ...refusals,
    '',
    `${NEVER_WORK_AROUND} When a refusal carries a URL, give that URL to the human as is.`,
    'Asking does not hold your call open. Follow the request with `vaubaan__request` and that URL (or the request id): add a `reason` to tell the person why you need it (shown as your text; the last one replaces the one before), add a `timeout_seconds` to wait for the answer (capped by the instance), or call it alone to read the state once. It opens nothing; replay the call only once the request is granted.',
    '',
    '### When the key itself stops working',
    'An HTTP 401 whose `error.data.reason` is set means this key authenticated before and no longer does. It says nothing about the mission:',
    ...stopped,
    '',
    ...(gitRemotes.length > 0 ? [...gitSection(gitRemotes), ''] : []),
    ...preparedMissionsSection(),
  ].join('\n');
}

/**
 * The server's name in Codex's configuration, which is one file for every project: the
 * mission's name as a bare TOML key (`vaubaan-read-code`), so two missions stay two tables.
 */
export function codexServerName(missionName: string): string {
  const slug = missionName
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug ? `${MCP_SERVER_NAME}-${slug}` : MCP_SERVER_NAME;
}

/**
 * One line that adds the mission to Codex, safe to run again: it appends the server's
 * table to `~/.codex/config.toml` only when no table of that name is there; when one
 * is, it says whether it already holds this key or another one, and writes nothing.
 * (`codex mcp add` takes a bearer token only by the name of a variable.)
 */
export function codexLine(server: string, endpoint: string, token: string): string {
  const table = `[mcp_servers.${server}]`;
  const header = `Bearer ${token}`;
  const body = [
    table,
    `url = ${JSON.stringify(endpoint)}`,
    `http_headers = { "Authorization" = ${JSON.stringify(header)} }`,
  ];
  const file = '~/.codex/config.toml';
  return [
    `mkdir -p ~/.codex;`,
    `if grep -qF ${shellQuote(table)} ${file} 2>/dev/null;`,
    `then if grep -qF ${shellQuote(header)} ${file};`,
    `then echo 'Vaubaan: this mission is already in Codex.';`,
    `else echo ${shellQuote(`Vaubaan: ${file} already holds ${table} with another key. Remove that table, then run this line again.`)};`,
    `fi;`,
    `else printf '\\n%s\\n%s\\n%s\\n' ${body.map(shellQuote).join(' ')} >> ${file} && echo 'Vaubaan: mission added to Codex.';`,
    `fi`,
  ].join(' ');
}

/**
 * The most the short form may be (spec §4.4). A client may cut a server's instructions
 * at 4,096 characters; the margin is for what a client adds around them.
 */
export const SHORT_INSTRUCTIONS_MAX = 3_500;

/** One account in a line of the short form: its resources, or how many when they are many. */
function shortAccountLine(account: KitAccount): string {
  const all = account.holdings?.length
    ? account.holdings.flatMap((set) => set.resources)
    : account.resources;
  const shown = all.slice(0, 5).map(resourceLine).join(', ');
  const rest = all.length > 5 ? ` and ${all.length - 5} more` : '';
  const what = all.length === 0 ? 'the account itself' : `${shown}${rest}`;
  return `- ${account.service_label} "${account.display_name}": ${what}`;
}

/**
 * The short form of the instruction block, handed to the agent in the MCP handshake
 * (spec §4.4): what a mission is, the accounts it holds, how to read a refusal, how to
 * follow a request (reason, wait), and where the whole text is. Fixed sentences first; the
 * accounts fill what is left under `SHORT_INSTRUCTIONS_MAX`, and those that do not fit
 * are counted and left to the catalog.
 */
export function shortInstructions(input: BootstrapKitInput, endpoint: string): string {
  const name = input.mission.name.slice(0, 80);
  const head = [
    `You are working on the Vaubaan mission "${name}". A mission is what a person allows you to do on their cloud accounts: which accounts and resources, which actions, how many, and which ones need their yes first. You reach those accounts only through the tools of this server; you hold no credential of those services and must not look for one. Everything you do is recorded under the name of the person who holds this key.`,
    '',
    'Accounts of this mission:',
  ];
  const tail = [
    '',
    `Call \`tools/list\` for the tools you may call. \`GET ${endpoint}/catalog\` (same key) gives the resources, the limits left and, in \`instructions\`, the whole text these lines are cut from: read it before a long task.`,
    ACCOUNT_REQUEST_LINE,
    '',
    'When a call is refused, it changed nothing. The error carries a `code` and a `hint`: read the hint and do what it says.',
    '- `resource-unsorted`, `label-not-in-mission`, `action-not-granted`: with a `request_url`, if your task needs it, give the URL to the person and follow it with `vaubaan__request`; send the call again after a yes. Without one, follow the hint.',
    '- `limit-reached`: a limit is reached. Give `request_url` to the person and go on with what does not need it; do not retry in a loop.',
    '- `approval-required`: the person asked to be asked first. Give them `request_url`, then call `vaubaan__request` with it and a `timeout_seconds`; once granted, send the same call again with exactly the same arguments.',
    '- `rate-limited`: wait `retry_after_seconds`, then retry once.',
    '- Any other code: follow its hint, and tell the person.',
    '',
    `${NEVER_WORK_AROUND} When a refusal carries a URL, give it to the person as it is. Asking does not hold your call open: call \`vaubaan__request\` with that URL and a \`reason\` to tell the person why you need it, and with a \`timeout_seconds\` to wait for the answer; or go on with other work and call it alone later to read the answer.`,
  ];
  const fixed = [...head, ...tail].join('\n').length;
  const lines: string[] = [];
  let used = fixed;
  let left = input.accounts.length;
  for (const account of input.accounts) {
    const line = shortAccountLine(account).slice(0, 300);
    // Room is kept for the line that counts what did not fit.
    if (used + line.length + 1 > SHORT_INSTRUCTIONS_MAX - 80) break;
    lines.push(line);
    used += line.length + 1;
    left -= 1;
  }
  if (input.accounts.length === 0) lines.push('- none: this mission holds no account now.');
  if (left > 0) lines.push(`- and ${left} more: see the catalog.`);
  return [...head, ...lines, ...tail].join('\n');
}

export function buildBootstrapKit(input: BootstrapKitInput): BootstrapKit {
  const instance = input.instanceUrl.replace(/\/+$/, '');
  const endpoint = `${instance}${EXECUTION_DOOR_PATH}`;
  const revealsSecret = 'secret' in input.token;
  const tokenValue = 'secret' in input.token ? input.token.secret : maskedToken(input.token.prefix);
  const gitRemotes = servedRemotes(input.git);

  const mcpConfig = {
    mcpServers: {
      [MCP_SERVER_NAME]: {
        type: 'http',
        url: endpoint,
        headers: { Authorization: `Bearer \${${MISSION_TOKEN_ENV}}` },
      },
    },
  };

  return {
    endpoint,
    env: `export ${MISSION_TOKEN_ENV}=${shellQuote(tokenValue)}`,
    mcp_json: JSON.stringify(mcpConfig, null, 2),
    claude_code: `claude mcp add --transport http ${MCP_SERVER_NAME} ${shellQuote(endpoint)} --header ${shellQuote(`Authorization: Bearer ${tokenValue}`)}`,
    codex: codexLine(codexServerName(input.mission.name), endpoint, tokenValue),
    claude_desktop: input.mission.id
      ? `/missions/${encodeURIComponent(input.mission.id)}/claude-desktop.mcpb`
      : null,
    agent_instructions: agentInstructions(input, endpoint),
    agent_instructions_short: shortInstructions(input, endpoint),
    git: gitRemotes.length > 0 ? gitSnippet(gitRemotes) : null,
    verify: [
      `curl -sS ${shellQuote(endpoint)} \\`,
      `  -H "Authorization: Bearer $${MISSION_TOKEN_ENV}" \\`,
      `  -H 'Content-Type: application/json' \\`,
      `  -H 'Accept: application/json, text/event-stream' \\`,
      `  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
    ].join('\n'),
    reveals_secret: revealsSecret,
  };
}
