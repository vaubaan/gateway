/**
 * The correspondent labels of an SDK 6 account (intent "Sort my correspondents into labels on
 * an SDK 6 account"; guide plugin-sdk-6-porting, "Correspondents"): labels of the sorting that
 * hold one of the plugin's correspondent types (`correspondentType`, marked `correspondent:
 * true`, at most one under a parent), one part of the section per type, read and written
 * through the account's sorting (`AccountSortingService`), never as `account_labels`.
 *
 * A label is one rule limited to its type: an OR of conditions on the address (`name`), each
 * pattern a glob, each address given by hand an exact one. A label whose rules were changed on
 * the Labels page into what the section cannot write (several rules, AND, a negation, another
 * field) is listed read-only and never flattened. A new label's rule goes after the last rule
 * of a label of its type, else first. The missions that pick a label name it; a rename keeps
 * their picks (the label keeps its id), a delete is refused while one picks it
 * (`LabelHeldError`): no confirmation is offered here, the Labels page has it. Rights are set
 * on the Labels page only: a label that carries none says so, with a link to it there.
 */
import type { ResourceType, ServicePlugin } from '@vaubaan/plugin-sdk';

import { hasExclusion, LABEL_PATTERN_MAX } from '../../lib/labels/labels';
import { NAME_FIELD, type RuleCondition } from '../../lib/labels/sorting';
import type { AccountRecord } from '../store/types';
import type { Actor } from './account-views';
import type {
  CorrespondentInput,
  CorrespondentLabelView,
  CorrespondentPart,
  CorrespondentsView,
} from './correspondents';
import { ConnectError } from './errors';
import type {
  AccountSortingService,
  SortingDraft,
  SortingDraftRule,
  SortingRefusal,
  SortingResult,
  SortingView,
} from './sorting-service';

/** What the section reads and writes of the sorting. */
export type CorrespondentSorting = Pick<AccountSortingService, 'view' | 'save'>;

/** The plugin's correspondent types, in its order; none for a plugin that marks none. */
export function correspondentTypesOf(
  plugin: ServicePlugin | null | undefined,
): readonly ResourceType[] {
  return plugin?.resourceTypes?.filter((type) => type.correspondent === true) ?? [];
}

/** Where a label's rights are set: its line on the account's Labels page. */
export function labelLink(accountId: string, labelId: string): string {
  return `/accounts/${encodeURIComponent(accountId)}#label-${encodeURIComponent(labelId)}`;
}

const READ_ONLY =
  "this label's rule was written on the Labels page in a form this section cannot write: edit it on the Labels page";

const invalid = (problem: string) => new ConnectError('invalid-input', problem);
const hasControl = (value: string) => [...value].some((c) => c.charCodeAt(0) < 0x20);

/** A label's patterns and addresses read from its rules, or `null` when the section cannot write them. */
function written(
  rules: readonly SortingDraftRule[],
): { readonly pattern: string | null; readonly identifiers: readonly string[] } | null {
  if (rules.length > 1) return null;
  const conditions = rules[0]?.conditions ?? [];
  if (conditions.length > 1 && rules[0]?.operator !== 'or') return null;
  if (conditions.some((c) => c.field !== NAME_FIELD || c.negated)) return null;
  const globs = conditions.filter((c) => c.glob.includes('*')).map((c) => c.glob);
  return {
    pattern: globs.length === 0 ? null : globs.join(', '),
    identifiers: conditions.filter((c) => !c.glob.includes('*')).map((c) => c.glob),
  };
}

/** The view's rules as an edit writes them back. */
function draftRulesOf(view: SortingView): SortingDraftRule[] {
  return view.rules.map((rule) => ({
    label: rule.label,
    ...(rule.label === null && rule.level !== undefined ? { level: rule.level } : {}),
    operator: rule.operator,
    conditions: rule.conditions,
  }));
}

export class SortedCorrespondents {
  constructor(
    private readonly sorting: CorrespondentSorting,
    private readonly checkIdentifiers: (raw: readonly string[]) => string[],
  ) {}

  async view(
    actor: Actor,
    account: AccountRecord,
    types: readonly ResourceType[],
  ): Promise<CorrespondentsView> {
    const view = this.unwrap(await this.sorting.view(actor, account.id));
    return {
      account_id: account.id,
      sorted: true,
      parts: types.map((type) => this.partOf(view, account, type)),
    };
  }

  private partOf(view: SortingView, account: AccountRecord, type: ResourceType): CorrespondentPart {
    return {
      type: type.id,
      word: type.word,
      example: null,
      labels: this.labelsOf(view, type).map((label) => {
        const rules = draftRulesOf(view).filter((r) => r.label === label.name);
        const shown = written(rules);
        const hasRights = view.rights.some((r) => r.label === label.name);
        return {
          id: label.id,
          name: label.name,
          pattern: shown?.pattern ?? null,
          identifiers: shown?.identifiers ?? [],
          named_by: label.missions,
          editable: shown !== null,
          rights_link: hasRights ? null : labelLink(account.id, label.id),
        } satisfies CorrespondentLabelView;
      }),
    };
  }

  async create(
    actor: Actor,
    account: AccountRecord,
    type: ResourceType,
    input: CorrespondentInput,
  ): Promise<void> {
    const view = this.unwrap(await this.sorting.view(actor, account.id));
    const name = this.checkName(input.name ?? '');
    const conditions = this.conditionsOf(input.pattern ?? null, input.identifiers ?? []);
    const draft = this.draftOf(view);
    const rules = draftRulesOf(view);
    if (conditions.length > 0) {
      rules.splice(this.insertAt(view, type, rules), 0, {
        label: name,
        operator: 'or',
        conditions,
      });
    }
    await this.save(actor, account, {
      ...draft,
      labels: [...draft.labels, { name, ...this.levelOf(view, type) }],
      rules,
    });
  }

