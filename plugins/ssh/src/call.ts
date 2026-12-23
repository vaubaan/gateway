/**
 * Arguments of the `ssh` service: `resolveExecArgs`, the one reader of an `exec` call, that
 * `parts` (SDK 6), `execute` and the 5.x `classify` share.
 *
 * Spec     : docs/spec/gateway-risk-model.md §7 ; docs/spec/vaubaan-gateway.md §10.
 * Handbook : docs/handbook/services/ssh.md.
 *
 * Pure. The host is a mission resource named by `host`, never deduced when the argument is
 * absent ; an absent, unknown or malformed host is refused.
 */

import { unknownResource, type Denial, type Resource } from '@vaubaan/plugin-sdk';

import { MAX_CMD_LENGTH } from './command/profile.ts';
import { hostRef } from './credential.ts';
import { SERVICE_ID } from './identity.ts';
import { HOST_TYPE, LOGIN_TYPE } from './resource-types.ts';

export interface ExecArgs {
  readonly host: string;
  readonly cmd: string;
  readonly timeoutS: number | undefined;
}

/**
 * Validate the arguments of `ssh__exec` against the mission's resources.
 * Shared by `classify` and `execute`, so what runs is exactly what was
 * classified.
 */
export function resolveExecArgs(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ExecArgs | Denial {
  const host = resolveHost(args, resources);
  if ('denied' in host) return host;
  const cmd = args.cmd;
  if (typeof cmd !== 'string' || cmd.trim().length === 0) {
    return { denied: 'cmd: a non-empty string is required' };
  }
  if (cmd.length > MAX_CMD_LENGTH) {
    return { denied: `cmd: longer than ${MAX_CMD_LENGTH} characters` };
  }
  const timeout = args.timeout_s;
  if (
    timeout !== undefined &&
    (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout <= 0)
  ) {
    return { denied: 'timeout_s: must be a positive number of seconds' };
  }
  return { host: host.ref, cmd, timeoutS: typeof timeout === 'number' ? timeout : undefined };
}

/**
 * The host a call targets : the `host` argument, one of the hosts given. The ref goes
 * through `hostRef` — the grammar of the credential's own `host` field — before it reaches
 * a slice : only a hostname or an IPv4 address names a host, and anything else is refused,
 * never escaped. A missing `host` is never deduced, not even the only host, and a refusal
 * names no host : `parts` receives every host of the account, the mission's and the others
 * (handbook plugin-sdk-6-porting, "What a refusal of parts() says").
 */
function resolveHost(
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): { ref: string } | Denial {
  // The hosts: the login, the root discovery lists above them, is never a call's host.
  const own = resources.filter((r) => r.service === SERVICE_ID && r.type !== LOGIN_TYPE);
  if (args.host !== undefined) {
    const explicit = hostRef(args.host);
    if (explicit === null) return { denied: 'host: malformed ref' };
    if (!own.some((r) => r.ref === explicit)) {
      return unknownResource(HOST_TYPE, explicit);
    }
    return { ref: explicit };
  }
  return { denied: HOST_MISSING };
}

/** How the agent names a host : the mission's accounts list the ones it may name. */
const NAME_A_HOST =
  'name one with host, its hostname or IP as the accounts of your mission list it.';

/** The refusal of a call that names no host. */
export const HOST_MISSING = `host: argument missing; ${NAME_A_HOST}`;
