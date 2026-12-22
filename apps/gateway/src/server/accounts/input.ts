/**
 * Validation of what a human types into the connect flows: the fields a
 * `CredentialSpec` declares, the account name, the return address, and the
 * user's edits on a resource. Pure functions; problems are sentences safe to
 * show (a secret value is never echoed).
 */
import { ENV_LABEL_PATTERN } from '@vaubaan/shared';
import {
  ACCOUNT_SETTING_MAX_LENGTH,
  type AccountSetting,
  type CredentialAlternative,
  type CredentialField,
  type Resource,
} from '@vaubaan/plugin-sdk';

import type { FieldProblem, FormEcho } from '../notices';
import type { DiscoveredResource } from '../store/types';

export const MAX_NAME_CHARS = 80;
const MAX_FIELD_CHARS = 8192;
const MAX_LIST_ENTRIES = 200;
const MAX_LIST_ENTRY_CHARS = 254;

export interface FieldValues {
  /** Every provided value, keyed by field name. */
  readonly values: Record<string, string>;
  /** The non-secret subset: safe to keep in clear next to the account. */
  readonly visible: Record<string, string>;
  readonly problems: readonly string[];
  /** The same problems by field name, for a form that marks the field itself. */
  readonly invalid: Readonly<Record<string, FieldProblem>>;
}

export function readCredentialFields(
  fields: readonly CredentialField[],
  input: Readonly<Record<string, string>>,
): FieldValues {
  const values: Record<string, string> = {};
  const visible: Record<string, string> = {};
  const problems: string[] = [];
  const invalid: Record<string, FieldProblem> = {};
  for (const field of fields) {
    const raw = (input[field.name] ?? '').trim();
    if (raw.length === 0) {
      if (field.required !== false) {
        problems.push(`${field.label} is required`);
        invalid[field.name] = 'required';
      }
      continue;
    }
    if (raw.length > MAX_FIELD_CHARS) {
      problems.push(`${field.label} is too long`);
      invalid[field.name] = 'too-long';
      continue;
    }
    // nosemgrep: detect-non-literal-regexp -- pattern is a plugin's credential-field declaration (code shipped in the image), not input
    if (field.pattern && !new RegExp(field.pattern).test(raw)) {
      problems.push(`${field.label} does not have the expected format`);
      invalid[field.name] = 'format';
      continue;
    }
    values[field.name] = raw;
    if (!field.secret) visible[field.name] = raw;
  }
  return { values, visible, problems, invalid };
}

/**
 * The fields of a connect form: the spec's, and its alternatives when the
 * key comes in several shapes (`CredentialAlternative`, Vercel: a team or one
 * project). `ConnectableService` and an `api-key` spec are both one.
 */
export interface FormFields {
  readonly fields: readonly CredentialField[];
  readonly alternatives?: readonly CredentialAlternative[];
}

export type AlternativeChoice =
  | { readonly ok: true; readonly alternative: CredentialAlternative | null }
  | { readonly ok: false; readonly problem: string };

/**
 * The alternative a form is read with: the one the person chose
 * (`chosen`, the radio), or — when nothing was chosen (a client that
 * posts no radio) — the only alternative whose own fields hold a
 * value. No choice and no field, or the fields of several: a problem. A spec
 * without alternatives: `null`.
 */
export function chooseAlternative(
  form: FormFields,
  input: Readonly<Record<string, string>>,
  chosen: string | null | undefined,
): AlternativeChoice {
  const alternatives = form.alternatives ?? [];
  if (alternatives.length === 0) return { ok: true, alternative: null };
  const labels = alternatives.map((a) => a.label).join(' or ');
  const id = (chosen ?? '').trim();
  if (id.length > 0) {
    const alternative = alternatives.find((a) => a.id === id);
    return alternative ? { ok: true, alternative } : { ok: false, problem: `choose ${labels}` };
  }
  const filled = alternatives.filter((a) =>
    a.fields.some((name) => (input[name] ?? '').trim().length > 0),
  );
  if (filled.length === 1) return { ok: true, alternative: filled[0]! };
  return {
    ok: false,
    problem:
      filled.length === 0
        ? `choose ${labels}`
        : `choose ${labels}, not both: fill the fields of one`,
  };
}

/**
 * The fields asked under one alternative: the shared ones and its own; the
 * other alternatives' are neither read nor kept.
 */
export function askedFields(
  form: FormFields,
  alternative: CredentialAlternative | null,
): readonly CredentialField[] {
  const others = new Set(
    (form.alternatives ?? []).filter((a) => a !== alternative).flatMap((a) => a.fields),
  );
  return form.fields.filter((field) => !others.has(field.name));
}