  async update(
    actor: Actor,
    account: AccountRecord,
    types: readonly ResourceType[],
    labelId: string,
    input: CorrespondentInput,
  ): Promise<void> {
    const view = this.unwrap(await this.sorting.view(actor, account.id));
    const { label, type } = this.labelOf(view, types, labelId);
    const rules = draftRulesOf(view);
    const shown = written(rules.filter((r) => r.label === label.name));
    if (shown === null) throw invalid(READ_ONLY);
    const name = input.name === undefined ? label.name : this.checkName(input.name);
    const conditions = this.conditionsOf(
      input.pattern !== undefined ? input.pattern : shown.pattern,
      input.identifiers ?? shown.identifiers,
    );
    const at = rules.findIndex((r) => r.label === label.name);
    const kept = rules.filter((r) => r.label !== label.name);
    const rule: SortingDraftRule = { label: name, operator: 'or', conditions };
    if (conditions.length > 0) {
      kept.splice(at === -1 ? this.insertAt(view, type, kept) : at, 0, rule);
    }
    const draft = this.draftOf(view);
    await this.save(actor, account, {
      ...draft,
      labels: draft.labels.map((l) => (l.id === label.id ? { ...l, name } : l)),
      rules: kept,
    });
  }

  async remove(
    actor: Actor,
    account: AccountRecord,
    types: readonly ResourceType[],
    labelId: string,
  ): Promise<void> {
    const view = this.unwrap(await this.sorting.view(actor, account.id));
    const { label } = this.labelOf(view, types, labelId);
    const draft = this.draftOf(view);
    await this.save(actor, account, {
      ...draft,
      labels: draft.labels.filter((l) => l.id !== label.id),
      rules: draftRulesOf(view).filter((r) => r.label !== label.name),
    });
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  private labelsOf(view: SortingView, type: ResourceType): SortingView['labels'] {
    return view.labels.filter((l) => l.builtin === null && l.level === type.id);
  }

  /** A label of one of the marked types, with its type: the part that shows it. */
  private labelOf(view: SortingView, types: readonly ResourceType[], labelId: string) {
    for (const type of types) {
      const label = this.labelsOf(view, type).find((l) => l.id === labelId);
      if (label) return { label, type };
    }
    throw new ConnectError('not-found');
  }

  /** The account's labels as an edit writes them: their level only where the plugin grants two. */
  private draftOf(view: SortingView): Pick<SortingDraft, 'revision' | 'labels'> {
    const two = view.account.levels.length > 1;
    return {
      revision: view.revision,
      labels: view.labels
        .filter((l) => l.builtin === null)
        .map((l) => ({ id: l.id, name: l.name, ...(two ? { level: l.level } : {}) })),
    };
  }

  private levelOf(view: SortingView, type: ResourceType): { readonly level?: string } {
    return view.account.levels.length > 1 ? { level: type.id } : {};
  }

  /** After the last rule of a label of its type, else first. */
  private insertAt(
    view: SortingView,
    type: ResourceType,
    rules: readonly SortingDraftRule[],
  ): number {
    const names = new Set(this.labelsOf(view, type).map((l) => l.name));
    for (let i = rules.length - 1; i >= 0; i -= 1) {
      const label = rules[i]?.label;
      if (label != null && names.has(label)) return i + 1;
    }
    return 0;
  }

  // ── Checks ─────────────────────────────────────────────────────────────────

  private checkName(raw: string): string {
    const name = raw.trim();
    if (name === '' || name.startsWith('*') || hasControl(name)) {
      throw invalid('a label needs a name, never starting with *');
    }
    return name;
  }

  private conditionsOf(pattern: string | null, identifiers: readonly string[]): RuleCondition[] {
    const text = pattern?.trim() ?? '';
    if (text.length > LABEL_PATTERN_MAX || hasControl(text)) {
      throw invalid(
        `a pattern is at most ${LABEL_PATTERN_MAX} characters, without control characters`,
      );
    }
    if (hasExclusion(text)) {
      throw invalid(
        'leaving addresses out with "!" is not offered here: list what the label is given to, or write the rule on the Labels page',
      );
    }
    const globs =
      text === ''
        ? []
        : text
            .split(',')
            .map((g) => g.trim())
            .filter((g) => g !== '');
    return [...globs, ...this.checkIdentifiers(identifiers)].map((glob) => ({
      field: NAME_FIELD,
      glob,
      negated: false,
    }));
  }

  // ── The sorting's answers ──────────────────────────────────────────────────

  private async save(actor: Actor, account: AccountRecord, draft: SortingDraft): Promise<void> {
    this.unwrap(await this.sorting.save(actor, account.id, draft));
  }

  private unwrap<T>(result: SortingResult<T>): T {
    if (result.ok) return result.value;
    throw this.errorOf(result);
  }

  private errorOf(refusal: SortingRefusal): ConnectError {
    if (refusal.reason === 'not-found') return new ConnectError('not-found');
    // The section never confirms: the refusal names the missions and sends to the Labels page.
    if (refusal.reason === 'held') {
      const names = refusal.missions.map((m) => `"${m.name}"`).join(', ');
      return invalid(
        `${names} ${refusal.missions.length === 1 ? 'picks' : 'pick'} this label: to delete it, take it out of them on the Labels page.`,
      );
    }
    return invalid(refusal.message);
  }
}
