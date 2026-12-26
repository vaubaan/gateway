/**
 * `ServicePlugin.resourceTypes` — the tree of resource types a plugin declares (SDK 6.0).
 *
 * Spec : docs/spec/gateway-risk-model.md §2 (the resource tree, rule fields, default rules),
 *        §6 (rule fields at call time).
 * ADR  : docs/decisions/plugin-sdk-6-declares-resource-types-actions-and-parts.md.
 *
 * One type is the root, the account itself; every other has one parent. A type says, in the
 * service's word, what its resources are called, which fields a rule may test on them, how
 * they are found, and the default rules written when an account is connected. The plugin
 * knows nothing of labels, users or missions (invariant 10): the default rules only name the
 * labels they put resources in.
 */

import { isList, isRecord } from './guards.ts';
import type { ServiceWord } from './paths.ts';

/** A type id, a field name and each value of a closed field: lowercase, a letter first. */
export const RESOURCE_TYPE_ID_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** A default label's name: the grammar of a user's label. */
export const DEFAULT_LABEL_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/** A narrative's length at most (risk model §4.6). */
export const RESOURCE_TYPE_NARRATIVE_MAX_LENGTH = 600;

/** An example pattern's length at most (`ResourceType.example`). */
export const RESOURCE_TYPE_EXAMPLE_MAX_LENGTH = 100;

/**
 * The field every type has, which a plugin never declares: the resource's name, in the
 * type's `nameWord`. A type with a parent also offers its parent's name under the parent
 * type's id (`repository` is `shop` AND `name` is `main`, risk model §2.3).
 */
export const NAME_FIELD = 'name';

/**
 * A field a rule's condition may test on a resource of the type, beyond its name: a
 * repository's visibility, a branch's protection, a payment platform's mode. Its value is
 * read from the call where the plugin reads it there (`Part.fields`), otherwise from
 * discovery (`Resource.fields`); a field the plugin could not read matches no condition,
 * negated or not (risk model §6).
 */
export interface RuleField {
  /** The key a condition names (`protection`, `mode`, `environment`). */
  readonly name: string;
  /** How a person reads it, lowercase (`protection`, `mode`). */
  readonly word: string;
  /**
   * Every value it takes, when the service gives a closed set (`protected`, `unprotected`):
   * a condition's glob is matched against one of them, and the editor offers them. Absent:
   * free text (a correspondent's domain).
   */
  readonly values?: readonly string[];
}

/**
 * One condition of a default rule: a field, one glob on it or the account's own value of it,
 * `not` to negate it.
 */
export interface RuleCondition {
  /** `name`, the parent type's id, or one of the type's `fields`. */
  readonly field: string;
  /** `*` stands for any run of characters. Exactly one of `glob` and `from`. */
  readonly glob?: string;
  /**
   * The value is the account's own, read when the rule is written (at connection and by the
   * migration): `metadata` names a key of the metadata discovery gave the resource's parent
   * (`account_email` on a mailbox), matched exactly; a list of strings (a CalDAV server's
   * `account_addresses`) matches when the field equals any one of them. When the account has
   * no such value (absent, empty string, empty list) the rule is not written: what it would have caught stays Unsorted, with no rights (P783: the
   * mailbox's own address, a rule `name is <account_email>` to `self`, never a built-in).
   */
  readonly from?: { readonly metadata: string };
  /** Negates it; with `from`, only in an `and` rule (none of the account's values). */
  readonly not?: boolean;
}

/**
 * One ordered rule a plugin ships for a type: the resources it matches go to `label`, the
 * first rule that matches winning. Written when an account is connected, with every label
 * it names created with no rights; edited like any other afterwards, and nothing links the
 * account to it again (risk model §2.3).
 */
export interface DefaultRule {
  /** The label it puts a resource in (`protected`, `work`). */
  readonly label: string;
  readonly operator: 'and' | 'or';
  readonly when: readonly RuleCondition[];
}

/**
 * How the resources of a type are found:
 *   - `listed`: the plugin's discovery lists them with the account's key;
 *   - `named`: calls name them and nothing lists them (a mailbox's correspondents); a part
 *     names one, and the gateway places it by the rules on what the call gives.
 */
export type ResourceTypeFinding = 'listed' | 'named';

