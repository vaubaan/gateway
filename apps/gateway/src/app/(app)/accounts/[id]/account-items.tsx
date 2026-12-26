/**
 * The items of an account on its page, in the service's own words (intent
 * scope-a-mission-with-my-own-labels, "Read an account in the service's own words"; intent
 * decide-once-what-an-agent-may-risk-on-my-account, "Sort what my account holds into labels"):
 * the list, titled with the word of the level a mission ticks ("Projects"), each row the label
 * its rules put it in and the running missions picking that label. The rules themselves are
 * the labels table above it (`labels/sorting-editor.tsx`). On an account with two resource
 * types (Brevo's domains and lists), the items are read type by type, each part titled with its
 * count ("2 domains", "3 lists"); intent scope-a-mission-with-my-own-labels, "Read an account's
 * resources by resource type".
 *
 * "Edit" opens the item's other settings (`?item=<id>`): its name, hidden from new missions,
 * the plugin's lists, posted to `/accounts/<id>/resources/<itemId>`. A label is never given by
 * hand: the rules place every item.
 */
import { AutoRefresh } from '@/components/accounts/AutoRefresh';
import shared from '@/components/accounts/account.styles';
import {
  Button,
  ButtonLink,
  Callout,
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
  shortDate,
  SORTING_WORDS,
} from '@/lib/vocabulary';
import { ownerListText, type OwnerList, type ServiceWord } from '@vaubaan/plugin-sdk';
import { editableMetadataKeys, METADATA_PREFIX, type AccountDetail } from '@/server/accounts';
import type { SortingView } from '@/server/accounts/sorting-service';
import type { MissionOnAccount } from '@/server/missions/mission-service';
import type { AccountResourceRecord } from '@/server/store';

import styles from '../accounts.styles';

/** The query parameters that unfold one row of the list. */
export const ITEM_PARAMS = { item: 'item' } as const;
export const ITEMS_ANCHOR = 'items';
/** Items listed before "All N". */
const ITEMS_SHOWN = 10;
const MAX_NAME_LENGTH = 80;

/** "2 projects", "1 project". */
export function nounCount(n: number, noun: ServiceWord): string {
  return `${formatNumber(n)} ${n === 1 ? noun.one : noun.other}`;
}

function listOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/**
 * The owner lists of an item's row, in the plugin's words: "Max daily budget per ad set: 80
 * EUR · Max bid: not set" (intent change-an-account-setting-without-a-new-key, "Read and set an
 * ad account's ceilings where it is listed"). `null` when its type declares none.
 */
export function ownerListsLine(
  item: Pick<AccountResourceRecord, 'metadata'>,
  lists: readonly OwnerList[],
): string | null {
  if (lists.length === 0) return null;
  return lists
    .map((list) => {
      const values = listOf(item.metadata?.[list.key]);
      const unit = list.unit === undefined ? '' : ` ${ownerListText(list.unit, item.metadata)}`;
      return `${list.label}: ${values.length === 0 ? ACCOUNT_WORDS.notSet : `${values.join(', ')}${unit}`}`;
    })
    .join(' · ');
}

