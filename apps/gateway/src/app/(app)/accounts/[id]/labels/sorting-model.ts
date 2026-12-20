/**
 * The account's rules and labels as the editor holds them before saving, pure (spec §4.2;
 * risk model §4.7, "A label edited in place"): the draft made from the server's view, each
 * rule read back as a sentence, the body the preview and the save send, and whether the draft
 * differs from what is saved. A label keeps its id through a rename, so the missions picking
 * it keep it; a new one has a local key until saved. Each label's rights are part of the draft
 * (`@/lib/labels/rights`), keyed like the label (the built-in ones by their stored name).
 */
import { exactConditionOf, type RuleCondition, type RuleOperator } from '@/lib/labels/sorting';
import type { SortingPresetView, SortingView } from '@/server/accounts/sorting-service';

import type { DraftRight } from '@/lib/labels/rights';

export interface DraftLabel {
  /** Stable in the editor: the label's id, or `new:<n>` for one not saved yet. */
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
  /** Its level, on a plugin granting two (`SortingView.account.levels`); absent otherwise. */
  readonly level?: string | null;
}

export interface DraftRule {
  readonly key: string;
  /** The key of the label it puts resources in; `null`: Unsorted. */
  readonly label: string | null;
  /** On an account with two types, the type of the Unsorted a rule with no label sends to. */
  readonly level?: string | null;
  readonly operator: RuleOperator;
  readonly conditions: readonly RuleCondition[];
}

export interface Draft {
  readonly labels: readonly DraftLabel[];
  readonly rules: readonly DraftRule[];
  /** Every label's rights; `label` is the label's key (`*root` for the built-in one). */
  readonly rights: readonly DraftRight[];
}

/** The draft of what is saved now. */
export function draftOf(view: SortingView): Draft {
  const userLabels = view.labels.filter((l) => l.builtin === null);
  const keyOf = new Map(userLabels.map((l) => [l.name, l.id]));
  const twoLevels = view.account.levels.length > 1;
  return {
    labels: userLabels.map((l) => ({
      key: l.id,
      id: l.id,
      name: l.name,
      ...(twoLevels ? { level: l.level } : {}),
    })),
    rules: view.rules.map((rule, index) => ({
      key: `rule:${index}`,
      label: rule.label === null ? null : (keyOf.get(rule.label) ?? null),
      ...(rule.label === null && rule.level !== undefined ? { level: rule.level } : {}),
      operator: rule.operator,
      conditions: rule.conditions,
    })),
    rights: view.rights.flatMap(({ label, ...right }) => {
      const key = label.startsWith('*') ? label : keyOf.get(label);
      return key === undefined ? [] : [{ ...right, label: key }];
    }),
  };
}

/** The body of `POST …/sorting/preview` and `PUT …/sorting`, rights included. */
export function bodyOf(draft: Draft, revision: string, confirm = false) {
  const nameOf = new Map(draft.labels.map((l) => [l.key, l.name.trim()]));
  return {
    revision,
    labels: draft.labels.map((l) => ({
      ...(l.id === null ? {} : { id: l.id }),
      name: l.name.trim(),
      ...(l.level === undefined ? {} : { level: l.level }),
    })),
    rules: draft.rules.map((rule) => ({
      label: rule.label === null ? null : (nameOf.get(rule.label) ?? null),
      ...(rule.label === null && rule.level != null ? { level: rule.level } : {}),
      operator: rule.operator,
      conditions: rule.conditions,
    })),
    rights: draft.rights.flatMap(({ label, ...right }) => {
      const name = label.startsWith('*') ? label : nameOf.get(label);
      return name === undefined ? [] : [{ ...right, label: name }];
    }),
    ...(confirm ? { confirm: true } : {}),
  };
}

/** Whether the draft writes something other than what is saved. */
export function isChanged(draft: Draft, saved: Draft): boolean {
  return JSON.stringify(bodyOf(draft, '')) !== JSON.stringify(bodyOf(saved, ''));
}