/** One resource type of the plugin's tree. */
export interface ResourceType {
  /** Unique within the plugin (`repository`, `branch`). */
  readonly id: string;
  /** What the service calls one resource of it and several. */
  readonly word: ServiceWord;
  /** The type it hangs from; absent on the root only. */
  readonly parent?: string;
  /** The name field in the service's word (`path`, `domain`). Absent: `name`. */
  readonly nameWord?: string;
  /**
   * A pattern on the name the label editor shows as an example (`web-*`, `*@acme.com`): a
   * glob, `*` for any run of characters, no space. Absent: the editor shows none.
   */
  readonly example?: string;
  /** Fields a rule may test beyond the name. */
  readonly fields?: readonly RuleField[];
  /** Absent: `listed`. The root is always the account itself, never `named`. */
  readonly finding?: ResourceTypeFinding;
  /**
   * The identifier of a resource is unique only under its parent (a git branch under its
   * repository): its ref is the parent's ref, `QUALIFIED_REF_SEPARATOR` and its own
   * identifier (`acme/web:main`). Absent: its identifier alone is its ref.
   */
  readonly refUnderParent?: boolean;
  /**
   * The people a call names (`correspondentType`, guide "Correspondents"): the host offers their
   * labels in the account's Correspondents section, one part per marked type. Set by
   * `correspondentType` only; at most one type under a given parent carries it.
   */
  readonly correspondent?: true;
  /** The rules written for this type when an account is connected, in order. */
  readonly defaultRules?: readonly DefaultRule[];
  /**
   * Two to four sentences in the service's words, at most 600 characters: what an agent does
   * on this type and why its actions are cut the way they are. Shown on the plugin's page,
   * never read by the decision.
   */
  readonly narrative?: string;
  /**
   * The metadata lists an owner fills on a resource of this type (lists of strings in
   * `Resource.metadata`, which the account page lets a user edit), each with the words the page
   * shows for it. A list left out here is shown under its bare key. Since SDK 6.2.0; a host
   * before it ignores the field.
   */
  readonly ownerLists?: readonly OwnerList[];
}

