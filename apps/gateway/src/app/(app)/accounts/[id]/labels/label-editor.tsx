'use client';

/**
 * The labels of an account, the first step of the connect flow and the first half of
 * its labels page (intent scope-a-mission-with-my-own-labels, "Label what an account
 * holds"): the service's own words as they are, the owner's labels with how each is
 * given, and "+ New label": a name, then "To every <item> matching a pattern" or "By
 * hand, to the <items> I tick", read back with today's matches before it is saved.
 * At a level whose items are never listed and whose labels qualify permissions (Gmail's
 * correspondents), "By hand" is a list the person writes, and the "Who" line reads each
 * label and "not labelled: anyone else". Nothing is chosen in advance. The server checks everything again
 * (`AccountLabels.createLabel`).
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type { PathLevel, PathSuggestion, ServiceWord, UserLabelLevel } from '@vaubaan/plugin-sdk';

import {
  Button,
  Callout,
  Checkbox,
  Field,
  Input,
  LabelTag,
  Radio,
  Textarea,
} from '@/components/ui';
import { deleteJson, useAction } from '@/lib/http/post-json';
import { ACTIONS, LABEL_WORDS, ROUTES } from '@/lib/vocabulary';

import {
  draftMatches,
  draftReadBack,
  draftReady,
  EMPTY_DRAFT,
  itemName,
  labelSuggestions,
  levelWordOf,
  qualifierDraftReadBack,
  qualifierLine,
  todayLine,
  writtenIdentifiers,
  type LabelSuggestionView,
  type ItemView,
  type LabelDraft,
  type LabelLine,
} from './labels-model';
import styles from './labels.styles';

/** A mission a label's deletion would change, as the server lists it (409 `label-held`). */
interface HeldBy {
  readonly id: string;
  readonly name: string;
  readonly reaches_nothing: boolean;
}

/** The label the owner asked to delete while missions hold it, with those missions. */
interface PendingDelete {
  readonly label: LabelLine;
  readonly missions: readonly HeldBy[];
}

function heldByOf(body: unknown): HeldBy[] | null {
  if (typeof body !== 'object' || body === null) return null;
  const { error, missions } = body as { error?: unknown; missions?: unknown };
  if (error !== 'label-held' || !Array.isArray(missions)) return null;
  return missions.filter(
    (m): m is HeldBy =>
      typeof m === 'object' &&
      m !== null &&
      typeof (m as { id?: unknown }).id === 'string' &&
      typeof (m as { name?: unknown }).name === 'string' &&
      typeof (m as { reaches_nothing?: unknown }).reaches_nothing === 'boolean',
  );
}

