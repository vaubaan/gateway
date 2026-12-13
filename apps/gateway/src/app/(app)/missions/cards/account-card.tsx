'use client';

/**
 * One account of a mission (spec §4.2): its labels as rows, each reading its resources today
 * and, read-only, its rights in one line (`card-model.ts`). The creation/edit screen ticks the
 * labels the role keeps (every label ticked when the account is added); the mission page shows
 * the labels picked, with one more column, the mission's use of each label (the right closest
 * to its quota, each right's use on hover). Rights are changed on the account's labels by an
 * owner, never here.
 */
import type { MissionCardSection } from '@vaubaan/plugin-sdk';

import { Button, Checkbox, Meter, Mono, ServiceMark } from '@/components/ui';
import type { ServiceMarkIcon } from '@/components/ui';
import { CARD_WORDS, formatNumber } from '@/lib/vocabulary';
import type { CatalogRisk } from '@/lib/missions/model';
import type { ServiceWord } from '@vaubaan/plugin-sdk';

import {
  gaugeOf,
  labelResourcesLine,
  labelRightsLine,
  type CardLabel,
  type LineUsage,
} from './card-model';
import styles from './cards.styles';

/** The account a card is about: what its head and its lines read. */
export interface CardAccount {
  readonly service: string;
  readonly service_label: string;
  readonly display_name: string;
  readonly resource_noun: ServiceWord;
  /** The catalog, to word the rights. */
  readonly risks: readonly Pick<CatalogRisk, 'risk_id' | 'label'>[];
}

/** The use of the period per label, on the mission page only. */
export interface CardUse {
  /** The column head: "Use". */
  readonly header: string;
  /** Per label name: its rights' use in their current periods. */
  readonly byLabel: Readonly<Record<string, readonly LineUsage[]>>;
}

export function AccountCard({
  account,
  labels,
  icon,
  ticked = null,
  issues = [],
  use = null,
  checked = null,
  section = null,
  onTick,
  onRemove,
}: {
  account: CardAccount;
  /** The labels drawn: every label of the account on the form, the ones picked on the page. */
  labels: readonly CardLabel[];
  icon: ServiceMarkIcon | null;
  /** The ticked label names, on the form; `null` on the mission page (read-only). */
  ticked?: readonly string[] | null;
  /** What stands in the way on this account, in words. */
  issues?: readonly string[];
  use?: CardUse | null;
  /** On the mission page: "checked … · ↻ Check now". */
  checked?: React.ReactNode;
  /** The plugin's own section (the Git remote address), on the mission page. */
  section?: MissionCardSection | null;
  onTick?: (name: string, on: boolean) => void;
  onRemove?: () => void;
}) {
  const label = `${account.service_label} · ${account.display_name}`;
  const editable = ticked !== null;
  return (
    <section className={styles.card} aria-label={label} data-testid={`card-${account.service}`}>
      <div className={styles.head}>
        <ServiceMark name={account.service_label} icon={icon} />
        <span className={styles.account}>{label}</span>
        <span className={styles.headEnd}>
          {checked}
          {editable && onRemove && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={CARD_WORDS.removeCard(label)}
              onClick={onRemove}
            >
              Remove
            </Button>
          )}
        </span>
      </div>
      {issues.length > 0 && (
        <ul className={styles.issues} data-testid="card-issues">
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
      {labels.length === 0 ? (
        <p className={styles.sectionLine}>{CARD_WORDS.noLabel}</p>
      ) : (
        <table className={styles.table}>
          <thead>
            <tr>
              {editable && (
                <th scope="col" className={styles.tick}>
                  <span className="sr-only">{CARD_WORDS.picked}</span>
                </th>
              )}
              <th scope="col">{CARD_WORDS.label}</th>
              {use && <th scope="col">{use.header}</th>}
            </tr>
          </thead>
          <tbody>
            {labels.map((l) => {
              const on = ticked?.includes(l.name) ?? true;
              return (
                <tr
                  key={l.name}
                  className={`${styles.row} ${on ? '' : styles.rowOff}`}
                  data-testid={`label-${l.name}`}
                >
                  {editable && (
                    <td className={styles.tick}>
                      <Checkbox
                        checked={on}
                        aria-label={CARD_WORDS.tickLabel(l.word, label)}
                        onChange={(e) => onTick?.(l.name, e.target.checked)}
                      />
                    </td>
                  )}
                  <td className={styles.what}>
                    <span className={styles.actionName}>{l.word}</span>
                    <span className={styles.actionDescription} data-testid="label-resources">
                      {labelResourcesLine(account.resource_noun, l)}
                    </span>
                    <span className={styles.actionDescription} data-testid="label-rights">
                      {labelRightsLine(account.risks, l)}
                    </span>
                  </td>
                  {use && (
                    <td className={styles.today}>
                      <Gauge word={l.word} lines={use.byLabel[l.name] ?? []} />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {section && (
        <div className={styles.section} data-testid={`card-section-${account.service}`}>
          <p className={styles.sectionTitle}>{section.title}</p>
          {section.lines.map((line, i) => (
            // A plugin's lines may repeat a text: their place is their identity.
            <p key={i} className={styles.sectionLine}>
              {line.text}
              {line.value !== undefined && (
                <>
                  {' '}
                  <Mono>{line.value}</Mono>
                </>
              )}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

/** A label's use this period: the right closest to its quota, every right on hover. */
function Gauge({ word, lines }: { word: string; lines: readonly LineUsage[] }) {
  const top = gaugeOf(lines);
  if (!top) return <span aria-hidden="true">—</span>;
  return (
    <span className={styles.hover} data-testid={`gauge-${word}`}>
      <button type="button" className={styles.gaugeButton} aria-label={CARD_WORDS.usageOf(word)}>
        <Meter used={top.used} limit={top.quota} threshold={0} />
      </button>
      <div className={styles.popover} role="tooltip">
        <p className={styles.popoverTitle}>{CARD_WORDS.usageOf(word)}</p>
        <ul className={styles.popoverList}>
          {lines.map((u) => (
            <li key={u.riskId} data-permission={u.riskId}>
              {u.label} · {formatNumber(u.used)} / {formatNumber(u.quota)} ·{' '}
              {u.gate === 'approval' ? CARD_WORDS.asksFirst : CARD_WORDS.runsFreely}
            </li>
          ))}
        </ul>
        <span className={styles.popoverNote}>{CARD_WORDS.gaugeRule}</span>
      </div>
    </span>
  );
}