/**
 * Why the draft cannot be previewed or saved yet, or `null`. `levels`: the resource types a
 * label may hold (`SortingView.account.levels`); with two, each label names the one it holds.
 */
export function problemOf(
  draft: Draft,
  levels: readonly { readonly word: string }[] = [],
): string | null {
  const names = draft.labels.map((l) => l.name.trim());
  if (names.some((n) => n === '')) return 'Every label needs a name.';
  if (levels.length > 1) {
    const untyped = draft.labels.find((l) => (l.level ?? null) === null);
    if (untyped !== undefined) {
      const holds = levels.map((level) => level.word).join(' or ');
      return `Say what ${untyped.name.trim()} holds: ${holds}. A label holds one type.`;
    }
  }
  if (names.some((n) => n.startsWith('*'))) return "A label's name never starts with *.";
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice !== undefined) return `Two labels are named ${twice}.`;
  if (draft.rights.some((r) => !Number.isInteger(r.quota) || r.quota < 1)) {
    return 'Every allowed action needs a quota of at least 1.';
  }
  if (draft.rules.some((r) => r.conditions.some((c) => c.glob.trim() === ''))) {
    return 'Every condition needs a value.';
  }
  return null;
}

/** The rules in a new order: the one at `from` moved to `to`. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

/**
 * The draft with a preset's rules in place of the draft's (spec §4.2: "An account with no rule
 * yet opens on its plugin's presets"): a label it names that the draft has keeps its key (and
 * its rights), one it does not have is new; labels it does not name stay; each label it names
 * takes the resource type the preset gives it. Rights are never written: a new label starts
 * closed. Nothing is saved until a user saves.
 */
export function withPreset(draft: Draft, preset: SortingPresetView, newKey: () => string): Draft {
  const labels = [...draft.labels];
  const keyOf = (name: string): string => {
    // The resource type the preset gives the label, on an account with two.
    const level = preset.levels[name];
    const typed = level === undefined ? {} : { level };
    const at = labels.findIndex((l) => l.name.trim() === name);
    const found = labels[at];
    if (found) {
      labels[at] = { ...found, ...typed };
      return found.key;
    }
    const key = newKey();
    labels.push({ key, id: null, name, ...typed });
    return key;
  };
  const rules = preset.rules.map((rule, index) => ({
    key: `rule:preset:${preset.id}:${index}`,
    label: rule.label === null ? null : keyOf(rule.label),
    operator: rule.operator,
    conditions: rule.conditions,
  }));
  return { ...draft, labels, rules };
}

/**
 * The draft with one resource put in a label by hand (spec §4.2, "a resource ticked by hand is
 * saved as an exact-name rule"): an exact rule at the top of the list, so it catches that
 * resource alone whatever the rules below say. A name a pattern cannot match exactly (empty,
 * or holding `*` or `,`) makes the rule test the identifier (`exactConditionOf`). `label` is a label's key, `null` for no label.
 */
/**
 * The resources a person may put in a label by hand ("Put in…"): every one but the account
 * itself, an SDK 6 account's root resource, which stays in the built-in label root whatever the
 * rules say (risk model §2.3, §4.7): an exact rule on its name would only catch another
 * resource of the same name.
 */
export function placeableByHand(resources: SortingView['resources']): SortingView['resources'] {
  return resources.filter((r) => r.root !== true);
}

export function withResourcePlaced(
  draft: Draft,
  resource: { readonly ref: string; readonly name: string },
  label: string | null,
  key: string,
): Draft {
  const condition = exactConditionOf(resource);
  const rule: DraftRule = { key, label, operator: 'or', conditions: [condition] };
  return { ...draft, rules: [rule, ...draft.rules] };
}

/**
 * How many changes the draft holds against what is saved, as the save bar counts them: a label
 * added, removed or renamed; a rule whose place now holds another rule or none; a right added,
 * removed or changed. Moving one rule up counts the two places it swaps.
 */
