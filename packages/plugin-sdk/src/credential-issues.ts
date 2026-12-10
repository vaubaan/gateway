/**
 * The checks `definePlugin` runs on a `CredentialSpec` : the closed set of
 * kinds and their fields, the one client source of an `oauth2` spec, and the
 * token guide an `api-key` way carries (ADR
 * one-place-to-authorize-services-token-first, amended 2026-10-31 : the guide
 * and the check at paste are part of the plugin contract).
 */

import { CREDENTIAL_KINDS, isCredentialKind } from '@vaubaan/shared';

import {
  BROKER_PROVIDER_PATTERN,
  CREDENTIAL_ALTERNATIVE_ID_PATTERN,
  CREDENTIAL_ALTERNATIVES_MAX,
  type CredentialField,
  GUIDE_PATH_MAX_SEGMENTS,
  GUIDE_PATH_SEGMENT_MAX_LENGTH,
  GUIDE_SCREENSHOT_FILE_PATTERN,
  OAUTH2_REVOCATION_FORMATS,
  SCREENSHOT_ALT_MAX_LENGTH,
  SCREENSHOT_LICENCES,
  SCREENSHOT_TAKEN_PATTERN,
  TOKEN_EXPIRY_KINDS,
  TOKEN_PERMISSION_ACCESS,
  type CredentialSpec,
  type OAuth2CredentialSpec,
  type OAuth2RegisteredClientSpec,
} from './credential.ts';
import { isList, isRecord } from './guards.ts';

/** Upper bound of one guide sentence: a step, a command, a reach line, a reason. */
export const CREDENTIAL_SENTENCE_MAX_LENGTH = 300;

/**
 * What each tool does at the service, as its samples classify: `true` when one
 * of them yields a `W` slice, `false` when they all only read. A tool absent
 * from the map (no sample, or none that classifies) is not judged.
 */
export type ToolWrites = ReadonlyMap<string, boolean>;

/**
 * Every issue of a plugin's `CredentialSpec`. `tools` are the tool names the
 * plugin answers for, its git remote's included (`declaredToolNames`) : the
 * permissions of a token guide, and the scopes of an `oauth2` way, serve each
 * of them and nothing else; `writes` says which tools write, so that a
 * `read-write` grant is asked only for a tool that writes.
 */
