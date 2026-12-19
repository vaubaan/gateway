/**
 * `ServicePlugin.parts` — how a plugin splits a call into parts (SDK 6.0).
 *
 * Spec : docs/spec/gateway-risk-model.md §3 (parts), §6 (rule fields at call time), §7 (the
 *        plugin — splitting a call), §4.7 (a resource is created where the rules place it).
 * ADR  : docs/decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md.
 *
 * A part is one resource and one action declared on that resource's type. Splitting is pure:
 * no network, no credential, no state, and nothing of labels, rights or missions. A call that
 * may touch resources the plugin cannot name fails closed: a part on every resource it could
 * touch, or a part of the matching action on their parent. A call split into no part at all
 * is a gap of the plugin, answered `call-declined` by the host.
 */

import { actionOf, type ActionDeclaration } from './actions.ts';
import { ruleFieldNamesOf, resourceTypeOf, type ResourceType } from './resource-types.ts';

/** One resource and one action of a call. */
export interface Part {
  /** The resource type of the resource, the action's type. */
  readonly type: string;
  /** The resource's ref at the service (`acme/web:main`, `prj_x`, `ada@acme.com`). */
  readonly resource: string;
  /** An action declared on `type`. */
  readonly action: string;
  /**
   * The rule fields the call itself gives the resource (an environment named in the call's
   * path, a correspondent's domain): they win over what discovery gave (risk model §6).
   */
  readonly fields?: Readonly<Record<string, string>>;
}

/**
 * What a creating call makes, read by the same reading that gives its parts, never a second
 * one: the gateway runs the name through the rules of `type` before the call is sent (risk
 * model §4.7). Absent when the call creates nothing, or when the service picks the name.
 */
export interface CreatedName {
  readonly type: string;
  /** The parent resource's ref, the resource the creating action's part names. */
  readonly parent: string;
  /** The name the new resource will have, as rules read it. */
  readonly name: string;
}

/**
 * The result of `parts`: the call's parts, with what it creates, or the plugin's own refusal
 * (unknown or retired tool, arguments no part can be built from), with its reason.
 */
export type PartsOutcome =
  | { readonly parts: readonly Part[]; readonly creates?: CreatedName }
  | { readonly declined: string };

/**
 * What `parts` may know of the account a call goes through: the non-secret fields of the
 * form the account was made with (a Fly organization slug), and its current settings. Never
 * a secret, never a label. Absent when the host has none to give (tests, catalog tooling).
 */
export interface PartsAccount {
  readonly fields: Readonly<Record<string, string>>;
  readonly settings?: Readonly<Record<string, string>>;
}

/**
 * Every finding of one call's outcome against the plugin's declaration: a part whose type
 * is unknown, whose action is not declared or sits on another type, whose action is not in
 * its tool's `toolActions`, an empty resource, a field its type does not have; a `creates`
 * from a tool not in `creatingTools`, naming an unknown type, or a type whose parent is not
 * the type of a part. An outcome with
 * no part is a finding too: the gap of the plugin the host answers `call-declined`. Pure.
 */
export function partIssues(
  outcome: PartsOutcome,
  tool: string,
  declaration: {
    readonly resourceTypes: readonly ResourceType[];
    readonly actions: readonly ActionDeclaration[];
    readonly toolActions: Readonly<Record<string, readonly string[]>>;
    /** The plugin's `creatingTools`: only they may say what a call creates. */
    readonly creatingTools?: readonly string[];
  },
): string[] {
  if ('declined' in outcome) return [];
  const { resourceTypes, actions, toolActions } = declaration;
  const issues: string[] = [];
  if (outcome.parts.length === 0) issues.push(`${tool}: no part (the host answers call-declined)`);
  const allowed = new Set(toolActions[tool] ?? []);
  outcome.parts.forEach((part, i) => {
    const at = `${tool} part ${i} (${part.action} on ${part.resource})`;
    if (!resourceTypeOf(resourceTypes, part.type)) {
      issues.push(`${at}: '${part.type}' is no resource type`);
    }
    const action = actionOf(actions, part.action);
    if (!action) issues.push(`${at}: '${part.action}' is no declared action`);
    else if (action.type !== part.type) {
      issues.push(`${at}: the action sits on '${action.type}', not '${part.type}'`);
    }
    if (!allowed.has(part.action)) issues.push(`${at}: not in toolActions of ${tool}`);
    if (part.resource === '') issues.push(`${at}: no resource`);
    const fields = new Set(ruleFieldNamesOf(resourceTypes, part.type));
    for (const name of Object.keys(part.fields ?? {})) {
      if (!fields.has(name)) issues.push(`${at}: '${name}' is no rule field of '${part.type}'`);
    }
  });
  const creates = outcome.creates;
  if (creates) {
    if (!(declaration.creatingTools ?? []).includes(tool)) {
      issues.push(`${tool} creates: the tool is not in creatingTools`);
    }
    const type = resourceTypeOf(resourceTypes, creates.type);
    if (!type) issues.push(`${tool} creates: '${creates.type}' is no resource type`);
    else if (
      !outcome.parts.some((part) => part.type === type.parent && part.resource === creates.parent)
    ) {
      issues.push(`${tool} creates: no part on its parent '${creates.parent}'`);
    }
    if (creates.name === '') issues.push(`${tool} creates: no name`);
  }
  return issues;
}

/**
 * The parts of a call that count against one limit each: one per action and resource, the
 * first kept (parts of one call on the same label and action count once: the host merges
 * further by label). Pure.
 */
export function distinctParts(parts: readonly Part[]): Part[] {
  const seen = new Set<string>();
  return parts.filter((part) => {
    const key = `${part.action}\u0000${part.resource}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
