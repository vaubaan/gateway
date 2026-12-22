'use client';

/**
 * A label's rights as groups, one component for both places that show them (spec §4.2): the
 * account page's label cards set them (`mode="edit"`), the mission's "Details" reads them
 * (`mode="read"`). Each macro-action is one row, folded (chevron right) or opened (chevron down): its name, a chip
 * summing what runs freely and what asks first, its description; opened, its permissions with
 * their behaviour and limit.
 *
 * In edit mode a row carries a tick and the presets Careful, Trusting and Autonomous, which
 * fill its permissions; each permission's behaviour is a select and its limit an input. There
 * is no Custom button: a row changed by hand reads "custom", with no preset lit. In read mode
 * the same cells are static. Every change goes up through the callbacks: nothing is held here
 * but which rows are opened. Each opened line's action links to its card in the service's
 * Reference (`#action-<id>`, spec §4.2), in a new tab where the page holds a form (`newTab`).
 */
import { useState, type ReactNode } from 'react';

import { Checkbox, Icon, NumberInput, Select } from '@/components/ui';
import { granted, toneOf, type RightsGroup, type RightsLine } from '@/lib/labels/rights-groups';
import { TRUST_LEVELS, type TrustLevel } from '@/lib/missions/macro-actions';
import { actionReferencePath } from '@/lib/services/links';
import { cn } from '@/lib/utils';
import {
  formatNumber,
  RIGHTS_WORDS,
  SORTING_WORDS,
  TRUST_LEVEL_HINTS,
  TRUST_LEVEL_LABELS,
} from '@/lib/vocabulary';

import styles from './rights-groups.styles';

type Gate = 'auto' | 'approval';

const FREE = 'auto';
const ASK = 'approval';
const OUT = 'out';

const CHIP = {
  free: styles.chipFree,
  ask: styles.chipAsk,
  mixed: styles.chipMixed,
  closed: styles.chipClosed,
} as const;

export interface RightsGroupsEdit {
  /** Tick or untick a group: open it at the default preset, or take all its lines out. */
  readonly onTick: (groupId: string, on: boolean) => void;
  /** Fill a group at a preset. */
  readonly onLevel: (groupId: string, level: TrustLevel) => void;
  /** One permission's behaviour; `null` leaves it out. */
  readonly onGate: (riskId: RightsLine['riskId'], gate: Gate | null) => void;
  /** One permission's limit; 0 when blank (the draft refuses to save it). */
  readonly onQuota: (riskId: RightsLine['riskId'], quota: number) => void;
}

