/**
 * The retired keys and variables: never read, and refused by the loader. Ignoring
 * them would leave an instance running on a setting it no longer has, so a
 * configuration that still sets one does not start until it is removed.
 */
import type { Reader } from './reader';
import type { EnvSource } from './secret-refs';
import { isPlainObject, type RawTree } from './tree';

/**
 * The prefix of the variables that declared an OAuth client per provider in
 * earlier versions (`VAUBAAN_PROVIDER_<ID>_<FIELD>[_FILE]`). They are no longer
 * read: the loader lists them as retired, and they are taken out of the process
 * environment with the secrets, since one of them held a client secret.
 */
export const RETIRED_PROVIDER_ENV_PREFIX = 'VAUBAAN_PROVIDER_';

/**
 * The single-provider keys of earlier builds (`idp.*`, `VAUBAAN_IDP_*`): retired, and
 * refused rather than ignored — ignoring them would leave the instance without the
 * provider people sign in with. They are written as `sign_in.idp.*` now.
 */
export const RETIRED_IDP_KEY = 'idp';
export const RETIRED_IDP_ENV_PREFIX = 'VAUBAAN_IDP_';

/**
 * The old name of the ceiling of connected accounts (`limits.connections`,
 * `VAUBAAN_LIMITS_CONNECTIONS`; ADR one-word-per-thing-account-service-plugin):
 * retired, and refused rather than ignored — ignoring it would lift the ceiling.
 * It is written `limits.accounts` now.
 */
export const RETIRED_LIMITS_CONNECTIONS_KEY = 'limits.connections';
export const RETIRED_LIMITS_CONNECTIONS_ENV = 'VAUBAAN_LIMITS_CONNECTIONS';

/** The top-level key of the retired per-provider OAuth clients (`providers.<id>.<field>`). */
export const RETIRED_PROVIDERS_KEY = 'providers';

/**
 * The top-level key of the retired authorization server of the management door
 * (`oauth.access_token_ttl`, `oauth.client_registration.policy`, …; ADR
 * platform-management-is-a-plugin-on-the-execution-door), and its variables. Not
 * `oauth_brokers`, a key of its own.
 */
export const RETIRED_MANAGEMENT_KEY = 'oauth';
export const RETIRED_MANAGEMENT_ENV = [
  'VAUBAAN_OAUTH_ACCESS_TOKEN_TTL',
  'VAUBAAN_OAUTH_REFRESH_TOKEN_TTL',
  'VAUBAAN_OAUTH_DELEGATION_MAX_LIFETIME',
  'VAUBAAN_OAUTH_REFRESH_REUSE_WINDOW_SECONDS',
  'VAUBAAN_OAUTH_CLIENT_REGISTRATION_POLICY',
  'VAUBAAN_OAUTH_CLIENT_REGISTRATION_AUTO_APPROVE_LOOPBACK',
  'VAUBAAN_OAUTH_CLIENT_REGISTRATION_METADATA_DOCUMENTS',
] as const;

/**
 * Refuses the retired `providers.*` block (per-provider OAuth clients, no longer
 * taken since Gmail connects with an app password; ADR
 * gmail-over-imap-with-an-app-password) and `VAUBAAN_PROVIDER_*` variables, and the
 * retired `oauth.*` block of the management door's authorization server (ADR
 * platform-management-is-a-plugin-on-the-execution-door) and its variables. One
 * issue per block, naming every key and variable found; values are never shown.
 */
export function refuseRetiredBlocks(r: Reader, tree: RawTree, env: EnvSource): void {
  const providerVariables = Object.keys(env)
    .filter((name) => name.startsWith(RETIRED_PROVIDER_ENV_PREFIX) && env[name] !== undefined)
    .sort();
  const providerKeys = leavesUnder(tree, RETIRED_PROVIDERS_KEY);
  if (providerKeys.length > 0 || providerVariables.length > 0) {
    r.issues.add(
      RETIRED_PROVIDERS_KEY,
      `is retired: the gateway takes no OAuth client declared by an administrator (Gmail connects with an app password); remove ${listed(providerKeys, providerVariables)}`,
      providerVariables,
    );
  }
  const managementVariables = RETIRED_MANAGEMENT_ENV.filter((name) => env[name] !== undefined);
  const managementKeys = leavesUnder(tree, RETIRED_MANAGEMENT_KEY);
  if (managementKeys.length > 0 || managementVariables.length > 0) {
    r.issues.add(
      RETIRED_MANAGEMENT_KEY,
      `is retired: the gateway runs no OAuth authorization server any more (agents prepare missions through the Vaubaan account and a mission key); remove ${listed(managementKeys, managementVariables)}`,
      managementVariables,
    );
  }
}

/** The keys then the variables, comma-separated. */
function listed(keys: readonly string[], variables: readonly string[]): string {
  return [...keys, ...variables].join(', ');
}

/** Every leaf path under `tree[top]`, written `top.a.b`; none when the key is absent. */
function leavesUnder(tree: RawTree, top: string): string[] {
  const out: string[] = [];
  const walk = (node: unknown, path: string): void => {
    if (isPlainObject(node) && Object.keys(node).length > 0) {
      for (const [key, value] of Object.entries(node)) walk(value, `${path}.${key}`);
      return;
    }
    out.push(path);
  };
  if (tree[top] !== undefined) walk(tree[top], top);
  return out;
}
