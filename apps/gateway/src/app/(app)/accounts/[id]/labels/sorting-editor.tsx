'use client';

/**
 * An account's ordered rules and its labels, rules first, for its owners (spec §4.2, the
 * account screen; risk model §4.7, "A label edited in place"; intent "Sort what my account
 * holds into labels").
 *
 * Above the rules, the count of resources in "no label". Each rule reads back as a sentence
 * with what it catches, a rule earlier ones shadow is warned; a rule is edited in place, moved
 * by dragging or by Move up / Move down. The labels follow, each renamed in place. Nothing is
 * written until "Save": every change first reads back, from the server, which resources move
 * and which missions that reaches; a label left out asks to be taken out of the missions that
 * pick it. A rename keeps the label, so its missions keep it, and nothing warns that they
 * break. The save carries the revision the preview was computed on: if another owner saved in
 * between, the server refuses it and the page says to reload. Each label's rights follow, one
 * panel per label ("account" first, "open" last), saved with the rest (`label-rights.tsx`).
 */
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Button, Callout, Checkbox, Input, Radio, Select } from '@/components/ui';
import { postJson, putJson } from '@/lib/http/post-json';
import { SORTING_WORDS } from '@/lib/vocabulary';
import { RULE_FUTURES, type RuleCondition, type RuleFuture } from '@/lib/labels/sorting';
import type { SortingPreviewView, SortingView } from '@/server/accounts/sorting-service';

import {
  bodyOf,
  draftOf,
  isChanged,
  moved,
  problemOf,
  withPreset,
  withResourcePlaced,
  type Draft,
  type DraftRule,
} from './sorting-model';
import { LabelRights } from './label-rights';
import { sortingRuleSentence } from '@/lib/labels/rule-sentence';
import styles from './labels.styles';

interface Noun {
  readonly one: string;
  readonly other: string;
}

const NEW_LABEL = '__new__';
/** The "no label" choice of the by-hand picker; the empty value is its prompt. */
const NO_LABEL = '__none__';

