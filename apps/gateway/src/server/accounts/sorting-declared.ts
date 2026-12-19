/**
 * What an account's plugin declares for its rules, read for the sorting page and its edits:
 * the fields a condition may test, the resource types a label may hold, the presets.
 */
import {
  rootTypeOf,
  ruleFieldNames,
  type PathsDeclaration,
  type ResourceType,
} from '@vaubaan/plugin-sdk';

import type { SortingDraft, SortingFieldView, SortingPresetView } from './sorting-service';

/**
 * The fields a rule may test on the plugin's accounts (`ruleFieldNames`); SDK 6, its types'
 * own: each one's fields and its parent (which the placement does not read yet: a rule on it
 * decides nothing, risk model §16). A rule on any other field is refused where it is written.
 */
export function offeredFieldNames(
  paths: PathsDeclaration | null,
  types?: readonly ResourceType[],
): string[] {
  const own = types === undefined ? [] : typeFields(types).map((f) => f.name);
  return paths ? [...new Set([...ruleFieldNames(paths), ...own])] : ['name', 'identifier', ...own];
}

/** SDK 6: the rule fields of the types below the root, then their parents, each once. */
function typeFields(types: readonly ResourceType[]): SortingFieldView[] {
  const root = rootTypeOf(types);
  const below = types.filter((t) => t !== root);
  const fields = below.flatMap((t) =>
    (t.fields ?? []).map((f) => ({ name: f.name, word: f.word, values: f.values ?? null })),
  );
  const parents = below.flatMap((t) => {
    const parent = t.parent === undefined ? undefined : types.find((p) => p.id === t.parent);
    return parent
      ? [{ name: parent.id, word: parent.word.one, values: null, unread: true as const }]
      : [];
  });
  const seen = new Set<string>();
  return [...fields, ...parents].filter((f) => !seen.has(f.name) && seen.add(f.name));
}

/** The fields a condition may test on the plugin's accounts, each in its word. */
export function fieldsOf(
  paths: PathsDeclaration | null,
  types?: readonly ResourceType[],
): SortingFieldView[] {
  const names = offeredFieldNames(paths, types);
  const declared = new Map((paths?.ruleFields ?? []).map((f) => [f.name, f]));
  const own = new Map((types === undefined ? [] : typeFields(types)).map((f) => [f.name, f]));
  return names.map((name) => {
    const field = declared.get(name);
    if (field) return { name, word: field.word, values: field.values };
    const typed = own.get(name);
    if (typed) return typed;
    if (name === 'name') return { name, word: paths?.nameWord ?? 'name', values: null };
    // The level discovery listed a resource at: one of the grant's levels.
    if (name === 'level') return { name, word: name, values: [...(paths?.grant ?? [])] };
    return { name, word: name, values: null };
  });
}

/** The grant levels a user's label may hold, when the plugin grants two; else none. */
export function grantLevelsOf(
  paths: PathsDeclaration | null,
): { readonly name: string; readonly word: string; readonly other: string }[] {
  if (paths === null || paths.grant.length < 2) return [];
  return paths.grant.map((name) => {
    const word = paths.levels.find((l) => l.entity === name)?.word;
    return { name, word: word?.one ?? name, other: word?.other ?? name };
  });
}

/**
 * A draft label's resource type missing or outside the plugin's grant levels, said; `null`:
 * every one fits. On an account with two types each label holds one of them, named when it is
 * made (intent "Keep each label to one resource type"); on one with a single type, none is
 * needed, and the store writes that type.
 */
export function draftLevelIssue(
  paths: PathsDeclaration | null,
  draft: SortingDraft,
): string | null {
  const grant = paths?.grant ?? [];
  const words = grantLevelsOf(paths).map((level) => level.word);
  if (grant.length === 0 && draft.labels.length > 0) {
    return 'this service declares no type a label holds: its labels cannot be saved';
  }
  for (const label of draft.labels) {
    const level = label.level ?? null;
    if (level === null) {
      if (grant.length < 2) continue;
      return `${label.name}: say which it holds, ${words.join(' or ')}; a label holds one type`;
    }
    // On a single type, a label may name it (an edit replaying the stored labels), nothing else.
    if (!grant.includes(level)) {
      return `${label.name}: "${level}" is not a level a label holds on this account`;
    }
  }
  // A rule into Unsorted sends to the Unsorted of one type: on two, it says which.
  for (const rule of draft.rules) {
    if (rule.label !== null || grant.length < 2) continue;
    const level = rule.level ?? null;
    if (level === null || !grant.includes(level)) {
      return `a rule into Unsorted says which it holds, ${words.join(' or ')}`;
    }
  }
  return null;
}

/** The plugin's presets, each rule a new one, like a rule written by hand. */
export function presetsOf(paths: PathsDeclaration | null): SortingPresetView[] {
  return (paths?.presets ?? []).map((preset) => ({
    id: preset.id,
    title: preset.title,
    why: preset.why,
    levels: Object.fromEntries(
      preset.rules.flatMap((rule) =>
        rule.label !== null && rule.level !== undefined ? [[rule.label, rule.level]] : [],
      ),
    ),
    rules: preset.rules.map((rule) => ({
      label: rule.label,
      operator: rule.operator,
      conditions: rule.when.map((c) => ({ field: c.field, glob: c.glob, negated: c.not === true })),
    })),
  }));
}