export function RightsGroups({
  groups,
  mode,
  idPrefix,
  labelWord,
  edit,
  initiallyOpen = [],
  newTab = false,
}: {
  groups: readonly RightsGroup[];
  mode: 'read' | 'edit';
  /** Unique on the page: the ids of the ticks and the presets' radio groups. */
  idPrefix: string;
  /** The label's word, for the controls' accessible names. */
  labelWord: string;
  /** The callbacks of edit mode; ignored in read mode. */
  edit?: RightsGroupsEdit;
  /** The groups shown opened at first. */
  initiallyOpen?: readonly string[];
  /** Open the Reference links in a new tab: the page holds a form being written. */
  newTab?: boolean;
}) {
  const away = newTab ? { target: '_blank', rel: 'noopener' } : {};
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set(initiallyOpen));
  const editing = mode === 'edit' && edit !== undefined;
  const shown = editing ? groups : granted(groups);
  const toggle = (id: string) =>
    setUnfolded((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className={styles.groups} data-testid="rights-groups" data-mode={mode}>
      {editing && (
        <div className={styles.head} aria-hidden="true">
          <span />
          <span>{RIGHTS_WORDS.whatItCanDo}</span>
          <span className="max-[721px]:hidden">{RIGHTS_WORDS.preset}</span>
        </div>
      )}
      {shown.map((group) => {
        const open = unfolded.has(group.id);
        const on = group.level !== null;
        const id = `${idPrefix}-${group.id}`;
        const tone = toneOf(group);
        return (
          <div
            key={group.id}
            className={cn(styles.group, editing && !on && styles.off)}
            data-testid={`rights-group-${group.id}`}
            data-level={group.level ?? 'off'}
          >
            <div className={editing ? styles.rowEdit : styles.rowRead}>
              {editing && (
                <Checkbox
                  id={id}
                  checked={on}
                  aria-label={SORTING_WORDS.allow(group.label, labelWord)}
                  data-testid="group-tick"
                  onChange={(e) => edit.onTick(group.id, e.target.checked)}
                />
              )}
              <button
                type="button"
                className={styles.toggle}
                aria-expanded={open}
                aria-controls={`${id}-lines`}
                aria-label={RIGHTS_WORDS.unfold(group.label)}
                data-testid="group-toggle"
                onClick={() => toggle(group.id)}
              >
                <span className={styles.toggleLine}>
                  <span className={styles.arrow} aria-hidden="true" data-open={open}>
                    <Icon name="chevron" size={14} className={open ? 'rotate-90' : undefined} />
                  </span>
                  <span className={styles.name}>{group.label}</span>
                  <span className={cn(styles.chip, CHIP[tone])} data-testid="group-summary">
                    {tone === 'closed'
                      ? RIGHTS_WORDS.closed
                      : RIGHTS_WORDS.summary(group.free, group.ask)}
                  </span>
                </span>
                {group.description && (
                  <span className={styles.description}>{group.description}</span>
                )}
              </button>
              {editing && (
                <div className={styles.preset}>
                  <fieldset className={styles.segments}>
                    <legend className="sr-only">
                      {SORTING_WORDS.trustOf(group.label, labelWord)}
                    </legend>
                    {TRUST_LEVELS.map((level) => {
                      const lit = group.level === level;
                      return (
                        <label
                          key={level}
                          className={cn(styles.segment, lit && styles.segmentOn)}
                          title={TRUST_LEVEL_HINTS[level]}
                        >
                          <input
                            type="radio"
                            name={`trust-${id}`}
                            value={level}
                            checked={lit}
                            data-testid={`level-${level}`}
                            onChange={() => edit.onLevel(group.id, level)}
                          />
                          {TRUST_LEVEL_LABELS[level]}
                        </label>
                      );
                    })}
                  </fieldset>
                  <span
                    className={cn(styles.custom, group.level !== 'custom' && styles.customHidden)}
                    data-testid="group-custom"
                    aria-hidden={group.level !== 'custom'}
                  >
                    {RIGHTS_WORDS.custom}
                  </span>
                </div>
              )}
            </div>
            {open && (
              <div id={`${id}-lines`} className={editing ? styles.lines : styles.linesRead}>
                <table className={styles.table} data-testid={`rights-lines-${group.id}`}>
                  <thead>
                    <tr>
                      <th scope="col">{SORTING_WORDS.permission}</th>
                      <th scope="col" className={styles.colBehaviour}>
                        {SORTING_WORDS.behaviour}
                      </th>
                      <th scope="col" className={styles.colLimit}>
                        {SORTING_WORDS.limit}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.lines.map((line) => (
                      <tr
                        key={line.riskId}
                        data-testid="right-line"
                        data-risk={line.riskId}
                        data-gate={line.gate ?? OUT}
                      >
                        <td className={styles.permission}>
                          <ReferenceLink riskId={line.riskId} away={away}>
                            {line.name}
                          </ReferenceLink>
                        </td>
                        <td>
                          {editing ? (
                            <GateSelect line={line} edit={edit} />
                          ) : (
                            <GateChip gate={line.gate} />
                          )}
                        </td>
                        <td>
                          {editing ? (
                            <LimitInput line={line} edit={edit} />
                          ) : (
                            <LimitText line={line} />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function gateWord(gate: Gate | null): string {
  return gate === FREE
    ? SORTING_WORDS.runsFreely
    : gate === ASK
      ? SORTING_WORDS.asksFirst
      : SORTING_WORDS.leftOut;
}

function gateClass(gate: Gate | null): string {
  return gate === FREE ? styles.gateFree : gate === ASK ? styles.gateAsk : styles.gateOut;
}

function GateChip({ gate }: { gate: Gate | null }) {
  return (
    <span className={cn(styles.gate, gateClass(gate))} data-testid="right-gate">
      {gateWord(gate)}
    </span>
  );
}

function GateSelect({ line, edit }: { line: RightsLine; edit: RightsGroupsEdit }) {
  const value = line.gate ?? OUT;
  return (
    <Select
      size="sm"
      aria-label={SORTING_WORDS.behaviourOf(line.name)}
      value={value}
      className={cn(styles.select, line.gate !== null && gateClass(line.gate))}
      data-testid="right-gate"
      onChange={(e) => {
        const next = e.target.value;
        edit.onGate(line.riskId, next === FREE ? 'auto' : next === ASK ? 'approval' : null);
      }}
    >
      <option value={FREE}>{SORTING_WORDS.runsFreely}</option>
      <option value={ASK}>{SORTING_WORDS.asksFirst}</option>
      <option value={OUT}>{SORTING_WORDS.leftOut}</option>
    </Select>
  );
}

function periodWord(seconds: number): string {
  return SORTING_WORDS.perPeriod[seconds] ?? SORTING_WORDS.perSeconds(seconds);
}

function LimitText({ line }: { line: RightsLine }) {
  if (line.quota === null) return <span className={styles.limitText}>—</span>;
  return (
    <span className={styles.limitText} data-testid="right-limit">
      {formatNumber(line.quota)}
      {line.periodSeconds === undefined ? '' : ` ${periodWord(line.periodSeconds)}`}
    </span>
  );
}

function LimitInput({ line, edit }: { line: RightsLine; edit: RightsGroupsEdit }) {
  if (line.quota === null) return <span className={styles.limitText}>—</span>;
  return (
    <span className={styles.limit}>
      <NumberInput
        size="sm"
        min={1}
        aria-label={SORTING_WORDS.limitOf(line.name)}
        value={line.quota}
        className={styles.quota}
        data-testid="right-quota"
        onValueChange={(quota) => edit.onQuota(line.riskId, quota ?? 0)}
      />
      {line.periodSeconds === undefined ? null : periodWord(line.periodSeconds)}
    </span>
  );
}

/** An action's name, linked to its card in the Reference; plain text for an id that is none. */
function ReferenceLink({
  riskId,
  away,
  children,
}: {
  riskId: string;
  away: { target?: string; rel?: string };
  children: ReactNode;
}) {
  const href = actionReferencePath(riskId);
  if (href === null) return <>{children}</>;
  return (
    <a href={href} data-testid="right-reference" {...away}>
      {children}
    </a>
  );
}
