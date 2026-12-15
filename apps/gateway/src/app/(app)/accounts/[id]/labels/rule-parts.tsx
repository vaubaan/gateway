'use client';

/**
 * The parts of the labels table that edit rules (`sorting-editor.tsx`): one rule's form, opened
 * from its label's row; every rule in its order, to drag or move ("Reorder rules"); and one
 * resource put in a label by hand, found by name among however many the account holds.
 */
import { useState } from 'react';

import { Button, Checkbox, Input, Select } from '@/components/ui';
import { SORTING_WORDS } from '@/lib/vocabulary';
import { RULE_FUTURES, type RuleCondition, type RuleFuture } from '@/lib/labels/sorting';
import { sortingRuleSentence } from '@/lib/labels/rule-sentence';
import type { SortingView } from '@/server/accounts/sorting-service';

import { moved, type Draft, type DraftRule } from './sorting-model';
import styles from './labels.styles';

interface Noun {
  readonly one: string;
  readonly other: string;
}

const NEW_LABEL = '__new__';
/** The "no label" choice of the by-hand picker. */
const NO_LABEL = '__none__';

/** Every rule in the order it is checked: dragged, or moved up and down. */
export function Reorder({
  draft,
  fields,
  other,
  labelName,
  dragged,
  onDrag,
  onRules,
}: {
  draft: Draft;
  fields: SortingView['fields'];
  other: string;
  labelName: (key: string | null) => string | null;
  dragged: number | null;
  onDrag: (index: number | null) => void;
  onRules: (rules: readonly DraftRule[]) => void;
}) {
  return (
    <div className={styles.reorder} data-testid="rules">
      <span className={styles.strong}>{SORTING_WORDS.reorderTitle}</span>
      <span className={styles.quiet}>{SORTING_WORDS.dragHint}</span>
      <ol className={styles.list}>
        {draft.rules.map((rule, index) => (
          <li
            key={rule.key}
            className={styles.reorderItem}
            data-testid="reorder-rule"
            draggable
            onDragStart={() => onDrag(index)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragged !== null) onRules(moved(draft.rules, dragged, index));
              onDrag(null);
            }}
          >
            <span className={styles.lineText}>
              {sortingRuleSentence(rule, labelName(rule.label), fields, other)}
            </span>
            <Button
              size="sm"
              variant="ghost"
              disabled={index === 0}
              onClick={() => onRules(moved(draft.rules, index, index - 1))}
            >
              {SORTING_WORDS.moveUp}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={index === draft.rules.length - 1}
              onClick={() => onRules(moved(draft.rules, index, index + 1))}
            >
              {SORTING_WORDS.moveDown}
            </Button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** One resource put in a label by hand, found by name among however many the account holds. */
export function ByHand({
  draft,
  resources,
  noun,
  onPlace,
}: {
  draft: Draft;
  resources: SortingView['resources'];
  noun: Noun;
  onPlace: (
    resource: { readonly ref: string; readonly name: string },
    label: string | null,
  ) => void;
}) {
  const [name, setName] = useState('');
  const [label, setLabel] = useState('');
  const resource = resources.find((r) => r.name === name.trim());
  const listId = 'by-hand-resources';
  return (
    <div className={styles.byHand} data-testid="place-by-hand">
      <span className={styles.quiet}>{SORTING_WORDS.byHand(noun.one)}</span>
      <Input
        size="sm"
        list={listId}
        aria-label={SORTING_WORDS.findOne(noun.one)}
        placeholder={SORTING_WORDS.findOne(noun.one)}
        value={name}
        className={styles.search}
        data-testid="place-resource"
        onChange={(e) => setName(e.target.value)}
      />
      <datalist id={listId}>
        {resources.map((r) => (
          <option key={r.ref} value={r.name} />
        ))}
      </datalist>
      <Select
        size="sm"
        aria-label={SORTING_WORDS.putIn}
        value={label}
        className={styles.select}
        data-testid="place-label"
        onChange={(e) => setLabel(e.target.value)}
      >
        <option value="">{SORTING_WORDS.putIn}…</option>
        {draft.labels.map((l) => (
          <option key={l.key} value={l.key}>
            {l.name || '…'}
          </option>
        ))}
        <option value={NO_LABEL}>{SORTING_WORDS.noLabelChoice}</option>
      </Select>
      <Button
        size="sm"
        disabled={resource === undefined || label === ''}
        data-testid="place-it"
        onClick={() => {
          if (!resource) return;
          onPlace(resource, label === NO_LABEL ? null : label);
          setName('');
          setLabel('');
        }}
      >
        {SORTING_WORDS.putIt}
      </Button>
    </div>
  );
}

/** One rule edited in place: its label, AND or OR, its conditions, what becomes of new ones. */
export function RuleForm({
  rule,
  draft,
  fields,
  onChange,
  onNewLabel,
  onRemove,
}: {
  rule: DraftRule;
  draft: Draft;
  fields: SortingView['fields'];
  onChange: (change: Partial<DraftRule>) => void;
  onNewLabel: (name: string) => void;
  onRemove: () => void;
}) {
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const setCondition = (index: number, change: Partial<RuleCondition>) =>
    onChange({
      conditions: rule.conditions.map((c, i) => (i === index ? { ...c, ...change } : c)),
    });

  return (
    <div className={styles.ruleForm} data-testid="rule-form">
      <div className={styles.ruleLine}>
        <Select
          size="sm"
          aria-label="AND or OR"
          value={rule.operator}
          className={styles.select}
          onChange={(e) => onChange({ operator: e.target.value === 'and' ? 'and' : 'or' })}
          data-testid="rule-operator"
        >
          <option value="or">{SORTING_WORDS.operator.or}</option>
          <option value="and">{SORTING_WORDS.operator.and}</option>
        </Select>
        <span className={styles.quiet}>{SORTING_WORDS.putIn}</span>
        <Select
          size="sm"
          aria-label={SORTING_WORDS.putIn}
          value={creating ? NEW_LABEL : (rule.label ?? '')}
          className={styles.select}
          data-testid="rule-label"
          onChange={(e) => {
            if (e.target.value === NEW_LABEL) {
              setCreating(true);
              return;
            }
            setCreating(false);
            onChange({ label: e.target.value === '' ? null : e.target.value });
          }}
        >
          {draft.labels.map((l) => (
            <option key={l.key} value={l.key}>
              {l.name || '…'}
            </option>
          ))}
          <option value="">{SORTING_WORDS.noLabelChoice}</option>
          <option value={NEW_LABEL}>{SORTING_WORDS.newLabelChoice}</option>
        </Select>
        {creating && (
          <>
            <Input
              size="sm"
              aria-label={SORTING_WORDS.newLabelName}
              value={newName}
              className={styles.labelName}
              onChange={(e) => setNewName(e.target.value)}
              data-testid="rule-new-label"
            />
            <Button
              size="sm"
              disabled={newName.trim() === ''}
              onClick={() => {
                onNewLabel(newName.trim());
                setCreating(false);
                setNewName('');
              }}
            >
              {SORTING_WORDS.close}
            </Button>
          </>
        )}
        <Button size="sm" variant="danger" onClick={onRemove} data-testid="rule-remove">
          {SORTING_WORDS.removeRule}
        </Button>
      </div>
      <ul className={styles.list}>
        {rule.conditions.map((condition, index) => {
          const field = fields.find((f) => f.name === condition.field);
          return (
            <li key={index} className={styles.ruleLine} data-testid="rule-condition">
              <Select
                size="sm"
                aria-label="Field"
                value={condition.field}
                className={styles.select}
                onChange={(e) => setCondition(index, { field: e.target.value, glob: '' })}
              >
                {fields.map((f) => (
                  <option key={f.name} value={f.name}>
                    {f.word}
                  </option>
                ))}
              </Select>
              <Checkbox
                checked={condition.negated}
                onChange={(e) => setCondition(index, { negated: e.target.checked })}
              >
                {SORTING_WORDS.not}
              </Checkbox>
              {field?.values ? (
                <Select
                  size="sm"
                  aria-label="Value"
                  value={condition.glob}
                  className={styles.select}
                  onChange={(e) => setCondition(index, { glob: e.target.value })}
                >
                  <option value="">…</option>
                  {field.values.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  size="sm"
                  aria-label="Value"
                  value={condition.glob}
                  placeholder="main, release/*"
                  className={styles.glob}
                  onChange={(e) => setCondition(index, { glob: e.target.value })}
                  data-testid="rule-glob"
                />
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  onChange({ conditions: rule.conditions.filter((_, i) => i !== index) })
                }
              >
                {SORTING_WORDS.remove}
              </Button>
            </li>
          );
        })}
      </ul>
      <div className={styles.ruleLine}>
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            onChange({
              conditions: [
                ...rule.conditions,
                { field: fields[0]?.name ?? 'name', glob: '', negated: false },
              ],
            })
          }
        >
          {SORTING_WORDS.addCondition}
        </Button>
        <span className={styles.quiet}>{SORTING_WORDS.future}:</span>
        <Select
          size="sm"
          aria-label={SORTING_WORDS.future}
          value={rule.future}
          className={styles.select}
          onChange={(e) => onChange({ future: e.target.value as RuleFuture })}
          data-testid="rule-future"
        >
          {RULE_FUTURES.map((future) => (
            <option key={future} value={future}>
              {SORTING_WORDS.futureChoice[future]}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}
