/**
 * How the `ssh` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/ssh.md.
 *
 * Pure. The host is named by `host`, or is the mission's single SSH host when the argument
 * is absent (`resolveExecArgs`, shared with `execute`, so what runs is what was split). The
 * command line is profiled by `command/profile.ts`, and each class it shows is one part on
 * the host:
 *
 *   a whitelisted read                               ssh.exec-read
 *   a credential-bearing path, or a path not seen    ssh.exec-read-secret-files
 *   a non-whitelisted command, a redirection         ssh.exec-write
 *   + one part per detected class                    ssh.exec-destructive, ssh.exec-package-install,
 *                                                    ssh.exec-service-control, ssh.exec-sudo
 *
 * A line the profiler cannot see through fails closed: every class but the plain read.
 */

import type { Part, PartsOutcome, Resource } from '@vaubaan/plugin-sdk';

import { resolveExecArgs } from './classify.ts';
import { profileCommandLine } from './command/profile.ts';
import { SERVICE_ID, TOOL } from './identity.ts';

/** The root type: the SSH login the key opens. */
export const LOGIN_TYPE = 'login';
/** The one type a call acts on: the host the login reaches. */
export const HOST_TYPE = 'host';

export const ACTION = {
  read: `${SERVICE_ID}.exec-read`,
  secretFile: `${SERVICE_ID}.exec-read-secret-files`,
  write: `${SERVICE_ID}.exec-write`,
  destructive: `${SERVICE_ID}.exec-destructive`,
  packageInstall: `${SERVICE_ID}.exec-package-install`,
  serviceControl: `${SERVICE_ID}.exec-service-control`,
  privilege: `${SERVICE_ID}.exec-sudo`,
} as const;

export function partsOfSsh(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  if (tool !== TOOL.exec) return { declined: `unknown tool '${tool}'` };
  const exec = resolveExecArgs(args, resources);
  if ('denied' in exec) return { declined: exec.denied };
  const profile = profileCommandLine(exec.cmd);
  if (profile === null) return { declined: 'cmd: no command found on the line' };
  const parts: Part[] = [];
  const emit = (action: string): void => {
    parts.push({ type: HOST_TYPE, resource: exec.host, action });
  };
  if (profile.read) emit(ACTION.read);
  if (profile.secretFile) emit(ACTION.secretFile);
  if (profile.write) emit(ACTION.write);
  if (profile.destructive) emit(ACTION.destructive);
  if (profile.packageInstall) emit(ACTION.packageInstall);
  if (profile.serviceControl) emit(ACTION.serviceControl);
  if (profile.privilege) emit(ACTION.privilege);
  return { parts };
}

/** The actions `ssh__exec` may carry: every class of a command line. */
export const sshToolActions: Readonly<Record<string, readonly string[]>> = {
  [TOOL.exec]: Object.values(ACTION),
};