/**
 * `readCredentialFields` over the fields one alternative asks
 * (`chooseAlternative`); a form whose choice cannot be made has that one
 * problem.
 */
export function readCredentialForm(
  form: FormFields,
  input: Readonly<Record<string, string>>,
  chosen: string | null | undefined,
): FieldValues & { readonly alternative: string | null } {
  const choice = chooseAlternative(form, input, chosen);
  if (!choice.ok) {
    return { values: {}, visible: {}, problems: [choice.problem], invalid: {}, alternative: null };
  }
  return {
    ...readCredentialFields(askedFields(form, choice.alternative), input),
    alternative: choice.alternative?.id ?? null,
  };
}

export function echoOfForm(
  form: FormFields,
  input: Readonly<Record<string, string>>,
  name: string | null | undefined,
  chosen?: string | null,
): FormEcho {
  const { invalid, alternative } = readCredentialForm(form, input, chosen);
  const values: Record<string, string> = {};
  for (const field of form.fields) {
    if (field.secret) continue;
    const raw = (input[field.name] ?? '').trim();
    if (raw.length > 0 && raw.length <= MAX_FIELD_CHARS) values[field.name] = raw;
  }
  return {
    name: cleanName(name) ?? '',
    values,
    invalid,
    ...(alternative !== null ? { alternative } : {}),
  };
}

/** A display name: trimmed, single line, bounded; `null` when blank. */
export function cleanName(raw: string | null | undefined): string | null {
  const name = (raw ?? '').replace(/\s+/g, ' ').trim();
  return name.length === 0 ? null : name.slice(0, MAX_NAME_CHARS);
}

/** A word of the service for an account's top level: lowercase, a few words. */
const TOP_WORD_RE = /^[a-z][a-z -]{0,39}$/;

/**
 * The top level a key's check named (`CredentialCheck.top`), or the one the account's
 * metadata keeps: `{ word: 'team', name: 'acme' }`, cleaned; `null` when absent or not
 * well-formed (the account page then names the kind of key).
 */
export function accountTopOf(raw: unknown): { word: string; name: string } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { word, name } = raw as { word?: unknown; name?: unknown };
  if (typeof word !== 'string' || typeof name !== 'string') return null;
  const cleanWord = word.trim().toLowerCase();
  const cleanTop = cleanName(name);
  return TOP_WORD_RE.test(cleanWord) && cleanTop ? { word: cleanWord, name: cleanTop } : null;
}

export { resolveReturnTo } from '../http/return-to';

/**
 * The service label discovery gives an item (`live`, `preview`), in the label grammar
 * (`ENV_LABEL_PATTERN`); `null` for a blank or a word outside it.
 */
export function serviceLabelOf(raw: string): string | null {
  const label = raw.trim().toLowerCase();
  return ENV_LABEL_PATTERN.test(label) ? label : null;
}

/**
 * A user's settings of an account, read against what its plugin declares
 * (ADR account-settings-live-outside-the-key): only declared names, each
 * trimmed; empty means "the plugin's default" and is left out; a value must
 * match the setting's `pattern`. Problems are sentences that name the setting
 * and the shape it expects.
 */
export function readAccountSettings(
  declared: readonly AccountSetting[],
  input: Readonly<Record<string, string>>,
): { readonly values: Record<string, string>; readonly problems: readonly string[] } {
  const values: Record<string, string> = {};
  const problems: string[] = [];
  const known = new Set(declared.map((setting) => setting.name));
  for (const name of Object.keys(input)) {
    if (!known.has(name)) problems.push(`'${name}' is not a setting of this account`);
  }
  for (const setting of declared) {
    const raw = (input[setting.name] ?? '').trim();
    if (raw.length === 0) continue;
    if (raw.length > ACCOUNT_SETTING_MAX_LENGTH) {
      problems.push(`${setting.label} is too long`);
      continue;
    }
    // nosemgrep: detect-non-literal-regexp -- pattern is a plugin's setting declaration (code shipped in the plugin), not input
    if (setting.pattern && !new RegExp(setting.pattern).test(raw)) {
      const shape = setting.placeholder ? `, such as ${setting.placeholder}` : '';
      problems.push(`${setting.label} does not have the expected format${shape}`);
      continue;
    }
    values[setting.name] = raw;
  }
  return { values, problems };
}

/**
 * Metadata keys a user may edit on a resource: the ones whose discovered
 * value is a list of strings (Resend's `internal_domains`,
 * `allowlist_domains`, `allowlist_addresses`). Scalars are service facts
 * (ids, status, region) and stay read-only.
 */