/** The other settings of an item, under its row: its name, hidden, the plugin's lists. */
function ItemEditor({
  item,
  lists,
  action,
  cancelHref,
}: {
  item: AccountResourceRecord;
  /** The owner lists its type declares: their label and help replace the bare key. */
  lists: readonly OwnerList[];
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
      {listKeys.map((key) => {
        const declared = lists.find((list) => list.key === key);
        return (
          <div key={key} className={styles.editorWide}>
            <Field
              label={declared?.label ?? key.replace(/_/g, ' ')}
              htmlFor={`${formId}-${key}`}
              hint={
                declared
                  ? ownerListText(declared.help, item.metadata)
                  : 'One entry per line, or separated by spaces or commas.'
              }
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
        );
      })}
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

/** Resources a label card lists before "All N". */
export const CARD_ITEMS_SHOWN = 5;
/** Where a label card's resources sit on the page: the rights section. */
export const RIGHTS_ANCHOR = 'rights';

/**
 * One label's resources in its card, folded or not (intent scope-a-mission-with-my-own-labels,
 * "Read each label's resources and their settings in its card"): each line its id and name, its
 * tags, its owner lists, and "Settings", always visible, which opens its form under it
 * (`?item=<id>`). The first `CARD_ITEMS_SHOWN`, then "All N"; the one being edited is always shown.
 */
export function LabelItems({
  items,
  detail,
  selfRefs,
  unfolded,
  base,
  now,
}: {
  items: readonly AccountResourceRecord[];
  detail: AccountDetail;
  selfRefs: ReadonlySet<string>;
  unfolded: { readonly item: string | null };
  base: string;
  now: Date;
}) {
  if (items.length === 0) return null;
  const anchor = `#${RIGHTS_ANCHOR}`;
  const listsOf = (item: AccountResourceRecord): readonly OwnerList[] =>
    (item.level !== null ? detail.owner_lists[item.level] : undefined) ?? [];
  const line = (item: AccountResourceRecord) => {
    const lists = ownerListsLine(item, listsOf(item));
    return (
      <li key={item.id} className={styles.cardItem} data-testid={`card-item-${item.ref}`}>
        <span className={shared.namedText}>
          <span>
            <Mono>{item.ref}</Mono>{' '}
            {item.displayName !== item.ref && (
              <span className={shared.quiet}>{item.displayName}</span>
            )}{' '}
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
          {lists !== null && (
            <span className={shared.sub} data-testid={`owner-lists-${item.ref}`}>
              {lists}
            </span>
          )}
        </span>
        {unfolded.item !== item.id && (
          <ButtonLink
            href={`${base}?${ITEM_PARAMS.item}=${encodeURIComponent(item.id)}${anchor}`}
            size="sm"
            variant="ghost"
            aria-label={`${ACCOUNT_WORDS.itemSettings} of ${item.ref}`}
          >
            {ACCOUNT_WORDS.itemSettings}
          </ButtonLink>
        )}
        {unfolded.item === item.id && (
          <div className={styles.cardItemEditor}>
            <ItemEditor
              item={item}
              lists={listsOf(item)}
              action={`${base}/resources/${encodeURIComponent(item.id)}`}
              cancelHref={`${base}${anchor}`}
            />
          </div>
        )}
      </li>
    );
  };
  const editing = items.findIndex((item) => item.id === unfolded.item);
  const shown = Math.max(CARD_ITEMS_SHOWN, editing + 1);
  const more = items.slice(shown);
  return (
    <>
      <ul className={styles.cardItems} data-testid="card-items">
        {items.slice(0, shown).map(line)}
      </ul>
      {more.length > 0 && (
        <div className={styles.cardMore}>
          <Disclosure
            id={`card-items:${items[0]?.id ?? ''}`}
            show={`All ${formatNumber(items.length)}`}
            hide={`Show the first ${formatNumber(shown)} only`}
          >
            <ul className={styles.cardItems}>{more.map(line)}</ul>
          </Disclosure>
        </div>
      )}
    </>
  );
}

/**
 * The account's live resources by the label their rules put them in (`*root` for the account
 * itself), in the account's order, a gone one after the live ones; those in no label are left
 * out (the labels table names them).
 */
export function itemsByLabel(
  resources: readonly AccountResourceRecord[],
  sorting: Pick<SortingView, 'resources'> | null,
): Map<string, AccountResourceRecord[]> {
  const placed = new Map((sorting?.resources ?? []).map((r) => [r.ref, r] as const));
  const ordered = [
    ...resources.filter((item) => item.staleSince === null),
    ...resources.filter((item) => item.staleSince !== null),
  ];
  const byLabel = new Map<string, AccountResourceRecord[]>();
  for (const item of ordered) {
    const where = placed.get(item.ref);
    const label = where?.root === true ? '*root' : (where?.label ?? null);
    if (label === null) continue;
    byLabel.set(label, [...(byLabel.get(label) ?? []), item]);
  }
  return byLabel;
}

/** "Updated 2 h ago. Refresh", for the head of the labels table (or the items list). */
export function UpdatedLine({
  detail,
  stale,
  base,
  now,
}: {
  detail: AccountDetail;
  stale: boolean;
  base: string;
  now: Date;
}) {
  return (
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
      <AutoRefresh accountIds={stale ? [detail.account.id] : []} />
      {/* Small, for right after a key's scope changed at the service. */}
      <form method="post" action={`${base}/discover`} className={styles.inlineForm}>
        <button type="submit" className={styles.linkButton}>
          {ACCOUNT_ACTIONS.refresh}
        </button>
      </form>
    </>
  );
}

/** The lists the service refused at the last refresh, under the labels table; `null` if none. */
export function UnreadNote({ detail }: { detail: AccountDetail }) {
  const unread = detail.discovery?.unread ?? [];
  if (unread.length === 0) return null;
  return (
    <div className={styles.labelsNote}>
      <Callout
        tone="warning"
        title={ACCOUNT_WORDS.notRead(detail.service_label)}
        testId="account-items-unread"
      >
        {unread.map((u) => (
          <p key={`${u.type}:${u.reason}`}>{u.reason}</p>
        ))}
      </Callout>
    </div>
  );
}

interface TypeGroup {
  readonly id: string;
  /** The type's word; `null`: the items whose type discovery has not given yet. */
  readonly word: ServiceWord | null;
  readonly items: readonly AccountResourceRecord[];
}

/**
 * The items type by type: the account itself first (an SDK 6 account's root resource, in its
 * root word), then the grant's order, those of no known type last; `null` on an account of
 * one type, read as one list. A type the account holds nothing of is left out, unless the last
 * discovery could not read its list (`unread`): it then shows, empty, with the reason.
 */
export function typeGroups(
  items: readonly AccountResourceRecord[],
  levels: readonly { readonly name: string; readonly word: string; readonly other: string }[],
  root: { readonly refs: ReadonlySet<string>; readonly word: string } = {
    refs: new Set(),
    word: 'account',
  },
  unread: ReadonlySet<string> = new Set(),
): TypeGroup[] | null {
  if (levels.length < 2) return null;
  const known = new Set(levels.map((l) => l.name));
  const below = items.filter((item) => !root.refs.has(item.ref));
  const groups: TypeGroup[] = [
    {
      id: 'root',
      word: { one: root.word, other: root.word },
      items: items.filter((item) => root.refs.has(item.ref)),
    },
    ...levels.map((l) => ({
      id: l.name,
      word: { one: l.word, other: l.other },
      items: below.filter((item) => item.level === l.name),
    })),
  ];
  groups.push({
    id: 'unknown',
    word: null,
    items: below.filter((item) => item.level === null || !known.has(item.level)),
  });
  return groups.filter((g) => g.items.length > 0 || unread.has(g.id));
}

export function ItemsSection({
  detail,
  sorting,
  running,
  selfRefs,
  stale,
  unfolded,
  base,
  revoked,
  now,
}: {
  detail: AccountDetail;
  /** Where the rules put each item; `null` for an account its plugin does not serve. */
  sorting: SortingView | null;
  running: readonly MissionOnAccount[];
  selfRefs: ReadonlySet<string>;
  stale: boolean;
  unfolded: { readonly item: string | null };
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
  const placed = new Map((sorting?.resources ?? []).map((r) => [r.ref, r] as const));
  const runningIds = new Set(running.map((m) => m.id));
  // The running missions picking each label, by the label's name.
  const pickers = new Map(
    (sorting?.labels ?? []).map(
      (label) => [label.name, label.missions.filter((m) => runningIds.has(m.id)).length] as const,
    ),
  );
  const anchor = `#${ITEMS_ANCHOR}`;
  const listsOf = (item: AccountResourceRecord): readonly OwnerList[] =>
    (item.level !== null ? detail.owner_lists[item.level] : undefined) ?? [];
  // The lists the service refused at the last discovery, by type (`DiscoveryRecord.unread`).
  const unreadReasons = new Map<string, string[]>();
  for (const u of detail.discovery?.unread ?? []) {
    unreadReasons.set(u.type, [...(unreadReasons.get(u.type) ?? []), u.reason]);
  }
  const unreadHint = (reasons: readonly string[]) => (
    <Callout
      tone="warning"
      title={ACCOUNT_WORDS.notRead(detail.service_label)}
      testId="account-items-unread"
    >
      {reasons.map((reason) => (
        <p key={reason}>{reason}</p>
      ))}
    </Callout>
  );

  const labelCell = (item: AccountResourceRecord) => {
    const where = placed.get(item.ref);
    // The account itself is in the built-in label root, read "root" (risk model §4.7).
    if (where?.root === true) {
      return (
        <span data-testid={`label-cell-${item.ref}`}>
          <LabelTag name="root" />
        </span>
      );
    }
    if (!where || where.label === null) {
      return <span className={shared.quiet}>{SORTING_WORDS.noLabelChoice}</span>;
    }
    return (
      <span data-testid={`label-cell-${item.ref}`}>
        <LabelTag name={where.label} />
      </span>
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
          {ownerListsLine(item, listsOf(item)) !== null && (
            <span className={shared.sub} data-testid={`owner-lists-${item.ref}`}>
              {ownerListsLine(item, listsOf(item))}
            </span>
          )}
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
        const label = placed.get(item.ref)?.label;
        const n = label ? (pickers.get(label) ?? 0) : 0;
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
        if (unfolded.item === item.id) {
          return (
            <ItemEditor
              item={item}
              lists={listsOf(item)}
              action={action}
              cancelHref={`${base}${anchor}`}
            />
          );
        }
        return null;
      }}
    />
  );
  // One list, cut after the first few; the item being edited is always in the part shown.
  const list = (rows: readonly AccountResourceRecord[], id: string) => {
    const editing = rows.findIndex((item) => item.id === unfolded.item);
    const shown = Math.max(ITEMS_SHOWN, editing + 1);
    const more = rows.slice(shown);
    return (
      <>
        {table(rows.slice(0, shown), false)}
        {more.length > 0 && (
          <Disclosure
            id={id}
            show={`All ${formatNumber(rows.length)}`}
            hide={`Show the first ${formatNumber(shown)} only`}
          >
            {table(more, true)}
          </Disclosure>
        )}
      </>
    );
  };
  const groups = typeGroups(
    items,
    sorting?.account.levels ?? [],
    {
      refs: new Set((sorting?.resources ?? []).filter((r) => r.root === true).map((r) => r.ref)),
      word: sorting?.account.root_word ?? 'account',
    },
    new Set(unreadReasons.keys()),
  );
  // On an account read as one list, every refused list is said above it.
  const allUnread = [...unreadReasons.values()].flat();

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
      {(items.length === 0 || groups === null) && allUnread.length > 0 && unreadHint(allUnread)}
      {items.length === 0 ? (
        <Hint>
          Nothing found yet.
          {!revoked &&
            ` Use “${ACCOUNT_ACTIONS.refresh}” once ${detail.service_label} is reachable.`}
        </Hint>
      ) : groups === null ? (
        list(items, 'account:items')
      ) : (
        groups.map((group) => (
          <div key={group.id} data-testid={`account-items-${group.id}`}>
            <h3 className={styles.typeTitle}>
              {group.word === null
                ? `${capitalize(ACCOUNT_WORDS.typeUnknown)} (${formatNumber(group.items.length)})`
                : capitalize(nounCount(group.items.length, group.word))}
            </h3>
            {unreadReasons.has(group.id) && unreadHint(unreadReasons.get(group.id) ?? [])}
            {group.items.length > 0 && list(group.items, `account:items:${group.id}`)}
          </div>
        ))
      )}
    </Section>
  );
}
