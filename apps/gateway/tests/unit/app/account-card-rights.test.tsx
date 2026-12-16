/**
 * A label's row on an account card (spec §4.2): nothing in it is editable but the pick; its
 * rights are counted in badges, and "Details" unfolds them below the row, read-only, grouped
 * per macro-action and folded, with a link to the account's page where its owners change
 * them. Rendered to static markup, no browser.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AccountCard, DetailsPanel } from '@/app/(app)/missions/cards/account-card';
import { ACME_LABELS, acmeAccount } from '../../support/missions/testing';

const account = acmeAccount();
const [, prod, builtin] = ACME_LABELS;
if (!prod || !builtin) throw new Error('the Acme labels are three');

function rowOf(html: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const row = new RegExp(`data-testid="label-${escaped}"[\\s\\S]*?</tr>`).exec(html)?.[0];
  if (row === undefined) throw new Error(`no row for '${name}'`);
  return row;
}

/** The text of an element, tags dropped. */
const text = (html: string) => html.replace(/<[^>]*>/g, '');

describe('a label’s row', () => {
  it('counts its rights in badges: what runs freely, what asks first, every action', () => {
    const html = renderToStaticMarkup(
      <AccountCard account={account} labels={[prod]} icon={null} ticked={[prod.name]} />,
    );
    const badges = /data-testid="label-badges">([\s\S]*?)<\/td>/.exec(rowOf(html, prod.name));
    expect(text(badges?.[1] ?? '')).toBe('1 run freely1 ask first2 actions');
  });

  it('keeps a quiet line for a label that grants nothing yet, no badges', () => {
    const empty = { ...builtin, rights: [], actions: [] };
    const row = rowOf(
      renderToStaticMarkup(<AccountCard account={account} labels={[empty]} icon={null} />),
      empty.name,
    );
    expect(row).toContain('grants nothing yet: its owners set what it allows');
    expect(row).not.toContain('label-badges');
  });

  it('says "nothing to allow here" for a label whose level the plugin gives no permission (Stripe\'s root)', () => {
    const empty = { ...builtin, rights: [], actions: [], offers_nothing: true };
    const row = rowOf(
      renderToStaticMarkup(<AccountCard account={account} labels={[empty]} icon={null} />),
      empty.name,
    );
    expect(text(row)).toContain('nothing to allow here');
    expect(row).not.toContain('its owners set what it allows');
  });

  it('hides "Details" on a label with nothing to allow, and keeps it on the others', () => {
    const empty = { ...builtin, rights: [], actions: [], offers_nothing: true };
    const html = renderToStaticMarkup(
      <AccountCard account={account} labels={[empty, prod]} icon={null} />,
    );
    expect(rowOf(html, empty.name)).not.toContain('label-details-toggle');
    expect(rowOf(html, prod.name)).toContain('label-details-toggle');
  });

  it('says once that an account whose every label has nothing to allow can be allowed nothing yet', () => {
    const empty = { ...builtin, rights: [], actions: [], offers_nothing: true };
    const html = renderToStaticMarkup(
      <AccountCard account={account} labels={[empty]} icon={null} ticked={[]} />,
    );
    expect(html).toContain(
      'Nothing on this account can be allowed until its owners sort its resources into labels.',
    );
    expect(
      renderToStaticMarkup(<AccountCard account={account} labels={[empty, prod]} icon={null} />),
    ).not.toContain('card-allows-nothing');
  });

  it('holds no control but the pick and a folded "Details", and no link away', () => {
    const row = rowOf(
      renderToStaticMarkup(
        <AccountCard account={account} labels={[prod]} icon={null} ticked={[prod.name]} />,
      ),
      prod.name,
    );
    expect(row.match(/<input /g)).toHaveLength(1);
    expect(row).not.toContain('<select');
    expect(row).not.toContain('<a ');
    expect(row).toMatch(
      /aria-expanded="false"[^>]*data-testid="label-details-toggle"[^>]*>Details <svg/,
    );
    expect(
      renderToStaticMarkup(<AccountCard account={account} labels={[prod]} icon={null} />),
    ).not.toContain('data-testid="label-details"');
  });
});

describe('a label’s "Details"', () => {
  it('says it is read-only and links to the account’s page, in a new tab on the form only', () => {
    const form = renderToStaticMarkup(
      <DetailsPanel id="d" account={account} label={prod} newTab />,
    );
    expect(text(form)).toContain(
      'Every action this mission may take on “prod”, read-only. Set on the account’s page, for every mission that picks this label. Change it there',
    );
    const link = /<a [^>]*data-testid="details-change"[^>]*>Change it there<\/a>/.exec(form)?.[0];
    expect(link).toContain('href="/accounts/conn-acme#rights"');
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener"');
    const page = renderToStaticMarkup(
      <DetailsPanel id="d" account={account} label={prod} newTab={false} />,
    );
    expect(page).not.toContain('target=');
  });

  it('lists one folded group per macro-action, catalog order, with its summary and description', () => {
    const html = renderToStaticMarkup(
      <DetailsPanel id="d" account={account} label={prod} newTab={false} />,
    );
    const groups = [...html.matchAll(/data-testid="rights-group-([\w-]+)"[\s\S]*?<\/button>/g)];
    expect(groups.map((g) => [g[1], text(g[0].replace(/^[^>]*>/, ''))])).toEqual([
      ['read', 'Read1 freeRead records.'],
      ['change', 'Change1 askWrite and bulk-delete records.'],
    ]);
    expect(html).toContain('data-mode="read"');
    expect(html).not.toContain('data-testid="right-line"');
  });
});