export function changeCount(draft: Draft, saved: Draft): number {
  const labelOf = (l: DraftLabel) => JSON.stringify([l.name.trim(), l.level ?? null]);
  const savedLabels = new Map(saved.labels.map((l) => [l.key, labelOf(l)] as const));
  const draftKeys = new Set(draft.labels.map((l) => l.key));
  const labels =
    draft.labels.filter((l) => savedLabels.get(l.key) !== labelOf(l)).length +
    saved.labels.filter((l) => !draftKeys.has(l.key)).length;
  // By label key, so a rename counts once, not once more for every rule and right it names.
  const ruleOf = (rule: DraftRule) =>
    JSON.stringify([rule.label, rule.level ?? null, rule.operator, rule.conditions]);
  let rules = 0;
  for (let i = 0; i < Math.max(draft.rules.length, saved.rules.length); i += 1) {
    const [x, y] = [draft.rules[i], saved.rules[i]];
    if ((x && ruleOf(x)) !== (y && ruleOf(y))) rules += 1;
  }
  const lineOf = (rights: readonly DraftRight[]) =>
    new Map(rights.map((r) => [`${r.label}|${r.riskId}`, JSON.stringify(r)] as const));
  const [a, b] = [lineOf(draft.rights), lineOf(saved.rights)];
  let rights = 0;
  for (const [key, line] of a) if (b.get(key) !== line) rights += 1;
  for (const key of b.keys()) if (!a.has(key)) rights += 1;
  return labels + rules + rights;
}

/** A row of the labels table: a label, the rules that fill it in their order, or a built-in. */
export interface LabelRow {
  /** The draft's key of the label; `null` for the rules that put resources in no label. */
  readonly key: string | null;
  readonly name: string;
  readonly builtin: 'root' | null;
  /** The places, in the rule order, of the rules that fill it. */
  readonly rules: readonly number[];
}

/**
 * The labels table of the account page: one row per label, in the order of the first rule that
 * fills it (the rules are checked top to bottom, so the rows read in that order), the labels no
 * rule fills after them, then the rules that keep resources in no label, then root, the account
 * itself.
 */
export function labelRows(draft: Draft): LabelRow[] {
  const placesOf = (key: string | null): number[] =>
    draft.rules.flatMap((rule, index) => (rule.label === key ? [index] : []));
  const rows = draft.labels.map((label): LabelRow => ({
    key: label.key,
    name: label.name,
    builtin: null,
    rules: placesOf(label.key),
  }));
  const first = (row: LabelRow): number => row.rules[0] ?? Number.MAX_SAFE_INTEGER;
  const ordered = rows
    .map((row, index) => ({ row, index }))
    .sort((x, y) => first(x.row) - first(y.row) || x.index - y.index)
    .map(({ row }) => row);
  const none = placesOf(null);
  return [
    ...ordered,
    ...(none.length > 0 ? [{ key: null, name: '', builtin: null, rules: none }] : []),
    { key: '*root', name: 'root', builtin: 'root' as const, rules: [] },
  ];
}

/** The keys of the labels whose rights the draft changes, which reach every mission picking them. */
export function rightsChangedLabels(draft: Draft, saved: Draft): string[] {
  const lineOf = (rights: readonly DraftRight[]) =>
    new Map(rights.map((r) => [`${r.label}|${r.riskId}`, JSON.stringify(r)] as const));
  const [a, b] = [lineOf(draft.rights), lineOf(saved.rights)];
  const keys = new Set<string>();
  for (const r of draft.rights)
    if (b.get(`${r.label}|${r.riskId}`) !== a.get(`${r.label}|${r.riskId}`)) keys.add(r.label);
  for (const r of saved.rights) if (!a.has(`${r.label}|${r.riskId}`)) keys.add(r.label);
  return [...keys];
}
