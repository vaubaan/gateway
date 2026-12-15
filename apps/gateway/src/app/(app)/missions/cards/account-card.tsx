'use client';

/**
 * One account of a mission (spec §4.2): its labels as rows, each reading its resources today
 * and its rights counted in badges; "Details" unfolds below the row, read-only, the label's
 * actions grouped per macro-action (`card-model.ts`). Nothing in a row is editable but the
 * pick: the creation/edit screen ticks the labels the role keeps (every label ticked when the
 * account is added); the mission page shows the labels picked, with one more column, the
 * mission's use of each label (the right closest to its quota, each right's use on hover).
 * Rights are changed on the account's page by an owner, never here.
 */
import { Fragment, useState } from 'react';
import Link from 'next/link';

import type { MissionCardSection } from '@vaubaan/plugin-sdk';

import { Button, Checkbox, Meter, Mono, ServiceMark, Icon } from '@/components/ui';
import type { ServiceMarkIcon } from '@/components/ui';
import { cn } from '@/lib/utils';
import { CARD_WORDS, formatNumber, ROUTES } from '@/lib/vocabulary';
import type { CatalogRisk } from '@/lib/missions/model';
import type { ServiceWord } from '@vaubaan/plugin-sdk';

import {
  gaugeOf,
  labelBadges,
  labelDetails,
  labelResourcesLine,
  type CardLabel,
  type DetailsTone,
  type LineUsage,
} from './card-model';
import styles from './cards.styles';

/** The account a card is about: what its head and its lines read. */
export interface CardAccount {
  readonly id: string;
  readonly service: string;
  readonly service_label: string;
  readonly display_name: string;
  readonly resource_noun: ServiceWord;
  /** The catalog, to word the rights. */
  readonly risks: readonly Pick<CatalogRisk, 'risk_id' | 'label' | 'env'>[];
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
  // One label's "Details" open at a time on a card.
  const [open, setOpen] = useState<string | null>(null);
  const columns = 3 + (editable ? 1 : 0) + (use ? 1 : 0);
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
              <th scope="col">{CARD_WORDS.mayDo}</th>
              {use && <th scope="col">{use.header}</th>}
              <th scope="col">
                <span className="sr-only">{CARD_WORDS.details}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {labels.map((l) => {
              const on = ticked?.includes(l.name) ?? true;
              const unfolded = open === l.name;
              const panelId = `details-${account.id}-${l.name}`;
              return (
                <Fragment key={l.name}>
                  <tr
                    className={cn(styles.row, !on && styles.rowOff)}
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
                    </td>
                    <td className={styles.badgesCell}>
                      <Badges label={l} />
                    </td>
                    {use && (
                      <td className={styles.today}>
                        <Gauge word={l.word} lines={use.byLabel[l.name] ?? []} />
                      </td>
                    )}
                    <td className={styles.detailsCell}>
                      <button
                        type="button"
                        className={styles.detailsToggle}
                        aria-expanded={unfolded}
                        aria-controls={unfolded ? panelId : undefined}
                        aria-label={CARD_WORDS.detailsOf(l.word)}
                        onClick={() => setOpen(unfolded ? null : l.name)}
                        data-testid="label-details-toggle"
                      >
                        {CARD_WORDS.details}{' '}
                        <Icon
                          name="chevron"
                          size={12}
                          className={unfolded ? '-rotate-90' : 'rotate-90'}
                        />
                      </button>
                    </td>
                  </tr>
                  {unfolded && (
                    <tr className={styles.detailsRow}>
                      <td colSpan={columns}>
                        <DetailsPanel id={panelId} account={account} label={l} newTab={editable} />
                      </td>
                    </tr>
                  )}
                </Fragment>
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

const TONE: Readonly<Record<DetailsTone, string | undefined>> = {
  free: styles.chipFree,
  ask: styles.chipAsk,
  mixed: styles.chipMuted,
};

function Chip({ tone, children }: { tone: string | undefined; children: React.ReactNode }) {
  return <span className={cn(styles.chip, tone)}>{children}</span>;
}

/** A label's rights counted: what runs freely, what asks first, every action. */
function Badges({ label }: { label: CardLabel }) {
  const badges = labelBadges(label);
  if (!badges) {
    return (
      <span className={styles.quiet} data-testid="label-grants-nothing">
        {CARD_WORDS.grantsNothing}
      </span>
    );
  }
  return (
    <span className={styles.badges} data-testid="label-badges">
      <Chip tone={styles.chipFree}>{CARD_WORDS.freeBadge(badges.free)}</Chip>
      <Chip tone={styles.chipAsk}>{CARD_WORDS.askBadge(badges.ask)}</Chip>
      <Chip tone={styles.chipMuted}>{CARD_WORDS.actionsBadge(badges.total)}</Chip>
    </span>
  );
}

/**
 * Every action a label lets the mission take, read-only, one folded group per macro-action
 * (catalog order); its owners change them on the account's page, which opens in a new tab
 * on the form so the mission being written is kept.
 */
export function DetailsPanel({
  id,
  account,
  label,
  newTab,
}: {
  id: string;
  account: CardAccount;
  label: CardLabel;
  newTab: boolean;
}) {
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const groups = labelDetails(account.risks, label);
  const away = newTab ? { target: '_blank', rel: 'noopener' } : {};
  const toggle = (group: string) =>
    setUnfolded((was) => {
      const next = new Set(was);
      if (!next.delete(group)) next.add(group);
      return next;
    });
  return (
    <div id={id} className={styles.panel} data-testid="label-details">
      <p className={styles.panelIntro}>
        {CARD_WORDS.detailsIntro(label.word)}{' '}
        <Link
          href={`${ROUTES.accounts}/${encodeURIComponent(account.id)}#rights`}
          data-testid="details-change"
          {...away}
        >
          {CARD_WORDS.changeItThere}
        </Link>
      </p>
      <div className={cn(styles.panelGrid, styles.panelHead)} aria-hidden="true">
        <span>{CARD_WORDS.detailsAction}</span>
        <span>{CARD_WORDS.detailsBehaviour}</span>
        <span>{CARD_WORDS.detailsLimit}</span>
      </div>
      {groups.map((g) => {
        const isOpen = unfolded.has(g.id);
        return (
          <div key={g.id} data-testid={`details-group-${g.id}`}>
            <button
              type="button"
              className={styles.groupToggle}
              aria-expanded={isOpen}
              onClick={() => toggle(g.id)}
            >
              <span>
                <span className={styles.groupArrow} aria-hidden="true">
                  <Icon name="chevron" size={12} className={isOpen ? 'rotate-90' : undefined} />
                </span>
                <span className={styles.groupName}>{g.label}</span>
              </span>
              <Chip tone={TONE[g.tone]}>{g.summary}</Chip>
            </button>
            {isOpen &&
              g.actions.map((a) => (
                <div
                  key={a.risk_id}
                  className={cn(styles.panelGrid, styles.detailsAction)}
                  data-testid="details-action"
                  data-permission={a.risk_id}
                >
                  <span>{a.name}</span>
                  <span>
                    <Chip tone={a.gate === 'approval' ? styles.chipAsk : styles.chipFree}>
                      {a.gate === 'approval' ? CARD_WORDS.asksFirst : CARD_WORDS.runsFreely}
                    </Chip>
                  </span>
                  <span className={styles.limit}>{a.limit}</span>
                </div>
              ))}
          </div>
        );
      })}
    </div>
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
