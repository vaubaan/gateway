/**
 * The connect picker offers the catalog's plugins the instance does not have yet (ADR
 * plugins-installed-when-first-needed): each leads to its connection page, which installs
 * it; a service already installed is never offered twice.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ServicePicker } from '@/components/accounts/ServicePicker';
import type { ConnectableService } from '@/server/accounts';

import { InstallFirst } from '../../../src/app/(app)/accounts/new/[service]/install-first';

const github = {
  id: 'github',
  displayName: 'GitHub',
  kind: 'api-key',
  fields: [],
  unavailable: null,
  icon: null,
} as unknown as ConnectableService;

describe('the connect picker and the catalog', () => {
  it('offers the catalog’s plugins not installed here, in one alphabetical list with the installed ones', () => {
    const html = renderToStaticMarkup(
      <ServicePicker
        services={[github]}
        available={[
          { id: 'notion', released: '0.2.0', name: 'Notion' },
          { id: 'github', released: '5.3.1' },
          { id: 'asana', released: '0.1.0', name: 'Asana' },
        ]}
      />,
    );
    expect(html).toContain('data-testid="catalog-service-notion"');
    expect(html).toContain('href="/accounts/new/notion"');
    expect(html).not.toContain('catalog-service-github');
    const order = [...html.matchAll(/data-testid="(?:catalog-)?service-([a-z]+)"/g)]
      .map((m) => m[1])
      .filter((id) => id !== 'picker');
    expect(order).toEqual(['asana', 'github', 'notion']);
  });

  it('draws a catalog plugin with its own mark before it is installed, else its letter', () => {
    const html = renderToStaticMarkup(
      <ServicePicker
        services={[]}
        available={[
          {
            id: 'notion',
            released: '0.2.0',
            name: 'Notion',
            icon: { path: 'M1 2z', color: '#123456' },
          },
          { id: 'asana', released: '0.1.0', name: 'Asana', icon: null },
        ]}
      />,
    );
    expect(html).toContain('d="M1 2z"');
    expect(html).toContain('#123456');
    // One mark drawn among the cards (the search field above them draws its own icon).
    const cards = html.slice(html.indexOf('data-testid="service-picker"'));
    expect(cards.match(/<path /g) ?? []).toHaveLength(1);
  });

  it('installs by a form that posts, and says why an installation failed', () => {
    const html = renderToStaticMarkup(
      <InstallFirst serviceId="notion" version="0.2.0" problem="did-not-load" detail="boom" />,
    );
    expect(html).toContain('method="post"');
    expect(html).toContain('action="/accounts/new/notion/install"');
    expect(html).toContain('data-testid="install-problem"');
    expect(html).toContain('boom');
  });

  it('when no listed version fits, the first connection says which gateway to update to, with no button', () => {
    const needs = 'Notion needs a gateway not released yet (SDK ^4.0.0); nothing was downloaded.';
    const html = renderToStaticMarkup(
      <InstallFirst
        serviceId="notion"
        version="0.3.0"
        problem={null}
        detail={null}
        unavailable={needs}
      />,
    );
    expect(html).toContain('data-testid="install-unavailable"');
    expect(html).toContain('nothing was downloaded');
    expect(html).not.toContain('method="post"');
  });

  it('when an advisory withdraws every published version, the first connection says so by its id, with no button', () => {
    const unavailable =
      'Notion: every published version is withdrawn by an advisory (VBN-2026-009); nothing can be installed.';
    const html = renderToStaticMarkup(
      <InstallFirst
        serviceId="notion"
        version="0.3.0"
        problem={null}
        detail={null}
        unavailable={unavailable}
      />,
    );
    expect(html).toContain('data-testid="install-unavailable"');
    expect(html).toContain('VBN-2026-009');
    expect(html).not.toContain('method="post"');
  });
});
