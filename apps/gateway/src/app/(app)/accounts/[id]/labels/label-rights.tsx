'use client';

/**
 * One label's rights on the account's rules page (spec §4.2: "each with its rights
 * (macro-actions at a trust level, opened line by line: action, gate, quota and period),
 * "account" closed until opened"). A trust level, for every action or for one, writes the lines
 * the mission form prefills (`@/lib/labels/rights`); each line then has its gate, its quota and the
 * period it is counted over, or is removed. Production lines sit apart from preview's, first.
 * Nothing is written here: the lines are part of the page's draft, saved with the rules.
 */
import { Button, NumberInput, Select } from '@/components/ui';
import type { TrustLevel } from '@/lib/missions/macro-actions';
import { GATE_WORDS, SORTING_WORDS, TRUST_LEVEL_LABELS } from '@/lib/vocabulary';
import type { SortingCatalogView } from '@/server/accounts/sorting-service';

import {
  linesByAction,
  openedAt,
  RIGHT_PERIODS,
  rightsSummary,
  withMacroAction,
  withRight,
  type DraftRight,
} from '@/lib/labels/rights';
import styles from './labels.styles';

const LEVELS: readonly TrustLevel[] = ['careful', 'trusting', 'autonomous'];
const KEEP = '';
const CLOSE = 'close';

/** The periods offered, with the line's own when it is none of them (written elsewhere). */
function periodsWith(current: number): readonly number[] {
  return (RIGHT_PERIODS as readonly number[]).includes(current)
    ? RIGHT_PERIODS
    : [current, ...RIGHT_PERIODS];
}

function levelOf(value: string): TrustLevel | null {
  return LEVELS.find((level) => level === value) ?? null;
}

export function LabelRights({
  labelKey,
  word,
  rights,
  catalog,
  onChange,
}: {
  /** The label's key in the draft (`*account` for the built-in one). */
  labelKey: string;
  /** How a person reads it: `account`, `stable`. */
  word: string;
  rights: readonly DraftRight[];
  catalog: SortingCatalogView;
  onChange: (rights: DraftRight[]) => void;
}) {
  const actions = linesByAction(rights, catalog, labelKey);
  const { free, ask } = rightsSummary(rights, labelKey);
  const closed = free + ask === 0;
  const opened = new Set(actions.map((a) => a.id));

  return (
    <section className={styles.rule} data-testid={`label-rights-${word}`}>
      <div className={styles.line}>
        <span className={styles.strong}>{SORTING_WORDS.rightsOf(word)}</span>
        <span className={styles.lineText} data-testid="rights-summary">
          {closed ? SORTING_WORDS.closed : SORTING_WORDS.rightsCount(free, ask)}
        </span>
      </div>
      <div className={styles.ruleLine}>
        <span className={styles.quiet}>{SORTING_WORDS.openAll}</span>
        <Select
          size="sm"
          aria-label={`${SORTING_WORDS.openAll} (${word})`}
          value={KEEP}
          data-testid="open-all"
          onChange={(e) => {
            const level = levelOf(e.target.value);
            if (level) onChange(openedAt(rights, catalog, labelKey, level));
          }}
        >
          <option value={KEEP}>—</option>
          {LEVELS.map((level) => (
            <option key={level} value={level}>
              {TRUST_LEVEL_LABELS[level]}
            </option>
          ))}
        </Select>
        {!closed && (
          <Button
            size="sm"
            variant="ghost"
            data-testid="close-label"
            onClick={() => onChange(rights.filter((r) => r.label !== labelKey))}
          >
            {SORTING_WORDS.closeLabel}
          </Button>
        )}
      </div>
      <ul className={styles.list}>
        {catalog.macro_actions.map((action) => {
          const group = actions.find((a) => a.id === action.id);
          return (
            <li key={action.id} className={styles.block} data-testid={`rights-action-${action.id}`}>
              <div className={styles.ruleLine}>
                <span className={styles.strong}>{action.label}</span>
                <Select
                  size="sm"
                  aria-label={`${SORTING_WORDS.openAction(action.label)} (${word})`}
                  value={KEEP}
                  data-testid="open-action"
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === KEEP) return;
                    const level = value === CLOSE ? null : levelOf(value);
                    onChange(withMacroAction(rights, catalog, labelKey, action.id, level));
                  }}
                >
                  <option value={KEEP}>
                    {opened.has(action.id) ? '—' : SORTING_WORDS.notOpened}
                  </option>
                  {LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {TRUST_LEVEL_LABELS[level]}
                    </option>
                  ))}
                  {opened.has(action.id) && (
                    <option value={CLOSE}>{SORTING_WORDS.notOpened}</option>
                  )}
                </Select>
              </div>
              {group && (
                <ul className={styles.list}>
                  {group.lines.map(({ right, risk }) => {
                    const name = risk.env ? `${risk.label} · ${risk.env}` : risk.label;
                    const set = (change: Parameters<typeof withRight>[3]) =>
                      onChange(withRight(rights, labelKey, right.riskId, change));
                    return (
                      <li
                        key={right.riskId}
                        className={styles.ruleLine}
                        data-testid="right-line"
                        data-risk={right.riskId}
                      >
                        <span className={styles.lineText}>{name}</span>
                        <Select
                          size="sm"
                          aria-label={SORTING_WORDS.gate(name)}
                          value={right.gate}
                          data-testid="right-gate"
                          onChange={(e) =>
                            set({ gate: e.target.value === 'auto' ? 'auto' : 'approval' })
                          }
                        >
                          <option value="auto">{GATE_WORDS.free}</option>
                          <option value="approval">{GATE_WORDS.ask}</option>
                        </Select>
                        <NumberInput
                          size="sm"
                          min={1}
                          aria-label={SORTING_WORDS.quota(name)}
                          value={right.quota}
                          className="w-24"
                          data-testid="right-quota"
                          // Blank or not a whole number: 0, which the draft refuses to save.
                          onValueChange={(value) => set({ quota: value ?? 0 })}
                        />
                        <Select
                          size="sm"
                          aria-label={SORTING_WORDS.period(name)}
                          value={String(right.periodSeconds)}
                          data-testid="right-period"
                          onChange={(e) => set({ periodSeconds: Number(e.target.value) })}
                        >
                          {periodsWith(right.periodSeconds).map((seconds) => (
                            <option key={seconds} value={String(seconds)}>
                              {SORTING_WORDS.perPeriod[seconds] ??
                                SORTING_WORDS.perSeconds(seconds)}
                            </option>
                          ))}
                        </Select>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={SORTING_WORDS.removeLine(name)}
                          onClick={() => set(null)}
                        >
                          {SORTING_WORDS.remove}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
