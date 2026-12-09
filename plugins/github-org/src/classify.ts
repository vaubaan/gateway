/**
 * Classifier of the `github-org` service : `(tool, args, resources, account) → slices`.
 *
 * Spec : docs/spec/gateway-risk-model.md §7, §7.2bis. Handbook :
 * docs/handbook/services/github-org.md ("Tool → slice").
 *
 * Pure. The call is read once by `readOrgCall` (`call.ts`), which the executor calls
 * too ; a call it cannot read is `denied`. This file only says what the checked call
 * touches :
 *
 *   - `actions[<store>].<kind>.R`              — a listing : every name of the store ;
 *   - `actions[<store>].<kind>[N].R`           — one variable read, or who reads N ;
 *   - `actions[<store>].<kind>[N].set.W`       — N written (a secret's value never a segment) ;
 *   - `actions[<store>].<kind>[N].delete.W`    — N deleted ;
 *   - `actions[<store>].<kind>[N].access[V].W` — which repositories read N : `all`,
 *     `private`, or the ones named (`selected`). A `set_*` that gives no visibility
 *     touches no reach : an existing one keeps its own, a new one reaches no repository.
 */

import {
  parseSlice,
  type ClassifyAccount,
  type ClassifyOutcome,
  type Resource,
} from '@vaubaan/plugin-sdk';

import { isDenied, orgLogin, readOrgCall, type Kind, type OrgCall } from './call.ts';
import { ORGANIZATION_FIELD } from './fields.ts';
import { SERVICE_ID } from './identity.ts';
import { STORE } from './paths.ts';

export function classifyGithubOrg(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  _resources: readonly Resource[],
  account?: ClassifyAccount,
): ClassifyOutcome {
  const call = readOrgCall(tool, args, orgLogin(account?.fields[ORGANIZATION_FIELD]));
  if (isDenied(call)) return call;
  return { slices: slicesOf(call).map((s) => parseSlice(s)) };
}

/** `github-org.actions[secrets].secret` : the store of `of`, then its level. */
export function storePath(of: Kind): string {
  return `${SERVICE_ID}.actions[${of === 'secret' ? STORE.secrets : STORE.variables}].${of}`;
}

/** The slices of a checked call, as text. Every name went through its grammar. */
export function slicesOf(call: OrgCall): string[] {
  const at = storePath(call.of);
  switch (call.kind) {
    case 'list':
      return [`${at}.R`];
    case 'list-repositories':
    case 'get-variable':
      return [`${at}[${call.name}].R`];
    case 'set':
      return [
        `${at}[${call.name}].set.W`,
        ...(call.reach === undefined
          ? []
          : [`${at}[${call.name}].access[${call.reach.visibility}].W`]),
      ];
    case 'set-repositories':
      return [`${at}[${call.name}].access[selected].W`];
    case 'delete':
      return [`${at}[${call.name}].delete.W`];
  }
}