export function SortingEditor({
  view,
  sortingUrl,
  noun,
}: {
  view: SortingView;
  /** `/api/accounts/<id>/sorting`. */
  sortingUrl: string;
  noun: Noun;
}) {
  const router = useRouter();
  const saved = useMemo(() => draftOf(view), [view]);
  const [draft, setDraft] = useState<Draft>(saved);
  const [editing, setEditing] = useState<string | null>(null);
  const [preview, setPreview] = useState<SortingPreviewView | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [dragged, setDragged] = useState<number | null>(null);
  // The preset the owner picked on an account with no rule; none is picked at first.
  const [picked, setPicked] = useState<string | null>(null);
  const counter = useRef(0);

  // A new view (after a save, or a reload) is the new starting point.
  useEffect(() => {
    setDraft(saved);
    setPreview(null);
    setEditing(null);
    setConfirm(false);
    setPicked(null);
  }, [saved]);

  const changed = isChanged(draft, saved);
  const rightsChanged =
    JSON.stringify(bodyOf(draft, '').rights) !== JSON.stringify(bodyOf(saved, '').rights);
  const problem = changed ? problemOf(draft) : null;

  // Every change is read back by the server, a moment after the owner stops typing.
  useEffect(() => {
    if (!changed || problem !== null) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreviewing(true);
    const timer = setTimeout(() => {
      void postJson(`${sortingUrl}/preview`, bodyOf(draft, view.revision)).then((answer) => {
        if (cancelled) return;
        setPreviewing(false);
        if (answer.ok) {
          setPreview(answer.body as SortingPreviewView);
          setError(null);
        } else {
          setPreview(null);
          setError(answer.message);
        }
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [draft, changed, problem, sortingUrl, view.revision]);

  const labelName = (key: string | null): string | null =>
    key === null ? null : (draft.labels.find((l) => l.key === key)?.name ?? null);
  const setRules = (rules: readonly DraftRule[]) => setDraft((d) => ({ ...d, rules }));
  const updateRule = (key: string, change: Partial<DraftRule>) =>
    setRules(draft.rules.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const newKey = (prefix: string): string => `${prefix}:new:${(counter.current += 1)}`;

  const baseMoved = preview !== null && preview.revision !== view.revision;
  const deleting = preview?.deleting.filter((d) => d.missions.length > 0) ?? [];
  const canSave =
    changed &&
    problem === null &&
    preview !== null &&
    !previewing &&
    !baseMoved &&
    (deleting.length === 0 || confirm);

  async function save() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    const answer = await putJson(sortingUrl, bodyOf(draft, preview.revision, confirm));
    setBusy(false);
    if (answer.ok) {
      setDone(true);
      router.refresh();
      return;
    }
    setError(answer.message);
  }

  /** A validator's yes or no for a resource a rule's "ask a validator" held out. */
  async function answerHeld(ref: string, yes: boolean) {
    setBusy(true);
    setError(null);
    const answer = await postJson(`${sortingUrl}/held`, { resource: ref, yes });
    setBusy(false);
    if (answer.ok) {
      router.refresh();
      return;
    }
    setError(answer.message);
  }

  function addRule() {
    const key = newKey('rule');
    const firstField = view.fields[0]?.name ?? 'name';
    setRules([
      ...draft.rules,
      {
        key,
        label: draft.labels[0]?.key ?? null,
        operator: 'or',
        future: 'auto',
        conditions: [{ field: firstField, glob: '', negated: false }],
      },
    ]);
    setEditing(key);
    setDone(false);
  }

  function addLabel(name = ''): string {
    const key = newKey('label');
    setDraft((d) => ({ ...d, labels: [...d.labels, { key, id: null, name }] }));
    setDone(false);
    return key;
  }

  const noLabel = changed && preview ? preview.no_label : view.no_label;

  return (
    <div className={styles.panel} data-testid="sorting-editor">
      <p className={noLabel > 0 ? styles.noLabelLoud : styles.quiet} data-testid="no-label-count">
        {noLabel > 0
          ? SORTING_WORDS.noLabel(noLabel, noun.one, noun.other)
          : SORTING_WORDS.everyPlaced(noun.other)}
      </p>
      {noLabel > 0 && (
        <div className={styles.actions}>
          <Button size="sm" onClick={addRule} data-testid="rule-for-no-label">
            {SORTING_WORDS.ruleForNoLabel(noun.other)}
          </Button>
        </div>
      )}

      {view.rules.length === 0 && view.presets.length > 0 && (
        <section className={styles.block} aria-labelledby="presets-title" data-testid="presets">
          <h2 id="presets-title" className={styles.head}>
            {SORTING_WORDS.presetsTitle}
          </h2>
          <p className={styles.quiet}>{SORTING_WORDS.presetsLede}</p>
          <div className={styles.choices}>
            {view.presets.map((preset) => (
              <Radio
                key={preset.id}
                name="preset"
                checked={picked === preset.id}
                data-testid={`preset-${preset.id}`}
                onChange={() => {
                  setPicked(preset.id);
                  setDone(false);
                  setEditing(null);
                  setDraft(withPreset(saved, preset, () => newKey('label')));
                }}
              >
                <span className={styles.strong}>{preset.title}</span>{' '}
                <span className={styles.quiet}>{preset.why}</span>
              </Radio>
            ))}
            <Radio
              name="preset"
              checked={picked === null}
              data-testid="preset-none"
              onChange={() => {
                setPicked(null);
                setDraft(saved);
              }}
            >
              {SORTING_WORDS.presetNone}
            </Radio>
          </div>
        </section>
      )}

      <section className={styles.block} aria-labelledby="rules-title">
        <h2 id="rules-title" className={styles.head}>
          {SORTING_WORDS.rulesTitle}
        </h2>
        {draft.rules.length === 0 ? (
          <p className={styles.quiet}>{SORTING_WORDS.noRuleYet}</p>
        ) : (
          <>
            <p className={styles.quiet}>{SORTING_WORDS.dragHint}</p>
            <ol className={styles.list} data-testid="rules">
              {draft.rules.map((rule, index) => {
                const counted = changed ? (preview?.rules[index] ?? null) : view.rules[index];
                const sentence = sortingRuleSentence(
                  rule,
                  labelName(rule.label),
                  view.fields,
                  noun.other,
                );
                return (
                  <li
                    key={rule.key}
                    className={styles.rule}
                    data-testid="rule"
                    draggable={editing === null}
                    onDragStart={() => setDragged(index)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragged !== null) setRules(moved(draft.rules, dragged, index));
                      setDragged(null);
                    }}
                  >
                    <div className={styles.line}>
                      <span className={styles.strong}>{SORTING_WORDS.ruleNumber(index + 1)}</span>
                      <span className={styles.lineText} data-testid="rule-sentence">
                        {sentence}
                      </span>
                      {counted && (
                        <span
                          className={counted.shadowed ? styles.error : styles.quiet}
                          data-testid="rule-catches"
                        >
                          {counted.shadowed
                            ? SORTING_WORDS.shadowed
                            : SORTING_WORDS.catches(counted.catches)}
                        </span>
                      )}
                      <span className={styles.actions}>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditing(editing === rule.key ? null : rule.key)}
                        >
                          {editing === rule.key ? SORTING_WORDS.close : SORTING_WORDS.edit}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={index === 0}
                          onClick={() => setRules(moved(draft.rules, index, index - 1))}
                        >
                          {SORTING_WORDS.moveUp}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={index === draft.rules.length - 1}
                          onClick={() => setRules(moved(draft.rules, index, index + 1))}
                        >
                          {SORTING_WORDS.moveDown}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => setRules(draft.rules.filter((r) => r.key !== rule.key))}
                        >
                          {SORTING_WORDS.remove}
                        </Button>
                      </span>
                    </div>
                    {editing === rule.key && (
                      <RuleForm
                        rule={rule}
                        draft={draft}
                        fields={view.fields}
                        onChange={(change) => {
                          setDone(false);
                          updateRule(rule.key, change);
                        }}
                        onNewLabel={(name) => updateRule(rule.key, { label: addLabel(name) })}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        )}
        <div className={styles.actions}>
          <Button size="sm" onClick={addRule} data-testid="add-rule">
            {SORTING_WORDS.addRule}
          </Button>
        </div>
      </section>

      <section className={styles.block} aria-labelledby="labels-title">
        <h2 id="labels-title" className={styles.head}>
          {SORTING_WORDS.labelsTitle}
        </h2>
        <ul className={styles.list} data-testid="labels">
          {draft.labels.map((label) => {
            const live = view.labels.find((l) => l.id === label.id);
            const named = draft.rules.some((r) => r.label === label.key);
            return (
              <li key={label.key} className={styles.line} data-testid="label">
                <Input
                  size="sm"
                  aria-label={SORTING_WORDS.rename}
                  value={label.name}
                  className={styles.labelName}
                  onChange={(e) => {
                    setDone(false);
                    const name = e.target.value;
                    setDraft((d) => ({
                      ...d,
                      labels: d.labels.map((l) => (l.key === label.key ? { ...l, name } : l)),
                    }));
                  }}
                />
                <span className={styles.lineText} data-testid="label-holds">
                  {live
                    ? `${SORTING_WORDS.resourcesIn(live.resources, noun.one, noun.other)} · ${SORTING_WORDS.pickedBy(live.missions.map((m) => m.name))}`
                    : ''}
                </span>
                {live?.suggested_name && label.name === live.name ? (
                  <Button
                    size="sm"
                    data-testid="label-suggestion"
                    onClick={() => {
                      setDone(false);
                      const name = live.suggested_name ?? label.name;
                      setDraft((d) => ({
                        ...d,
                        labels: d.labels.map((l) => (l.key === label.key ? { ...l, name } : l)),
                      }));
                    }}
                  >
                    {SORTING_WORDS.suggestedName(live.suggested_name)}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="danger"
                  disabled={named}
                  title={named ? SORTING_WORDS.namedByRule : undefined}
                  onClick={() =>
                    setDraft((d) => ({ ...d, labels: d.labels.filter((l) => l.key !== label.key) }))
                  }
                >
                  {SORTING_WORDS.remove}
                </Button>
              </li>
            );
          })}
        </ul>
        <div className={styles.actions}>
          <Button size="sm" onClick={() => addLabel()} data-testid="add-label">
            {SORTING_WORDS.addLabel}
          </Button>
        </div>
        {view.single_resource ? null : (
          <p className={styles.quiet}>{SORTING_WORDS.builtinAccount}</p>
        )}
        <p className={styles.quiet}>{SORTING_WORDS.builtinOpen}</p>
      </section>

      <section className={styles.block} aria-labelledby="rights-title">
        <h2 id="rights-title" className={styles.head}>
          {SORTING_WORDS.rightsTitle}
        </h2>
        <p className={styles.quiet}>{SORTING_WORDS.rightsLede}</p>
        {[
          // One resource: a call naming nothing is a call on it, and "account" is not shown.
          ...(view.single_resource ? [] : [{ key: '*account', word: 'account' }]),
          ...draft.labels.map((l) => ({ key: l.key, word: l.name.trim() || '…' })),
          { key: '*open', word: 'open' },
        ].map(({ key, word }) => (
          <LabelRights
            key={key}
            labelKey={key}
            word={word}
            rights={draft.rights}
            catalog={view.catalog}
            onChange={(rights) => {
              setDone(false);
              setDraft((d) => ({ ...d, rights }));
            }}
          />
        ))}
      </section>

      <section className={styles.block} aria-labelledby="resources-title">
        <h2 id="resources-title" className={styles.head}>
          {SORTING_WORDS.resourcesTitle(noun.other)}
        </h2>
        <ul className={styles.list} data-testid="sorted-resources">
          {view.resources.map((r) => (
            <li
              key={r.ref}
              id={`held-${encodeURIComponent(r.ref)}`}
              className={styles.line}
              data-testid="sorted-resource"
            >
              <span className={styles.strong}>{r.name}</span>
              <span className={styles.lineText} data-testid="sorted-resource-place">
                {r.held !== null && r.label === null
                  ? SORTING_WORDS.held(r.held.state, r.held.rule)
                  : r.label === null
                    ? SORTING_WORDS.noLabelChoice
                    : `${r.label} · ${SORTING_WORDS.caughtBy(r.rule ?? 0)}`}
              </span>
              <span className={styles.actions}>
                {r.held?.state === 'asked' && r.label === null && view.may_answer_held && (
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy}
                      onClick={() => void answerHeld(r.ref, true)}
                      data-testid="held-yes"
                    >
                      {SORTING_WORDS.heldYes(r.held.label)}
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void answerHeld(r.ref, false)}
                      data-testid="held-no"
                    >
                      {SORTING_WORDS.heldNo}
                    </Button>
                  </>
                )}
                <Select
                  size="sm"
                  value=""
                  aria-label={SORTING_WORDS.placeByHand(r.name)}
                  data-testid="place-by-hand"
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === '') return;
                    setDone(false);
                    setEditing(null);
                    setDraft((d) =>
                      withResourcePlaced(d, r, value === NO_LABEL ? null : value, newKey('rule')),
                    );
                  }}
                >
                  <option value="">{SORTING_WORDS.putInByHand}</option>
                  {draft.labels.map((l) => (
                    <option key={l.key} value={l.key}>
                      {l.name || '…'}
                    </option>
                  ))}
                  <option value={NO_LABEL}>{SORTING_WORDS.noLabelChoice}</option>
                </Select>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {(changed || done || error !== null) && (
        <section className={styles.editor} aria-live="polite" data-testid="sorting-changes">
          <h2 className={styles.editorTitle}>{SORTING_WORDS.changesTitle}</h2>
          {done && !changed && <p className={styles.readBack}>{SORTING_WORDS.saved}</p>}
          {problem !== null && <p className={styles.error}>{problem}</p>}
          {changed && problem === null && previewing && (
            <p className={styles.quiet}>{SORTING_WORDS.previewing}</p>
          )}
          {changed && preview !== null && !previewing && <Changes preview={preview} />}
          {changed && rightsChanged && (
            <p className={styles.readBack} data-testid="rights-changed">
              {SORTING_WORDS.rightsChanged}
            </p>
          )}
          {baseMoved && (
            <Callout
              tone="warning"
              action={
                <Button size="sm" onClick={() => router.refresh()}>
                  {SORTING_WORDS.reload}
                </Button>
              }
            >
              {SORTING_WORDS.baseMoved}
            </Callout>
          )}
          {deleting.length > 0 && (
            <Checkbox
              checked={confirm}
              onChange={(e) => setConfirm(e.target.checked)}
              data-testid="confirm-delete"
            >
              {SORTING_WORDS.confirmDelete}
            </Checkbox>
          )}
          {error !== null && (
            <p className={styles.error} role="alert" data-testid="sorting-error">
              {error}
            </p>
          )}
          {changed && (
            <div className={styles.actions}>
              <Button
                variant="primary"
                disabled={!canSave}
                loading={busy}
                onClick={save}
                data-testid="save-sorting"
              >
                {SORTING_WORDS.save}
              </Button>
              <Button variant="ghost" onClick={() => setDraft(saved)}>
                {SORTING_WORDS.discard}
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** What a change moves, the missions it reaches, the labels it deletes. */
function Changes({ preview }: { preview: SortingPreviewView }) {
  return (
    <>
      {preview.moves.length === 0 ? (
        <p className={styles.quiet}>{SORTING_WORDS.nothingMoves}</p>
      ) : (
        <ul className={styles.list} data-testid="sorting-moves">
          {preview.moves.map((m) => (
            <li key={m.ref} className={styles.readBack}>
              {m.from === null
                ? SORTING_WORDS.moveIn(m.name, m.to ?? SORTING_WORDS.noLabelChoice)
                : m.to === null
                  ? SORTING_WORDS.moveOut(m.name, m.from)
                  : SORTING_WORDS.moveAcross(m.name, m.from, m.to)}
            </li>
          ))}
        </ul>
      )}
      <p className={styles.readBack} data-testid="sorting-reaches">
        {preview.missions.length === 0
          ? SORTING_WORDS.reachesNone
          : SORTING_WORDS.reaches(preview.missions.map((m) => m.name))}
      </p>
      {preview.deleting.map((d) => (
        <p key={d.name} className={styles.readBack} data-testid="sorting-deleting">
          {SORTING_WORDS.deleting(
            d.name,
            d.missions.map((m) => m.name),
          )}
        </p>
      ))}
    </>
  );
}

/** One rule edited in place: its label, AND or OR, its conditions, what becomes of new ones. */
function RuleForm({
  rule,
  draft,
  fields,
  onChange,
  onNewLabel,
}: {
  rule: DraftRule;
  draft: Draft;
  fields: SortingView['fields'];
  onChange: (change: Partial<DraftRule>) => void;
  onNewLabel: (name: string) => void;
}) {
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const setCondition = (index: number, change: Partial<RuleCondition>) =>
    onChange({
      conditions: rule.conditions.map((c, i) => (i === index ? { ...c, ...change } : c)),
    });

  return (
    <div className={styles.editor} data-testid="rule-form">
      <label className={styles.ruleLine}>
        <span>{SORTING_WORDS.putIn}</span>
        <Select
          size="sm"
          value={creating ? NEW_LABEL : (rule.label ?? '')}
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
      </label>
      {creating && (
        <div className={styles.ruleLine}>
          <Input
            size="sm"
            aria-label={SORTING_WORDS.newLabelName}
            value={newName}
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
        </div>
      )}
      <Select
        size="sm"
        aria-label="AND or OR"
        value={rule.operator}
        onChange={(e) => onChange({ operator: e.target.value === 'and' ? 'and' : 'or' })}
        data-testid="rule-operator"
      >
        <option value="or">{SORTING_WORDS.operator.or}</option>
        <option value="and">{SORTING_WORDS.operator.and}</option>
      </Select>
      <ul className={styles.list}>
        {rule.conditions.map((condition, index) => {
          const field = fields.find((f) => f.name === condition.field);
          return (
            <li key={index} className={styles.ruleLine} data-testid="rule-condition">
              <Select
                size="sm"
                aria-label="Field"
                value={condition.field}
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
      <div className={styles.actions}>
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
      </div>
      <label className={styles.ruleLine}>
        {SORTING_WORDS.future}:{' '}
        <Select
          size="sm"
          aria-label={SORTING_WORDS.future}
          value={rule.future}
          onChange={(e) => onChange({ future: e.target.value as RuleFuture })}
          data-testid="rule-future"
        >
          {RULE_FUTURES.map((future) => (
            <option key={future} value={future}>
              {SORTING_WORDS.futureChoice[future]}
            </option>
          ))}
        </Select>
      </label>
    </div>
  );
}