export function LabelsPanel({
  labelsUrl,
  serviceName,
  noun,
  items,
  labels,
  levels,
  userLevels,
  suggestions,
}: {
  /** `/api/accounts/<id>/labels`. */
  labelsUrl: string;
  serviceName: string;
  /** The word of the items listed (the level a mission ticks). */
  noun: ServiceWord;
  items: readonly ItemView[];
  labels: readonly LabelLine[];
  levels: readonly PathLevel[];
  userLevels: readonly UserLabelLevel[];
  /** What the plugin suggests: shown, never applied. */
  suggestions: readonly PathSuggestion[];
}) {
  const router = useRouter();
  // `null`: closed; a draft: open, empty or filled from a suggestion given by hand.
  const [editing, setEditing] = useState<LabelDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingDelete | null>(null);
  const suggest = useAction();
  const fromService = labels.filter((label) => label.kind === 'service');
  const own = labels.filter((label) => label.kind === 'user');
  const suggested = labelSuggestions(suggestions, labels, items);

  // A suggestion by pattern, or by hand to the items discovery marks, is written as it
  // reads; one given by hand to items the person ticks opens the editor.
  async function take(suggestion: LabelSuggestionView) {
    const { name, level, pattern, today } = suggestion;
    if (pattern === null && today === null) {
      setEditing({ ...EMPTY_DRAFT, name, how: 'hand' });
      return;
    }
    const body =
      pattern !== null
        ? { name, level, pattern }
        : { name, level, items: (today ?? []).map((item) => item.id) };
    const answer = await suggest.run(labelsUrl, body);
    if (answer.ok) router.refresh();
  }

  // A label missions hold is deleted only once the owner saw which missions it leaves.
  async function remove(label: LabelLine, confirm = false) {
    setError(null);
    const url = `${labelsUrl}/${encodeURIComponent(label.id)}${confirm ? '?confirm=true' : ''}`;
    const answer = await deleteJson(url);
    if (answer.ok) {
      setPending(null);
      router.refresh();
      return;
    }
    const missions = heldByOf(answer.body);
    if (missions && !confirm) setPending({ label, missions });
    else setError(answer.message);
  }

  return (
    <div className={styles.panel} data-testid="labels-panel">
      {fromService.length > 0 && (
        <div className={styles.block} data-testid="labels-from-service">
          <h3 className={styles.head}>{LABEL_WORDS.fromServiceTitle(serviceName)}</h3>
          <ul className={styles.list}>
            {fromService.map((label) => (
              <li key={label.id} className={styles.line}>
                <LabelTag name={label.word} service />
                <span className={styles.quiet}>
                  {label.read_from === 'path'
                    ? LABEL_WORDS.onEveryLevel(
                        levelWordOf(levels, label.level).one,
                        noun.one,
                        serviceName,
                      )
                    : LABEL_WORDS.givenBy(serviceName)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={styles.block} data-testid="labels-yours">
        <h3 className={styles.head}>{LABEL_WORDS.yourLabels}</h3>
        {own.length === 0 ? (
          <p className={styles.quiet}>{LABEL_WORDS.noLabelYet}</p>
        ) : (
          <ul className={styles.list}>
            {own.map((label) => (
              <li key={label.id} className={styles.line} data-testid={`label-${label.name}`}>
                <LabelTag name={label.name} />
                <span className={styles.lineText}>
                  {[
                    ...(label.pattern ? [`${LABEL_WORDS.matching} ${label.pattern.glob}`] : []),
                    ...(label.qualifies === true
                      ? (label.identifiers ?? []).length > 0
                        ? [`${LABEL_WORDS.byHandWord} ${(label.identifiers ?? []).join(', ')}`]
                        : []
                      : label.by_hand.length > 0 || !label.pattern
                        ? [
                            `${LABEL_WORDS.byHandWord} ${
                              items
                                .filter((item) => label.by_hand.includes(item.id))
                                .map(itemName)
                                .join(', ') || ''
                            }`.trim(),
                          ]
                        : []),
                  ].join(' · ')}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`${LABEL_WORDS.remove} ${label.name}`}
                  onClick={() => void remove(label)}
                >
                  {LABEL_WORDS.remove}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {pending && (
          <Callout
            tone="warn"
            title={LABEL_WORDS.heldTitle(pending.label.name, pending.missions.length)}
            testId="label-held"
          >
            <ul className={styles.list}>
              {pending.missions.map((mission) => (
                <li key={mission.id}>
                  <Link href={`${ROUTES.missions}/${encodeURIComponent(mission.id)}`}>
                    {mission.name}
                  </Link>
                  {mission.reaches_nothing && (
                    <span className={styles.quiet}> {LABEL_WORDS.reachesNothing}</span>
                  )}
                </li>
              ))}
            </ul>
            <p>{LABEL_WORDS.heldBody(noun.other)}</p>
            <div className={styles.actions}>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => void remove(pending.label, true)}
              >
                {LABEL_WORDS.heldDelete}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setPending(null)}>
                {ACTIONS.cancel}
              </Button>
            </div>
          </Callout>
        )}
        {(error ?? suggest.error) && (
          <p role="alert" className={styles.error}>
            {error ?? suggest.error}
          </p>
        )}
        {editing ? (
          <LabelEditor
            key={editing.name}
            labelsUrl={labelsUrl}
            noun={noun}
            levels={levels}
            items={items}
            userLevels={userLevels}
            initial={editing}
            onClose={() => setEditing(null)}
          />
        ) : (
          userLevels.length > 0 && (
            <div>
              <Button type="button" size="sm" onClick={() => setEditing(EMPTY_DRAFT)}>
                {LABEL_WORDS.newLabel}
              </Button>
            </div>
          )
        )}
        {suggested.map((suggestion) => (
          <p
            key={suggestion.name}
            className={styles.suggestion}
            data-testid={`label-suggestion-${suggestion.name}`}
          >
            <span className={styles.quiet}>{LABEL_WORDS.suggested}</span>
            <LabelTag name={suggestion.name} />
            <span className={styles.lineText}>
              {suggestion.pattern
                ? `${LABEL_WORDS.matching} ${suggestion.pattern} · ${suggestion.why}`
                : suggestion.today
                  ? `${suggestion.why} ${LABEL_WORDS.markedToday(suggestion.today.map(itemName))}`
                  : suggestion.why}
            </span>
            <Button
              type="button"
              size="sm"
              disabled={suggest.busy}
              aria-label={`${LABEL_WORDS.add} ${suggestion.name}`}
              onClick={() => void take(suggestion)}
            >
              {LABEL_WORDS.add}
            </Button>
          </p>
        ))}
      </div>
      {userLevels.some((level) => level.qualifies === true) ? (
        <p className={styles.today} data-testid="labels-who">
          <span className={styles.strong}>{LABEL_WORDS.who}</span>{' '}
          {qualifierLine(labels, {
            notLabelled: LABEL_WORDS.notLabelled,
            anyoneElse: LABEL_WORDS.anyoneElse,
          })}
        </p>
      ) : (
        <p className={styles.today} data-testid="labels-today">
          <span className={styles.strong}>{LABEL_WORDS.today}</span>{' '}
          {todayLine(items, labels, { none: LABEL_WORDS.none, unlabelled: LABEL_WORDS.unlabelled })}
        </p>
      )}
    </div>
  );
}

function LabelEditor({
  labelsUrl,
  noun: itemNoun,
  levels,
  items,
  userLevels,
  initial,
  onClose,
}: {
  labelsUrl: string;
  noun: ServiceWord;
  levels: readonly PathLevel[];
  items: readonly ItemView[];
  userLevels: readonly UserLabelLevel[];
  /** What the editor opens on: empty, or a suggestion's name given by hand. */
  initial: LabelDraft;
  onClose: () => void;
}) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [draft, setDraft] = useState<LabelDraft>(initial);
  // The plugin's first level of labels of the person: the level of the items listed.
  const where = userLevels[0];
  // Its items are never listed (Gmail's correspondents): by hand is a list written.
  const written = where?.qualifies === true;
  const noun = written && where ? levelWordOf(levels, where.level) : itemNoun;
  const on = where?.pattern?.on ?? 'name';
  const matched = draftMatches(items, draft, on);
  const readBack = written
    ? qualifierDraftReadBack(draft)
    : draftReadBack(draft, matched, LABEL_WORDS.nothingYet);
  const set = (patch: Partial<LabelDraft>) => setDraft((d) => ({ ...d, ...patch }));

  async function save() {
    const name = draft.name.trim().toLowerCase();
    const body =
      draft.how === 'pattern'
        ? { name, level: where?.level, pattern: draft.pattern.trim() }
        : written
          ? { name, level: where?.level, identifiers: writtenIdentifiers(draft.written) }
          : { name, level: where?.level, items: draft.ticked };
    const answer = await run(labelsUrl, body);
    if (answer.ok) {
      onClose();
      router.refresh();
    }
  }

  return (
    <div className={styles.editor} data-testid="label-editor">
      <p className={styles.editorTitle}>{LABEL_WORDS.newLabelOn(noun.other)}</p>
      <Field
        label={LABEL_WORDS.name}
        htmlFor="label-name"
        shape="lower-case letters, digits, - and _"
      >
        <Input
          id="label-name"
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
          mono
          autoFocus
        />
      </Field>
      <Field label={LABEL_WORDS.howGiven}>
        <div className={styles.choices}>
          {where?.pattern && (
            <Radio
              name="label-how"
              checked={draft.how === 'pattern'}
              onChange={() => set({ how: 'pattern' })}
            >
              {LABEL_WORDS.byPattern(noun.one)}
            </Radio>
          )}
          {where?.byHand && (
            <Radio
              name="label-how"
              checked={draft.how === 'hand'}
              onChange={() => set({ how: 'hand' })}
            >
              {written ? LABEL_WORDS.byHandWritten(noun.other) : LABEL_WORDS.byHand(noun.other)}
            </Radio>
          )}
        </div>
      </Field>
      {draft.how === 'pattern' && (
        <Field
          label={LABEL_WORDS.pattern}
          htmlFor="label-pattern"
          shape={written ? LABEL_WORDS.patternsShape : LABEL_WORDS.patternShape}
        >
          <Input
            id="label-pattern"
            value={draft.pattern}
            placeholder={where?.pattern?.example}
            onChange={(e) => set({ pattern: e.target.value })}
            mono
          />
        </Field>
      )}
      {draft.how === 'hand' && written && (
        <Field label={LABEL_WORDS.written(noun.other)} htmlFor="label-written">
          <Textarea
            id="label-written"
            value={draft.written}
            rows={4}
            onChange={(e) => set({ written: e.target.value })}
            mono
          />
        </Field>
      )}
      {draft.how === 'hand' && !written && (
        <div className={styles.ticks} data-testid="label-ticks">
          {items.map((item) => (
            <Checkbox
              key={item.id}
              checked={draft.ticked.includes(item.id)}
              onChange={(e) =>
                set({
                  ticked: e.target.checked
                    ? [...draft.ticked, item.id]
                    : draft.ticked.filter((id) => id !== item.id),
                })
              }
            >
              {itemName(item)}
            </Checkbox>
          ))}
        </div>
      )}
      {readBack && (
        <p className={styles.readBack} data-testid="label-read-back">
          <span className={styles.strong}>{LABEL_WORDS.reads}</span> {readBack}{' '}
          {written
            ? LABEL_WORDS.qualifierLater(noun.one)
            : draft.how === 'hand'
              ? LABEL_WORDS.byHandLater(noun.one)
              : LABEL_WORDS.byPatternLater(noun.one)}
        </p>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.actions}>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={busy || !draftReady(draft, written)}
          onClick={() => void save()}
        >
          {LABEL_WORDS.saveLabel}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {ACTIONS.cancel}
        </Button>
      </div>
    </div>
  );
}
