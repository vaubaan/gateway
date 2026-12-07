/**
 * Finding a service by name (`Finder`): the search field and the chips above the
 * services to connect and the Reference. The search keeps an item when every word
 * typed is in its name or description, case and accents aside; chips that are on add up.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ServicePicker } from '@/components/accounts/ServicePicker';
import { findItems } from '@/components/ui';
import type { ConnectableService } from '@/server/accounts';

const items = [
  { text: 'GitHub paste: access token', facets: ['key'] },
  { text: 'Google Calendar sign in at Google Calendar', facets: ['sign-in'] },
  { text: 'Équipe Notion installed from the catalog', facets: ['catalog'] },
];

describe('finding a service by name', () => {
  it('keeps every item while nothing is typed and no chip is on', () => {
    expect(findItems(items, '', [])).toHaveLength(3);
  });

  it('keeps an item whose text holds every word typed, in any order', () => {
    expect(findItems(items, 'calendar goo', []).map((i) => i.facets)).toEqual([['sign-in']]);
  });

  it('ignores case and accents', () => {
    expect(findItems(items, 'EQUIPE', [])).toHaveLength(1);
  });

  it('keeps an item carrying any chip that is on', () => {
    expect(findItems(items, '', ['key', 'catalog'])).toHaveLength(2);
  });

  it('applies the search and the chips together, and can leave nothing', () => {
    expect(findItems(items, 'github', ['sign-in'])).toEqual([]);
  });
});

describe('the services to connect', () => {
  const service = (id: string, displayName: string, kind: string) =>
    ({
      id,
      displayName,
      kind,
      fields: [],
      unavailable: null,
      icon: null,
    }) as unknown as ConnectableService;

  it('opens with a search field and the chips of how an account is connected', () => {
    const html = renderToStaticMarkup(
      <ServicePicker
        services={[service('github', 'GitHub', 'api-key'), service('gmail', 'Gmail', 'oauth2')]}
        available={[{ id: 'notion', released: '0.2.0', name: 'Notion' }]}
      />,
    );
    expect(html).toContain('aria-label="Search services"');
    expect(html).toContain('aria-label="How an account is connected"');
    expect(html).toContain('Paste a key');
    expect(html).toContain('Sign in');
    expect(html).toContain('From the catalog');
    // No chip for a way no service here uses.
    expect(html).not.toContain('SSH host');
  });
});
