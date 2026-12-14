/**
 * A label's rights line on an account card leads to the detailed doc (intent "Open the detailed
 * doc of a label's rights"; spec §4.2 "Reference"): each action it names links to its catalog
 * entry, and "Details" to the service's macro-actions. Rendered to static markup, no browser.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AccountCard } from '@/app/(app)/missions/cards/account-card';
import { ACME_LABELS, acmeAccount } from '../../support/missions/testing';

const account = acmeAccount();
const [, , builtin] = ACME_LABELS;
if (!builtin) throw new Error('the Acme labels are three');

function rightsOf(html: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const row = new RegExp(`data-testid="label-${escaped}"[\\s\\S]*?</tr>`).exec(html)?.[0];
  // The rights hold one span per macro-action, then "Details": read up to that link.
  const line =
    /data-testid="label-rights">([\s\S]*?data-testid="label-rights-details"[^>]*>[^<]*<\/a>)/.exec(
      row ?? '',
    )?.[1];
  if (line === undefined) throw new Error(`no rights line on '${name}'`);
  return line;
}

/** The links of a line: their attributes and their text. */
function linksOf(line: string): { attrs: Record<string, string>; text: string }[] {
  return [...line.matchAll(/<a ([^>]*)>([^<]*)<\/a>/g)].map((m) => ({
    attrs: Object.fromEntries(
      [...m[1]!.matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1]!, a[2]!]),
    ),
    text: m[2]!,
  }));
}

describe('a label’s rights line', () => {
  it('links each action that asks first to its catalog entry in the Reference', () => {
    const html = renderToStaticMarkup(
      <AccountCard account={account} labels={[builtin]} icon={null} />,
    );
    const line = rightsOf(html, builtin.name);
    expect(line).toContain('Asks first: ');
    expect(linksOf(line)[0]).toEqual({
      attrs: { href: '/reference/acme#risk-acme.admin', 'data-testid': 'label-right' },
      text: 'Change account settings',
    });
  });

  it('ends with "Details", a link to the service’s macro-actions', () => {
    const html = renderToStaticMarkup(
      <AccountCard account={account} labels={ACME_LABELS} icon={null} />,
    );
    for (const label of ACME_LABELS) {
      const line = rightsOf(html, label.name);
      // After the macro-action lines, or after "grants nothing yet · ".
      expect(line).toMatch(/(<\/span>| · )<a [^>]*>Details<\/a>$/);
      expect(linksOf(line).at(-1)).toEqual({
        attrs: {
          href: '/reference/acme#macro-actions',
          'aria-label': 'Details of the Acme actions',
          'data-testid': 'label-rights-details',
        },
        text: 'Details',
      });
    }
  });

  it('opens its links in a new tab on the form, so the mission being written is kept', () => {
    const html = renderToStaticMarkup(
      <AccountCard account={account} labels={[builtin]} icon={null} ticked={[builtin.name]} />,
    );
    const links = linksOf(rightsOf(html, builtin.name));
    expect(links).toHaveLength(2);
    for (const link of links)
      expect(link.attrs).toMatchObject({ target: '_blank', rel: 'noopener' });
    const page = renderToStaticMarkup(
      <AccountCard account={account} labels={[builtin]} icon={null} />,
    );
    expect(rightsOf(page, builtin.name)).not.toContain('target=');
  });

  it('still offers "Details" on a label that grants nothing yet', () => {
    const empty = { ...builtin, rights: [] };
    const line = rightsOf(
      renderToStaticMarkup(<AccountCard account={account} labels={[empty]} icon={null} />),
      empty.name,
    );
    expect(line).toMatch(/^grants nothing yet: its owners set what it allows · <a /);
  });
});
