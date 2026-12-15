'use client';

/**
 * One label's rights on the account page, as a card that folds (spec §4.2: "each with its
 * rights (macro-actions at a trust level, opened line by line: action, gate, quota and
 * period)"). It takes the look of the mission card of 2.0.0-alpha.47: a row per group of the
 * catalog, a tick, the group and what it covers, and Careful, Trusting, Autonomous or Custom;
 * Custom opens the group's permissions in place, each runs freely, asks first or is left out,
 * with its limit. The foot counts the groups allowed and sets every row at once. Nothing is
 * written here: the lines are part of the page's draft, saved with the rules.
 */
import { Fragment, useState } from 'react';

import { Button, Checkbox, Icon, LabelTag, NumberInput, Select } from '@/components/ui';
import { DEFAULT_TRUST_LEVEL, TRUST_LEVELS, type TrustLevel } from '@/lib/missions/macro-actions';
import { SORTING_WORDS, TRUST_LEVEL_HINTS, TRUST_LEVEL_LABELS } from '@/lib/vocabulary';
import type { SortingCatalogView } from '@/server/accounts/sorting-service';

import {
  actionRowsOf,
  customLinesOf,
  openedAt,
  rightsSummary,
  withBehaviour,
  withMacroAction,
  withRight,
  type DraftRight,
} from '@/lib/labels/rights';
import styles from './labels.styles';

type RowLevel = TrustLevel | 'custom';
const LEVELS: readonly RowLevel[] = [...TRUST_LEVELS, 'custom'];

function levelWord(level: RowLevel): string {
  return level === 'custom' ? SORTING_WORDS.custom : TRUST_LEVEL_LABELS[level];
}

