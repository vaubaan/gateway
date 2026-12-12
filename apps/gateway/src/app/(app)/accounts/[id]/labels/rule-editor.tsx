'use client';

/**
 * The "Never in the same mission" rules of an account, the second step of the connect
 * flow and the second half of its labels page (intent scope-a-mission-with-my-own-labels,
 * "Keep apart what never goes in the same mission"). "+ Add a rule" opens "Never [a]
 * with [b]", offering only the labels on the levels the plugin declares a rule may name
 * (`ruleCanName`), and reads the rule back in plain words with what it touches today.
 *
 * A rule that running missions break is not written at once: the server answers 409
 * `rule-breaks` with those missions, listed here; the owner writes it anyway or not. No
 * mission is changed by it: their calls on the account are refused until each is changed.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type { PathLevel, PathSuggestion } from '@vaubaan/plugin-sdk';

import { Button, Callout, Select } from '@/components/ui';
import { deleteJson, useAction } from '@/lib/http/post-json';
import { ACTIONS, LABEL_WORDS, ROUTES } from '@/lib/vocabulary';
import { ruleNever } from '@/lib/labels/labels';

import {
  canNameText,
  nameable,
  ruleReadBack,
  ruleSides,
  ruleSuggestions,
  sharedItems,
  type RuleSuggestionView,
  sideToday,
  type LabelLine,
} from './labels-model';
import styles from './labels.styles';

/** A rule of the account, as the server reads it back. */
export interface RuleLine {
  readonly id: string;
  readonly labels: readonly string[];
  readonly sentence: string;
}

interface Breaking {
  readonly missions: readonly { readonly id: string; readonly name: string }[];
}

/** What the rule editor opens on: nothing chosen, or a suggestion missions break. */
interface Opening {
  readonly first: string;
  readonly second: string;
  readonly breaking: Breaking | null;
}

const NOTHING_CHOSEN: Opening = { first: '', second: '', breaking: null };

function breakingOf(body: unknown): Breaking | null {
  if (typeof body !== 'object' || body === null) return null;
  const { error, missions } = body as { error?: unknown; missions?: unknown };
  if (error !== 'rule-breaks' || !Array.isArray(missions)) return null;
  return {
    missions: missions.filter(
      (m): m is { id: string; name: string } =>
        typeof m === 'object' &&
        m !== null &&
        typeof (m as { id?: unknown }).id === 'string' &&
        typeof (m as { name?: unknown }).name === 'string',
    ),
  };
}

