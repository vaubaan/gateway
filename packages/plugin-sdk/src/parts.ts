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
 * A value of the call that no resource of the account carries: the type its argument names,
 * as the plugin declares it, and the value as the agent gave it. The host answers it as it
 * answers a resource the account lists outside the mission, so the agent cannot tell one that
 * exists elsewhere from one that exists nowhere (P852, option B): the reason the plugin wrote
 * never reaches the agent.
 */
export interface UnknownResource {
  readonly type: string;
  readonly ref: string;
}

/**
 * The result of `parts`: the call's parts, with what it creates, or the plugin's own refusal
 * (unknown or retired tool, arguments no part can be built from), with its reason, and what
 * it names when the refusal is a value no resource of the account carries
 * (`unknownResource`).
 */
export type PartsOutcome =
  | { readonly parts: readonly Part[]; readonly creates?: CreatedName }
  | { readonly declined: string; readonly unknown?: UnknownResource };

/** A plugin's refusal while reading a call: its reason, and the unknown value it names. */
export interface Denial {
  readonly denied: string;
  readonly unknown?: UnknownResource;
}

/** The longest stretch of the agent's value a reason repeats. */
const REPEATED_VALUE_MAX = 120;

/**
 * The refusal of a value no resource of the account carries, the one way a plugin says it
 * (the kit fails a decline that says "is not a known" without it): `type` is the resource
 * type the argument names, as the plugin declares it, never the type of a resource found;
 * `value` the agent's value as given.
 */
export function unknownResource(
  type: string,
  value: string,
): Denial & { unknown: UnknownResource } {
  return {
    denied: `'${value.slice(0, REPEATED_VALUE_MAX)}' is not a known ${type}`,
    unknown: { type, ref: value },
  };
}

/** A plugin's refusal as `parts` returns it: the reason, and the unknown value it names. */
export function declinedOf(denial: Denial): PartsOutcome {
  return denial.unknown === undefined
    ? { declined: denial.denied }
    : { declined: denial.denied, unknown: denial.unknown };
}

/**
 * What `parts` may know of the account a call goes through: the non-secret fields of the
 * form the account was made with (a Fly organization slug), its current settings, and which of
 * its resources the call's mission reaches. Never a secret, never a label. Absent when the host
 * has none to give (tests, catalog tooling).
 */
export interface PartsAccount {
  readonly fields: Readonly<Record<string, string>>;
  readonly settings?: Readonly<Record<string, string>>;
  /**
   * The refs of the account's resources the call's mission reaches (SDK 6.1): a call naming a
   * resource by its name resolves among them alone (`resourceByName`), so what the account
   * holds outside the mission under that name changes nothing (P923). Absent: every resource
   * given is reached (tests, catalog tooling, a host before 6.1).
   */
  readonly reached?: readonly string[];
}

/**
 * The resource of `candidates` a call names by its name (SDK 6.1): `matches` reads the value
 * the agent gave against a resource's name, as the plugin spells names. The resources the
 * mission reaches are looked at first (`account.reached`; every candidate when it is absent, as
 * in `execute`, whose resources are the mission's), so what the call acts on never depends on
 * the account's other resources (P923):
 *
 *   - one reached resource has the name: that resource;
 *   - several have it: a denial that names their refs, the mission's alone, and asks for one
 *     by its ref;
 *   - none has it, and exactly one resource outside the mission does: that resource. Its part
 *     lies outside the mission, so the gateway refuses the call exactly as it refuses a value no
 *     resource bears, and only the "reach this resource" request the person answers names it;
 *   - none has it, and none or several outside: `undefined`, which the plugin declines as a
 *     value no resource bears (`unknownResource`).
 *
 * A plugin looks a value up by ref first, among every resource given: a ref names one
 * resource, inside the mission or not. Pure.
 */
export function resourceByName<R extends { readonly ref: string }>(
  candidates: readonly R[],
  account: PartsAccount | undefined,
  matches: (resource: R) => boolean,
  named: { readonly type: string; readonly argument: string; readonly value: string },
): R | Denial | undefined {
  const reached = account?.reached === undefined ? null : new Set(account.reached);
  const bearing = candidates.filter(matches);
  const found = bearing.filter((r) => reached === null || reached.has(r.ref));
  if (found.length === 1) return found[0]!;
  if (found.length > 1) {
    const refs = [...new Set(found.map((r) => r.ref))].sort();
    return {
      denied:
        `${named.argument}: '${named.value.slice(0, REPEATED_VALUE_MAX)}' is the name of several ` +
        `${named.type}s of this mission (${refs.join(', ')}); name one with ${named.argument} by its ref.`,
    };
  }
  return bearing.length === 1 ? bearing[0]! : undefined;
}

/** The longest value a plugin reads as a name a resource could bear (`givenName`). */
export const GIVEN_NAME_MAX = 256;

/**
 * The agent's value as a name some resource could bear, or `null` (SDK 6.1): a string of 1 to
 * `GIVEN_NAME_MAX` characters with no control character. A plugin declines such a value that
 * names no resource with `unknownResource`, as it declines a well-formed ref no resource bears,
 * so a value that is no ref but the name of a resource outside the mission reads as one that
 * exists nowhere (P923); anything else (`x\ny`, an empty or overlong string, a non-string) stays
 * a malformed argument. Pure.
 */
export function givenName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > GIVEN_NAME_MAX) return null;
  return /\p{Cc}/u.test(value) ? null : value;
}

/**
 * Every finding of one call's outcome against the plugin's declaration: a part whose type
 * is unknown, whose action is not declared or sits on another type, whose action is not in
 * its tool's `toolActions`, an empty resource, a field its type does not have; a `creates`
 * from a tool not in `creatingTools`, naming an unknown type, or a type whose parent is not
 * the type of a part; an unknown value (`unknownResource`) of a type not declared. An outcome
 * with no part is a finding too: the gap of the plugin the host answers `call-declined`. Pure.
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
  if ('declined' in outcome) {
    const named = outcome.unknown?.type;
    return named === undefined || resourceTypeOf(declaration.resourceTypes, named)
      ? []
      : [`${tool}: unknownResource names '${named}', which is no resource type`];
  }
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
