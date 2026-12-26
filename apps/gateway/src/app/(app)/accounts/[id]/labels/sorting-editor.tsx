'use client';

/**
 * The labels of an account on its page, for its users (spec §4.2, the account screen; risk
 * model §4.7, "A label edited in place"; intents "Sort what my account holds into labels",
 * "Tighten what the move to labels left open, on a large account").
 *
 * Two sections, then a save bar that stays in view:
 * - "Labels and the rules that fill them": one row per label, in the order of the rules that
 *   fill it (the rules are checked top to bottom, so no rule has a number), with what it holds
 *   now and the missions that pick it. A row's "Edit" opens its name and its rules in place;
 *   "Reorder rules" lists every rule in its order, to drag or move. Under the table, what no
 *   rule places, and a resource put in a label by hand.
 * - "What an agent may do on each label": a card per label (`label-rights.tsx`).
 *
 * Nothing is written until "Save": every change first reads back, from the server, which
 * resources move and which missions that reaches; a label left out asks to be taken out of the
 * missions that pick it. The save carries the revision the preview was computed on: if another
 * user saved in between, the server refuses it and the bar says to reload.
 */
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Button, Callout, Checkbox, Input, LabelTag, Radio, Select } from '@/components/ui';
import { postJson, putJson } from '@/lib/http/post-json';
import { SORTING_WORDS } from '@/lib/vocabulary';
import { ruleTestText } from '@/lib/labels/rule-sentence';
import type {
  SortingFieldView,
  SortingPreviewView,
  SortingView,
} from '@/server/accounts/sorting-service';

import {
  changeCount,
  draftOf,
  isChanged,
  labelRows,
  problemOf,
  rightsChangedLabels,
  bodyOf,
  withPreset,
  placeableByHand,
  withResourcePlaced,
  type Draft,
  type DraftRule,
  type LabelRow,
} from './sorting-model';
import { LabelRights } from './label-rights';
import { ByHand, Reorder, RuleForm } from './rule-parts';
import styles from './labels.styles';

interface Noun {
  readonly one: string;
  readonly other: string;
}

/** The names a cell of "in it now" shows before "and N more". */
const NAMES_SHOWN = 3;