export function RulesPanel({
  rulesUrl,
  serviceName,
  labels,
  rules,
  ruleCanName,
  levels,
  userLevels,
  suggestions,
}: {
  /** `/api/accounts/<id>/rules`. */
  rulesUrl: string;
  serviceName: string;
  labels: readonly LabelLine[];
  rules: readonly RuleLine[];
  ruleCanName: readonly string[];
  levels: readonly PathLevel[];
  /** The levels where the owner gives labels of their own. */
  userLevels: readonly string[];
  /** What the plugin suggests: shown, never applied. */
  suggestions: readonly PathSuggestion[];
}) {
  const router = useRouter();
  // `null`: closed; else open, empty or on a suggestion that running missions break.
  const [editing, setEditing] = useState<Opening | null>(null);
  const [error, setError] = useState<string | null>(null);
  const suggest = useAction();
  const suggested = ruleSuggestions(suggestions, labels, rules);

  // Written at once; when running missions break it, the editor opens on it and lists them.
  async function take(suggestion: RuleSuggestionView) {
    const [first, second] = suggestion.apart;
    const answer = await suggest.run(
      rulesUrl,
      { labels: [first, second] },
      { errorOf: (failed) => (breakingOf(failed.body) ? null : failed.message) },
    );
    if (answer.ok) {
      router.refresh();
      return;
    }
    const breaking = breakingOf(answer.body);
    if (breaking) setEditing({ first, second, breaking });
  }

  async function remove(rule: RuleLine) {
    setError(null);
    const answer = await deleteJson(`${rulesUrl}/${encodeURIComponent(rule.id)}`);
    if (!answer.ok) setError(answer.message);
    else router.refresh();
  }

  if (ruleCanName.length === 0) {
    return (
      <div className={styles.panel} data-testid="rules-panel">
        <h3 className={styles.head}>{LABEL_WORDS.rulesTitle}</h3>
        <p className={styles.quiet}>{LABEL_WORDS.noRuleHere(serviceName)}</p>
      </div>
    );
  }

  return (
    <div className={styles.panel} data-testid="rules-panel">
      <h3 className={styles.head}>{LABEL_WORDS.rulesTitle}</h3>
      {rules.length === 0 ? (
        <p className={styles.quiet}>{LABEL_WORDS.noRuleYet}</p>
      ) : (
        <ul className={styles.list}>
          {rules.map((rule) => (
            <li key={rule.id} className={styles.line} data-testid="rule">
              <span className={styles.strong}>{ruleNever(rule.labels, labels)}</span>
              <span className={styles.lineText}>{rule.sentence}</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`${LABEL_WORDS.remove} ${ruleNever(rule.labels, labels)}`}
                onClick={() => void remove(rule)}
              >
                {LABEL_WORDS.remove}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {suggested.map((suggestion) => (
        <p
          key={suggestion.apart.join(' ')}
          className={styles.suggestion}
          data-testid="rule-suggestion"
        >
          <span className={styles.quiet}>{LABEL_WORDS.suggested}</span>
          <span className={styles.strong}>{suggestion.never}</span>
          <span className={styles.lineText}>
            {suggestion.missing.length > 0
              ? `${suggestion.why} (${LABEL_WORDS.addLabelFirst(suggestion.missing)})`
              : suggestion.why}
          </span>
          {suggestion.missing.length === 0 && (
            <Button
              type="button"
              size="sm"
              disabled={suggest.busy}
              aria-label={`${LABEL_WORDS.add} ${suggestion.never}`}
              onClick={() => void take(suggestion)}
            >
              {LABEL_WORDS.add}
            </Button>
          )}
        </p>
      ))}
      {(error ?? suggest.error) && (
        <p role="alert" className={styles.error}>
          {error ?? suggest.error}
        </p>
      )}
      {editing ? (
        <RuleEditor
          key={`${editing.first} ${editing.second}`}
          rulesUrl={rulesUrl}
          labels={labels}
          ruleCanName={ruleCanName}
          levels={levels}
          userLevels={userLevels}
          initial={editing}
          onClose={() => setEditing(null)}
        />
      ) : (
        <div>
          <Button type="button" size="sm" onClick={() => setEditing(NOTHING_CHOSEN)}>
            {LABEL_WORDS.addRule}
          </Button>
        </div>
      )}
    </div>
  );
}

function RuleEditor({
  rulesUrl,
  labels,
  ruleCanName,
  levels,
  userLevels,
  initial,
  onClose,
}: {
  rulesUrl: string;
  labels: readonly LabelLine[];
  ruleCanName: readonly string[];
  levels: readonly PathLevel[];
  userLevels: readonly string[];
  initial: Opening;
  onClose: () => void;
}) {
  const router = useRouter();
  const { busy, error, setError, run } = useAction();
  // Nothing is chosen in advance, unless the owner took a suggestion.
  const [first, setFirst] = useState(initial.first);
  const [second, setSecond] = useState(initial.second);
  const [breaking, setBreaking] = useState<Breaking | null>(initial.breaking);
  const offered = nameable(labels, ruleCanName);
  const a = offered.find((label) => label.name === first);
  const b = offered.find((label) => label.name === second);
  const ready = a !== undefined && b !== undefined && a.name !== b.name;
  const sides = ready ? ruleSides(a, b) : null;
  const shared = sides ? sharedItems(sides[0], sides[1]) : [];

  async function save(confirm: boolean) {
    if (!a || !b) return;
    const answer = await run(
      rulesUrl,
      { labels: [a.name, b.name], ...(confirm ? { confirm: true } : {}) },
      { errorOf: (failed) => (breakingOf(failed.body) ? null : failed.message) },
    );
    if (answer.ok) {
      onClose();
      router.refresh();
      return;
    }
    const breaks = breakingOf(answer.body);
    if (breaks) {
      setError(null);
      setBreaking(breaks);
    }
  }

  const select = (value: string, onChange: (v: string) => void, label: string) => (
    <Select
      value={value}
      aria-label={label}
      onChange={(e) => {
        setBreaking(null);
        onChange(e.target.value);
      }}
      size="sm"
    >
      <option value="">{LABEL_WORDS.choose}</option>
      {offered.map((l) => (
        <option key={l.id} value={l.name}>
          {l.word}
        </option>
      ))}
    </Select>
  );

  return (
    <div className={styles.editor} data-testid="rule-editor">
      <div className={styles.ruleLine}>
        <span className={styles.strong}>{LABEL_WORDS.never}</span>
        {select(first, setFirst, 'The first label')}
        <span className={styles.strong}>{LABEL_WORDS.with}</span>
        {select(second, setSecond, 'The second label')}
      </div>
      <p className={styles.quiet}>
        {LABEL_WORDS.canName(canNameText(labels, ruleCanName, levels, userLevels))}
      </p>
      {sides && (
        <p className={styles.readBack} data-testid="rule-read-back">
          <span className={styles.strong}>{LABEL_WORDS.reads}</span>{' '}
          {ruleReadBack([sides[0].name, sides[1].name], labels)}.{' '}
          {LABEL_WORDS.todaySides(
            sideToday(sides[0], levels, LABEL_WORDS.nothingYet),
            sideToday(sides[1], levels, LABEL_WORDS.nothingYet),
          )}
        </p>
      )}
      {sides && shared.length > 0 && (
        <Callout
          tone="warn"
          title={LABEL_WORDS.sharedTitle(sides[0].word, sides[1].word, shared)}
          testId="rule-shared"
        >
          <p>{LABEL_WORDS.sharedBody(shared.length)}</p>
        </Callout>
      )}
      {breaking && (
        <Callout
          tone="warn"
          title={LABEL_WORDS.breaksTitle(breaking.missions.length)}
          testId="rule-breaks"
        >
          <ul className={styles.list}>
            {breaking.missions.map((mission) => (
              <li key={mission.id}>
                <Link href={`${ROUTES.missions}/${encodeURIComponent(mission.id)}`}>
                  {mission.name}
                </Link>
              </li>
            ))}
          </ul>
          <p>{LABEL_WORDS.breaksBody}</p>
        </Callout>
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
          disabled={busy || !ready}
          onClick={() => void save(breaking !== null)}
        >
          {breaking ? LABEL_WORDS.breaksKeep : LABEL_WORDS.saveRule}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {ACTIONS.cancel}
        </Button>
      </div>
    </div>
  );
}