/** A list's label at most. */
export const OWNER_LIST_LABEL_MAX_LENGTH = 60;
/** A list's help at most. */
export const OWNER_LIST_HELP_MAX_LENGTH = 300;
/** A list's unit at most. */
export const OWNER_LIST_UNIT_MAX_LENGTH = 40;
const OWNER_LIST_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * One metadata list an owner fills, as the account page names it (intent
 * change-an-account-setting-without-a-new-key, "Read and set an ad account's ceilings where it
 * is listed"). `help` and `unit` may name a string of the resource's metadata as `{key}`
 * (`{currency}`): the page writes its value there (`ownerListText`).
 */
export interface OwnerList {
  /** The metadata key (`max_daily_budget`). */
  readonly key: string;
  /** What the page calls it (`Max daily budget per ad set`). */
  readonly label: string;
  /** Its role and format, one or two sentences, under the field. */
  readonly help: string;
  /** Written after its value on the resource's row (`{currency}`); absent: none. */
  readonly unit?: string;
}

/**
 * An owner list's `help` or `unit` with each `{key}` replaced by the resource's metadata string
 * at that key; a key without a string value is written `?`. Pure.
 */
export function ownerListText(
  text: string,
  metadata: Readonly<Record<string, unknown>> | null | undefined,
): string {
  return text.replace(/\{([a-z][a-z0-9_]{0,39})\}/g, (_, key: string) => {
    const value = metadata?.[key];
    return typeof value === 'string' && value !== '' ? value : '?';
  });
}

function ownerListIssues(lists: unknown, at: string): string[] {
  if (!isList(lists)) return [`${at}: a list`];
  const issues: string[] = [];
  const keys = new Set<string>();
  lists.forEach((list, j) => {
    const here = `${at}[${j}]`;
    if (!isRecord(list)) {
      issues.push(`${here}: an object`);
      return;
    }
    if (typeof list.key !== 'string' || !OWNER_LIST_KEY_RE.test(list.key)) {
      issues.push(`${here}.key: lowercase, digits and _, a letter first, at most 40 characters`);
    } else if (keys.has(list.key)) issues.push(`${here}.key: '${list.key}' declared twice`);
    else keys.add(list.key);
    const text = (value: unknown, max: number) =>
      typeof value === 'string' && value.trim() !== '' && value.length <= max;
    if (!text(list.label, OWNER_LIST_LABEL_MAX_LENGTH)) {
      issues.push(`${here}.label: a few words, at most ${OWNER_LIST_LABEL_MAX_LENGTH} characters`);
    }
    if (!text(list.help, OWNER_LIST_HELP_MAX_LENGTH)) {
      issues.push(`${here}.help: a sentence, at most ${OWNER_LIST_HELP_MAX_LENGTH} characters`);
    }
    if (list.unit !== undefined && !text(list.unit, OWNER_LIST_UNIT_MAX_LENGTH)) {
      issues.push(`${here}.unit: a word, at most ${OWNER_LIST_UNIT_MAX_LENGTH} characters`);
    }
  });
  return issues;
}

/** The root of a tree: the one type with no parent. `undefined` when there is none. Pure. */
export function rootTypeOf(types: readonly ResourceType[]): ResourceType | undefined {
  return types.find((type) => type.parent === undefined);
}

/**
 * The root's ref when the service gives the account no id of its own (a key that spans
 * several organizations): the same everywhere. A ref is unique within its account only.
 */
export const ACCOUNT_ROOT_REF = 'account';

/**
 * The account's root resource among the resources discovery listed (and the host hands
 * `parts`): the one of the root type. `undefined` when it is missing, and when two or more
 * carry the root type: an account has one root, so an ambiguous one is never resolved by
 * taking the first (handbook plugin-sdk-6-porting, "What a refusal of parts() says"). `parts`
 * then declines with `ROOT_UNKNOWN`, naming none (the account is reconnected). A part on the
 * root names its ref, never a constant of the plugin's module. Pure.
 */
export function rootResourceOf<R extends { readonly type?: string }>(
  resources: readonly R[],
  types: readonly ResourceType[],
): R | undefined {
  const root = rootTypeOf(types);
  if (root === undefined) return undefined;
  const roots = resources.filter((resource) => resource.type === root.id);
  return roots.length === 1 ? roots[0] : undefined;
}

/**
 * What `execute` reads a call against: the resources the mission reaches, and the account's
 * root (`ExecuteContext.root`) when the mission leaves it out, so a plugin resolves from it what
 * it names (Google Calendar's 'primary', Outlook's mailbox and `default` calendar). The root is
 * there to read only: the call was decided on its parts, a call acting on the root never reaches
 * `execute` without the root label, and `ctx.resources` stays what the mission reaches. Pure.
 */
export function resourcesWithRoot<R extends { readonly type?: string; readonly ref: string }>(ctx: {
  readonly resources: readonly R[];
  readonly root: R | null;
}): readonly R[] {
  const { root, resources } = ctx;
  if (root === null) return resources;
  const listed = resources.some((r) => r.type === root.type && r.ref === root.ref);
  return listed ? resources : [...resources, root];
}

/** What `parts` answers when the account's root is missing or ambiguous among the resources. */
export const ROOT_UNKNOWN = "the account's root is missing or ambiguous: reconnect the account";

/** The type of an id. Pure. */
export function resourceTypeOf(
  types: readonly ResourceType[],
  id: string,
): ResourceType | undefined {
  return types.find((type) => type.id === id);
}

/** The children of a type, in declaration order. Pure. */
export function childTypesOf(types: readonly ResourceType[], id: string): ResourceType[] {
  return types.filter((type) => type.parent === id);
}

/** The fields a rule of the type may test: the name, the parent's name, then its own. Pure. */
export function ruleFieldNamesOf(types: readonly ResourceType[], id: string): string[] {
  const type = resourceTypeOf(types, id);
  if (!type) return [];
  return [
    NAME_FIELD,
    ...(type.parent !== undefined ? [type.parent] : []),
    ...(type.fields ?? []).map((field) => field.name),
  ];
}

function wordIssues(word: unknown, at: string): string[] {
  if (!isRecord(word)) return [`${at}: a word is { one, other }`];
  const issues: string[] = [];
  for (const key of ['one', 'other'] as const) {
    const value = word[key];
    if (typeof value !== 'string' || value === '' || value !== value.toLowerCase()) {
      issues.push(`${at}.${key}: a lowercase word`);
    }
  }
  return issues;
}

function fieldIssues(field: unknown, at: string, reserved: ReadonlySet<string>): string[] {
  if (!isRecord(field)) return [`${at}: a rule field is { name, word, values? }`];
  const issues: string[] = [];
  const name = field.name;
  if (typeof name !== 'string' || !RESOURCE_TYPE_ID_RE.test(name)) {
    issues.push(`${at}.name: lowercase, a letter first, at most 32 characters`);
  } else if (reserved.has(name)) {
    issues.push(`${at}.name: '${name}' is the name or the parent's field, never declared`);
  }
  if (typeof field.word !== 'string' || field.word === '') issues.push(`${at}.word: required`);
  if (field.values !== undefined) {
    if (!isList(field.values) || field.values.length === 0) {
      issues.push(`${at}.values: a non-empty list, or absent for free text`);
    } else if (field.values.some((v) => typeof v !== 'string' || !RESOURCE_TYPE_ID_RE.test(v))) {
      issues.push(`${at}.values: each lowercase, a letter first`);
    }
  }
  return issues;
}

function defaultRuleIssues(
  rule: unknown,
  at: string,
  fields: ReadonlyMap<string, RuleField | null>,
): string[] {
  if (!isRecord(rule)) return [`${at}: a default rule is { label, operator, when }`];
  const issues: string[] = [];
  if (typeof rule.label !== 'string' || !DEFAULT_LABEL_NAME_RE.test(rule.label)) {
    issues.push(`${at}.label: a label's name (lowercase, at most 40 characters)`);
  }
  if (rule.operator !== 'and' && rule.operator !== 'or') {
    issues.push(`${at}.operator: 'and' or 'or'`);
  }
  if (!isList(rule.when) || rule.when.length === 0) {
    issues.push(`${at}.when: at least one condition`);
    return issues;
  }
  rule.when.forEach((condition, i) => {
    const where = `${at}.when[${i}]`;
    if (!isRecord(condition)) {
      issues.push(`${where}: a condition is { field, glob | from, not? }`);
      return;
    }
    const name = condition.field;
    if (typeof name !== 'string' || !fields.has(name)) {
      issues.push(`${where}.field: '${String(name)}' is not a rule field of this type`);
    }
    if (condition.from !== undefined) {
      if (condition.glob !== undefined) issues.push(`${where}: glob or from, not both`);
      // "None of the account's values" cannot be one OR rule: written apart, what it would
      // have kept out would fall to a later rule, and to rights meant for another label.
      if (condition.not === true && rule.operator === 'or') {
        issues.push(`${where}: a negated from in an 'or' rule cannot be written; use 'and'`);
      }
      const from = condition.from;
      if (!isRecord(from) || typeof from.metadata !== 'string' || from.metadata === '') {
        issues.push(`${where}.from: { metadata: <a key of the parent's metadata> }`);
      }
    } else if (typeof condition.glob !== 'string' || condition.glob === '') {
      issues.push(`${where}.glob: required (or from)`);
    } else if (typeof name === 'string') {
      const field = fields.get(name);
      const values = field?.values;
      if (values && !condition.glob.includes('*') && !values.includes(condition.glob)) {
        issues.push(`${where}.glob: '${condition.glob}' is none of ${values.join(', ')}`);
      }
    }
    if (condition.not !== undefined && typeof condition.not !== 'boolean') {
      issues.push(`${where}.not: a boolean`);
    }
  });
  return issues;
}

/**
 * Every finding of a tree, each with its location (risk model §15): no root or two, a type
 * whose parent is unknown or which is its own ancestor, a duplicated id, a malformed word,
 * field or default rule, a rule naming a field its type does not have, a narrative too
 * long. Empty: the tree loads. Pure.
 */
export function resourceTypeIssues(types: unknown): string[] {
  if (!isList(types) || types.length === 0) return ['resourceTypes: at least the root'];
  const issues: string[] = [];
  const ids = new Set<string>();
  const parents = new Map<string, string | undefined>();
  types.forEach((type, i) => {
    const at = `resourceTypes[${i}]`;
    if (!isRecord(type)) {
      issues.push(`${at}: a resource type is an object`);
      return;
    }
    const id = type.id;
    if (typeof id !== 'string' || !RESOURCE_TYPE_ID_RE.test(id)) {
      issues.push(`${at}.id: lowercase, a letter first, at most 32 characters`);
      return;
    }
    if (ids.has(id)) issues.push(`${at}.id: '${id}' declared twice`);
    ids.add(id);
    parents.set(id, typeof type.parent === 'string' ? type.parent : undefined);
  });
  const roots = [...parents].filter(([, parent]) => parent === undefined).map(([id]) => id);
  if (roots.length !== 1) {
    issues.push(`resourceTypes: exactly one root (a type with no parent), found ${roots.length}`);
  }
  const parentsOfCorrespondents = types.flatMap((type) =>
    isRecord(type) && type.correspondent === true && typeof type.parent === 'string'
      ? [type.parent]
      : [],
  );
  for (const parent of new Set(parentsOfCorrespondents)) {
    const count = parentsOfCorrespondents.filter((p) => p === parent).length;
    if (count > 1) {
      issues.push(
        `resourceTypes: at most one correspondent type under '${parent}', found ${count}`,
      );
    }
  }
  types.forEach((type, i) => {
    if (!isRecord(type) || typeof type.id !== 'string') return;
    const at = `resourceTypes[${i}] (${type.id})`;
    issues.push(...wordIssues(type.word, `${at}.word`));
    if (type.parent !== undefined) {
      if (typeof type.parent !== 'string' || !ids.has(type.parent)) {
        issues.push(`${at}.parent: '${String(type.parent)}' is no type of the plugin`);
      } else {
        const seen = new Set<string>([type.id]);
        let up: string | undefined = type.parent;
        while (up !== undefined) {
          if (seen.has(up)) {
            issues.push(`${at}.parent: the type is its own ancestor`);
            break;
          }
          seen.add(up);
          up = parents.get(up);
        }
      }
    }
    if (type.nameWord !== undefined && (typeof type.nameWord !== 'string' || !type.nameWord)) {
      issues.push(`${at}.nameWord: a word, or absent for 'name'`);
    }
    if (
      type.example !== undefined &&
      (typeof type.example !== 'string' ||
        type.example === '' ||
        /\s/.test(type.example) ||
        type.example.length > RESOURCE_TYPE_EXAMPLE_MAX_LENGTH)
    ) {
      issues.push(`${at}.example: a pattern without spaces ('web-*'), at most 100 characters`);
    }
    if (type.finding !== undefined && type.finding !== 'listed' && type.finding !== 'named') {
      issues.push(`${at}.finding: 'listed' or 'named'`);
    }
    if (type.parent === undefined && type.finding === 'named') {
      issues.push(`${at}.finding: the root is the account itself, never named by calls`);
    }
    if (type.refUnderParent !== undefined && typeof type.refUnderParent !== 'boolean') {
      issues.push(`${at}.refUnderParent: a boolean`);
    }
    if (type.parent === undefined && type.refUnderParent === true) {
      issues.push(`${at}.refUnderParent: the root has no parent`);
    }
    if (type.correspondent !== undefined && type.correspondent !== true) {
      issues.push(`${at}.correspondent: true, set by correspondentType`);
    }
    if (type.parent === undefined && type.correspondent === true) {
      issues.push(`${at}.correspondent: the root is the account itself, never a correspondent`);
    }
    const reserved = new Set<string>([
      NAME_FIELD,
      ...(typeof type.parent === 'string' ? [type.parent] : []),
    ]);
    const fields = new Map<string, RuleField | null>([...reserved].map((name) => [name, null]));
    if (type.fields !== undefined) {
      if (!isList(type.fields)) issues.push(`${at}.fields: a list`);
      else {
        type.fields.forEach((field, j) => {
          const found = fieldIssues(field, `${at}.fields[${j}]`, reserved);
          issues.push(...found);
          if (found.length === 0 && isRecord(field) && typeof field.name === 'string') {
            if (fields.has(field.name)) issues.push(`${at}.fields[${j}]: declared twice`);
            fields.set(field.name, field as unknown as RuleField);
          }
        });
      }
    }
    if (type.defaultRules !== undefined) {
      if (!isList(type.defaultRules)) issues.push(`${at}.defaultRules: a list`);
      else {
        type.defaultRules.forEach((rule, j) => {
          issues.push(...defaultRuleIssues(rule, `${at}.defaultRules[${j}]`, fields));
        });
      }
    }
    if (type.narrative !== undefined) {
      if (
        typeof type.narrative !== 'string' ||
        type.narrative.trim() === '' ||
        type.narrative.length > RESOURCE_TYPE_NARRATIVE_MAX_LENGTH
      ) {
        issues.push(`${at}.narrative: a sentence or more, at most 600 characters`);
      }
    }
    if (type.ownerLists !== undefined) {
      issues.push(...ownerListIssues(type.ownerLists, `${at}.ownerLists`));
    }
  });
  return issues;
}