export function SortingEditor({
  view,
  sortingUrl,
  noun,
  unread = [],
  labelItems = {},
  labelsHead,
  labelsNote,
  children,
}: {
  view: SortingView;
  /** `/api/accounts/<id>/sorting`. */
  sortingUrl: string;
  noun: Noun;
  /**
   * The types whose list the service refused at the last discovery, in their plural word: the
   * count then never says every item is in a label (`DiscoveryRecord.unread`).
   */
  unread?: readonly string[];
  /**
   * Each label's resources, drawn in its card under its head, by the saved label's name (`*root`
   * for the built-in one): the account page renders them (`LabelItems`).
   */
  labelItems?: Readonly<Record<string, React.ReactNode>>;
  /** Drawn at the head of the labels table: "Updated … Refresh". */
  labelsHead?: React.ReactNode;
  /** Drawn under the labels table: a list the service refused at the last refresh. */
  labelsNote?: React.ReactNode;
  /** Drawn after the rights, before the save bar: the connect flow's end. */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const saved = useMemo(() => draftOf(view), [view]);
  const [draft, setDraft] = useState<Draft>(saved);
  // The row whose name and rules are open, by label key (`''` for the rules to no label).
  const [editing, setEditing] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [preview, setPreview] = useState<SortingPreviewView | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [dragged, setDragged] = useState<number | null>(null);
  // The preset a user picked on an account with no rule; none is picked at first.
  const [picked, setPicked] = useState<string | null>(null);
  // The rights cards unfolded, by label key: the first label's at first.
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(
    () => new Set(saved.labels.slice(0, 1).map((l) => l.key)),
  );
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
  const count = changeCount(draft, saved);
  const problem = changed ? problemOf(draft, view.account.levels) : null;

  // Every change is read back by the server, a moment after a user stops typing.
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
  const setRules = (rules: readonly DraftRule[]) => {
    setDone(false);
    setDraft((d) => ({ ...d, rules }));
  };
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

  function newRule(label: string | null): DraftRule {
    return {
      key: newKey('rule'),
      label,
      operator: 'or',
      conditions: [{ field: view.fields[0]?.name ?? 'name', glob: '', negated: false }],
    };
  }

  function addLabelAndRule() {
    const key = newKey('label');
    setDone(false);
    setDraft((d) => ({
      ...d,
      labels: [...d.labels, { key, id: null, name: '' }],
      rules: [...d.rules, newRule(key)],
    }));
    setEditing(key);
  }

  function addLabel(name: string): string {
    const key = newKey('label');
    setDraft((d) => ({ ...d, labels: [...d.labels, { key, id: null, name }] }));
    setDone(false);
    return key;
  }

  const setLabelName = (key: string, name: string) => {
    setDone(false);
    setDraft((d) => ({
      ...d,
      labels: d.labels.map((l) => (l.key === key ? { ...l, name } : l)),
    }));
  };

  const setLabelLevel = (key: string, level: string | null) => {
    setDone(false);
    setDraft((d) => ({
      ...d,
      labels: d.labels.map((l) => (l.key === key ? { ...l, level } : l)),
    }));
  };

  /** How a row's label reads: root by the plugin's word ("account", "team"). */
  const wordOfRow = (row: LabelRow) =>
    row.builtin === null ? row.name.trim() || '…' : view.account.root_word;
  /** The level of a row's label (`scopeOfLabel`): root's, a set one; `null`: its grant's. */
  const levelOfRow = (row: LabelRow): string | null =>
    row.builtin === 'root' ? 'root' : (draft.labels.find((l) => l.key === row.key)?.level ?? null);
  const rows = labelRows(draft);
  const unsorted = changed && preview ? preview.unsorted : view.unsorted;
  const noLabel = unsorted.reduce((n, u) => n + u.count, 0);
  /** A type's count in the service's words; the account's noun on a one-type account. */
  const wordsOfType = (u: { readonly level: string | null; readonly count: number }) => {
    const type = view.account.levels.find((l) => l.name === u.level);
    return { count: u.count, one: type?.word ?? noun.one, other: type?.other ?? noun.other };
  };
  const unplaced = view.resources.filter((r) => r.label === null);
  const catchesOf = (index: number) =>
    changed ? (preview?.rules[index] ?? null) : (view.rules[index] ?? null);
  const liveOf = (key: string | null) => {
    const id = draft.labels.find((l) => l.key === key)?.id;
    if (key === '*root') return view.labels.find((l) => l.builtin === 'root');
    return id ? view.labels.find((l) => l.id === id) : undefined;
  };
  const holdsOf = (row: LabelRow): readonly string[] => {
    if (row.builtin === 'root') return [SORTING_WORDS.rootHolds(noun.one, view.account.root_word)];
    const name = liveOf(row.key)?.name;
    return name === undefined
      ? []
      : view.resources.filter((r) => r.label === name).map((r) => r.name);
  };
  const missionsOf = (key: string | null): string => {
    const names = (liveOf(key)?.missions ?? []).map((m) => m.name);
    return names.length === 0 ? SORTING_WORDS.noMission : names.join(', ');
  };
  // The missions a save reaches: those the moves reach, and those picking a label whose rights
  // change (the preview reads the moves only).
  const reached = [
    ...new Set([
      ...(preview?.missions ?? []).map((m) => m.name),
      ...rightsChangedLabels(draft, saved).flatMap((key) =>
        (liveOf(key)?.missions ?? []).map((m) => m.name),
      ),
    ]),
  ];
  // The rights cards: each label in the table's order, then root.
  const cards = rows.flatMap((row) =>
    row.key === null ? [] : [{ key: row.key, word: wordOfRow(row), row }],
  );

  return (
    <div className={styles.page} data-testid="sorting-editor">
      {view.rules.length === 0 && view.presets.length > 0 && (
        <section className={styles.section} aria-labelledby="presets-title" data-testid="presets">
          <h2 id="presets-title" className={styles.sectionTitle}>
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

      <section
        id="labels"
        className={styles.section}
        aria-labelledby="labels-title"
        data-testid="account-labels"
      >
        <div className={styles.sectionHead}>
          <h2 id="labels-title" className={styles.sectionTitle}>
            {SORTING_WORDS.labelsTitle}
          </h2>
          <span className={styles.quiet}>{SORTING_WORDS.labelsLede(noun.one)}</span>
          {labelsHead && <span className={styles.quiet}>{labelsHead}</span>}
        </div>
        <div className={styles.box}>
          <div className={`${styles.grid} ${styles.tableHead}`} aria-hidden="true">
            <span>{SORTING_WORDS.columnLabel}</span>
            <span>{SORTING_WORDS.columnRule}</span>
            <span>{SORTING_WORDS.columnHolds(noun.other)}</span>
            <span>{SORTING_WORDS.columnMissions}</span>
            <span />
          </div>
          <ul className={styles.list} data-testid="labels">
            {rows.map((row) => {
              const rowKey = row.key ?? '';
              const holds = holdsOf(row);
              const live = liveOf(row.key);
              const open = editing === rowKey;
              return (
                <li
                  key={rowKey}
                  // A saved label's key is its id: `#label-<id>` (the Correspondents section's links).
                  id={row.builtin === null && row.key !== null ? `label-${row.key}` : undefined}
                  data-testid="label"
                  data-label={row.builtin ?? row.name}
                >
                  <div className={`${styles.grid} ${styles.row}`}>
                    <span>
                      {row.key === null ? (
                        <LabelTag name={null} />
                      ) : (
                        <LabelTag name={wordOfRow(row)} />
                      )}
                    </span>
                    <span className={styles.ruleText} data-testid="label-rules">
                      {row.builtin === 'root' ? (
                        <>
                          <span className={styles.ruleText}>
                            {SORTING_WORDS.accountRule(noun.one)}
                          </span>
                          <span className={styles.ruleMeta}>{SORTING_WORDS.accountMeta}</span>
                        </>
                      ) : row.rules.length === 0 ? (
                        <span className={styles.ruleMeta}>{SORTING_WORDS.noRuleFills}</span>
                      ) : (
                        row.rules.map((index) => {
                          const rule = draft.rules[index]!;
                          const counted = catchesOf(index);
                          const undecidable = undecidableText(rule.conditions, view.fields);
                          return (
                            <span key={rule.key} className={styles.ruleText} data-testid="rule">
                              <span className={styles.ruleText} data-testid="rule-sentence">
                                {ruleTestText(rule, view.fields, noun.one)}
                              </span>
                              {undecidable !== null ? (
                                <span className={styles.ruleMetaBad} data-testid="rule-undecidable">
                                  {undecidable}
                                </span>
                              ) : (
                                <span
                                  className={
                                    counted?.shadowed ? styles.ruleMetaBad : styles.ruleMeta
                                  }
                                  data-testid="rule-catches"
                                >
                                  {counted &&
                                    (counted.shadowed
                                      ? SORTING_WORDS.shadowed
                                      : SORTING_WORDS.catches(counted.catches))}
                                </span>
                              )}
                            </span>
                          );
                        })
                      )}
                    </span>
                    <span className={styles.holds} data-testid="label-holds">
                      {holds.length === 0
                        ? SORTING_WORDS.nothingIn
                        : [
                            holds.slice(0, NAMES_SHOWN).join(', '),
                            holds.length > NAMES_SHOWN
                              ? SORTING_WORDS.andMore(holds.length - NAMES_SHOWN)
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' ')}
                    </span>
                    <span className={styles.missions} data-testid="label-missions">
                      {row.key === null ? '' : missionsOf(row.key)}
                    </span>
                    <span className={styles.rowEnd}>
                      {row.builtin === null && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-expanded={open}
                          data-testid="label-edit"
                          onClick={() => setEditing(open ? null : rowKey)}
                        >
                          {open ? SORTING_WORDS.close : SORTING_WORDS.edit}
                        </Button>
                      )}
                    </span>
                  </div>
                  {open && (
                    <div className={styles.rowEditor} data-testid="label-editor">
                      {row.key !== null && (
                        <div className={styles.ruleLine}>
                          <Input
                            size="sm"
                            aria-label={SORTING_WORDS.rename}
                            value={row.name}
                            className={styles.labelName}
                            data-testid="label-name"
                            onChange={(e) => setLabelName(row.key!, e.target.value)}
                          />
                          {row.builtin === null && view.account.levels.length > 1 ? (
                            <Select
                              size="sm"
                              aria-label={SORTING_WORDS.labelLevel}
                              value={levelOfRow(row) ?? ''}
                              data-testid="label-level"
                              onChange={(e) => setLabelLevel(row.key!, e.target.value || null)}
                            >
                              <option value="">{SORTING_WORDS.labelLevel}…</option>
                              {view.account.levels.map((level) => (
                                <option key={level.name} value={level.name}>
                                  {level.word}
                                </option>
                              ))}
                            </Select>
                          ) : null}
                          {live?.suggested_name && row.name === live.name ? (
                            <Button
                              size="sm"
                              data-testid="label-suggestion"
                              onClick={() =>
                                setLabelName(row.key!, live.suggested_name ?? row.name)
                              }
                            >
                              {SORTING_WORDS.suggestedName(live.suggested_name)}
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={row.rules.length > 0}
                            title={row.rules.length > 0 ? SORTING_WORDS.namedByRule : undefined}
                            data-testid="label-remove"
                            onClick={() => {
                              setDone(false);
                              setEditing(null);
                              setDraft((d) => ({
                                ...d,
                                labels: d.labels.filter((l) => l.key !== row.key),
                              }));
                            }}
                          >
                            {SORTING_WORDS.removeLabel}
                          </Button>
                        </div>
                      )}
                      {row.rules.map((index) => {
                        const rule = draft.rules[index]!;
                        return (
                          <RuleForm
                            key={rule.key}
                            rule={rule}
                            draft={draft}
                            fields={view.fields}
                            types={view.account.levels}
                            onChange={(change) => updateRule(rule.key, change)}
                            onNewLabel={(name) => updateRule(rule.key, { label: addLabel(name) })}
                            onRemove={() => setRules(draft.rules.filter((r) => r.key !== rule.key))}
                          />
                        );
                      })}
                      {row.key !== null && (
                        <div className={styles.actions}>
                          <Button
                            size="sm"
                            data-testid="add-rule"
                            onClick={() => setRules([...draft.rules, newRule(row.key)])}
                          >
                            {SORTING_WORDS.addRuleFor}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {draft.rules.length === 0 && (
            <p className={`${styles.quiet} ${styles.held}`} data-testid="no-rule-yet">
              {SORTING_WORDS.noRuleYet}
            </p>
          )}
          <div className={styles.tableFoot}>
            <Button size="sm" onClick={addLabelAndRule} data-testid="add-label">
              {SORTING_WORDS.addLabelAndRule}
            </Button>
            {draft.rules.length > 1 && (
              <Button
                size="sm"
                aria-expanded={reordering}
                onClick={() => setReordering(!reordering)}
                data-testid="reorder-rules"
              >
                {reordering ? SORTING_WORDS.close : SORTING_WORDS.reorder}
              </Button>
            )}
            <span
              className={noLabel > 0 ? styles.noLabel : styles.everyPlaced}
              data-testid="no-label-count"
            >
              {noLabel > 0
                ? `${SORTING_WORDS.unsorted(unsorted.map(wordsOfType))}${
                    !changed && unplaced.length > 0
                      ? ` ${unplaced
                          .slice(0, NAMES_SHOWN)
                          .map((r) => r.name)
                          .join(
                            ', ',
                          )}${unplaced.length > NAMES_SHOWN ? ` ${SORTING_WORDS.andMore(unplaced.length - NAMES_SHOWN)}` : ''}`
                      : ''
                  }`
                : unread.length > 0
                  ? SORTING_WORDS.everyListedPlaced(noun.other, unread)
                  : SORTING_WORDS.everyPlaced(noun.other)}
            </span>
          </div>
          {reordering && (
            <Reorder
              draft={draft}
              fields={view.fields}
              other={noun.other}
              labelName={labelName}
              dragged={dragged}
              onDrag={setDragged}
              onRules={setRules}
            />
          )}
          {placeableByHand(view.resources).length > 0 && (
            <ByHand
              draft={draft}
              resources={placeableByHand(view.resources)}
              noun={noun}
              onPlace={(resource, label) => {
                setDone(false);
                setEditing(null);
                setDraft((d) => withResourcePlaced(d, resource, label, newKey('rule')));
              }}
            />
          )}
        </div>
        {labelsNote}
      </section>

      <section
        id="rights"
        className={styles.section}
        aria-labelledby="rights-title"
        data-testid="label-rights"
      >
        <div className={styles.sectionHead}>
          <h2 id="rights-title" className={styles.sectionTitle}>
            {SORTING_WORDS.rightsTitle}
          </h2>
          <span className={styles.quiet}>{SORTING_WORDS.rightsLede}</span>
        </div>
        {cards.map(({ key, word, row }) => {
          const holds = holdsOf(row);
          const what = [
            holds.length === 0
              ? SORTING_WORDS.noResourceYet(noun.one)
              : holds.length > NAMES_SHOWN
                ? SORTING_WORDS.resourcesIn(holds.length, noun.one, noun.other)
                : holds.join(', '),
            missionsOf(key),
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <LabelRights
              key={key}
              labelKey={key}
              level={levelOfRow(row)}
              word={word}
              holds={what}
              items={
                labelItems[row.builtin === 'root' ? '*root' : (liveOf(key)?.name ?? '')] ?? null
              }
              rights={draft.rights}
              catalog={view.catalog}
              open={unfolded.has(key)}
              onToggle={() =>
                setUnfolded((now) => {
                  const next = new Set(now);
                  if (next.has(key)) next.delete(key);
                  else next.add(key);
                  return next;
                })
              }
              onChange={(rights) => {
                setDone(false);
                setDraft((d) => ({ ...d, rights }));
              }}
            />
          );
        })}
      </section>

      {children}

      {(changed || done || error !== null) && (
        <section className={styles.bar} aria-live="polite" data-testid="sorting-changes">
          <div className={styles.barLine}>
            <span className={styles.barText}>
              {done && !changed ? (
                <span data-testid="sorting-saved">{SORTING_WORDS.saved}</span>
              ) : (
                <>
                  <b data-testid="sorting-count">{SORTING_WORDS.changes(count)}</b>
                  <span className={styles.barReach} data-testid="sorting-reaches">
                    {' · '}
                    {problem !== null ? (
                      <span className={styles.error}>{problem}</span>
                    ) : previewing || preview === null ? (
                      SORTING_WORDS.previewing
                    ) : reached.length === 0 ? (
                      SORTING_WORDS.reachesNone
                    ) : (
                      SORTING_WORDS.reaches(reached)
                    )}
                  </span>
                </>
              )}
            </span>
            {changed && (
              <span className={styles.actions}>
                <Button
                  variant="ghost"
                  onClick={() => setDraft(saved)}
                  data-testid="discard-sorting"
                >
                  {SORTING_WORDS.discard}
                </Button>
                <Button
                  variant="primary"
                  disabled={!canSave}
                  loading={busy}
                  onClick={save}
                  data-testid="save-sorting"
                >
                  {SORTING_WORDS.save}
                </Button>
              </span>
            )}
          </div>
          {changed && preview !== null && !previewing && preview.moves.length === 0 && (
            <p className={styles.quiet}>{SORTING_WORDS.nothingMoves}</p>
          )}
          {changed && preview !== null && !previewing && preview.moves.length > 0 && (
            <ul className={styles.list} data-testid="sorting-moves">
              {preview.moves.map((m) => {
                const type = view.account.levels.find((l) => l.name === m.level)?.word ?? null;
                const name = SORTING_WORDS.typedName(m.name, type);
                return (
                  <li key={m.ref} className={styles.readBack}>
                    {m.from === null
                      ? SORTING_WORDS.moveIn(name, m.to ?? SORTING_WORDS.noLabelChoice)
                      : m.to === null
                        ? SORTING_WORDS.moveOut(name, m.from)
                        : SORTING_WORDS.moveAcross(name, m.from, m.to)}
                  </li>
                );
              })}
            </ul>
          )}
          {changed &&
            preview?.deleting.map((d) => (
              <p key={d.name} className={styles.readBack} data-testid="sorting-deleting">
                {SORTING_WORDS.deleting(
                  d.name,
                  d.missions.map((m) => m.name),
                )}
              </p>
            ))}
          {deleting.length > 0 && (
            <Checkbox
              checked={confirm}
              onChange={(e) => setConfirm(e.target.checked)}
              data-testid="confirm-delete"
            >
              {SORTING_WORDS.confirmDelete}
            </Checkbox>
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
          {error !== null && (
            <p className={styles.error} role="alert" data-testid="sorting-error">
              {error}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

/**
 * Why a rule can never decide, or `null`: a condition on a field its resources do not have
 * (written before the field was checked, or by a plugin that dropped it), or on a parent's
 * name, which the placement does not read yet (risk model §6, §16).
 */
function undecidableText(
  conditions: readonly { readonly field: string }[],
  fields: readonly SortingFieldView[],
): string | null {
  for (const condition of conditions) {
    const field = fields.find((f) => f.name === condition.field);
    if (!field) return SORTING_WORDS.unknownField(condition.field);
    if (field.unread) return SORTING_WORDS.unreadField(field.word);
  }
  return null;
}
