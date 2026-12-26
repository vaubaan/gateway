/**
 * A Meta Ads account's items as its page shows them: each ad account row with its ceilings in
 * the plugin's words (intent change-an-account-setting-without-a-new-key, "Read and set an ad
 * account's ceilings where it is listed"), and a type whose list Meta refused at the last
 * refresh shown with the reason, even empty (intent scope-a-mission-with-my-own-labels, "Be
 * told why a service listed none of a resource type"). Rendered to static markup.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import {
  ItemsSection,
  itemsByLabel,
  LabelItems,
  ownerListsLine,
  typeGroups,
  UnreadNote,
} from '@/app/(app)/accounts/[id]/account-items';
import { LabelRights } from '@/app/(app)/accounts/[id]/labels/label-rights';
import type { AccountDetail, DiscoveryRecord } from '@/server/accounts';
import type { SortingView } from '@/server/accounts/sorting-service';
import type { AccountResourceRecord } from '@/server/store';
import { metaAdsResourceTypes } from '@vaubaan/plugin-meta-ads';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}));

function resource(
  ref: string,
  level: string,
  metadata: Record<string, unknown> | null = null,
): AccountResourceRecord {
  return {
    id: `r-${ref}`,
    accountId: 'm',
    ref,
    labels: [],
    serviceLabel: null,
    level,
    parentRef: null,
    fields: null,
    displayName: ref,
    discoveredAt: '2026-12-26T00:00:00.000Z',
    metadata,
    ownerMetadata: null,
    displayNameEdited: false,
    hidden: false,
    hiddenEdited: false,
    staleSince: null,
  };
}

const LEVELS = [
  { name: 'account', word: 'ad account', other: 'ad accounts' },
  { name: 'page', word: 'page', other: 'pages' },
  { name: 'instagram-account', word: 'instagram account', other: 'instagram accounts' },
];
const OWNER_LISTS = Object.fromEntries(
  metaAdsResourceTypes.flatMap((t) => (t.ownerLists ? [[t.id, t.ownerLists]] : [])),
);
const SET = resource('953065230623356', 'account', {
  currency: 'EUR',
  max_daily_budget: ['80'],
  max_bid: [],
});
const PAGES_REFUSED = 'Meta refused the list of Pages (code 10, “(#10) Requires pages_show_list”).';

function render(
  items: readonly AccountResourceRecord[],
  unread: DiscoveryRecord['unread'],
  unfolded: string | null = null,
): string {
  const discovery: DiscoveryRecord = {
    at: '2026-12-26T14:12:50.199Z',
    ok: true,
    count: items.length,
    error: null,
    afterCall: null,
    ...(unread ? { unread } : {}),
  };
  const detail = {
    account: { id: 'm', displayName: 'Meta Ads' },
    resources: items,
    resource_noun: { one: 'ad account', other: 'ad accounts' },
    discovery,
    owner_lists: OWNER_LISTS,
    service_label: 'Meta Ads',
  } as unknown as AccountDetail;
  const sorting = {
    account: { levels: LEVELS, root_word: 'business' },
    resources: [],
    labels: [],
  } as unknown as SortingView;
  return renderToStaticMarkup(
    <ItemsSection
      detail={detail}
      sorting={sorting}
      running={[]}
      selfRefs={new Set()}
      stale={false}
      unfolded={{ item: unfolded }}
      base="/accounts/m"
      revoked={false}
      now={new Date('2026-12-26T15:00:00.000Z')}
    />,
  );
}

const text = (html: string) => html.replace(/<[^>]*>/g, '');

describe("an ad account's ceilings where it is listed", () => {
  it('shows each ceiling on the row with its unit, or not set', () => {
    expect(ownerListsLine(SET, OWNER_LISTS.account ?? [])).toBe(
      'Max daily budget per ad set: 80 EUR · Max bid: not set',
    );
    expect(text(render([SET], undefined))).toContain(
      'Max daily budget per ad set: 80 EUR · Max bid: not set',
    );
  });

  it("names each ceiling in the Edit form with the plugin's label and its unit and role", () => {
    const form = text(render([SET], undefined, SET.id));
    expect(form).toContain('Max daily budget per ad set');
    expect(form).toContain('One amount in EUR');
    expect(form).toContain('Empty refuses every budget.');
    expect(form).not.toContain('max daily budget');
    expect(form).not.toContain('One entry per line');
  });

  it('keeps the bare key and the generic hint for a list no type declares', () => {
    const other = resource('x', 'page', { tags: ['a'] });
    expect(ownerListsLine(other, [])).toBeNull();
    expect(text(render([other], undefined, other.id))).toContain('One entry per line');
  });
});

describe('a type Meta refused at the last refresh', () => {
  it('shows the empty type with the reason, and only that type', () => {
    const html = render([SET], [{ type: 'page', reason: PAGES_REFUSED }]);
    const [, pages = ''] = html.split('data-testid="account-items-page"');
    expect(text(pages)).toContain('Meta Ads refused this list at the last refresh');
    expect(text(pages)).toContain(PAGES_REFUSED);
    expect(html).not.toContain('account-items-instagram-account');
  });

  it('leaves out an empty type Meta listed with no item', () => {
    expect(typeGroups([SET], LEVELS)?.map((g) => g.id)).toEqual(['account']);
    expect(text(render([SET], undefined))).not.toContain('refused this list');
  });
});

/** The account's view as a label card reads it, with `items` resources and `unread` lists. */
function detailOf(
  items: readonly AccountResourceRecord[],
  unread?: DiscoveryRecord['unread'],
): AccountDetail {
  return {
    account: { id: 'm', displayName: 'Meta Ads' },
    resources: items,
    discovery: {
      at: '2026-12-26T14:12:50.199Z',
      ok: true,
      count: items.length,
      error: null,
      afterCall: null,
      ...(unread ? { unread } : {}),
    },
    owner_lists: OWNER_LISTS,
    service_label: 'Meta Ads',
  } as unknown as AccountDetail;
}