export function LabelRights({
  labelKey,
  word,
  holds,
  rights,
  catalog,
  open,
  onToggle,
  onChange,
}: {
  /** The label's key in the draft (`*account` for the built-in one). */
  labelKey: string;
  /** How a person reads it: `account`, `prod`. */
  word: string;
  /** What it holds and who picks it, beside its name: "sbw-masterclass · masterclass-live". */
  holds: string;
  rights: readonly DraftRight[];
  catalog: SortingCatalogView;
  open: boolean;
  onToggle: () => void;
  onChange: (rights: DraftRight[]) => void;
}) {
  // The groups opened as Custom, their permissions listed under the row.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const rows = actionRowsOf(rights, catalog, labelKey);
  const { free, ask } = rightsSummary(rights, labelKey);
  const allowed = rows.filter((r) => r.level !== null).length;
  const toggleCustom = (id: string, on: boolean) =>
    setExpanded((now) => {
      const next = new Set(now);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <section className={styles.card} data-testid={`label-rights-${word}`}>
      <button
        type="button"
        className={styles.cardHead}
        aria-expanded={open}
        onClick={onToggle}
        data-testid="rights-toggle"
      >
        <span className={styles.cardWhat}>
          <LabelTag name={word} />
          <span className={styles.cardHolds}>{holds}</span>
        </span>
        <span className={styles.cardBadges} data-testid="rights-summary">
          {free + ask === 0 ? (
            <span className={styles.cardHolds}>{SORTING_WORDS.grantsNothing}</span>
          ) : (
            <>
              <span className={styles.badgeFree}>{SORTING_WORDS.cardFree(free)}</span>
              <span className={styles.badgeAsk}>{SORTING_WORDS.cardAsk(ask)}</span>
            </>
          )}
          <span className={styles.arrow} aria-hidden="true">
            <Icon name="chevron" size={14} className={open ? '-rotate-90' : 'rotate-90'} />
          </span>
        </span>
      </button>
      {open && (
        <>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col" colSpan={2}>
                  {SORTING_WORDS.whatItCanDo}
                </th>
                <th scope="col">{SORTING_WORDS.trust}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const id = `rights-${labelKey}-${row.id}`;
                const ticked = row.level !== null;
                const custom = ticked && expanded.has(row.id);
                return (
                  <Fragment key={row.id}>
                    <tr
                      className={`${styles.groupRow} ${ticked ? '' : styles.groupOff}`}
                      data-testid={`rights-action-${row.id}`}
                      data-level={row.level ?? 'off'}
                    >
                      <td className={styles.tick}>
                        <Checkbox
                          id={id}
                          checked={ticked}
                          aria-label={SORTING_WORDS.allow(row.label, word)}
                          onChange={(e) => {
                            toggleCustom(row.id, false);
                            onChange(
                              withMacroAction(
                                rights,
                                catalog,
                                labelKey,
                                row.id,
                                e.target.checked ? DEFAULT_TRUST_LEVEL : null,
                              ),
                            );
                          }}
                        />
                      </td>
                      <td className={styles.what}>
                        <label htmlFor={id} className={styles.groupName}>
                          {row.label}
                        </label>
                        <span className={styles.groupDescription}>{row.description}</span>
                      </td>
                      <td className={styles.trust}>
                        <fieldset className={styles.segments}>
                          <legend className="sr-only">
                            {SORTING_WORDS.trustOf(row.label, word)}
                          </legend>
                          {LEVELS.map((level) => {
                            const on = row.level === level;
                            return (
                              <label
                                key={level}
                                className={`${styles.segment} ${on ? styles.segmentOn : ''}`}
                                title={level === 'custom' ? undefined : TRUST_LEVEL_HINTS[level]}
                              >
                                <input
                                  type="radio"
                                  name={`trust-${id}`}
                                  value={level}
                                  checked={on}
                                  data-testid={`level-${level}`}
                                  // A click, not a change: Custom folds or unfolds when it is lit.
                                  onChange={() => undefined}
                                  onClick={() => {
                                    if (level === 'custom') {
                                      if (!ticked) {
                                        onChange(
                                          withMacroAction(
                                            rights,
                                            catalog,
                                            labelKey,
                                            row.id,
                                            DEFAULT_TRUST_LEVEL,
                                          ),
                                        );
                                      }
                                      toggleCustom(row.id, !custom);
                                      return;
                                    }
                                    toggleCustom(row.id, false);
                                    onChange(
                                      withMacroAction(rights, catalog, labelKey, row.id, level),
                                    );
                                  }}
                                />
                                {levelWord(level)}
                              </label>
                            );
                          })}
                        </fieldset>
                      </td>
                    </tr>
                    {custom && (
                      <tr className={styles.groupRow}>
                        <td colSpan={3} className={styles.customCell}>
                          <CustomTable
                            labelKey={labelKey}
                            actionId={row.id}
                            rights={rights}
                            catalog={catalog}
                            onChange={onChange}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <div className={styles.cardFoot}>
            <span data-testid="rights-foot">
              {SORTING_WORDS.foot(allowed, rows.length, free, ask)}
            </span>
            <span className={styles.setAll}>
              {SORTING_WORDS.setAll}
              {TRUST_LEVELS.map((level) => (
                <Button
                  key={level}
                  size="sm"
                  variant="ghost"
                  title={TRUST_LEVEL_HINTS[level]}
                  aria-label={SORTING_WORDS.setAllTo(TRUST_LEVEL_LABELS[level], word)}
                  data-testid={`set-all-${level}`}
                  onClick={() => {
                    setExpanded(new Set());
                    onChange(openedAt(rights, catalog, labelKey, level));
                  }}
                >
                  {TRUST_LEVEL_LABELS[level]}
                </Button>
              ))}
            </span>
          </div>
        </>
      )}
    </section>
  );
}

const FREE = 'auto';
const ASK = 'approval';
const OUT = 'out';

/** A group opened as Custom: each permission, its behaviour and its limit. */
function CustomTable({
  labelKey,
  actionId,
  rights,
  catalog,
  onChange,
}: {
  labelKey: string;
  actionId: string;
  rights: readonly DraftRight[];
  catalog: SortingCatalogView;
  onChange: (rights: DraftRight[]) => void;
}) {
  const lines = customLinesOf(rights, catalog, labelKey, actionId);
  return (
    <table className={styles.custom} data-testid={`custom-${actionId}`}>
      <thead>
        <tr>
          <th scope="col">{SORTING_WORDS.permission}</th>
          <th scope="col">{SORTING_WORDS.behaviour}</th>
          <th scope="col">{SORTING_WORDS.limit}</th>
        </tr>
      </thead>
      <tbody>
        {lines.map(({ risk, right }) => {
          const name = risk.env ? `${risk.label} · ${risk.env}` : risk.label;
          const value = right === null ? OUT : right.gate;
          return (
            <tr key={risk.risk_id} data-testid="right-line" data-risk={risk.risk_id}>
              <td>{name}</td>
              <td>
                <Select
                  size="sm"
                  aria-label={SORTING_WORDS.behaviourOf(name)}
                  value={value}
                  className={
                    value === FREE
                      ? styles.behaviourFree
                      : value === ASK
                        ? styles.behaviourAsk
                        : styles.behaviour
                  }
                  data-testid="right-gate"
                  onChange={(e) => {
                    const next = e.target.value;
                    onChange(
                      withBehaviour(
                        rights,
                        catalog,
                        labelKey,
                        risk,
                        next === FREE ? 'auto' : next === ASK ? 'approval' : null,
                      ),
                    );
                  }}
                >
                  <option value={FREE}>{SORTING_WORDS.runsFreely}</option>
                  <option value={ASK}>{SORTING_WORDS.asksFirst}</option>
                  <option value={OUT}>{SORTING_WORDS.leftOut}</option>
                </Select>
              </td>
              <td>
                {right === null ? (
                  <span className={styles.limit}>—</span>
                ) : (
                  <span className={styles.limit}>
                    <NumberInput
                      size="sm"
                      min={1}
                      aria-label={SORTING_WORDS.limitOf(name)}
                      value={right.quota}
                      className={styles.quota}
                      data-testid="right-quota"
                      // Blank or not a whole number: 0, which the draft refuses to save.
                      onValueChange={(quota) =>
                        onChange(withRight(rights, labelKey, risk.risk_id, { quota: quota ?? 0 }))
                      }
                    />
                    {SORTING_WORDS.perPeriod[right.periodSeconds] ??
                      SORTING_WORDS.perSeconds(right.periodSeconds)}
                  </span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
