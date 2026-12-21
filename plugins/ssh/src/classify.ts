/**
 * Classifier of the `ssh` service : `(tool, args, resources) → slices`.
 *
 * Spec     : docs/spec/gateway-risk-model.md §7 ; docs/spec/vaubaan-gateway.md §10.
 * Handbook : docs/handbook/services/ssh.md.
 *
 * Pure. The host is a mission resource named by `host`, never deduced when
 * the argument is absent ; an absent, unknown or malformed host is `denied`. The command line is
 * profiled by `command/profile.ts` and becomes :
 *
 *   ssh.host[<ref>].command.R                 a whitelisted read is present
 *   ssh.host[<ref>].command.secret-file.R     a credential-bearing path is referenced, or a path cannot be seen
 *   ssh.host[<ref>].command.W                 a non-whitelisted command or a redirection to a file
 *   ssh.host[<ref>].command.destructive.W     + one marker per detected class
 *   ssh.host[<ref>].command.package.W
 *   ssh.host[<ref>].command.service.W
 *   ssh.host[<ref>].command.privilege.W
 *
 * A line the classifier cannot see through (substitution, here-document,
 * `$'…'`, inline code, another host or container…) emits `secret-file.R`,
 * `W` and the four markers, and never `R` : it fails closed on the union of
 * the classes.
 *
 * The runtime intersects each slice with the catalog ; a `rm -rf` touches
 * `ssh.exec-write` and `ssh.exec-destructive`, both of which the mission must
 * have accepted (on the hosts it holds: a label of the person's own, never a
 * qualifier of the risk).
 */

import { parseSlice, type ClassifyOutcome, type Resource, type Slice } from '@vaubaan/plugin-sdk';

import { MAX_CMD_LENGTH, profileCommandLine } from './command/profile.ts';
import { hostRef } from './credential.ts';
import { SERVICE_ID, TOOL } from './identity.ts';
import { LOGIN_TYPE } from './resource-types.ts';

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
): ExecArgs | { denied: string } {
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

export function classifySsh(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): ClassifyOutcome {
  if (tool !== TOOL.exec) return { denied: `unknown tool '${tool}'` };
  const exec = resolveExecArgs(args, resources);
  if ('denied' in exec) return exec;

  const profile = profileCommandLine(exec.cmd);
  if (profile === null) return { denied: 'cmd: no command found on the line' };

  const slices: Slice[] = [];
  const emit = (suffix: string): void => {
    slices.push(parseSlice(`${SERVICE_ID}.host[${exec.host}].command${suffix}`));
  };
  if (profile.read) emit('.R');
  if (profile.secretFile) emit('.secret-file.R');
  if (profile.write) emit('.W');
  if (profile.destructive) emit('.destructive.W');
  if (profile.packageInstall) emit('.package.W');
  if (profile.serviceControl) emit('.service.W');
  if (profile.privilege) emit('.privilege.W');
  return { slices };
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
): { ref: string } | { denied: string } {
  // The hosts: the login, the root discovery lists above them, is never a call's host.
  const own = resources.filter((r) => r.service === SERVICE_ID && r.type !== LOGIN_TYPE);
  if (args.host !== undefined) {
    const explicit = hostRef(args.host);
    if (explicit === null) return { denied: 'host: malformed ref' };
    if (!own.some((r) => r.ref === explicit)) {
      return { denied: `host: '${explicit}' is not a known SSH host; ${NAME_A_HOST}` };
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
