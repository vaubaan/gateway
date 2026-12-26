'use client';

/**
 * One label's rights on the account page, as a card that folds (spec §4.2: "each with its
 * rights (macro-actions at a trust level, opened line by line: action, gate, quota and
 * period)"). Its rows are `RightsGroups` in edit mode, the component the mission's "Details"
 * reads them with: a row per group of the catalog, a tick, the presets Careful, Trusting and
 * Autonomous, and opened, each permission with its behaviour and limit. A label shows only the
 * groups of its level (`scopeOfLabel`): root's, or its resources'. The foot counts the groups
 * allowed and sets every row at once. Nothing is written here: the lines are part of the
 * page's draft, saved with the rules.
 */
import { Button, Icon, LabelTag } from '@/components/ui';
import { RightsGroups } from '@/components/labels/rights-groups';
import { DEFAULT_TRUST_LEVEL, TRUST_LEVELS } from '@/lib/missions/macro-actions';
import {
  RIGHTS_WORDS,
  SORTING_WORDS,
  TRUST_LEVEL_HINTS,
  TRUST_LEVEL_LABELS,
} from '@/lib/vocabulary';
import type { SortingCatalogView } from '@/server/accounts/sorting-service';

import { catalogInScope, groupsOfDraft, scopeOfLabel } from '@/lib/labels/rights-groups';
import {
  openedAt,
  withBehaviour,
  withMacroAction,
  withRight,
  type DraftRight,
} from '@/lib/labels/rights';
import styles from './labels.styles';

export function LabelRights({
  labelKey,
  level,
  word,
  holds,
  items = null,
  rights,
  catalog,
  open,
  onToggle,
  onChange,
}: {
  /** The label's key in the draft (`*root` for the built-in one). */
  labelKey: string;
  /** The level it holds (`scopeOfLabel`): `root`, a grant level; `null`: its grant's. */
  level: string | null;
  /** How a person reads it: `account`, `prod`. */
  word: string;
  /** What it holds and who picks it, beside its name: "sbw-masterclass · masterclass-live". */
  holds: string;
  /** Its resources and their settings, shown under the head whether the card is open or not. */
  items?: React.ReactNode;
  rights: readonly DraftRight[];
  catalog: SortingCatalogView;
  open: boolean;
  onToggle: () => void;
  onChange: (rights: DraftRight[]) => void;
}) {
  // What this label can decide: the presets fill only these.
  const scoped = catalogInScope(catalog, scopeOfLabel(catalog, level));
  const groups = groupsOfDraft(rights, catalog, labelKey, level);
  const free = groups.reduce((n, g) => n + g.free, 0);
  const ask = groups.reduce((n, g) => n + g.ask, 0);
  const allowed = groups.filter((g) => g.level !== null).length;
  const riskOf = (riskId: string) => scoped.risks.find((r) => r.risk_id === riskId);

  return (
    <section
      className={styles.card}
      // The built-in ones by their key, whatever their word on this service.
      data-testid={`label-rights-${labelKey.startsWith('*') ? labelKey.slice(1) : word}`}
    >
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
            <span className={styles.cardHolds}>
              {groups.length === 0 ? SORTING_WORDS.nothingToAllow : SORTING_WORDS.grantsNothing}
            </span>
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
      {items}
      {open && groups.length === 0 && (
        <p className={styles.cardEmpty} data-testid="rights-nothing">
          {RIGHTS_WORDS.decidesNothing(word)}
        </p>
      )}
      {open && groups.length > 0 && (
        <>
          <div className={styles.cardBody}>
            <RightsGroups
              groups={groups}
              mode="edit"
              idPrefix={`rights-${labelKey}`}
              labelWord={word}
              edit={{
                onTick: (id, on) =>
                  onChange(
                    withMacroAction(rights, scoped, labelKey, id, on ? DEFAULT_TRUST_LEVEL : null),
                  ),
                onLevel: (id, level) =>
                  onChange(withMacroAction(rights, scoped, labelKey, id, level)),
                onGate: (riskId, gate) => {
                  const risk = riskOf(riskId);
                  if (risk) onChange(withBehaviour(rights, scoped, labelKey, risk, gate));
                },
                onQuota: (riskId, quota) =>
                  onChange(withRight(rights, labelKey, riskId, { quota })),
              }}
            />
          </div>
          <div className={styles.cardFoot}>
            <span data-testid="rights-foot">
              {SORTING_WORDS.foot(allowed, groups.length, free, ask)}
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
                  onClick={() => onChange(openedAt(rights, scoped, labelKey, level))}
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