export function credentialSpecIssues(
  spec: CredentialSpec,
  tools: ReadonlySet<unknown>,
  writes: ToolWrites = new Map(),
): string[] {
  const at = 'credential';
  const issues = kindSpecIssues(spec, tools, writes);
  if (!isRecord(spec) || typeof spec.kind !== 'string') return issues;
  // The instructions are part of the contract (ADR
  // one-place-to-authorize-services-token-first, amended 2026-10-31).
  if (spec.kind === 'api-key') {
    if (!isSentence(spec.label, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      issues.push(`${at}.label: expected what the person creates, in the service's words`);
    }
    if (typeof spec.verify !== 'function') {
      issues.push(`${at}.verify: expected the check at paste, a function`);
    }
    if (!isHttpsUrl(spec.createUrl)) {
      issues.push(`${at}.createUrl: expected the https URL of the token page`);
    }
    issues.push(...guideIssues(spec.guide, tools, writes, `${at}.guide`));
    if (spec.alternatives !== undefined) {
      issues.push(...alternativesIssues(spec.alternatives, spec.fields, `${at}.alternatives`));
      issues.push(
        ...unavailableToolsIssues(spec.alternatives, spec.fields, tools, `${at}.alternatives`),
      );
    }
    issues.push(...screenshotsIssues(spec.guide, spec.alternatives, `${at}.guide.screenshots`));
  }
  return issues;
}

/**
 * The screenshots of a guide (ADR plugin-contract-and-credential-spec,
 * amendment 2026-11-13): each declared with a source, a licence of the
 * allowlist, the month it was taken and an alt text, and named by exactly
 * one step, the alternatives' steps included; every step's screenshot is
 * declared. Whether the file exists, its format, weight and width are the
 * host's structural test: the declaration is all `definePlugin` sees.
 */
function screenshotsIssues(guide: unknown, alternatives: unknown, at: string): string[] {
  if (!isRecord(guide)) return [];
  const steps = [
    ...(isList(alternatives)
      ? alternatives.flatMap((alt) => (isRecord(alt) && isList(alt.steps) ? alt.steps : []))
      : []),
    ...(isList(guide.steps) ? guide.steps : []),
  ];
  const named = new Map<string, number>();
  for (const step of steps) {
    if (isRecord(step) && typeof step.screenshot === 'string') {
      named.set(step.screenshot, (named.get(step.screenshot) ?? 0) + 1);
    }
  }
  const declared = guide.screenshots;
  if (declared === undefined) {
    return [...named.keys()].map((file) => `${at}: '${file}' is named by a step but not declared`);
  }
  if (!isRecord(declared)) return [`${at}: expected { '<file>': { source, licence, taken, alt } }`];
  const issues: string[] = [];
  for (const [file, shot] of Object.entries(declared)) {
    const where = `${at}['${file}']`;
    if (!GUIDE_SCREENSHOT_FILE_PATTERN.test(file)) {
      issues.push(`${where}: expected a file name such as 'token-form.webp' (.png or .webp)`);
    }
    issues.push(...screenshotIssues(shot, where));
    const uses = named.get(file) ?? 0;
    if (uses === 0) issues.push(`${where}: declared but named by no step`);
    if (uses > 1) issues.push(`${where}: named by ${uses} steps, expected one`);
  }
  for (const file of named.keys()) {
    if (!Object.hasOwn(declared, file)) {
      issues.push(`${at}: '${file}' is named by a step but not declared`);
    }
  }
  return issues;
}

function screenshotIssues(shot: unknown, at: string): string[] {
  if (!isRecord(shot)) return [`${at}: expected { source, licence, taken, alt }`];
  const issues: string[] = [];
  if (shot.source !== 'ours' && !isHttpsUrl(shot.source)) {
    issues.push(`${at}.source: expected the https URL of the page it was taken from, or 'ours'`);
  }
  if (!(SCREENSHOT_LICENCES as readonly unknown[]).includes(shot.licence)) {
    issues.push(
      `${at}.licence: expected one of ${SCREENSHOT_LICENCES.join(' | ')} (a licence that forbids commercial use or changes never ships)`,
    );
  } else if ((shot.source === 'ours') !== (shot.licence === 'ours')) {
    issues.push(`${at}.licence: 'ours' goes with the source 'ours', and only with it`);
  }
  if (typeof shot.taken !== 'string' || !SCREENSHOT_TAKEN_PATTERN.test(shot.taken)) {
    issues.push(`${at}.taken: expected the month it was taken, YYYY-MM`);
  }
  if (!isSentence(shot.alt, SCREENSHOT_ALT_MAX_LENGTH)) {
    issues.push(
      `${at}.alt: expected what the image shows, 1 to ${SCREENSHOT_ALT_MAX_LENGTH} characters`,
    );
  }
  return issues;
}

/** A path is the service's menu labels, in order: 1 to 8 segments, none empty, none long. */
function pathIssues(path: unknown, at: string): string[] {
  if (!isList(path) || path.length === 0 || path.length > GUIDE_PATH_MAX_SEGMENTS) {
    return [`${at}: expected 1 to ${GUIDE_PATH_MAX_SEGMENTS} menu labels when present`];
  }
  return path.flatMap((segment, i) =>
    isSentence(segment, GUIDE_PATH_SEGMENT_MAX_LENGTH)
      ? []
      : [`${at}[${i}]: expected a menu label of 1 to ${GUIDE_PATH_SEGMENT_MAX_LENGTH} characters`],
  );
}

/**
 * Alternatives are a real choice (two or more, a handful at most), each with
 * a unique slug, a label, its own steps and fields of its own that the spec
 * declares; together with the shared fields, each asks for a secret.
 */
function alternativesIssues(
  alternatives: unknown,
  fields: readonly CredentialField[],
  at: string,
): string[] {
  if (
    !isList(alternatives) ||
    alternatives.length < 2 ||
    alternatives.length > CREDENTIAL_ALTERNATIVES_MAX
  ) {
    return [`${at}: expected 2 to ${CREDENTIAL_ALTERNATIVES_MAX} alternatives`];
  }
  const declared = new Map(fields.map((f) => [f.name, f]));
  const owner = new Map<string, number>();
  const ids = new Set<unknown>();
  const issues: string[] = [];
  alternatives.forEach((alt, i) => {
    const where = `${at}[${i}]`;
    if (!isRecord(alt)) {
      issues.push(`${where}: expected { id, label, fields, steps }`);
      return;
    }
    if (typeof alt.id !== 'string' || !CREDENTIAL_ALTERNATIVE_ID_PATTERN.test(alt.id)) {
      issues.push(`${where}.id: expected a lowercase slug such as 'team'`);
    } else if (ids.has(alt.id)) {
      issues.push(`${where}.id: '${alt.id}' is already the id of another alternative`);
    }
    ids.add(alt.id);
    if (!isSentence(alt.label, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      issues.push(`${where}.label: expected a few words`);
    }
    if (alt.help !== undefined && !isSentence(alt.help, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      issues.push(`${where}.help: expected one sentence when present`);
    }
    issues.push(...stepIssues(alt.steps, `${where}.steps`));
    if (!isList(alt.fields) || alt.fields.length === 0) {
      issues.push(`${where}.fields: expected at least one field of its own`);
      return;
    }
    for (const name of alt.fields) {
      if (typeof name !== 'string' || !declared.has(name)) {
        issues.push(`${where}.fields: '${String(name)}' is not a field of this spec`);
      } else if (owner.has(name)) {
        issues.push(`${where}.fields: '${name}' already belongs to another alternative`);
      } else {
        owner.set(name, i);
      }
    }
  });
  alternatives.forEach((alt, i) => {
    if (!isRecord(alt)) return;
    const asked = fields.filter((f) => !owner.has(f.name) || owner.get(f.name) === i);
    if (!asked.some((f) => f.secret)) {
      issues.push(`${at}[${i}]: asks for no secret field`);
    }
  });
  return issues;
}

/**
 * An alternative's `unavailableTools` names tools of the plugin, says why and
 * what runs them in one sentence each, and sits on an alternative whose own
 * fields are kept in clear: the host tells the shape from them.
 */
function unavailableToolsIssues(
  alternatives: unknown,
  fields: readonly CredentialField[],
  tools: ReadonlySet<unknown>,
  at: string,
): string[] {
  if (!isList(alternatives)) return [];
  const secret = new Set(fields.filter((f) => f.secret).map((f) => f.name));
  const issues: string[] = [];
  alternatives.forEach((alt, i) => {
    if (!isRecord(alt) || alt.unavailableTools === undefined) return;
    const where = `${at}[${i}].unavailableTools`;
    const declared = alt.unavailableTools;
    if (!isRecord(declared) || !isList(declared.tools) || declared.tools.length === 0) {
      issues.push(`${where}: expected { tools, reason, next } with at least one tool`);
      return;
    }
    for (const tool of declared.tools) {
      if (!tools.has(tool))
        issues.push(`${where}.tools: '${String(tool)}' is not a tool of this plugin`);
    }
    if (!isSentence(declared.reason, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      issues.push(`${where}.reason: expected one sentence`);
    }
    if (!isSentence(declared.next, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      issues.push(`${where}.next: expected one sentence`);
    }
    if (isList(alt.fields) && alt.fields.some((name) => secret.has(String(name)))) {
      issues.push(`${where}: the alternative's own fields must not be secret, the host reads them`);
    }
  });
  return issues;
}

/**
 * A guide says where to click (`steps`), how wide to grant (`reach`), when the
 * token stops working (`expiry`) and where the service documents it; its
 * permissions name real tools, in the closed access set, and cover every tool
 * this way of connecting can run: the page derives the permissions to grant
 * from it, so a tool nobody asked a permission for would fail at the service.
 */
function guideIssues(
  guide: unknown,
  tools: ReadonlySet<unknown>,
  writes: ToolWrites,
  at: string,
): string[] {
  if (!isRecord(guide)) {
    return [`${at}: expected { steps, reach, permissions, expiry, docsUrl }`];
  }
  return [
    ...stepIssues(guide.steps, `${at}.steps`),
    ...reachIssues(guide.reach, `${at}.reach`),
    ...expiryIssues(guide.expiry, `${at}.expiry`),
    ...(isHttpsUrl(guide.docsUrl) ? [] : [`${at}.docsUrl: expected an https URL`]),
    ...permissionIssues(guide.permissions, guide.noPermissionChoice, tools, writes, at),
    ...presetIssues(guide, at),
  ];
}

/**
 * A preset names the choice of the service's token page that sets every
 * permission at once, so it comes with permissions, never with
 * `noPermissionChoice`; the service's access words are two names; a category
 * is on every permission or on none (the page groups them all, or lists them flat).
 */
function presetIssues(guide: Readonly<Record<string, unknown>>, at: string): string[] {
  const issues: string[] = [];
  if (guide.preset !== undefined) {
    if (!isSentence(guide.preset, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      issues.push(`${at}.preset: expected the name of the service's preset, such as 'Full access'`);
    } else if (guide.noPermissionChoice !== undefined) {
      issues.push(`${at}.preset: a preset sets permissions: not with noPermissionChoice`);
    }
  }
  if (guide.accessWords !== undefined) {
    const words = guide.accessWords;
    if (!isRecord(words) || !isName(words.read) || !isName(words.readWrite)) {
      issues.push(`${at}.accessWords: expected { read, readWrite }, the service's two words`);
    }
  }
  if (isList(guide.permissions)) {
    const grants = guide.permissions.filter(isRecord);
    const categorised = grants.filter((p) => p.category !== undefined);
    grants.forEach((p, i) => {
      if (p.category !== undefined && !isName(p.category)) {
        issues.push(`${at}.permissions[${i}].category: expected the service's group name`);
      }
    });
    if (categorised.length > 0 && categorised.length < grants.length) {
      issues.push(
        `${at}.permissions: a category on every permission or on none (${categorised.length} of ${grants.length})`,
      );
    }
  }
  return issues;
}

/**
 * Every step is one sentence to act on, with the service's menu path, an
 * https page, a command to copy and a screenshot's file name when it has them.
 */
function stepIssues(steps: unknown, at: string): string[] {
  if (!isList(steps) || steps.length === 0) return [`${at}: expected at least one step`];
  const issues: string[] = [];
  steps.forEach((step, i) => {
    const where = `${at}[${i}]`;
    if (!isRecord(step)) {
      issues.push(`${where}: expected { do, path?, url?, code?, screenshot? }`);
      return;
    }
    if (!isSentence(step.do, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      issues.push(`${where}.do: expected one plain sentence`);
    }
    if (step.url !== undefined && !isHttpsUrl(step.url)) {
      issues.push(`${where}.url: expected an https URL when present`);
    }
    if (step.code !== undefined && !isSentence(step.code, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      issues.push(`${where}.code: expected a non-empty command when present`);
    }
    if (step.path !== undefined) issues.push(...pathIssues(step.path, `${where}.path`));
    if (
      step.screenshot !== undefined &&
      (typeof step.screenshot !== 'string' || !GUIDE_SCREENSHOT_FILE_PATTERN.test(step.screenshot))
    ) {
      issues.push(`${where}.screenshot: expected a file name such as 'token-form.webp'`);
    }
  });
  return issues;
}

function reachIssues(reach: unknown, at: string): string[] {
  if (!isRecord(reach)) return [`${at}: expected { what, grant, why }`];
  return (['what', 'grant', 'why'] as const)
    .filter((key) => !isSentence(reach[key], CREDENTIAL_SENTENCE_MAX_LENGTH))
    .map((key) => `${at}.${key}: expected one plain sentence`);
}

function expiryIssues(expiry: unknown, at: string): string[] {
  if (!isRecord(expiry) || !(TOKEN_EXPIRY_KINDS as readonly unknown[]).includes(expiry.kind)) {
    return [`${at}.kind: expected one of ${TOKEN_EXPIRY_KINDS.join(' | ')}`];
  }
  if (expiry.kind === 'person-types') {
    const days = expiry.recommendedDays;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1) {
      return [`${at}.recommendedDays: expected a positive number of days`];
    }
  }
  if (expiry.kind === 'none' && !isSentence(expiry.reason, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
    return [`${at}.reason: expected one sentence saying how the token is ended`];
  }
  return [];
}

/**
 * A guide asks exactly what the tools use (ADR
 * one-place-to-authorize-services-token-first, amendment 2026-12-07): a list
 * of permissions that serve every tool and nothing else, or, when the
 * service's token carries no choice, no permission and `noPermissionChoice`
 * saying so. An empty list alone says nothing and is refused.
 */
function permissionIssues(
  permissions: unknown,
  noChoice: unknown,
  tools: ReadonlySet<unknown>,
  writes: ToolWrites,
  at: string,
): string[] {
  if (!isList(permissions)) {
    return [`${at}.permissions: expected the permissions the tools use`];
  }
  if (noChoice !== undefined) {
    if (!isSentence(noChoice, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
      return [
        `${at}.noPermissionChoice: expected one sentence saying the service's token offers no choice`,
      ];
    }
    return permissions.length === 0
      ? []
      : [`${at}.noPermissionChoice: set only when the guide asks no permission`];
  }
  if (permissions.length === 0) {
    return [
      `${at}.permissions: expected the permissions the tools use, or noPermissionChoice saying the service offers none`,
    ];
  }
  return grantIssues(permissions, tools, writes, `${at}.permissions`, 'permission', false);
}

/**
 * The scopes of an `oauth2` way: a list of scope strings, each asked once,
 * and `scopeUses` saying what each is for, one entry per scope: the tools it
 * serves (`TokenPermission`'s shape) or the sign-in, with its reason
 * (`SignInScope`); together they serve every tool.
 */
function scopeIssues(
  scopes: unknown,
  uses: unknown,
  tools: ReadonlySet<unknown>,
  writes: ToolWrites,
): string[] {
  if (!isList(scopes) || scopes.length === 0 || !scopes.every(isName)) {
    return ['credential.scopes: expected the scopes the tools use, at least one'];
  }
  if (new Set(scopes).size !== scopes.length) {
    return ['credential.scopes: a scope is asked twice'];
  }
  if (!isList(uses) || uses.length === 0) {
    return [
      'credential.scopeUses: expected what each scope is for, with its tools or its sign-in reason',
    ];
  }
  const issues = grantIssues(uses, tools, writes, 'credential.scopeUses', 'scope', true);
  const said = uses.map((use) => (isRecord(use) ? use.name : undefined));
  for (const scope of scopes) {
    if (!said.includes(scope))
      issues.push(`credential.scopeUses: nothing says what '${scope}' is for`);
  }
  for (const name of said) {
    if (typeof name === 'string' && !scopes.includes(name)) {
      issues.push(`credential.scopeUses: '${name}' is not a scope of credential.scopes`);
    }
  }
  return issues;
}

/**
 * What a list of permissions or scopes holds: each names real tools in the
 * closed access set (or, for a scope, why the sign-in needs it), `read-write`
 * only when one of its tools writes, no tool left unserved.
 */
function grantIssues(
  grants: readonly unknown[],
  tools: ReadonlySet<unknown>,
  writes: ToolWrites,
  at: string,
  what: 'permission' | 'scope',
  signInAllowed: boolean,
): string[] {
  const issues: string[] = [];
  const served = new Set<unknown>();
  const names = new Set<string>();
  grants.forEach((grant, i) => {
    const where = `${at}[${i}]`;
    if (!isRecord(grant)) {
      issues.push(`${where}: expected { name, access, tools }`);
      return;
    }
    if (!isName(grant.name)) issues.push(`${where}.name: expected the service's name`);
    if (signInAllowed && grant.signIn !== undefined) {
      if (typeof grant.name === 'string' && names.has(grant.name)) {
        issues.push(`${where}.name: '${grant.name}' is asked twice`);
      }
      if (typeof grant.name === 'string') names.add(grant.name);
      if (grant.tools !== undefined || grant.access !== undefined) {
        issues.push(`${where}: a sign-in scope names no tool and no access`);
      }
      if (!isSentence(grant.signIn, CREDENTIAL_SENTENCE_MAX_LENGTH)) {
        issues.push(`${where}.signIn: expected one sentence saying what the sign-in needs it for`);
      }
      return;
    }
    if (what === 'scope' && typeof grant.name === 'string') {
      if (names.has(grant.name)) issues.push(`${where}.name: '${grant.name}' is asked twice`);
      names.add(grant.name);
    }
    if (!(TOKEN_PERMISSION_ACCESS as readonly unknown[]).includes(grant.access)) {
      issues.push(`${where}.access: expected one of ${TOKEN_PERMISSION_ACCESS.join(' | ')}`);
    }
    if (!isList(grant.tools) || grant.tools.length === 0) {
      issues.push(
        signInAllowed
          ? `${where}.tools: expected at least one tool, or { name, signIn } for a scope the sign-in needs`
          : `${where}.tools: expected at least one tool: a ${what} no tool uses is not asked`,
      );
      return;
    }
    for (const tool of grant.tools) {
      if (!tools.has(tool)) {
        issues.push(`${where}.tools: '${String(tool)}' is not a tool of this plugin`);
      }
      served.add(tool);
    }
    if (
      grant.access === 'read-write' &&
      grant.tools.every((tool) => typeof tool === 'string' && writes.get(tool) === false)
    ) {
      issues.push(
        `${where}.access: 'read-write' but every tool it names only reads (their samples classify to no W slice): ask 'read'`,
      );
    }
  });
  for (const tool of tools) {
    if (typeof tool === 'string' && !served.has(tool)) {
      issues.push(`${at}: no ${what} serves '${tool}'`);
    }
  }
  return issues;
}

export function isSentence(x: unknown, max: number): x is string {
  return typeof x === 'string' && x.trim().length > 0 && x.length <= max;
}

function kindSpecIssues(
  spec: CredentialSpec,
  tools: ReadonlySet<unknown>,
  writes: ToolWrites,
): string[] {
  if (!spec || typeof spec !== 'object') return ['credential: missing CredentialSpec'];
  if (typeof spec.kind !== 'string' || !isCredentialKind(spec.kind)) {
    return [`credential.kind: expected one of ${CREDENTIAL_KINDS.join(' | ')}`];
  }
  const issues: string[] = [];
  switch (spec.kind) {
    case 'api-key':
      if (!isList(spec.fields) || spec.fields.length === 0)
        issues.push('credential.fields: expected at least one field');
      else if (!spec.fields.some((f) => f.secret))
        issues.push('credential.fields: an api-key spec needs at least one secret field');
      break;
    case 'oauth2':
      issues.push(...oauth2Issues(spec, tools, writes));
      break;
    case 'ssh-key':
      if (spec.algorithm !== 'ed25519')
        issues.push("credential.algorithm: only 'ed25519' is supported");
      if (!Array.isArray(spec.fields))
        issues.push('credential.fields: expected a list (host, port, user)');
      break;
    case 'host': {
      // Nothing to ask, nothing to check: a field would be a secret the host never holds.
      const extra = Object.keys(spec).filter((key) => key !== 'kind');
      if (extra.length > 0) {
        issues.push(
          `credential: a host account declares nothing but its kind (${extra.join(', ')})`,
        );
      }
      break;
    }
  }
  return issues;
}

/**
 * Fields only a spec with a registered client carries: a brokered spec leaves
 * the service's endpoints, PKCE, the client authentication and the
 * revocation to the broker.
 */
const REGISTERED_CLIENT_ONLY_FIELDS = [
  'authorizationUrl',
  'tokenUrl',
  'pkce',
  'resourceIndicator',
  'clientAuthMethod',
  'refreshable',
  'extraAuthorizationParams',
  'revocation',
] as const;

/**
 * An `oauth2` spec declares exactly one client source (ADR
 * google-calendar-through-an-oauth-broker D3): `clientRegistration` (the gateway
 * registers itself) or `broker` (the client is an OAuth broker's).
 */
function oauth2Issues(
  spec: OAuth2CredentialSpec,
  tools: ReadonlySet<unknown>,
  writes: ToolWrites,
): string[] {
  const record = spec as unknown as Record<string, unknown>;
  const hasBroker = record.broker !== undefined;
  const hasRegistration = record.clientRegistration !== undefined;
  if (hasBroker && hasRegistration) {
    return ['credential: declare one client source, clientRegistration or broker, not both'];
  }
  const issues = scopeIssues(spec.scopes, record.scopeUses, tools, writes);
  if (hasBroker) {
    const broker: unknown = record.broker;
    if (
      !isRecord(broker) ||
      typeof broker.provider !== 'string' ||
      !BROKER_PROVIDER_PATTERN.test(broker.provider)
    ) {
      issues.push(
        "credential.broker: expected { provider } with a lowercase slug such as 'google'",
      );
    }
    for (const field of REGISTERED_CLIENT_ONLY_FIELDS) {
      if (record[field] !== undefined) {
        issues.push(`credential.${field}: a brokered spec leaves it to the broker`);
      }
    }
    return issues;
  }
  return [...issues, ...registeredClientIssues(spec as OAuth2RegisteredClientSpec)];
}

function registeredClientIssues(spec: OAuth2RegisteredClientSpec): string[] {
  const issues: string[] = [];
  for (const key of ['authorizationUrl', 'tokenUrl'] as const) {
    if (!isHttpsUrl(spec[key])) issues.push(`credential.${key}: expected an https URL`);
  }
  if (spec.clientAuthMethod === 'none' && !spec.pkce)
    issues.push('credential.pkce: a public client (clientAuthMethod none) must use PKCE');
  if (spec.revocation !== undefined) issues.push(...revocationIssues(spec));
  // Without a broker, the only OAuth client the host knows is one it registers
  // itself (ADR gmail-over-imap-with-an-app-password): no administrator declares one.
  issues.push(...registrationIssues(spec));
  // `refreshable: true` needs no `refresh()` : the host performs the standard
  // refresh_token grant from the spec (ADR plugin-contract D2 as amended) ;
  // `refresh` is an override for non-standard flows.
  return issues;
}

function isName(x: unknown): x is string {
  return typeof x === 'string' && x.trim().length > 0;
}

export function isHttpsUrl(x: unknown): boolean {
  if (typeof x !== 'string') return false;
  try {
    return new URL(x).protocol === 'https:';
  } catch {
    return false;
  }
}

function registrationIssues(spec: OAuth2RegisteredClientSpec): string[] {
  const registration: unknown = spec.clientRegistration;
  if (!isRecord(registration))
    return ['credential.clientRegistration: expected { registrationUrl }'];
  const issues: string[] = [];
  if (!isHttpsUrl(registration.registrationUrl)) {
    issues.push('credential.clientRegistration.registrationUrl: expected an https URL');
  }
  return issues;
}

function revocationIssues(spec: OAuth2RegisteredClientSpec): string[] {
  const revocation: unknown = spec.revocation;
  if (!isRecord(revocation)) return ['credential.revocation: expected { url, format }'];
  const issues: string[] = [];
  if (!isHttpsUrl(revocation.url)) issues.push('credential.revocation.url: expected an https URL');
  if (!(OAUTH2_REVOCATION_FORMATS as readonly unknown[]).includes(revocation.format)) {
    issues.push(
      `credential.revocation.format: expected one of ${OAUTH2_REVOCATION_FORMATS.join(' | ')}`,
    );
  }
  if (
    revocation.format === 'client-credentials-json' &&
    (spec.clientAuthMethod === 'none' || !spec.refreshable)
  ) {
    issues.push(
      "credential.revocation.format: 'client-credentials-json' needs a confidential client and refresh tokens",
    );
  }
  return issues;
}
