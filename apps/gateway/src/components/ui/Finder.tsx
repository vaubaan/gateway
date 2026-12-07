'use client';

/**
 * A list a person looks through by name, with a search field above it and, when
 * the caller gives some, filter chips: the services to connect, the Reference.
 * The items arrive already drawn and already in their order (alphabetical,
 * `lib/alphabetical.ts`); this only hides the ones that do not match, in the
 * browser, as the person types. Nothing is fetched and nothing is in the URL.
 *
 * - The search matches every word typed, in any order, anywhere in the item's
 *   `text` (its name and its one line of description), case and accents aside.
 * - Chips that are on add up: an item shows when it carries one of them.
 */
import { Fragment, useMemo, useState } from 'react';

import { FilterChips, SearchField, type FilterOption } from './Filter.tsx';
import { Rows } from './List.tsx';
import { PickGrid } from './Pick.tsx';

export interface FinderItem {
  readonly key: string;
  /** What the search reads: the name first, then whatever describes it. */
  readonly text: string;
  /** The filter values this item carries. */
  readonly facets?: readonly string[];
  readonly node: React.ReactNode;
}

/** Lowercase, without accents: "Équipe" and "equipe" are the same word. */
export function foldForSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** The items a query and a set of chips leave, in their order. */
export function findItems<Item extends Pick<FinderItem, 'text' | 'facets'>>(
  items: readonly Item[],
  query: string,
  selected: readonly string[],
): Item[] {
  const words = foldForSearch(query).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const text = foldForSearch(item.text);
    if (!words.every((word) => text.includes(word))) return false;
    return selected.length === 0 || selected.some((value) => item.facets?.includes(value));
  });
}

export function Finder({
  items,
  searchLabel,
  facets = [],
  facetsLabel = '',
  empty,
  layout,
  listLabel,
  testId,
}: {
  items: readonly FinderItem[];
  /** Names the search field, and is its placeholder ("Search services"). */
  searchLabel: string;
  /** The chips; without any, the search field alone. Each count is computed here. */
  facets?: readonly Omit<FilterOption, 'href' | 'count'>[];
  facetsLabel?: string;
  /** Said when nothing matches. */
  empty: string;
  /** How the items are drawn: a grid of cards (`PickCard`) or quiet rows (`Row`). */
  layout: 'cards' | 'rows';
  /** Names the list for assistive technology. */
  listLabel: string;
  testId?: string;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<readonly string[]>([]);
  const shown = useMemo(() => findItems(items, query, selected), [items, query, selected]);
  const options = facets
    .map((facet) => ({
      ...facet,
      count: items.filter((item) => item.facets?.includes(facet.value)).length,
    }))
    .filter((facet) => facet.count > 0);
  const toggle = (value: string) =>
    setSelected((current) =>
      current.includes(value) ? current.filter((v) => v !== value) : [...current, value],
    );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <SearchField
          label={searchLabel}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full max-w-72"
          data-testid="finder-search"
        />
        {options.length > 1 && (
          <FilterChips
            label={facetsLabel}
            options={options}
            selected={selected}
            onToggle={toggle}
          />
        )}
      </div>
      {shown.length > 0 ? (
        <List layout={layout} label={listLabel} testId={testId}>
          {/* Each item is drawn by the page as a `<li>` already (`PickCard`, `Row`). */}
          {shown.map((item) => (
            <Fragment key={item.key}>{item.node}</Fragment>
          ))}
        </List>
      ) : (
        <p className="m-0 text-small text-muted-foreground" data-testid="finder-empty">
          {empty}
        </p>
      )}
    </div>
  );
}

function List({
  layout,
  label,
  testId,
  children,
}: {
  layout: 'cards' | 'rows';
  label: string;
  testId?: string;
  children: React.ReactNode;
}) {
  return layout === 'cards' ? (
    <PickGrid label={label} testId={testId}>
      {children}
    </PickGrid>
  ) : (
    <Rows label={label} testId={testId}>
      {children}
    </Rows>
  );
}
