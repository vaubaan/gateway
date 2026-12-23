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

import { resolveExecArgs } from './call.ts';
import { profileCommandLine } from './command/profile.ts';
import { SERVICE_ID, TOOL } from './identity.ts';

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