function card(items: readonly AccountResourceRecord[], unfolded: string | null = null): string {
  return renderToStaticMarkup(
    <LabelItems
      items={items}
      detail={detailOf(items)}
      selfRefs={new Set()}
      unfolded={{ item: unfolded }}
      base="/accounts/m"
      now={new Date('2026-12-26T15:00:00.000Z')}
    />,
  );
}

describe("each label's resources and their settings in its card", () => {
  it('sorts the resources by the label their rules put them in, the account itself in root', () => {
    const business = resource('122093399949598776', 'business');
    const page = resource('459604673896035', 'page');
    const loose = resource('999', 'page');
    const byLabel = itemsByLabel([business, SET, page, loose], {
      resources: [
        { ref: business.ref, name: 'vaubaan', label: '*root', rule: null, root: true },
        { ref: SET.ref, name: 'Masterclass', label: 'main', rule: 1 },
        { ref: page.ref, name: 'Sofia', label: 'main-page', rule: 2 },
        { ref: loose.ref, name: 'loose', label: null, rule: null },
      ],
    } as unknown as SortingView);
    expect([...byLabel].map(([label, items]) => [label, items.map((i) => i.ref)])).toEqual([
      ['*root', [business.ref]],
      ['main', [SET.ref]],
      ['main-page', [page.ref]],
    ]);
  });

  it('shows each resource with its ceilings and a Settings link, no hover needed', () => {
    const html = card([SET]);
    expect(text(html)).toContain('Max daily budget per ad set: 80 EUR · Max bid: not set');
    expect(html).toContain(`href="/accounts/m?item=${SET.id}#rights"`);
    expect(text(html)).toContain('Settings');
    expect(html).not.toContain('item-editor');
  });

  it("opens the resource's form in the card, with the plugin's words", () => {
    const html = card([SET], SET.id);
    expect(html).toContain('item-editor');
    expect(text(html)).toContain('One amount in EUR');
    expect(html).not.toContain(`href="/accounts/m?item=${SET.id}#rights"`);
  });

  it('lists the first five, then All N, and keeps the one being edited in sight', () => {
    const many = Array.from({ length: 8 }, (_, i) => resource(`10000000000000${i}`, 'account'));
    const folded = card(many);
    expect(folded.match(/data-testid="card-item-/g)).toHaveLength(8);
    expect(text(folded)).toContain('All 8');
    const editing = card(many, many[6]!.id);
    const [shown = ''] = editing.split('All 8');
    expect(shown).toContain('item-editor');
  });

  it('draws the resources in the card head, folded or not', () => {
    const html = renderToStaticMarkup(
      <LabelRights
        labelKey="l1"
        level="account"
        word="main"
        holds="Masterclass Sofia Morgavi · masterclass-ads"
        items={card([SET])}
        rights={[]}
        catalog={{ risks: [], macro_actions: [], level_scope: {} }}
        open={false}
        onToggle={() => undefined}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('Max daily budget per ad set: 80 EUR');
  });

  it('says a list Meta refused under the labels table, and nothing when none', () => {
    expect(
      text(
        renderToStaticMarkup(
          <UnreadNote detail={detailOf([SET], [{ type: 'page', reason: PAGES_REFUSED }])} />,
        ),
      ),
    ).toContain(PAGES_REFUSED);
    expect(renderToStaticMarkup(<UnreadNote detail={detailOf([SET])} />)).toBe('');
  });
});