export function editableMetadataKeys(metadata: Readonly<Record<string, unknown>> | null): string[] {
  if (!metadata) return [];
  return Object.entries(metadata)
    .filter(([, value]) => Array.isArray(value) && value.every((v) => typeof v === 'string'))
    .map(([key]) => key)
    .sort();
}

/** Whitespace, comma or newline separated entries → a de-duplicated lower-cased list. */
export function parseListValue(
  raw: string,
): { ok: true; list: string[] } | { ok: false; problem: string } {
  const list: string[] = [];
  for (const part of raw.split(/[\s,]+/)) {
    const entry = part.trim().toLowerCase();
    if (entry.length === 0 || list.includes(entry)) continue;
    if (entry.length > MAX_LIST_ENTRY_CHARS) return { ok: false, problem: 'an entry is too long' };
    list.push(entry);
  }
  if (list.length > MAX_LIST_ENTRIES) {
    return { ok: false, problem: `at most ${MAX_LIST_ENTRIES} entries per list` };
  }
  return { ok: true, list };
}

/**
 * What a plugin returned as resources (`discoverResources`, `createdResources`), as the
 * store keeps them: a resource of another service or without a ref is left out (and
 * counted), a name is cleaned, the service label the plugin gives (`Resource.env`) must
 * have a label's grammar (otherwise the item is kept without it; `withDiscoveryLabels`
 * then keeps only the labels the plugin declares); a level (`Resource.level`) is kept only
 * when it is one of the levels the plugin grants. One rule for the discovery merge and for a
 * created resource.
 */
/**
 * The level a resource is stored at: the one the plugin lists, when it grants it; on a plugin
 * granting one level, that level when it lists none, as the rules already read it
 * (`levelOfResource`; handbook labels-migration, "One resource type per label").
 */
/**
 * The rule fields a resource is stored with (`Resource.fields`): each non-empty string value,
 * `null` when none is left.
 */
function fieldsListed(fields: unknown): Readonly<Record<string, string>> | null {
  if (fields === null || typeof fields !== 'object') return null;
  const kept = Object.entries(fields).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0,
  );
  return kept.length > 0 ? Object.fromEntries(kept) : null;
}

/**
 * The types a plugin's resources are stored at: the resource types an SDK 6 plugin declares,
 * each resource naming one of them (`required`), else the levels an SDK 5.x plugin grants
 * (`paths.grant`), the one level standing for a resource that names none.
 */
export interface StoredTypes {
  readonly types: readonly string[];
  readonly required: boolean;
}

export function storedTypesOf(plugin: {
  readonly resourceTypes?: readonly { readonly id: string }[];
  readonly paths?: { readonly grant?: readonly string[] };
}): StoredTypes {
  if (plugin.resourceTypes !== undefined) {
    return { types: plugin.resourceTypes.map((t) => t.id), required: true };
  }
  return { types: plugin.paths?.grant ?? [], required: false };
}

function levelListed(r: Resource, stored: StoredTypes): string | null {
  if (stored.required) {
    // SDK 6: a resource is stored at the type it names; the placement reads no other.
    return typeof r.type === 'string' && stored.types.includes(r.type) ? r.type : null;
  }
  const level = r.type ?? r.level;
  if (typeof level === 'string' && stored.types.includes(level)) return level;
  return stored.types.length === 1 ? (stored.types[0] ?? null) : null;
}

/**
 * The resources a plugin listed that the gateway can store, and the count of the others: of
 * another service, without a ref, or, from an SDK 6 plugin, naming none of its types (no
 * label's rule could catch it: spec risk model §4.7).
 */
export function usableResourcesOf(
  serviceId: string,
  resources: readonly Resource[],
  /** The types its resources may have (`storedTypesOf`). */
  stored: StoredTypes,
): { readonly usable: DiscoveredResource[]; readonly unusable: number } {
  const usable: DiscoveredResource[] = [];
  let unusable = 0;
  for (const r of resources) {
    if (r.service !== serviceId || typeof r.ref !== 'string' || r.ref.length === 0) {
      unusable += 1;
      continue;
    }
    const level = levelListed(r, stored);
    if (stored.required && level === null) {
      unusable += 1;
      continue;
    }
    usable.push({
      ref: r.ref,
      displayName: cleanName(r.displayName) ?? r.ref,
      serviceLabel: typeof r.env === 'string' ? serviceLabelOf(r.env) : null,
      level,
      parentRef: typeof r.parent === 'string' && r.parent.length > 0 ? r.parent : null,
      fields: fieldsListed(r.fields),
      metadata: r.metadata ?? null,
      ...(r.hiddenByDefault === true ? { hidden: true } : {}),
    });
  }
  return { usable, unusable };
}
