/**
 * The items of an account on its page, in the service's own words (intent
 * scope-a-mission-with-my-own-labels, "Read an account in the service's own words" and
 * "Label what an account holds"): the list is titled with the word of the level a
 * mission ticks ("Projects"), each row its Label cell and its Missions count, and one
 * short line above it reads the patterns and rules back, ending with "Change the rules".
 *
 * A Label cell opens the form that gives the item a label by hand (`?label=<id>`); "Edit"
 * opens the item's other settings (`?item=<id>`): its name, hidden from new missions, the
 * plugin's lists. Both post to `/accounts/<id>/resources/<itemId>`, which keeps the fields
 * a form does not carry.
 */
import { isUnlabelled } from '@/lib/labels/labels';
import Link from 'next/link';

import { AutoRefresh } from '@/components/accounts/AutoRefresh';
import shared from '@/components/accounts/account.styles';
import {
  Button,
  ButtonLink,
  Checkbox,
  DataTable,
  Disclosure,
  Field,
  Hint,
  Input,
  LabelTag,
  Mono,
  Section,
  Tag,
  Textarea,
  type Column,
} from '@/components/ui';
import {
  ACCOUNT_ACTIONS,
  ACCOUNT_WORDS,
  ACTIONS,
  agoSentence,
  capitalize,
  formatNumber,
  LABEL_WORDS,
  shortDate,
} from '@/lib/vocabulary';
import type { ServiceWord } from '@vaubaan/plugin-sdk';
import {
  accountLabelsPath,
  editableMetadataKeys,
  METADATA_PREFIX,
  type AccountDetail,
  type AccountLabelsView,
} from '@/server/accounts';
import type { MissionOnAccount } from '@/server/missions/mission-service';
import type { AccountResourceRecord } from '@/server/store';

import { qualifierLine } from './labels/labels-model';
import styles from '../accounts.styles';

/** The query parameters that unfold one row of the list. */
export const ITEM_PARAMS = { item: 'item', label: 'label' } as const;
export const ITEMS_ANCHOR = 'items';
/** Items listed before "All N". */
const ITEMS_SHOWN = 10;
const LABEL_HTML_PATTERN = '[a-z0-9][a-z0-9_\\-]*';
const MAX_NAME_LENGTH = 80;

/** "2 projects", "1 project". */
export function nounCount(n: number, noun: ServiceWord): string {
  return `${formatNumber(n)} ${n === 1 ? noun.one : noun.other}`;
}

function listOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** The labels of the account a mission reaches every item of: the service's read on the path. */
function onEveryItem(labels: AccountLabelsView | null): Set<string> {
  return new Set(
    (labels?.labels ?? []).filter((l) => l.read_from === 'path').map((label) => label.name),
  );
}

/**
 * The running missions that reach an item: those naming it, and those holding, now and
 * later, a label it carries, a label read on every item's path, or the unlabelled items
 * when it carries none of the owner's labels (`userLabels`).
 */
export function missionsOnItem(
  missions: readonly MissionOnAccount[],
  item: Pick<AccountResourceRecord, 'id' | 'labels'>,
  everyItem: ReadonlySet<string>,
  userLabels: ReadonlySet<string> = new Set(),
): number {
  const unlabelled = !item.labels.some((name) => userLabels.has(name));
  return missions.filter(
    (mission) =>
      mission.resource_ids.includes(item.id) ||
      mission.labels.some((label) =>
        isUnlabelled(label) ? unlabelled : item.labels.includes(label) || everyItem.has(label),
      ),
  ).length;
}

/**
 * The running missions that reach an item only as unlabelled: none names it, one of its
 * holdings holds the unlabelled items, and it carries no label of the owner. What a label
 * given to it takes it out of.
 */
export function unlabelledReaching(
  missions: readonly MissionOnAccount[],
  item: Pick<AccountResourceRecord, 'id' | 'labels'>,
  userLabels: ReadonlySet<string>,
): number {
  if (item.labels.some((name) => userLabels.has(name))) return 0;
  return missions.filter(
    (mission) => !mission.resource_ids.includes(item.id) && mission.labels.some(isUnlabelled),
  ).length;
}

