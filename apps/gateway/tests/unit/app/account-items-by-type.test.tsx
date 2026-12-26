/**
 * An account's resources read type by type on its page (intent scope-a-mission-with-my-own-labels,
 * "Read an account's resources by resource type"): on a Brevo account, a part titled "2 domains"
 * and one titled "1 list"; an account of one type keeps one list. Rendered to static markup.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { ItemsSection, typeGroups } from '@/app/(app)/accounts/[id]/account-items';
import type { AccountDetail } from '@/server/accounts';
import type { SortingView } from '@/server/accounts/sorting-service';
import type { AccountResourceRecord } from '@/server/store';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}));

function resource(ref: string, level: string | null): AccountResourceRecord {
  return {
    id: `r-${ref}`,
    accountId: 'b',
    ref,
    labels: [],
    serviceLabel: null,
    level,
    parentRef: null,
    fields: null,
    displayName: ref,
    discoveredAt: '2026-12-17T00:00:00.000Z',
    metadata: null,
    ownerMetadata: null,
    displayNameEdited: false,
    hidden: false,
    hiddenEdited: false,
    staleSince: null,
  };
}

const BREVO_LEVELS = [
  { name: 'domain', word: 'domain', other: 'domains' },
  { name: 'list', word: 'list', other: 'lists' },
];
const RESOURCES = [
  resource('acme.com', 'domain'),
  resource('weekly-fr', 'list'),
  resource('mail.acme.com', 'domain'),
];

function render(
  levels: SortingView['account']['levels'],
  resources = RESOURCES,
  placed: SortingView['resources'] = [],
  rootWord = 'account',
): string {
  const detail = {
    account: { id: 'b', displayName: 'newsletters' },
    resources,
    resource_noun: { one: 'resource', other: 'resources' },
    discovery: null,
    owner_lists: {},
    service_label: 'Brevo',
  } as unknown as AccountDetail;
  const sorting = {
    account: { levels, root_word: rootWord },
    resources: placed,
    labels: [],
  } as unknown as SortingView;
  return renderToStaticMarkup(
    <ItemsSection
      detail={detail}
      sorting={sorting}
      running={[]}
      selfRefs={new Set()}
      stale={false}
      unfolded={{ item: null }}
      base="/accounts/b"
      revoked={false}
      now={new Date('2026-12-17T12:00:00.000Z')}
    />,
  );
}

/** The text of an element, tags dropped (a ref is broken at its dots by `<wbr>`). */
const text = (html: string) => html.replace(/<[^>]*>/g, '');

describe("an account's resources by resource type", () => {
  it('groups a Brevo account into its domains and its lists, each titled with its count', () => {
    const html = render(BREVO_LEVELS);
    const [, domains = '', lists = ''] = html.split(/data-testid="account-items-(?:domain|list)"/);
    expect(text(domains)).toContain('2 domains');
    expect(text(domains)).toContain('acme.com');
    expect(text(domains)).toContain('mail.acme.com');
    expect(text(domains)).not.toContain('weekly-fr');
    expect(text(lists)).toContain('1 list');
    expect(text(lists)).toContain('weekly-fr');
    expect(html.indexOf('account-items-domain')).toBeLessThan(html.indexOf('account-items-list'));
  });

  it('keeps one list on an account of one type', () => {
    const html = render([]);
    expect(html).not.toContain('account-items-domain');
    expect(typeGroups(RESOURCES, [])).toBeNull();
  });

  it('reads last the resources whose type is not known yet, and leaves out an empty type', () => {
    const groups = typeGroups(
      [resource('acme.com', 'domain'), resource('old', null)],
      BREVO_LEVELS,
    );
    expect(groups?.map((g) => [g.id, g.items.map((i) => i.ref)])).toEqual([
      ['domain', ['acme.com']],
      ['unknown', ['old']],
    ]);
  });

  it('reads the account itself first, in the built-in label root, never in an unknown type', () => {
    // A Vercel account (SDK 6): the team is the root, projects and environments below it.
    const levels = [
      { name: 'project', word: 'project', other: 'projects' },
      { name: 'environment', word: 'environment', other: 'environments' },
    ];
    const items = [resource('web', 'project'), resource('team_e2e', 'team')];
    const placed = [
      { ref: 'team_e2e', name: 'team_e2e', label: '*root', rule: null, root: true as const },
      { ref: 'web', name: 'web', label: 'projects', rule: 1 },
    ];
    expect(
      typeGroups(items, levels, { refs: new Set(['team_e2e']), word: 'team' })?.map((g) => [
        g.id,
        g.items.map((i) => i.ref),
      ]),
    ).toEqual([
      ['root', ['team_e2e']],
      ['project', ['web']],
    ]);
    const html = render(levels, items, placed, 'team');
    expect(text(html)).not.toContain('not known');
    const [, cell = ''] = html.split('data-testid="label-cell-team_e2e"');
    expect(text(cell)).toMatch(/^>?root/);
  });
});
