/**
 * The labels of a level that qualifies permissions (Gmail's correspondents, `qualifies`) as the
 * account's rules page still shows them under the rules, written with the old editor over
 * `/api/accounts/<id>/labels`: a mission's permission lines name them and the classifier reads
 * them at each call. They move into the label model with Lot 8; until then this keeps them
 * editable.
 */
import type { ServiceWord } from '@vaubaan/plugin-sdk';

import type { AccountLabels, AccountLabelsView } from './account-labels';
import type { Actor } from './account-views';

export interface QualifierLabels {
  readonly view: AccountLabelsView;
  /** The levels that qualify, by entity. */
  readonly levels: ReadonlySet<string>;
  /** The first such level's word ("correspondents"). */
  readonly word: ServiceWord;
}

/**
 * The account's qualifier labels when its plugin declares such a level and the actor may read
 * them (`AccountLabels.overview`: an owner, a share co-owner included, as the account page);
 * `null` otherwise.
 */
export async function qualifierLabelsOf(
  labels: Pick<AccountLabels, 'overview'>,
  actor: Actor,
  accountId: string,
): Promise<QualifierLabels | null> {
  let view: AccountLabelsView;
  try {
    view = await labels.overview(actor, accountId);
  } catch {
    // expected: not an owner of the account, or no plugin: no qualifier shown
    return null;
  }
  const levels = view.user_label_levels.filter((l) => l.qualifies === true);
  const first = levels[0];
  if (!first) return null;
  return {
    view,
    levels: new Set(levels.map((l) => l.level)),
    word: view.levels.find((l) => l.entity === first.level)?.word ?? {
      one: first.level,
      other: first.level,
    },
  };
}