/** The form of the Label cell: the label an item carries by hand. */
function ItemLabelForm({
  item,
  own,
  choices,
  action,
  cancelHref,
  leaves,
  one,
}: {
  item: AccountResourceRecord;
  own: string;
  choices: readonly string[];
  action: string;
  cancelHref: string;
  /** The running missions that reach the item as unlabelled: a label takes it out of them. */
  leaves: number;
  one: string;
}) {
  const id = `item-${item.id}-label`;
  return (
    <form method="post" action={action} className={styles.editor} data-testid="item-label-form">
      {leaves > 0 && (
        <p className={shared.quiet} data-testid="leaves-unlabelled">
          {LABEL_WORDS.leavesUnlabelled(leaves, `this ${one}`)}
        </p>
      )}
      <Field
        label={ACCOUNT_WORDS.label}
        shape="lower-case letters, digits, dashes and underscores"
        htmlFor={id}
        hint={LABEL_WORDS.byHandHint}
      >
        <Input
          id={id}
          name="label"
          defaultValue={own}
          list={`${id}-choices`}
          pattern={LABEL_HTML_PATTERN}
          autoFocus
          mono
        />
      </Field>
      <datalist id={`${id}-choices`}>
        {choices.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <div className={styles.editorActions}>
        <Button type="submit" variant="primary" size="sm">
          {ACCOUNT_ACTIONS.save}
        </Button>
        <ButtonLink href={cancelHref} variant="ghost" size="sm">
          {ACTIONS.cancel}
        </ButtonLink>
      </div>
    </form>
  );
}

/** The other settings of an item, under its row: its name, hidden, the plugin's lists. */
function ItemEditor({
  item,
  action,
  cancelHref,
}: {
  item: AccountResourceRecord;
  action: string;
  cancelHref: string;
}) {
  const formId = `item-${item.id}`;
  const listKeys = editableMetadataKeys(item.metadata);
  return (
    <form method="post" action={action} className={styles.editor} data-testid="item-editor">
      <input type="hidden" name="hidden_present" value="1" />
      <Field label="Name" shape="how it appears in missions" htmlFor={`${formId}-name`}>
        <Input
          id={`${formId}-name`}
          name="display_name"
          defaultValue={item.displayName}
          maxLength={MAX_NAME_LENGTH}
        />
      </Field>
      {listKeys.map((key) => (
        <div key={key} className={styles.editorWide}>
          <Field
            label={key.replace(/_/g, ' ')}
            htmlFor={`${formId}-${key}`}
            hint="One entry per line, or separated by spaces or commas."
          >
            <Textarea
              id={`${formId}-${key}`}
              name={`${METADATA_PREFIX}${key}`}
              rows={2}
              spellCheck={false}
              defaultValue={listOf(item.metadata?.[key]).join('\n')}
              mono
            />
          </Field>
        </div>
      ))}
      <div className={styles.editorWide}>
        <Checkbox name="hidden" defaultChecked={item.hidden}>
          Hide from new missions (the missions that already name it keep it)
        </Checkbox>
        {item.hidden && !item.hiddenEdited && (
          <Hint>
            Hidden when the account was refreshed: the key most likely may only read it. Untick to
            offer it to new missions; a refresh then keeps your choice.
          </Hint>
        )}
      </div>
      <div className={styles.editorActions}>
        <Button type="submit" variant="primary" size="sm">
          {ACCOUNT_ACTIONS.save}
        </Button>
        <ButtonLink href={cancelHref} variant="ghost" size="sm">
          {ACTIONS.cancel}
        </ButtonLink>
      </div>
    </form>
  );
}

/** The one short line above the list: the patterns and rules read back, then "Change the rules". */
function ReadBack({
  accountId,
  serviceName,
  noun,
  labels,
}: {
  accountId: string;
  serviceName: string;
  noun: ServiceWord;
  labels: AccountLabelsView;
}) {
  const fromService = labels.labels.filter((label) => label.kind === 'service');
  return (
    <div className={styles.readBack}>
      <p className={styles.readBackLine} data-testid="labels-read-back">
        {labels.summary} ·{' '}
        <Link href={accountLabelsPath(accountId)} className={shared.reveal}>
          {LABEL_WORDS.changeTheRules}
        </Link>
      </p>
      {labels.user_label_levels.some((level) => level.qualifies === true) && (
        <p className={styles.readBackLine} data-testid="labels-who">
          {LABEL_WORDS.who}:{' '}
          {qualifierLine(labels.labels, {
            notLabelled: LABEL_WORDS.notLabelled,
            anyoneElse: LABEL_WORDS.anyoneElse,
          })}
        </p>
      )}
      {fromService.length > 0 && (
        <p className={styles.readBackLine} data-testid="service-labels">
          {LABEL_WORDS.fromService(serviceName)}{' '}
          {fromService.map((label) => (
            <span key={label.id} title={label.effect ?? undefined}>
              <LabelTag name={label.word} service />{' '}
            </span>
          ))}
          {fromService.some((label) => label.read_from === 'path')
            ? LABEL_WORDS.onEvery(noun.one, serviceName)
            : null}
        </p>
      )}
    </div>
  );
}

export function ItemsSection({
  detail,
  labels,
  running,
  selfRefs,
  stale,
  unfolded,
  base,
  revoked,
  now,
}: {
  detail: AccountDetail;
  labels: AccountLabelsView | null;
  running: readonly MissionOnAccount[];
  selfRefs: ReadonlySet<string>;
  stale: boolean;
  unfolded: { readonly item: string | null; readonly label: string | null };
  base: string;
  revoked: boolean;
  now: Date;
}) {
  const { account } = detail;
  // The items no longer found after the live ones, each part in the account's own order.
  const items = [
    ...detail.resources.filter((item) => item.staleSince === null),
    ...detail.resources.filter((item) => item.staleSince !== null),
  ];
  const noun = detail.resource_noun;
  const reachable = items.filter((item) => item.staleSince === null && !selfRefs.has(item.ref));
  const kinds = new Map((labels?.labels ?? []).map((label) => [label.name, label] as const));
  const everyItem = onEveryItem(labels);
  const userLabels = new Set(
    (labels?.labels ?? []).filter((l) => l.kind === 'user').map((l) => l.name),
  );
  // A level whose items are never listed (Gmail's correspondents) gives no item a label.
  const byHand = (labels?.user_label_levels ?? []).some(
    (level) => level.byHand && level.qualifies !== true,
  );
  const anchor = `#${ITEMS_ANCHOR}`;

  const labelCell = (item: AccountResourceRecord) => {
    const ofService = item.labels.filter(
      (name) => kinds.get(name)?.kind === 'service' || name === item.serviceLabel,
    );
    const own = item.labels.filter((name) => !ofService.includes(name));
    const tags = (
      <>
        {own.map((name) => (
          <LabelTag key={name} name={name} />
        ))}
        {ofService.map((name) => (
          <span key={name} title={LABEL_WORDS.givenByService(detail.service_label)}>
            <LabelTag name={kinds.get(name)?.word ?? name} service />
          </span>
        ))}
        {own.length + ofService.length === 0 && (
          <span className={shared.quiet}>{LABEL_WORDS.noLabel}</span>
        )}
      </>
    );
    if (revoked || !byHand) return <span>{tags}</span>;
    return (
      <Link
        href={`${base}?${ITEM_PARAMS.label}=${encodeURIComponent(item.id)}${anchor}`}
        aria-label={LABEL_WORDS.labelItem(item.ref)}
        className={styles.labelCell}
        data-testid={`label-cell-${item.ref}`}
      >
        {tags}
      </Link>
    );
  };

  const columns: readonly Column<AccountResourceRecord>[] = [
    {
      id: 'item',
      header: capitalize(noun.one),
      // Takes what the other columns leave: they keep the width of what they hold.
      width: '99%',
      cell: (item) => (
        <span className={shared.namedText}>
          <span>
            <Mono>{item.ref}</Mono>{' '}
            {/* A reason the service gave before means nothing once it no longer lists the item. */}
            {item.hidden && (item.hiddenEdited || item.staleSince === null) && (
              <Tag>
                {item.hiddenEdited ? ACCOUNT_WORDS.hidden : ACCOUNT_WORDS.hiddenByDiscovery}
              </Tag>
            )}{' '}
            {selfRefs.has(item.ref) && <Tag tone="warn">{ACCOUNT_WORDS.self}</Tag>}{' '}
            {item.staleSince && (
              <Tag tone="warn">
                {ACCOUNT_WORDS.gone} since {shortDate(item.staleSince, now)}
              </Tag>
            )}
          </span>
          {item.displayName !== item.ref && <span className={shared.sub}>{item.displayName}</span>}
        </span>
      ),
    },
    { id: 'label', header: ACCOUNT_WORDS.label, nowrap: true, cell: labelCell },
    {
      id: 'missions',
      header: ACCOUNT_WORDS.missions,
      align: 'right',
      nowrap: true,
      width: '1%',
      cell: (item) => {
        const n = missionsOnItem(running, item, everyItem, userLabels);
        return n === 0 ? <span className={shared.quiet}>—</span> : formatNumber(n);
      },
    },
  ];

  const table = (rows: readonly AccountResourceRecord[], headless: boolean) => (
    <DataTable
      caption={`What ${account.displayName} holds`}
      columns={columns}
      rows={rows}
      rowKey={(item) => item.id}
      headless={headless}
      rowTone={(item) => (item.staleSince ? 'quiet' : undefined)}
      actions={
        revoked
          ? undefined
          : (item) => (
              <ButtonLink
                href={`${base}?${ITEM_PARAMS.item}=${encodeURIComponent(item.id)}${anchor}`}
                size="sm"
                aria-label={`Edit ${item.ref}`}
              >
                Edit
              </ButtonLink>
            )
      }
      rowDetail={(item) => {
        if (revoked) return null;
        const action = `${base}/resources/${encodeURIComponent(item.id)}`;
        if (unfolded.label === item.id) {
          const own =
            (labels?.labels ?? []).find(
              (label) => label.kind === 'user' && label.by_hand.includes(item.id),
            )?.name ?? '';
          return (
            <ItemLabelForm
              item={item}
              leaves={unlabelledReaching(running, item, userLabels)}
              one={noun.one}
              own={own}
              choices={detail.label_choices}
              action={action}
              cancelHref={`${base}${anchor}`}
            />
          );
        }
        if (unfolded.item === item.id) {
          return <ItemEditor item={item} action={action} cancelHref={`${base}${anchor}`} />;
        }
        return null;
      }}
    />
  );
  // The item being edited is always in the part that is shown.
  const editing = items.findIndex(
    (item) => item.id === unfolded.item || item.id === unfolded.label,
  );
  const shown = Math.max(ITEMS_SHOWN, editing + 1);
  const first = items.slice(0, shown);
  const more = items.slice(shown);

  return (
    <Section
      title={capitalize(noun.other)}
      count={reachable.length}
      id={ITEMS_ANCHOR}
      note={
        revoked ? (
          'What it held when it was disconnected.'
        ) : (
          <>
            <span data-testid="account-updated">
              {detail.discovery
                ? `${ACCOUNT_WORDS.updated(agoSentence(detail.discovery.at, now))}${
                    detail.discovery.afterCall
                      ? `, ${ACCOUNT_WORDS.afterCallOf} ${detail.discovery.afterCall.tool}`
                      : ''
                  }.`
                : 'Nothing was looked for yet.'}
            </span>
            <AutoRefresh accountIds={stale ? [account.id] : []} />
            {/* Small, for right after a key's scope changed at the service. */}
            <form method="post" action={`${base}/discover`} className={styles.inlineForm}>
              <button type="submit" className={styles.linkButton}>
                {ACCOUNT_ACTIONS.refresh}
              </button>
            </form>
          </>
        )
      }
      testId="account-items"
    >
      {labels && !revoked && (
        <ReadBack
          accountId={account.id}
          serviceName={detail.service_label}
          noun={noun}
          labels={labels}
        />
      )}
      {items.length === 0 ? (
        <Hint>
          Nothing found yet.
          {!revoked &&
            ` Use “${ACCOUNT_ACTIONS.refresh}” once ${detail.service_label} is reachable.`}
        </Hint>
      ) : (
        <>
          {table(first, false)}
          {more.length > 0 && (
            <Disclosure
              id="account:items"
              show={`All ${formatNumber(items.length)}`}
              hide={`Show the first ${formatNumber(shown)} only`}
            >
              {table(more, true)}
            </Disclosure>
          )}
        </>
      )}
    </Section>
  );
}
